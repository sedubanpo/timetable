'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {saveReady}=require('../snapshot-functions/hours-api');
const {fixture,date,sheet,staff,sourceUrl,student}=require('./hours-setup.cjs');

test('editable preview sends exactly the checked ordinary and explicitly reviewed lessons',async()=>{
  const f=fixture();
  f.cells[10][0].push('연습학생 예시고1 정규','신규학생 예시고1 정규 확인필요');
  f.cells[15]=[['개별 수학 가상강사T','가상학생 예시고1 정규']];
  const p=await f.call({withDetails:'selectable'});
  assert.equal(p.ready,3);
  assert.equal(p.details.length,4);
  const ready=p.details.filter(r=>r.readyKey);
  assert.equal(ready.length,3);
  assert.equal(new Set(ready.map(r=>r.readyKey)).size,3);
  assert(ready.every(r=>!r.includeKey && /^[\w-]{43}$/.test(r.readyKey)));
  assert.equal(p.details.find(r=>!r.readyKey).includeKey,p.review[0].includeKey);
  assert.doesNotMatch(JSON.stringify(p),/studentId|sourceRow|fingerprint|live-/);
  assert.equal(f.writes.length,0);
  const readyKeys=ready.filter(r=>r.name!=='가상학생'||r.start==='15:00').map(r=>r.readyKey);
  const result=await f.send(p,{readyKeys,include:[p.review[0].includeKey]});
  assert.equal(result.saved,3);
  assert.equal(result.excluded,1);
  assert.equal(result.review.length,0);
  assert.equal(result.remaining,0);
  assert.deepEqual(f.stored.map(l=>l.studentId+' '+l.start).sort(),['s1 15:00','s2 10:00','s3 10:00']);
  assert.doesNotMatch(JSON.stringify(f.stored),/readyKey|includeKey/);
  const next=await f.call({withDetails:'selectable'});
  assert.equal(next.duplicate,3);
  assert.equal(next.ready,1);
  assert.equal(next.details[0].name,'가상학생');
  assert.equal(next.details[0].start,'10:00');
});

test('editable proof never falls back to all rows and key types cannot be interchanged',async()=>{
  const f=fixture();
  f.cells[10][0].push('신규학생 예시고1 정규 확인필요');
  const p=await f.call({withDetails:'selectable'});
  const key=p.details.find(r=>r.readyKey).readyKey,review=p.review[0].includeKey;
  const legacy=await f.call({withDetails:true});
  assert.notEqual(p.proof,legacy.proof);
  for(const readyKeys of [null,true,{},[null],['s1'],[key,key],Array(2001).fill(key)]){
    assert.equal((await f.send(p,{readyKeys})).code,'BAD_REQUEST');
  }
  assert.equal((await f.call({readyKeys:[key]})).code,'BAD_REQUEST');
  for(const selection of [{},{include:[review]},{readyKeys:[]},{readyKeys:[review]},
    {readyKeys:[key],include:[key]},{readyKeys:[key,'x'.repeat(43)]}]){
    assert.equal((await f.send(p,selection)).code,'PLAN_CHANGED');
  }
  assert.equal((await f.send(legacy,{readyKeys:[key]})).code,'PLAN_CHANGED');
  assert.equal(f.writes.length,0);
  assert.equal(f.locks.size,0);
  const onlyReview=await f.send(p,{readyKeys:[],include:[review]});
  assert.equal(onlyReview.saved,1);assert.equal(onlyReview.excluded,1);
  assert.equal(onlyReview.remaining,0);assert.equal(f.stored[0].studentId,'s3');
});

test('ordinary selections are scoped and recheck the complete source, including excluded lessons',async()=>{
  const f=fixture();
  f.cells[10][1]=['개별 수학 연습강사T','연습학생 예시고1 정규'];
  const p=await f.call({withDetails:'selectable'});
  const readyKeys=[p.details.find(r=>r.teacher==='가상강사').readyKey];
  const teacher='가상강사';
  const scoped=await f.call({teacher,withDetails:'selectable'});
  assert.equal((await f.send(scoped,{teacher,readyKeys})).code,'PLAN_CHANGED');
  f.who={...staff,uid:'second'};f.actor.uid='second';
  const other=await f.call({withDetails:'selectable'});
  assert.equal((await f.send(other,{readyKeys})).code,'PLAN_CHANGED');
  f.who=staff;f.actor.uid=staff.uid;
  f.cells[10][1][1]+=' 변경 메모';
  assert.equal((await f.send(p,{readyKeys})).code,'PLAN_CHANGED');
  const changed=await f.call({withDetails:'selectable'});
  f.instant+=300001;
  assert.equal((await f.send(changed,{readyKeys})).code,'PLAN_CHANGED');
  assert.equal(f.writes.length,0);
  assert.equal(f.locks.size,0);
});

