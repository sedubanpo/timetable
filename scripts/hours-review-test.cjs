'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./hours-setup.cjs');
function setup(){
  const f=fixture();
  f.teachers=[{uid:'t',name:'가상강사'},{uid:'u',name:'연습강사'}];
  f.preview=()=>f.call({withDetails:'reconcile',autoPortal:true,reviewHours:true});
  f.submit=(p,decisions,opts={})=>f.send(p,{autoPortal:true,reviewHours:true,decisions,
    readyKeys:p.details.flatMap(r=>r.readyKey?[r.readyKey]:[]),
    include:p.review.filter(r=>decisions[r.includeKey]).map(r=>r.includeKey),
    portalKeys:p.changes.filter(r=>r.portalPending && (!r.approval || decisions[r.key])).map(r=>r.key),changes:{},...opts});
  return f;
}
test('12/20: two one-hour blocks and a 10–11:30 note on a noon boundary, no duplicate saves or sends',async()=>{
  const f=setup();
  f.cells[10][0][1]='가상학생 예시고1 보충 확정, 10-11:30 12/9 당취에 대한 +12/14 30분 지각에 대한';
  f.cells[11]=f.cells[10];
  f.cells[15]=[['개별 수학 가상강사T','연습학생 예시고1 정규']];
  f.cells[16]=[['1:1 수학 가상강사T','연습학생 예시고1 정규']];
  assert.equal((await f.send(await f.call())).saved,3);
  const p=await f.preview();
  assert.equal(p.changes.filter(r=>r.approval).length,3);
  const [a,b,c]=p.changes;
  assert.match(a.confirmation,/90분/);assert.doesNotMatch(a.confirmation,/13시간/);
  assert.equal(a.approval.kind,'cancelMakeup');
  assert.equal(b.confirmation,'1시간 이하 수업');assert.equal(c.confirmation,b.confirmation);
  const r=await f.submit(p,{[a.key]:{kind:'cancelMakeup',minutes:90},[b.key]:{kind:'regular',minutes:60},[c.key]:{kind:'regular',minutes:60}});
  assert.equal(r.portal.sent,3);assert.equal(r.portal.issues.length,0);assert.equal(r.edited,1);
  assert.equal(f.stored.length,3);assert.equal(f.changes.length,1);assert.equal(f.writes.length,1);
  assert.equal(f.changes[0].lesson.payMinutes,90);assert.equal(f.changes[0].lesson.sourceMinutes,120);
  assert.equal(f.changes[0].lesson.billMinutes,0);assert.equal(f.changes[0].lesson.end,'12:00');
  assert.equal(f.changes[0].lesson.note.includes('10-11:30'),true);
  assert.equal((await f.preview()).changes.every(r=>r.portalSent && !r.approval),true);
  assert.equal((await f.submit(p,{})).code,'PLAN_CHANGED');
});
test('12/21: 270 minutes and 60 minutes, explicit reviews do not hold an ordinary lesson',async()=>{
  const f=setup();
  for(let h=17;h<22;h++)f.cells[h]=[['개별 수학 가상강사T','가상학생 예시고1 정규 17:30-22:00']];
  f.cells[14]=f.cells[15]=[['개별 수학 가상강사T','연습학생 예시고1 정규']];
  let p=await f.preview();
  assert.equal(p.ready,1);assert.equal(p.review.length,2);
  assert.equal(p.review.find(r=>r.approval.max===270).reason,'4시간 초과 수업');
  assert.equal((await f.submit(p,{})).portal.sent,1);
  p=await f.preview();
  const results=await f.submit(p,Object.fromEntries(p.review.map(r=>[r.includeKey,{kind:'regular',minutes:r.approval.max}])));
  assert.deepEqual(results.portal,{sent:2,skipped:0,issues:[]});assert.equal(results.previouslySent,1);
  assert.equal((await f.preview()).review.length,0);
});
for(const [kind,minutes,bill] of [['regular',37,60],['absenceMakeup',45,60],['cancelMakeup',60,0],
  ['free',30,0],['cancel',0,60],['absence',0,0],['late',1,null],['lateMakeup',25,0],['special',60,60]]){
  test('marked new row and re-preview: '+kind,async()=>{
    const f=setup();f.cells[10][0][1]+=' 확인필요';
    const p=await f.preview(),key=p.review[0].includeKey;
    assert.equal(p.review[0].approval.max,60);
    const r=await f.submit(p,{[key]:{kind,minutes}});
    assert.equal(r.portal.sent,1);assert.equal(r.review.length,0);assert.equal(f.stored[0].teacherReviewed,true);
    const l=f.stored[0];
    assert.deepEqual([l.kind,l.payMinutes,l.billMinutes,l.sourceMinutes],[kind,minutes,bill,60]);
    const next=await f.preview();
    assert.equal(next.changes[0].kind,'same');assert.ok(next.changes[0].portalSent);
    assert.equal(next.changes[0].approval,undefined);assert.equal(next.review.length,0);
    f.cells[10][0][1]+=' 사유 변경';
    const updated=await f.preview();
    assert.ok(updated.changes[0].approval);assert.equal(updated.changes[0].kind,'changed');
  });
}
test('ambiguous makeup and free require an explicit status, unresolved identity and teacher headers stay blocked',async()=>{
  for(const label of ['프리','보강','병결']){
    const f=setup();f.cells[10][0][1]='가상학생 예시고1 '+label;
    const p=await f.preview();
    assert.equal(p.review[0].approval.kind,'');
    const r=await f.submit(p,{[p.review[0].includeKey]:{kind:'free',minutes:45}});
    assert.equal(r.portal.sent,1);assert.equal(f.stored[0].status,'프리');
  }
  const f=setup();f.cells[10][0].push('개별 영어 연습강사T','없는학생 예시고1 정규');
  assert.ok((await f.preview()).review.every(r=>!r.approval && !r.includeKey));
});
test('only checked keys accept decisions, before any write, with bounded whole minutes and fresh signed source',async()=>{
  const f=setup(),p=await f.preview(),key=p.review[0].includeKey;
  for(const [kind,minutes] of [['regular',-1],['regular',0],['regular',0.5],['free',61],['study',10],['__proto__',1],['absence',1],['cancel',60]]){
    assert.equal((await f.submit(p,{[key]:{kind,minutes}})).code,'BAD_REQUEST');
  }
  const good={kind:'regular',minutes:60};
  assert.equal((await f.submit(p,{}, {include:[key]})).code,'BAD_REQUEST');
  assert.equal((await f.submit(p,{[key]:{...good,studentId:'s1'}})).code,'BAD_REQUEST');
  assert.equal((await f.submit(p,{[key]:good,['X'.repeat(43)]:good})).code,'PLAN_CHANGED');
  assert.equal((await f.submit(p,{[key]:good},{reviewHours:false,decisions:undefined})).code,'PLAN_CHANGED');
  f.cells[10][0][1]+=' 메모 변경';
  assert.equal((await f.submit(p,{[key]:good})).code,'PLAN_CHANGED');
  assert.equal(f.writes.length+f.portal.length+f.changes.length,0);
});
test('existing review override survives failed portal, retries only the saved revision and never overwrites the approved status',async()=>{
  const f=setup();await f.send(await f.call());
  const p=await f.preview();
  f.portalFailure='s1';
  const r=await f.submit(p,{[p.changes[0].key]:{kind:'free',minutes:40}});
  assert.equal(r.portal.issues.length,1);assert.equal(r.edited,1);
  const retry=await f.preview();
  assert.ok(retry.changes[0].portalPending && !retry.changes[0].approval);
  f.portalFailure=null;
  assert.equal((await f.submit(retry,{})).portal.sent,1);
  assert.equal(f.changes.length,1);assert.equal(f.stored[0].payMinutes,40);assert.equal(f.stored[0].kind,'free');
  assert.equal((await f.preview()).changes[0].portalSent,true);
});
test('changed source and existing revision can be deliberately corrected; stale revisions are rejected',async()=>{
  const f=setup();f.cells[11]=f.cells[10];await f.send(await f.call());
  delete f.cells[11];
  let p=await f.preview();const k=p.changes[0].key;
  assert.ok(p.changes[0].approval);
  const send=p=>f.submit(p,{[k]:{kind:'late',minutes:22}},{changes:{[k]:'edit'}});
  f.stored[0].draftRevision++;
  assert.equal((await send(p)).code,'PLAN_CHANGED');assert.equal(f.changes.length,0);
  p=await f.preview();const r=await send(p);
  assert.equal(r.portal.sent,1);assert.equal(r.edited,1);assert.equal(f.stored[0].kind,'late');
  assert.equal((await f.preview()).changes[0].kind,'same');
});
test('approval never bypasses teacher matching, priority conflicts or incompatible attendance',async()=>{
  const f=setup();f.teachers.push({uid:'tt',name:'가상강사'});
  const p=await f.preview(),choice={kind:'regular',minutes:45};
  const r=await f.submit(p,{[p.review[0].includeKey]:choice});
  assert.equal(r.portal.sent,0);assert.match(r.portal.issues[0].reason,/여러 개/);
  const g=setup();
  g.cells[10][1]=['개별 영어 연습강사T','가상학생 예시고1 결석예고 확인필요'];
  g.cells[13]=g.cells[14]=[['개별 수학 가상강사T','연습학생 예시고1 정규']];
  const q=await g.preview();
  const conflict=await g.submit(q,Object.fromEntries(q.review.map(r=>[r.includeKey,choice])));
  assert.equal(conflict.review.length,2);assert.equal(conflict.portal.sent,1);assert.equal(g.stored[0].studentId,'s2');
  const h=setup();h.cells[10][0][0]='1:1 수학 가상강사T';h.cells[10][0].push('연습학생 예시고1 정규');
  const a=await h.preview(),b=await h.submit(a,Object.fromEntries(a.review.map(r=>[r.includeKey,choice])));
  assert.equal(b.portal.sent,0);assert.equal(b.portal.issues.length,2);
});
test('unchecked saved reviews stay pending, successful confirmations disappear even with unchanged slot',async()=>{
  const f=setup();f.cells[10][0].push('연습학생 예시고1 정규');
  await f.send(await f.call());
  const p=await f.preview(),a=p.changes[0].key;
  const r=await f.submit(p,{[a]:{kind:'regular',minutes:60}});
  assert.equal(r.portal.sent,1);assert.equal(r.review.length,1);assert.equal(r.review[0].retained,true);
  assert.equal(f.changes.length,0);assert.equal(f.writes.length,1);
  const next=await f.preview();
  assert.equal(next.changes.filter(r=>r.approval).length,1);
  assert.equal(next.changes.find(r=>r.key===a).portalSent,true);
});
test('recurring one-hour sessions still use existing history and skip unnecessary checks',async()=>{
  const f=setup();
  for(const date of ['2026-11-28','2026-11-21','2026-11-14'])f.stored.push({studentId:'s1',date,id:date,
    start:'10:00',end:'11:00',sourceMinutes:60,teacher:'가상강사',className:'수학-개별-가상강사',status:'출석',kind:'regular'});
  const p=await f.preview();
  assert.equal(p.ready,1);assert.equal(p.review.length,0);
  assert.equal((await f.submit(p,{})).portal.sent,1);
});
