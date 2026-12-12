'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {saveReady}=require('../snapshot-functions/hours-api');
const {fixture,date,sheet,staff,sourceUrl,student}=require('./hours-setup.cjs');

test('fresh scoped source → preview, explicit commit, repeat is a no-op and no tuition/dispatch operation',async()=>{
  const f=fixture();
  f.cells[11]=[['개별 수학 가상강사T','가상학생 예시고1 정규'],['개별 영어 연습강사T','연습학생 예시고1 당일취소']];
  f.cells[12]=[['자기주도학습','가상학생 예시고1 자습'],['개별 영어 연습강사T','연습학생 예시고1 휴강']];
  const p=await f.call();
  assert.equal(p.ready,2);assert.equal(p.review.length,0);assert.equal(p.duplicate,0);assert.equal(p.total,2);
  assert.equal(f.locks.size,0);assert.equal(f.writes.length,0);assert(!JSON.stringify(p).includes('가상학생'));
  const r=await f.send(p);
  assert.equal(r.saved,2);assert.equal(f.writes.length,1);assert.equal(f.locks.size,0);
  assert.equal(f.stored.find(l=>l.studentId==='s1').sourceMinutes,120);
  assert.equal(f.stored.find(l=>l.studentId==='s2').payMinutes,0);
  assert(f.stored.every(l=>!l.reviewed && !l.rate && !l.draftRevision && l.date===date && l.id.startsWith('live-')));
  assert.equal((await f.send(p)).code,'PLAN_CHANGED');
  const replay=await f.call();
  assert.equal(replay.ready,0);assert.equal(replay.duplicate,2);assert.equal(f.writes.length,1);
  assert.equal(f.requests.filter(u=>u===sourceUrl).length,4);
});
test('teacher projection, clock boundaries, half-hours and explicit source date',async()=>{
  const f=fixture();
  f.cells[10][0][1]+=' 10:30~11:00';
  f.cells[10][1]=['개별 영어 연습강사T','연습학생 예시고1 정규'];
  f.cells[23]=[['개별 수학 가상강사T','신규학생 예시고1 보충']];
  const teacher='가상강사';
  const p=await f.call({teacher});assert.equal(p.ready,2);
  assert.equal((await f.send(p,{teacher})).saved,2);
  assert.equal(f.stored.find(l=>l.studentId==='s1').sourceMinutes,30);
  assert.equal(f.stored.find(l=>l.studentId==='s3').end,'24:00');
  assert.equal(f.stored.find(l=>l.studentId==='s3').billMinutes,0);
  assert(!f.stored.some(l=>l.studentId==='s2'));
});
test('duplicate names, wrong school, unknown students, and marks are held; selection never accepts a client student ID',async()=>{
  const f=fixture();
  f.students.push(student('가상학생','s4'));
  f.cells[10][0].push('연습학생 학교중3 정규','없는학생 예시고1 정규','신규학생 예시고1 정규 확인필요');
  const p=await f.call(); assert.equal(p.ready,0);assert.equal(p.review.length,4);
  const a=p.review.find(r=>r.name==='가상학생'),b=p.review.find(r=>r.name==='연습학생');
  assert(!a.options);assert.equal(b.options.length,1);assert(!JSON.stringify(p).includes('"s2"'));
  assert.equal((await f.call({choices:{[b.key]:'s2'}})).code,'BAD_REQUEST');
  const choices={[b.key]:b.options[0].key};
  const next=await f.call({choices});assert.equal(next.ready,1);
  assert.equal((await f.send(next)).code,'PLAN_CHANGED');
  const done=await f.send(next,{choices});assert.equal(done.saved,1);assert.equal(done.review.length,3);
  assert.equal(f.stored[0].studentId,'s2');
});
test('old file IDs, deleted rows, time changes, and overlaps are never overwritten',async()=>{
  const f=fixture();
  const p=await f.call();await f.send(p);
  const prior=f.stored[0];prior.id='legacy';prior.source='old.xlsx';
  assert.equal((await f.call()).duplicate,1);
  prior.deletedAt='2026-12-12';assert.match((await f.call()).review[0].reason,/삭제/);
  delete prior.deletedAt;prior.end='10:30';
  f.cells[10][0].push('신규학생 예시고1 정규');
  const mixed=await f.call();assert.equal(mixed.ready,1);assert.equal(mixed.review.length,1);
  assert.equal((await f.send(mixed)).saved,1);
  assert.equal(prior.end,'10:30');assert.equal(f.writes[1][0].studentId,'s3');
  const g=fixture();g.cells[10][1]=['개별 영어 연습강사T','가상학생 예시고1 정규'];
  assert.equal((await g.call()).review.length,2);
  g.cells[10][1]=g.cells[10][0];const dup=await g.call();
  assert.equal(dup.ready,1);assert.equal(dup.duplicate,1);
});
test('a different date, scope, account, worksheet, stale source, stale target, or concurrent send fails closed',async()=>{
  for(const change of ['teacher','uid','sheet','changed','target','stale','locked','timeout','token']){
    const f=fixture();const p=await f.call();let extra={};
    if(change==='teacher')extra.teacher='가상강사';
    if(change==='uid'){f.who={...staff,uid:'other'};f.actor.uid='other';}
    if(change==='sheet'){extra.sheet='12/12(토)';f.sheets.push(extra.sheet);}
    if(change==='changed')f.cells[10][0][1]+=' 메모';
    if(change==='target')f.stored.push({studentId:'s1',date,teacher:'가상강사',className:'수학-개별-가상강사',start:'10:30',end:'11:30'});
    if(change==='stale')f.instant+=300001;
    if(change==='locked')f.locks.set('hours-'+date,{until:Date.now()+1000});
    if(change==='timeout')f.broken=true;
    if(change==='token')extra.proof='-'.repeat(43);
    const r=await f.send(p,extra);
    assert.equal(r.code,change==='locked'?'IN_PROGRESS':change==='timeout'?'SOURCE_UNAVAILABLE':'PLAN_CHANGED',change);
    assert.equal(f.writes.length,0);
  }
});
test('invalid roles, origin, token, scope and payloads cannot reach a write',async()=>{
  const f=fixture();
  for(const role of ['TEACHER','DESK','LOOKUP']){
    f.who={...staff,role};assert.equal((await f.call()).status,403);
  }
  f.who=staff;
  assert.equal((await f.call({},{headers:{origin:'https://elsewhere.invalid'}})).status,403);
  assert.equal((await f.call({},{headers:{authorization:''}})).status,401);
  assert.equal((await f.call({lookupToken:'test'})).status,400);
  assert.equal((await f.call({lessons:[{}]})).status,400);
  assert.equal((await f.call({action:'send'})).status,400);
  assert.equal((await f.call({},{method:'OPTIONS'})).status,204);
  assert.equal(f.requests.length,0);
  f.actor.scope.sendHours=false;assert.equal((await f.call()).code,'INTRANET_DENIED');
  assert.equal(f.requests.length,1);f.actor.scope.sendHours=true;
  assert.equal((await f.call({sheet:'12/12(토)_원본'})).code,'ORIGINAL_HIDDEN');
  assert.equal(f.writes.length,0);
});
test('uncertain replies are never blindly retried or counted as success; next read reconciles',async()=>{
  const f=fixture();f.lost=true;
  const r=await f.send(await f.call());
  assert.equal(r.saved,0);assert.equal(r.uncertain,1);assert.equal(r.stop,'RESULT_UNKNOWN');
  assert.equal(f.writes.length,1);assert.equal((await f.call()).duplicate,1);
  assert.equal(f.locks.size,0);
});
test('rejected rows isolated, partial commits and remaining counts are explicit',async()=>{
  const plan={total:122,duplicate:0,review:[],ready:Array.from({length:122},(_,id)=>({item:{name:'가상'},lesson:{id}}))};
  const writes=[];
  const r=await saveReady({save:async batch=>{
    if(batch.some(l=>l.id===61))throw Object.assign(Error(),{code:'ROW_CONFLICT'});
    if(batch.some(l=>l.id===121))throw Error('interrupt');
    writes.push(...batch);
  }},plan,()=>180000);
  assert.equal(r.saved,119);assert.equal(r.uncertain,2);assert.equal(r.review.length,1);
  assert.equal(r.remaining,0);assert.equal(new Set(writes.map(l=>l.id)).size,119);
});


