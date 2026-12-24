'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {handle}=require('./teacher-changes');
const rules=require('./alimtalk-contract');
const {parseSnapshot}=require('./alimtalk-grid');
const {attendance}=require('./teacher-changes');
const {readObservations}=require('./teacher-history');
const now=Date.parse('2026-12-24T05:00Z'), date='2026-12-24', sheet='12/24(목)';
const actor={uid:'teacher-a',role:'TEACHER',name:'가강사',full:false};
const request={sheet,version:'v',includeHistory:true};
const pupil={name:'나학생',mappingVerified:true,id:'private-id'};
function grid(rows){
  const snap={schema:1,date,sheet,capturedAt:now,rooms:{},owners:{},data:{grid:{},headers:['1관 2강의실'],version:'v'}};
  for(let h=8;h<24;h++){
    const row=rows.find(r=>r[0]===h);
    const [,status='정규',teacher='가강사',subject='국어']=row||[];
    snap.data.grid[h]=[row?['개별 '+subject+' '+teacher+'T',pupil.name+' 가상고1 '+status]:[]];
    snap.owners[h]=[row?[teacher]:[]];
  }
  return parseSnapshot(snap,now,{},attendance);
}
function send(rows,at=100) {
  const c=rules.compose(pupil,date,grid(rows).entries.map(e=>({...e.lesson,studentId:pupil.id})));
  return {state:'DELIVERED',academyId:'banpo',date,kind:'daily-lessons',studentId:pupil.id,createdAt:at,variables:c.variables,text:c.text,phone:'private-phone'};
}
const a=send([[18],[19]]),b=send([[18],[19],[20]],400),other=send([[19,'정규','다른강사','영어']],450);
function observed(r,events){
  return {...r,scheduleObservedAt:800,ref:{collection(k) {
    assert.equal(k,'scheduleChanges');
    return {orderBy(col,dir){assert.deepEqual([col,dir],['capturedAt','desc']);return this;},
      select(...fields){assert.deepEqual(fields,['capturedAt','previous','current']);return this;},
      limit(n){assert.equal(n,21);return this;},
      async get(){if(!events)throw Error('OFFLINE');return {docs:events.map(e=>({data:()=>({capturedAt:e[0],previous:e[1].text,current:e[2].text})}))};}};
  }}};
}
function run(t,records,current,who=actor,input=request) {
  if(!t.frozen){t.mock.method(Date,'now',()=>now);t.frozen=true;}
  return handle({},who,input,'','',async()=>({records,source:grid(current)}));
}
test('chronological source observations, including a revert, survive on a quiet day',async t=>{
  const d=observed(a,[[350,b,a],[300,a,b],[90,b,a],[now+1,a,b]]);
  const result=await run(t,[d],[[18],[19]]);
  assert.equal(result.changes.length,0);
  assert.deepEqual(result.history[0].events.map(e=>[e.kind,e.at]),[['sent',100],['observed',300],['observed',350]]);
  assert.equal(result.history[0].events[2].after[0].time,'18:00–20:00');
  assert.equal(result.historyPartial,false);
  assert.equal(result.checkedAt,now);
});
test('duplicate recipients and audiences merge, new delivered schedule supersedes earlier events',async t=>{
  const copy={...a,createdAt:150,kind:'student-daily-lessons'};
  const records=[observed(a,[[300,a,b],[310,a,b],[550,b,a]]),copy,b,{...other,state:'ACCEPTED'}];
  const result=await run(t,records,[[18],[19],[20]]);
  assert.deepEqual(result.history[0].events.map(e=>[e.kind,e.at]),[['sent',100],['observed',300],['resent',400]]);
  assert.equal(result.changes.length,0);
  const reordered=await run(t,[copy,observed(a,[[300,a,b]]),observed({...copy,createdAt:141},[[309,a,b]])],[[18],[19],[20]]);
  assert.equal(reordered.history[0].events.length,2);
  assert.equal(reordered.changes[0].sentAt,150);
  assert.equal(reordered.history[0].events[0].at,100);
  assert.equal(reordered.history[0].events[0].latestAt,reordered.changes[0].sentAt);
  assert.equal(result.history[0].events[0].latestAt,150);
  assert.equal(result.history[0].events[2].latestAt,undefined);
  const again=await run(t,[a,copy,b,{...b,createdAt:650}],[[18],[19],[20]]);
  assert.deepEqual(again.history[0].events.map(e=>[e.kind,e.at,e.latestAt]),[['sent',100,150],['resent',400,650]]);
});
test('a missing message block does not assert absence. Attendance comes from the live grid only',async t=>{
  const noLessons=send([]);
  const result=await run(t,[observed(a,[[200,a,noLessons]])],[[18,'결석예고'],[19,'결석예고']]);
  assert.equal(result.changes[0].after[0].status,'결석예고');
  const e=result.history[0].events.at(-1);
  assert.equal(e.title,'안내 목록에서 제외');
  assert.deepEqual(e.after,[]);
  assert.deepEqual(result.history[0].current,result.changes[0].after);
  assert.doesNotMatch(JSON.stringify(result.history[0].events),/결석|당일취소/);
});
test('a teacher only sees their own part of a transfer, other recipients and private fields never appear',async t=>{
  const d=observed(a,[[200,a,other]]);
  const output=await run(t,[d],[[19,'정규 비공개메모','다른강사','영어']]);
  assert.equal(output.changes[0].title,'배정 제외');
  assert.doesNotMatch(JSON.stringify(output),/다른강사|영어|비공개메모|가상고|private|수업 일정 안내|학생의|문의를|phone/);
  const outsider=await run(t,[d],[[19]],{...actor,name:'제삼자'});
  assert.deepEqual(outsider.history,[]);
  assert.deepEqual(outsider.changes,[]);
  const admin=await run(t,[d],[[19]],{uid:'admin',name:'관리자',role:'ADMIN',full:true},{...request,teacher:'가강사'});
  const mine=await run(t,[d],[[19]]);
  assert.deepEqual(admin.history,mine.history);
  assert.notEqual(admin.revision,mine.revision);
  await assert.rejects(run(t,[d],[[19]],actor,{...request,teacher:'다른강사'}),{code:'FORBIDDEN'});
});
test('bad records are not projected. History read failures do not replace live warnings',async t=>{
  const invalid={text:b.text.replace(date,'2026-11-21')};
  const d=observed(a,[[300,a,invalid],[400,a,{text:'private free text'}]]);
  for(const record of [d,observed(a,null)]){
    const result=await run(t,[record],[[18]]);
    assert.equal(result.historyPartial,true);
    assert.equal(result.history[0].events.length,1);
    assert.equal(result.changes[0].title,'시간 변경');
    assert.doesNotMatch(JSON.stringify(result),/private|2026-11-21/);
  }
  const many=await readObservations([observed(a,Array.from({length:21},(_,i)=>[500-i,a,b]))]);
  assert.equal(many.partial,true); assert.equal([...many.observations.values()][0].length,20);
});
test('only authenticated versions use the ledger. No baseline for a held name or unreceived notice',async t=>{
  const d=observed(a,[[200,a,b]]);
  const stale=await run(t,[d],[[19]],actor,{...request,version:'old'});
  assert.equal(stale.stale,true);assert(!stale.history);
  const legacy=await run(t,[d],[[19]],actor,{...request,includeHistory:false});
  assert(!legacy.history);
  const ambiguous=await run(t,[d,{...a,studentId:'second'}],[[19]]);
  assert(ambiguous.changes[0].review);assert.deepEqual(ambiguous.history,[]);
  for(const override of [{date:'2026-12-20'},{academyId:'another'},{state:'FAILED'},{kind:'admin-real-lessons'},{studentId:'__alimtalk_admin_test__'}]){
    const result=await run(t,[{...d,...override}],[[19]]);
    assert.deepEqual(result.history,[]); assert.deepEqual(result.changes,[]);
  }
});
test('refreshing does not re-alert for the same record, a newly recorded transition does',async t=>{
  const d=observed(a,[[200,a,b]]);
  const source=[[18],[19],[20]], r=await run(t,[d],source);
  const same=await run(t,[d],source);
  assert.equal(r.revision,same.revision);
  const again=await run(t,[observed(a,[[220,a,b],[210,b,a],[200,a,b]])],source);
  assert.notEqual(r.revision,again.revision);
});
test('a new delivery may transfer a lesson, projecting only each instructor’s side of the change',async t=>{
  const oldTeacher=await run(t,[a,other],[[19,'정규','다른강사','영어']]);
  assert.equal(oldTeacher.changes.length,0);
  const last=oldTeacher.history[0].events.at(-1);
  assert.equal(last.kind,'resent');
  assert.equal(last.title,'재안내에서 제외');
  assert.deepEqual(last.after,[]);
  assert.deepEqual(oldTeacher.history[0].current,[]);
  assert.doesNotMatch(JSON.stringify(oldTeacher),/영어|다른강사/);
  const nextTeacher=await run(t,[a,other],[[19,'정규','다른강사','영어']],{...actor,name:'다른강사'});
  assert.deepEqual(nextTeacher.history[0].events[0].before,[]);
  assert.equal(nextTeacher.history[0].events[0].after[0].subject,'영어');
  assert.doesNotMatch(JSON.stringify(nextTeacher),/국어|가강사/);
});
test('edited template text, the wrong date and a second student identity do not supply history',async t=>{
  const badDate={...a,variables:{...a.variables,'#{수업일}':'2026-12-20'}};
  assert.deepEqual((await run(t,[badDate],[[19]])).changes,[]);
  const unrelated=observed(a,[[200,a,{text:b.text.replace('가강사T · 개별','가강사T · 내부 메모')}],
    [300,a,{text:b.text.replace(pupil.name,'다른학생')}]]);
  const response=await run(t,[unrelated],[[19]]);
  assert.equal(response.historyPartial,true);
  assert.doesNotMatch(JSON.stringify(response),/메모|다른학생/);
  assert.equal(response.history[0].events.length,1);
  const ambiguous=await run(t,[observed(a,[[200,a,b]]),{...a,studentId:'two'}],[[18],[19]]);
  assert.deepEqual(ambiguous.history,[]);
});
test('a resend, prior observation and new attendance mark stay distinct in one timeline',async t=>{
  const receipts=[observed(a,[[200,a,b]]),b];
  const response=await run(t,receipts,[[18,'정규 등원 완료'],[19],[20]]);
  const group=response.history[0];
  assert.deepEqual(group.events.map(e=>e.kind),['sent','observed','resent']);
  assert.equal(group.current[0].attendance,'등원 완료');
  assert.doesNotMatch(JSON.stringify(group.events),/등원 완료/);
  assert.equal(response.changes[0].sentAt,400);
});