test('preview details follow the intranet attendance labels, teaching scope and per-student minutes without writes',async()=>{
  const f=fixture();
  f.cells[10][0][1]+=' 10:30~11:00 개인메모';
  f.cells[10][1]=['개별 영어 연습강사T','연습학생 예시고1 당일취소'];
  f.cells[12]=[['개별 수학 가상강사T','신규학생 예시고1 결석예고']];
  f.cells[14]=[[],['개별 사탐 연습강사T','가상학생 예시고1 오늘만 확인필요 설명','미등록학생 예시고1 정규']];
  const base=await f.call(),p=await f.call({withDetails:true});
  assert(!Object.hasOwn(base,'details'));
  assert.equal(base.proof,p.proof);
  assert.equal(p.ready,3);
  assert.equal(p.review.length,2);
  const includeKey=p.review.find(row=>row.name==='가상학생').includeKey;
  assert(includeKey);
  assert.deepEqual(p.details,[
    {teacher:'가상강사',name:'가상학생',start:'10:30',end:'11:00',status:'출석',minutes:30},
    {teacher:'가상강사',name:'신규학생',start:'12:00',end:'13:00',status:'결석예고',minutes:0},
    {teacher:'연습강사',name:'연습학생',start:'10:00',end:'11:00',status:'당일취소',minutes:0},
    {teacher:'연습강사',name:'가상학생',start:'14:00',end:'15:00',status:'출석',minutes:60,includeKey}
  ]);
  const scoped=await f.call({withDetails:true,teacher:'가상강사'});
  assert.deepEqual(scoped.details,p.details.slice(0,2));
  assert.equal((await f.call({withDetails:'true'})).code,'BAD_REQUEST');
  assert.equal((await f.call({details:p.details})).code,'BAD_REQUEST');
  assert.equal((await f.send(p,{withDetails:true})).code,'BAD_REQUEST');
  assert.equal(f.locks.size,0);
  assert.equal(f.writes.length,0);
});

test('detail rows merge continuous lessons and drop duplicates and blocked conflicts',async()=>{
  const f=fixture();
  f.cells[11]=[f.cells[10][0]];
  const p=await f.call({withDetails:true});
  assert.deepEqual(p.details,[{teacher:'가상강사',name:'가상학생',start:'10:00',end:'12:00',status:'출석',minutes:120}]);
  await f.send(p);
  const replay=await f.call({withDetails:true});
  assert.equal(replay.duplicate,1);
  assert.deepEqual(replay.details,[]);
  f.stored[0].end='10:30';
  const changed=await f.call({withDetails:true});
  assert.equal(changed.review.length,1);
  assert.deepEqual(changed.details,[]);
  assert.equal(f.writes.length,1);
});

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
  const next=await f.call({choices});assert.equal(next.ready,0);
  const linked=next.review.find(r=>r.name==='연습학생');
  assert.match(linked.reason,/직접 연결/);
  assert(linked.includeKey);
  assert(!next.review.find(r=>r.name==='가상학생').includeKey);
  assert.equal((await f.send(next)).code,'PLAN_CHANGED');
  assert.equal((await f.send(next,{choices})).code,'PLAN_CHANGED');
  const done=await f.send(next,{choices,include:[linked.includeKey]});assert.equal(done.saved,1);assert.equal(done.review.length,3);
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
  assert.equal(linked.ready,0);
  assert.deepEqual(linked.review[0].sourceNotes,row.sourceNotes);
  assert.equal(f.writes.length,0);
  const saved=await f.send(linked,{choices,include:[linked.review[0].includeKey]});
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

test('a flagged lesson is opt-in per time range, even for the same student; only the signed subset is saved',async()=>{
  const f=fixture(),header='개별 사탐 연습강사T';
  for(const h of [15,16,17,20])f.cells[h]=[[],[header,'가상학생 예시고1 오늘만 확인필요 12/12(토)확정 변경 시간 확인']];
  const p=await f.call();
  assert.equal(p.ready,1);assert.equal(p.review.length,2);assert.equal(f.writes.length,0);
  assert.equal(p.total,3);assert.equal(p.duplicate,0);
  const [first,second]=p.review;
  assert.match(first.lesson,/15:00–18:00/);
  assert.deepEqual(first.sourceNotes,['12/12(토)확정 변경 시간 확인']);
  assert(first.includeKey && second.includeKey && first.includeKey!==second.includeKey);
  assert.doesNotMatch(JSON.stringify(p),/studentId|sourceRow|selectable|fingerprint|live-/);
  const result=await f.send(p,{include:[first.includeKey]});
  assert.equal(result.saved,2);assert.equal(result.review.length,1);assert.equal(result.remaining,0);
  assert.match(result.review[0].lesson,/20:00–21:00/);
  assert.deepEqual(f.stored.map(r=>r.start),['10:00','15:00']);
  assert.equal(f.stored[1].sourceMinutes,180);
  assert.equal(f.stored[1].note,'변경 시간 확인');
  assert.doesNotMatch(JSON.stringify(f.stored),/includeKey|sourceNotes|TIMETABLE_CONFIRMATION|marked/);
  assert.equal((await f.send(p,{include:[first.includeKey]})).code,'PLAN_CHANGED');
  const later=await f.call();
  assert.equal(later.duplicate,2);assert.equal(later.ready,0);assert.equal(later.review.length,1);
  assert.equal((await f.send(later)).code,'PLAN_CHANGED');
  assert.equal(f.writes.length,1);
  assert.equal((await f.send(later,{include:[later.review[0].includeKey]})).saved,1);
  assert.equal((await f.call()).duplicate,3);
});

