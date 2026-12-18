'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture}=require('./hours-setup.cjs');
function setup(){
  const f=fixture();
  f.cells[11]=f.cells[10];
  f.teachers=[{uid:'t',name:'가상강사'}];
  f.preview=()=>f.call({withDetails:'reconcile',autoPortal:true});
  f.submit=(p,opts={})=>f.send(p,{autoPortal:true,readyKeys:p.details.flatMap(r=>r.readyKey?[r.readyKey]:[]),
    portalKeys:p.changes.filter(r=>r.portalPending).map(r=>r.key),changes:{},...opts});
  return f;
}
test('inactive and flagged rows never block other lessons or leak into portal',async()=>{
  const f=setup();
  f.students[1].status='INACTIVE';
  f.cells[10][0].push('연습학생 예시고1 결석예고','신규학생 예시고1 정규 확인필요');
  const p=await f.preview();
  assert.equal(p.ready,1);assert.equal(p.review.length,2);
  assert.equal(f.writes.length+f.portal.length,0);
  const r=await f.submit(p);
  assert.equal(r.saved,1);assert.equal(r.review.length,2);
  assert.deepEqual(r.portal,{sent:1,skipped:0,issues:[]});
  assert.deepEqual(f.portal,[{studentId:'s1',month:'2026-12',confirmed:true,changes:[{lessonId:f.stored[0].id,draftRevision:1,teacherUid:'t'}]}]);
  assert.equal((await f.submit(p)).code,'PLAN_CHANGED');
  const next=await f.preview();
  assert.equal(next.changes[0].portalPending,undefined);
  assert.equal((await f.submit(next,{portalKeys:[next.changes[0].key]})).code,'PLAN_CHANGED');
  assert.equal(f.portal.length,1);
});
test('existing identical lessons can be sent without saving again, with exceptions held',async()=>{
  const f=setup();
  f.cells[10][0].push('연습학생 예시고1 결석예고','신규학생 예시고1 정규 확인필요');
  assert.equal((await f.send(await f.call())).saved,2);
  assert.equal(f.portal.length,0);
  const p=await f.preview();
  assert.equal(p.ready,0);assert.equal(p.review.length,1);assert.equal(p.changes.filter(r=>r.portalPending).length,2);
  assert.equal((await f.submit(p,{portalKeys:undefined})).code,'BAD_REQUEST');
  const r=await f.submit(p,{portalKeys:[p.changes[0].key]});
  assert.equal(r.saved,0);assert.equal(r.portal.sent,1);assert.equal(f.writes.length,1);
  assert.equal((await f.preview()).changes.filter(r=>r.portalPending).length,1);
});
test('a portal failure does not lose intranet saves or block another student',async()=>{
  const f=setup();f.portalFailure='s1';
  f.cells[10][0].push('연습학생 예시고1 정규');
  const r=await f.submit(await f.preview());
  assert.equal(r.saved,2);assert.equal(r.portal.sent,1);assert.equal(r.portal.issues.length,1);
  assert.equal(f.portal.length,2);
});
test('uncertain saves, opt-outs and ambiguous teachers are never auto-published',async()=>{
  const f=setup();f.lost=true;
  assert.equal((await f.submit(await f.preview())).uncertain,1);
  assert.equal(f.portal.length,0);
  const g=setup();g.teachers.push({uid:'t2',name:'가상강사'});
  g.cells[10][0].push('연습학생 예시고1 정규');
  const p=await g.preview(),r=await g.submit(p,{readyKeys:[p.details[0].readyKey]});
  assert.equal(r.saved,1);assert.equal(g.portal.length,0);
  assert.match(r.portal.issues[0].reason,/여러 개/);
});
test('intranet duration review is respected',async()=>{
  const f=setup();delete f.cells[11];
  const r=await f.submit(await f.preview());
  assert.equal(r.saved,1);assert.equal(f.portal.length,0);
  assert.match(r.portal.issues[0].reason,/1시간/);
});
test('explicit edit and deletion use acknowledged draft revisions',async()=>{
  const f=setup();await f.submit(await f.preview());
  f.cells[12]=f.cells[10];
  let p=await f.preview();
  const edit=await f.submit(p,{changes:{[p.changes[0].key]:'edit'}});
  assert.equal(edit.portal.sent,1);assert.equal(f.portal[1].changes[0].draftRevision,2);
  p=await f.preview();
  const del=await f.submit(p,{changes:{[p.changes[0].key]:'delete'}});
  assert.equal(del.portal.sent,1);
  assert.deepEqual(f.portal[2].changes,[{lessonId:f.stored[0].id,draftRevision:3}]);
});
test('47 identical saved lessons plus one inactive: only unsent revisions go to Supabase',async()=>{
  const f=setup();
  const {student}=require('./hours-setup.cjs');
  f.students[1].status='INACTIVE';
  f.cells={};
  for(let i=0;i<47;i++){
    const name='가상'+String.fromCharCode(0xac00+i);
    f.students.push(student(name,'fixture'+i));
    const start=8+Math.floor(i/8)*2;
    for(const h of [start,start+1]){
      f.cells[h]??=[['개별 수학 가상강사T']];
      f.cells[h][0].push(name+' 예시고1 정규');
    }
  }
  f.cells[8][0].push('연습학생 예시고1 결석예고');
  assert.equal((await f.send(await f.call())).saved,47);
  for(const l of f.stored.slice(0,11))l.supabaseStatus='sent';
  const p=await f.preview();
  assert.deepEqual([p.ready,p.duplicate,p.review.length],[0,47,1]);
  assert.equal(p.changes.filter(c=>c.portalPending).length,36);
  const r=await f.submit(p);
  assert.equal(r.saved,0);assert.equal(r.portal.sent,36);
  assert.equal(f.writes.length,1);assert.equal(f.portal.length,36);
  assert.equal((await f.preview()).changes.filter(c=>c.portalPending).length,0);
});