test('ambiguous attendance and marked segments cannot silently turn into attended lessons',async()=>{
  const f=fixture();
  f.cells[10][0].push('연습학생 예시고1 결석','신규학생 예시고1 프리');
  f.cells[11]=[[],['개별 수학 가상강사T','가상학생 예시고1 정규 확인필요 메모']];
  const p=await f.call();
  assert.equal(p.ready,1);assert.equal(p.review.length,3);
  assert.match(p.review.find(r=>r.name==='가상학생').reason,/확인 표시/);
  assert.equal((await f.send(p)).saved,1);
  assert.equal(f.stored[0].end,'11:00');
});

test('review includes only its own original memos, deduplicated in hour order before normalization',async()=>{
  const f=fixture();
  const note='12/12(토)확정 시간 변경\n학생 확인 대기';
  const marked='가상학생 예시고1 오늘만 확인필요 ';
  const header='개별 수학 가상강사T';
  f.cells[10]=[[header,marked+note,'연습학생 예시고1 정규 정상학생의 메모']];
  f.cells[11]=[[header,marked+note]];
  f.cells[12]=[[header,marked+'변경 내용 재확인']];
  f.cells[16]=[[header,marked.trim()]];
  f.cells[18]=[[header,'가상학생 예시고1 정규 별개 수업의 메모']];
  const result=await f.call();
  assert.equal(result.ready,2);
  assert.equal(result.review.length,2);
  const [morning,afternoon]=result.review;
  assert.match(morning.lesson,/10:00–13:00/);
  assert.match(morning.reason,/확인 표시/);
  assert.deepEqual(morning.sourceNotes,[note,'변경 내용 재확인']);
  assert(!Object.hasOwn(afternoon,'sourceNotes'));
  assert.doesNotMatch(JSON.stringify(result),/정상학생의 메모|별개 수업의 메모/);
  assert.equal(f.writes.length,0);
});