test('approval cannot bypass a conflicting class, deletion, first date, unmapped student or attendance error',async()=>{
  for(const issue of ['overlap','existing','deleted','first','unknown','attendance','merged','header','makeup']){
    const f=fixture();
    const first=f.cells[10][0];
    first[1]+=' 확인필요 메모';
    const p=await f.call(),key=p.review[0].includeKey;
    assert(key);
    if(issue==='overlap')f.cells[10][1]=['개별 영어 연습강사T','가상학생 예시고1 정규'];
    if(issue==='existing'||issue==='deleted')f.stored.push({studentId:'s1',date,start:'10:30',end:'11:00',teacher:'검증강사',className:'국어-개별-검증강사',kind:'regular',deletedAt:issue==='deleted'?date:''});
    if(issue==='first')f.students[0].firstAttendanceDate='2026-12-13';
    if(issue==='unknown')f.students.shift();
    if(issue==='attendance')first[1]+=' 결석';
    if(issue==='merged')f.cells[11]=[[first[0],'가상학생 예시고1 정규 취소']];
    if(issue==='header')first.push('개별 국어 연습강사T');
    if(issue==='makeup')first[1]+=' 보강';
    f.cells[14]=[[first[0],'연습학생 예시고1 정규']];
    const after=await f.call();
    assert.equal(after.ready,1,issue);assert(after.review.length,issue);
    assert(after.review.every(row=>!row.includeKey),issue);
    assert.equal((await f.send(after,{include:[key]})).code,'PLAN_CHANGED',issue);
    assert.equal(f.writes.length,0,issue);
  }
});

test('bad selections, a different operator, and changed original notes invalidate the complete batch',async()=>{
  const f=fixture();
  f.cells[10][0].push('연습학생 예시고1 정규 확인필요 12/12(토)확정 기존 메모');
  const p=await f.call(),key=p.review[0].includeKey;
  for(const include of [true,null,{},[null],['s2'],[key,key],Array(2001).fill(key)]){
    assert.equal((await f.send(p,{include})).code,'BAD_REQUEST');
  }
  assert.equal((await f.call({include:[key]})).code,'BAD_REQUEST');
  assert.equal((await f.send(p,{include:[key,'x'.repeat(43)]})).code,'PLAN_CHANGED');
  f.who={...staff,uid:'second'};f.actor.uid='second';
  const other=await f.call();
  assert.notEqual(other.review[0].includeKey,key);
  assert.equal((await f.send(other,{include:[key]})).code,'PLAN_CHANGED');
  f.who=staff;f.actor.uid=staff.uid;
  f.cells[10][0][2]=f.cells[10][0][2].replace('12/12(토)확정','12/11(금)확정');
  const updated=await f.call();
  assert.notEqual(updated.review[0].includeKey,key);
  assert.equal((await f.send(p,{include:[key]})).code,'PLAN_CHANGED');
  assert.equal((await f.send(updated,{include:[key]})).code,'PLAN_CHANGED');
  f.instant+=300001;
  assert.equal((await f.send(updated,{include:[updated.review[0].includeKey]})).code,'PLAN_CHANGED');
  const fresh=await f.call();
  assert.equal((await f.send(fresh,{include:[updated.review[0].includeKey]})).code,'PLAN_CHANGED');
  assert.equal(f.writes.length,0);assert.equal(f.locks.size,0);
});

test('a duplicate unmarked cell cannot silently include a marked copy, whichever cell comes first',async()=>{
  for(const col of [0,1]){
    const f=fixture();
    f.cells[10][1]=[...f.cells[10][0]];
    f.cells[10][col][1]+=' 확인필요';
    const p=await f.call();
    assert.equal(p.ready,0);assert.equal(p.duplicate,1);
    assert.equal(p.review.length,1);assert(p.review[0].includeKey);
    assert.equal((await f.send(p,{include:[]})).code,'PLAN_CHANGED');
    assert.equal(f.writes.length,0);
  }
});

test('linking one student can never implicitly include their other lessons',async()=>{
  const f=fixture(),header='개별 수학 가상강사T';
  for(const h of [10,14])f.cells[h]=[[header,'가상학생 다른중2 정규 확인필요 연결 대기']];
  const before=await f.call(),row=before.review[0];
  assert(row.options && !row.includeKey);
  const choices={[row.key]:row.options[0].key};
  const after=await f.call({choices});
  assert.equal(after.ready,0);assert.equal(after.review.length,2);
  assert(after.review.every(r=>r.includeKey && r.sourceNotes[0]==='연결 대기'));
  const include=[after.review[1].includeKey];
  assert.equal((await f.send(after,{include})).code,'PLAN_CHANGED');
  const r=await f.send(after,{choices,include});
  assert.equal(r.saved,1);assert.equal(r.review.length,1);
  assert.equal(f.stored[0].start,'14:00');
});