const {syncPortal}=require('../snapshot-functions/hours-portal');
const {diagnoseAttendance}=require('../snapshot-functions/hours-import.cjs');
const date='2026-12-17';
function sample(id,extra={}){
  return {date,id,studentId:id,className:'수학-개별-가상강사',teacher:'가상강사',kind:'regular',
    start:'17:00',end:'19:00',sourceMinutes:120,payMinutes:120,status:'출석',warnings:[],
    draftRevision:1,supabaseStatus:'unsent',...extra};
}
async function verify(rows,history=[]){
  const sent=[];
  const client={
    month:async m=>rows.concat(history).filter(l=>l.date.startsWith(m)),
    portal:async (id,m,changes)=>{sent.push(...changes.map(c=>c.lessonId));}
  };
  const result=await syncPortal(client,date,[{uid:'t',name:'가상강사'}],
    rows.map(lesson=>({action:'sync',lesson,item:{name:lesson.id,lesson:lesson.start}})),()=>200000);
  return {result,sent};
}
test('12/17 pattern: seven verified lessons transmit despite historical differences and billing-only reminders',async()=>{
  const makeup={kind:'absenceMakeup',status:'결석보강',warnings:['출결 보강: 청구 기준 확인']};
  const rows=[sample('teacher',{end:'20:00',sourceMinutes:180,payMinutes:180}),
    ...['a','b','c'].map(id=>sample(id)),
    sample('d',{...makeup,end:'20:00',sourceMinutes:180,payMinutes:180}),
    sample('e',{...makeup,studentId:'d',start:'20:00',end:'22:00'}),
    sample('f',{kind:'cancelMakeup',status:'보충',warnings:['출결 보충: 청구 기준 확인']})];
  const history=rows.slice(0,4).flatMap(l=>['2026-11-26','2026-12-03','2026-12-10'].map(date=>({
    ...l,date,id:l.id+date,teacher:l.id==='teacher'?'이전강사':l.teacher,start:'13:00',end:l.id==='teacher'?'16:00':'15:00'
  })));
  const findings=diagnoseAttendance({selected:rows,history,selectedDate:date}).findings;
  assert.equal(findings.filter(f=>f.kind==='unusual-time').length,3);
  assert.equal(findings.filter(f=>f.kind==='unfamiliar-teacher').length,1);
  const original=structuredClone(rows);
  const {result,sent}=await verify(rows,history);
  assert.deepEqual(result,{sent:7,issues:[],skipped:0});
  assert.deepEqual(sent.sort(),rows.map(l=>l.id).sort());
  assert.equal(rows.reduce((n,l)=>n+l.payMinutes,0),960);
  assert.deepEqual(rows,original);
});
test('makeup billing hints cannot mask bad credit, different status, memo conflicts or overlaps',async()=>{
  const makeup={kind:'cancelMakeup',status:'보충',warnings:['출결 보충: 청구 기준 확인']};
  const rows=[sample('a',{...makeup,payMinutes:0}),sample('b',{...makeup,status:'미정'}),
    sample('c',{...makeup,note:'확인 중'}),sample('d',{...makeup,warnings:[...makeup.warnings,'원본 시수 불일치']}),
    sample('e',makeup),sample('f',{studentId:'e'}),sample('g',{...makeup,teacherUid:'other'}),
    sample('h',{...makeup,payMinutes:90}),sample('i',{...makeup,supabaseStatus:'sent'})];
  const {result,sent}=await verify(rows);
  assert.deepEqual(sent,[]);assert.equal(result.issues.length,8);assert.equal(result.skipped,1);
});