test('merged import rows and student matching retain each source memo without exposing it as a lesson field',async()=>{
  const f=fixture(),header='개별 수학 가상강사T';
  f.cells[10]=[[header,'가상학생 다른고1 정규 12/12(토)확정 첫 메모']];
  f.cells[11]=[[],[header,'가상학생 다른고1 정규 두 번째 메모']];
  const p=await f.call();
  assert.equal(p.review.length,1);
  const row=p.review[0];
  assert.deepEqual(row.sourceNotes,['12/12(토)확정 첫 메모','두 번째 메모']);
  assert.match(row.lesson,/10:00–12:00/);
  const choices={[row.key]:row.options[0].key};
  const linked=await f.call({choices});
  assert.equal(linked.ready,1);
  assert.doesNotMatch(JSON.stringify(linked),/메모/);
  assert.equal(f.writes.length,0);
  const saved=await f.send(linked,{choices});
  assert.equal(saved.saved,1);
  assert.equal(f.stored[0].note,'첫 메모 / 두 번째 메모');
  assert(!Object.hasOwn(f.stored[0],'sourceNotes'));
  assert(!Object.hasOwn(f.stored[0],'mergedSourceRows'));
});

test('a conflicting lesson shows the timetable memo, never private notes from the stored record',async()=>{
  const f=fixture();
  f.cells[10][0][1]+=' 시간표 원문';
  await f.send(await f.call());
  f.stored[0].note='인트라넷 전용 메모';
  const preview=await f.call();
  assert.equal(preview.review.length,1);
  assert.match(preview.review[0].reason,/기존 수업/);
  assert.deepEqual(preview.review[0].sourceNotes,['시간표 원문']);
  assert.doesNotMatch(JSON.stringify(preview),/인트라넷 전용/);
  assert.equal(f.writes.length,1);
});