test('G-grade matching requires a unique enrolled student with the same school and grade',async()=>{
  for(const [raw,grade] of [['브랭섬G7','7'],['SchoolG12','G12'],['국제학교g1','1학년']]){
    const f=setup();
    f.students[0].school=raw.replace(/g\d+$/i,'');f.students[0].grade=grade;
    f.cells[10][0][1]='가상학생 '+raw+' 정규 12/12(토) 확정';
    const p=await f.preview();
    assert.equal(p.ready,1);assert.equal(p.review.length,0);
    assert.equal(f.portal.length+f.writes.length,0);
    const r=await f.submit(p);
    assert.equal(r.portal.sent,1);assert.equal(f.stored[0].studentId,'s1');
    assert.doesNotMatch(f.stored[0].note,/G\d+/i);
    assert(!f.stored[0].warnings.includes('학교 정보 확인'));
  }
});
test('G-grade discrepancies, ambiguous identity and notes never silently match',async()=>{
  for(const scenario of ['school','grade','missing','duplicate','inactive','note','invalid']){
    const f=setup(),s=f.students[0];
    s.school=scenario==='school'?'다른학교':'브랭섬';
    s.grade=scenario==='grade'?'8':scenario==='missing'?'':'7';
    if(scenario==='duplicate')f.students.push({...s,id:'duplicate'});
    if(scenario==='inactive')s.status='INACTIVE';
    f.cells[10][0][1]='가상학생 '+(scenario==='note'?'정규 브랭섬G7':scenario==='invalid'?'브랭섬G13 정규':'브랭섬G7 정규');
    const p=await f.preview();
    assert.equal(p.ready,0,scenario);assert.equal(p.review.length,1,scenario);
  }
});
test('old hours in a rescheduling note do not override the matching three-hour lesson or change its note',async()=>{
  for(const note of ['하루만 요청으로 16-19시 구성, 기존 19-21시','기존 19:00~21:00, 오늘만 16:00~19:00','16시~19시 변경, 원래 19시~21시']){
    const f=setup();f.cells={};
    for(const h of [16,17,18])f.cells[h]=[['개별 수학 가상강사T','가상학생 예시고1 오늘만 12/12(토) '+note]];
    const p=await f.preview();
    assert.equal(p.ready,1);assert.equal(p.details[0].minutes,180);
    const r=await f.submit(p);
    assert.equal(r.portal.sent,1,note);assert.equal(f.stored[0].payMinutes,180);
    assert(f.stored[0].note.includes(note));
  }
});
test('an unlabelled discrepancy, extra warning or unresolved note still blocks the portal',async()=>{
  for(const note of ['16-19시 구성, 기존 19-21시','16-18시 구성, 기존 19-21시','17-19시 구성, 19-22시','17-19시 구성, 기존 19-22시 확인 중','17-19시, 16-19시, 기존 19-22시','기존 19-22시']){
    const {result}=await verify([sample('a',{note})]);
    assert.equal(result.issues.length,1,note);
  }
});
