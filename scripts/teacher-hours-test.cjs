'use strict';
// All scenarios use synthetic identities and in-memory data. No production transport.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs');
const {fixture,demo,teacher,other,desk,students,student,secret,snapshot,assigned,seedSnapshot,row,initialDay}=require('./teacher-hours-fixture.cjs');
const api=require('../snapshot-functions/teacher-hours-api.js');
const {TEACHERS,INBOX,commands,receiptKey}=require('../snapshot-functions/teacher-hours');
const {kinds,today,hash,validateRows,totals,makePlan,studentOptions}=require('../snapshot-functions/teacher-hours-domain');
const {attendanceLabels}=require('../snapshot-functions/hours-import.cjs');
const core=require('../snapshot-functions/core');
const past='2027-01-01',current=initialDay,key=receiptKey(teacher.uid,past);
const send=(action='hoursSubmit',rows=[row(0)],date=past,revision=0)=>({action,rows,date,revision,operationId:randomUUID()});
const act=(f,b,u=teacher)=>f.call(u,b);
const deskAct=(f,b)=>act(f,b,desk);
const day=(f,date=past,u=teacher)=>act(f,{action:'hoursDay',date},u);
const compare=(f,revision=1,k=key)=>deskAct(f,{action:'hoursPreview',key:k,revision});
const approval=(plan,revision=1,k=key)=>({action:'hoursApply',key:k,revision,proof:plan.proof,expires:plan.expires,operationId:randomUUID()});
const reject=(p,code)=>assert.rejects(p,{code});
const submit=(f,rows,date)=>act(f,send('hoursSubmit',rows,date));
const member={uid:teacher.uid,name:teacher.name};
const noteRow=(i,n)=>({...row(i),note:n});
const syntheticOriginal=(s=students[0],kind='absence',date='2026-12-28')=>({
  studentId:s.id,id:'origin-'+s.id,date,start:'09:00',end:'11:00',teacher:teacher.name,className:'수학-개별-'+teacher.name,kind
});
test('date, duration and labels use KST, include 24:00, all seven statuses and union simultaneous teaching',()=>{
  assert.equal(today(Date.parse('2026-12-31T14:59:59Z')),'2026-12-31');
  assert.equal(today(Date.parse('2026-12-31T15:00:00Z')),'2027-01-01');
  assert.deepEqual(kinds.map(k=>attendanceLabels[k]),['출석','결석예고','당일취소','결석보강','당취보충','특강','무료보충']);
  const rows=kinds.map((kind,i)=>row(i,kind,'22:30','24:00',kind.endsWith('Makeup')?'2026-12-28':''));
  const result=totals(validateRows(rows,past,true,studentOptions(students,teacher.uid,secret)));
  assert.equal(result.count,7);
  for(const k of kinds)assert.deepEqual(result.byKind[k],{count:1,minutes:90});
  assert.equal(result.teachingMinutes,90);
  assert.equal(result.studentMinutes,450);
  assert.equal(totals([row(0),row(1,'free','15:30','18:00'),row(2,'absence','18:00','21:00')]).teachingMinutes,240);
});
test('server denies unassigned authority, forged fields, foreign IDs, lookup and stale account state',async()=>{
  const f=fixture();
  for(const u of [null,{...teacher,role:'LOOKUP'},{...teacher,disabled:true},{...teacher,uid:''}]){
    await reject(f.handle(u,{action:'hoursProfile'}),'FORBIDDEN');
  }
  for(const action of ['hoursReview','hoursInbox','hoursPreview','hoursApply','hoursReturn'])await reject(act(f,{action}),'FORBIDDEN');
  for(const action of ['hoursSave','hoursDay','hoursImport','hoursMatch','hoursSubmit','hoursDue','hoursOverview'])await reject(deskAct(f,{action}),'FORBIDDEN');
  await reject(act(f,{action:'hoursDay',date:past,uid:other.uid}),'INVALID_DATA');
  await reject(act(f,{action:'hoursImport',date:past,teacher:other.name}),'INVALID_DATA');
  await reject(act(f,{action:'hoursApplyOther'}),'INVALID_ACTION');
  for(const k of ['billMinutes','payMinutes','studentId','uid','teacher','makeupOriginalId','reviewed','raw']){
    await reject(submit(f,[{...row(0),[k]:'invalid'}]),'INVALID_DATA');
  }
  assert.equal(f.calls.length,0);
  f.db.data.get('users/'+teacher.uid).employmentStatus='퇴사';
  await reject(submit(f),'TEACHER_CHANGED');
});
test('registration is exact, active and campus-scoped. Only signed choices and school grade are returned',async()=>{
  const f=fixture(),m=name=>act(f,{action:'hoursMatch',name});
  const sample=f.db.data.get('students/demo-1');
  sample.phone='01000000000';sample.note='private';
  for(const [i,patch] of [{isDeleted:true},{status:'LEFT'},{campusId:'elsewhere'},{isAlias:true},{graduation:{hidden:true}},{canonicalStudentId:'another'},{disabled:true}].entries()){
    const alias={...sample,id:'duplicate'+i,...patch};
    f.db.data.set('students/'+alias.id,alias);
  }
  const response=await m('강하늘');
  assert.equal(response.options.length,1);
  const one=response.options[0];
  assert.deepEqual(Object.keys(one).sort(),['name','schoolGrade','token']);
  assert.equal(one.schoolGrade,'가온고1');
  assert.equal(one.token,row(0).token);
  assert(!JSON.stringify(response).includes('private'));
  assert(!JSON.stringify(response).includes(sample.id));
  assert.deepEqual((await m('강하')).options,[]);
  await reject(m('강'),'INVALID_DATA');
  await reject(m('010-0000-0000'),'INVALID_DATA');
  f.db.data.set('students/transition',{id:'transition',studentName:'류다연B',status:'RETURNED',schoolName:'한별중학교',grade:'중1'});
  assert.equal((await m('류다연b')).options[0].schoolGrade,'한별중1');
  const options=(await m('서이든')).options;
  assert.deepEqual(options.map(o=>o.schoolGrade).sort(),['누리고2','초록중1']);
  assert(options.every(o=>o.token&&o.token.length===64));
  assert.notEqual(options[0].token,options[1].token);
  await reject(act(f,send(),other),'MATCH_CHANGED');
  await reject(submit(f,[{...row(0),schoolGrade:'가온고3'}]),'MATCH_CHANGED');
  await reject(submit(f,[{...row(0),token:row(1).token}]),'MATCH_CHANGED');
  f.db.data.set('students/indistinguishable',{...sample,id:'indistinguishable'});
  assert((await m('강하늘')).options.every(o=>!o.token));
  await reject(submit(f),'MATCH_CHANGED');
});
test('invalid date, missing original, excessive rows, overlaps and wrong enrollment are rejected before submission',async()=>{
  const f=fixture();
  for(const date of ['2027-01-03','2026-02-29','2027-02-31','2026-12','today']){
    await reject(day(f,date),'INVALID_DATE');
    await reject(act(f,send('hoursSave',[row(0)],date)),'INVALID_DATE');
    await reject(act(f,{action:'hoursImport',date}),'INVALID_DATE');
  }
  await reject(act(f,{action:'hoursOverview',month:'2027-02'}),'INVALID_DATE');
  await reject(submit(f,[]),'INVALID_DATA');
  await reject(submit(f,Array(101).fill(row(0))),'INVALID_DATA');
  await reject(submit(f,[row(0),row(0,'free','15:59','17:00')]),'OVERLAP');
  for(const [start,end] of [['07:59','10:00'],['10:30','09:00'],['24:00','24:00'],['13:60','14:00'],['23:59','24:01']]){
    await reject(submit(f,[row(0,'regular',start,end)]),'INVALID_TIME');
  }
  for(const kind of ['absenceMakeup','cancelMakeup'])await reject(submit(f,[row(0,kind)]),'NEED_ORIGINAL');
  await reject(submit(f,[row(0,'cancelMakeup','08:00','12:00','2027-01-02')]),'INVALID_DATE');
  for(const change of [{kind:'late'},{type:'<img>'},{subject:'식사'},{note:'a'.repeat(501)},{sourceStatus:'other'},{originalDate:'2026-12-29'}]){
    await reject(submit(f,[{...row(0),...change}]),'INVALID_DATA');
  }
  f.db.data.get('students/demo-1').firstAttendanceDate=current;
  await reject(submit(f),'BEFORE_ENROLLMENT');
  assert.equal((await submit(f,[row(0),row(0,'free','16:00','17:30')],current)).state,'submitted');
  assert.equal(f.saves.length,0);
});
test('historical snapshot projects unique ownership, handles archived tabs and keeps internal notes private',async()=>{
  const f=fixture();
  const archive='2026-12-20';
  const snap=snapshot(archive,assigned,'12/20(일)_직보');
  snap.data.grid[10][0][1]+=' 12/20(일) 내부연락 01099999999';
  seedSnapshot(f.db,snap);
  seedSnapshot(f.db,snapshot(archive,assigned,'12/20(일)_참고용'));
  seedSnapshot(f.db,snapshot(archive,assigned,'12/20(일) 지난주'));
  const before=JSON.stringify([...f.db.data]);
  const data=await act(f,{action:'hoursImport',date:archive});
  assert.equal(data.available,true);assert.equal(data.sheet,snap.sheet);
  assert.equal(data.rows.length,4);
  assert(!/내부연락|01099999999|유푸름|식사|장하람/.test(JSON.stringify(data)));
  assert(data.rows.every(r=>r.token&&r.note===''&&!r.kind));
  assert.deepEqual((await act(f,{action:'hoursImport',date:archive},other)).rows.map(r=>r.name),['유푸름']);
  assert.equal(JSON.stringify([...f.db.data]),before);
  const mixed=snapshot(past,assigned);
  mixed.owners[10][0]=mixed.owners[11][0]=[teacher.name,other.name];
  mixed.owners[13][1]=mixed.owners[14][1]=[other.name];
  seedSnapshot(f.db,mixed);
  assert.deepEqual((await act(f,{action:'hoursImport',date:past})).rows.map(r=>r.name),['문가람']);
  assert.deepEqual((await act(f,{action:'hoursImport',date:past},other)).rows.map(r=>r.name),['유푸름']);
});
test('missing, duplicate, invalid and changed snapshots are isolated by date and skipped explicitly',async()=>{
  const f=fixture();
  assert.deepEqual(await act(f,{action:'hoursImport',date:past}),{rows:[],available:false});
  seedSnapshot(f.db,snapshot(past,assigned));
  seedSnapshot(f.db,snapshot(past,assigned,'1/1(금)_직보'));
  await reject(act(f,{action:'hoursImport',date:past}),'SNAPSHOT_AMBIGUOUS');
  const broken=snapshot('2026-12-30',assigned);
  delete broken.owners[10];seedSnapshot(f.db,broken);
  await reject(act(f,{action:'hoursImport',date:broken.date}),'SNAPSHOT_INVALID');
  const good=snapshot('2026-12-31',assigned);
  seedSnapshot(f.db,good);
  const report=await f.source.assignments(teacher.name,broken.date,current);
  assert.deepEqual(report.skipped,[broken.date,past]);
  assert.deepEqual(report.days,[{date:good.date,assigned:4}]);
  seedSnapshot(f.db,snapshot(good.date,[] ,good.sheet,good.capturedAt+1000));
  assert.deepEqual((await f.source.assignments(teacher.name,good.date,good.date)).days,[]);
  f.db.data.get('users/'+other.uid).name=teacher.name+'T';
  await reject(act(f,{action:'hoursImport',date:good.date}),'TEACHER_CHANGED');
});

test('Jan 2 rollout keeps historical input available and begins reminders on Jan 3 regardless of schedule submission',async()=>{
  const f=fixture();
  for(const d of ['2026-12-29','2026-12-31',past,current])seedSnapshot(f.db,snapshot(d,assigned));
  seedSnapshot(f.db,snapshot('2026-12-27',assigned.filter(b=>b[3]===other.name)));
  const draft=send('hoursSave',[row(0)]);
  await act(f,draft);
  await act(f,send('hoursSave',[row(0)],'2026-12-28'));
  await act(f,{action:'submit',date:past,revision:0,operationId:randomUUID(),data:{
    rows:[{id:1,name:'강하늘',start:600,end:720,schoolGrade:'가온고1',type:'개별',note:'개인 일정'}],subjects:{10:'수학'}}});
  const due=await act(f,{action:'hoursDue'});
  assert.deepEqual(due.dates,[]);
  assert.equal(due.before,'');
  assert.equal((await act(f,{action:'hoursImport',date:'2026-12-29'})).rows.length,4);
  assert.equal((await act(f,{action:'hoursOverview',month:'2026-12'})).days.length,3);
  await reject(act(f,{action:'hoursDue',before:'2027-01-03'}),'INVALID_DATE');
  await act(f,send('hoursSubmit',[row(0)],past,1));
  assert.equal((await act(f,{action:'hoursDue'})).dates.length,0);
  const home=await act(f,{action:'hoursOverview',month:'2027-01'});
  assert.equal(home.stats.count,1);
  assert.equal(home.days[0].date,current);assert.equal(home.days[0].state,'empty');
  assert.equal(home.days[0].assigned,4);
  await deskAct(f,{action:'hoursReturn',key,revision:2,operationId:randomUUID(),reason:'다시 확인'});
  const returned=await act(f,{action:'hoursDue'});
  assert.deepEqual(returned.dates,[]);
  assert.deepEqual(returned.revisions,[]);
  assert.equal((await act(f,{action:'hoursOverview',month:'2027-01'})).stats.count,0);
  f.setTime(Date.parse('2027-01-02T15:00:00Z'));
  assert.deepEqual((await act(f,{action:'hoursDue'})).dates.map(d=>d.date),[current]);
});
test('snapshot imports only own matching private attendance, never guesses late, carries flags across saves',async()=>{
  const f=demo(),date='2027-01-17';
  const privateRef='liveTimetableAttendanceTeachers/'+teacher.uid+'/days/'+date+'/lessons/';
  f.db.data.set(privateRef+'late',{lesson:{name:'강하늘',schoolGrade:'가온고1',subject:'수학',type:'개별',start:'10:00',end:'12:00'},
    status:'지각',note:'시작 시각 확인'});
  f.db.data.set(privateRef.replace(teacher.uid,other.uid)+'ignore',{lesson:{name:'문가람',schoolGrade:'가온고2',subject:'수학',type:'1:1',start:'16:00',end:'18:00'},
    status:'당일취소',note:'공유 금지'});
  const {rows}=await act(f,{action:'hoursImport',date});
  assert.equal(rows[0].kind,'');assert.equal(rows[0].check,true);assert.equal(rows[0].sourceStatus,'지각');
  assert.equal(rows[1].kind,'regular');assert.equal(rows[1].note,'단원 평가 완료');
  assert.equal(rows[2].sourceStatus,'결석예고');
  assert(!JSON.stringify(rows).includes('공유 금지'));
  const clean=rows.map(({fromAttendance,options,...r})=>r);
  const draft=await act(f,send('hoursSave',clean,date));
  assert.equal(draft.state,'draft');
  const reloaded=(await day(f,date)).rows;
  assert.equal(reloaded[2].sourceStatus,'결석예고');
  assert.equal(reloaded[0].check,true);
  await reject(act(f,send('hoursSubmit',reloaded,date,1)),'UNFINISHED_INPUT');
});
test('draft is private, immutable submitted and returned versions stay separate from later private edits',async()=>{
  const f=fixture();
  const draft=send('hoursSave',[noteRow(0,'첫 기록')]);
  const first=await act(f,draft);
  assert.deepEqual(await act(f,draft),first);
  await reject(act(f,{...draft,rows:[row(1)]}),'INVALID_OPERATION');
  await reject(act(f,send('hoursSave')),'CONFLICT');
  assert.deepEqual((await day(f,past,other)).rows,[]);
  assert.deepEqual((await deskAct(f,{action:'hoursInbox',pending:true})).items,[]);
  const request=send('hoursSubmit',[noteRow(0,'확인할 내용')],past,1);
  const [one,two]=await Promise.all([act(f,request),act(f,request)]);
  assert.deepEqual(one,two);assert.equal(one.number,1);
  assert.equal(f.saves.length,0);
  await reject(act(f,send('hoursSave',[row(1)],past,2)),'LOCKED');
  const inbox=(await deskAct(f,{action:'hoursInbox',pending:true})).items;
  assert.equal(inbox[0].key,key);assert(!('uid' in inbox[0]));
  const read=async()=>deskAct(f,{action:'hoursReview',key});
  const item=await read();
  assert(!('token' in item.rows[0]));
  const issue={action:'hoursReturn',key,revision:2,operationId:randomUUID(),reason:'오후 수업 시간 확인'};
  await reject(deskAct(f,{...issue,reason:'  '}),'NEED_REASON');
  const sentBack=await deskAct(f,issue);assert.equal(sentBack.state,'returned');
  assert.deepEqual(await deskAct(f,issue),sentBack);
  await act(f,send('hoursSave',[noteRow(0,'비공개 초안')],past,3));
  assert.equal((await day(f)).feedback,issue.reason);assert.equal((await read()).rows[0].note,'확인할 내용');
  assert.equal((await deskAct(f,{action:'hoursInbox',pending:true})).items.length,0);
  const resub=await act(f,send('hoursSubmit',[noteRow(0,'완료')],past,4));
  assert.equal(resub.number,2);assert.equal(resub.feedback,'');
  assert.equal((await read()).rows[0].note,'완료');
  assert.equal(f.db.data.get(TEACHERS+'/'+teacher.uid+'/days/'+past+'/versions/'+request.operationId).rows[0].note,'확인할 내용');
  await reject(deskAct(f,issue),'CONFLICT');
  assert.equal(f.saves.length,0);
});
test('limited reviewers can read and return, only managers with intranet permission compare and apply',async()=>{
  const f=fixture();await submit(f);
  const staff={...desk,full:false,role:'DESK'};
  assert.equal((await act(f,{action:'hoursReview',key},staff)).number,1);
  assert.equal((await act(f,{action:'hoursProfile'},staff)).canApply,false);
  await reject(act(f,{action:'hoursPreview',key,revision:1},staff),'FORBIDDEN');
  await reject(act(f,{action:'hoursPreview',key,revision:1},{...desk,uid:teacher.uid}),'FORBIDDEN');
  await reject(act(f,{action:'hoursPreview',key,revision:1},{...desk,uid:'wrong'}),'INTRANET_DENIED');
  const plan=await compare(f);
  await reject(act(f,approval(plan),staff),'FORBIDDEN');
  await reject(act(f,approval(plan),teacher),'FORBIDDEN');
  await reject(deskAct(f,{...approval(plan),proof:'stale'}),'PLAN_CHANGED');
  f.setTime(plan.expires);
  await reject(deskAct(f,approval(plan)),'PLAN_CHANGED');
  assert.equal(f.saves.length,0);
});
test('comparison observes existing and held rows without writes and forbids partial apply',async()=>{
  const f=fixture(),rows=[row(0),row(1),row(2)];
  const existing=makePlan({teacher:teacher.name,uid:teacher.uid,date:past,rows},students,[member],[],secret).ready;
  f.stored.push(existing[0],{...existing[1],note:'기존 비고 유지'});
  await submit(f,rows);
  const p=await compare(f);
  assert.deepEqual(p.items.map(i=>i.state),['same','hold','new']);
  assert.equal(p.held,1);assert.equal(p.same,1);assert.equal(p.ready,1);
  await reject(deskAct(f,approval(p)),'ROW_CONFLICT');
  assert.equal(f.saves.length,0);
  assert.equal(f.stored[1].note,'기존 비고 유지');
  f.stored.pop();
  const refreshed=await compare(f);
  await reject(deskAct(f,approval(p)),'PLAN_CHANGED');
  const done=await deskAct(f,approval(refreshed));
  assert.deepEqual(done.accepted,{saved:2,same:1});
  assert.equal(f.saves[0].length,2);assert.equal(f.stored.length,3);
  assert(f.saves[0].every(l=>l.teacher===teacher.name&&l.id.startsWith('live-')));
});
test('makeup dates, IDs, policy and student notes reach an atomic save only after comparison',async()=>{
  const f=fixture(),date=past;
  const originals=[syntheticOriginal(students[3]),syntheticOriginal(students[4],'cancel')];
  f.stored.push(...originals);
  const rows=kinds.map((k,i)=>({...row(i,k,'14:15','15:45',k.endsWith('Makeup')?'2026-12-28':''),note:'비고 '+i}));
  await submit(f,rows,date);
  const p=await compare(f);
  assert.equal(p.ready,7);assert.equal(p.held,0);assert.equal(f.saves.length,0);
  assert.match(p.items[3].reason,/120분 중 90분/);
  assert(!JSON.stringify(p).includes('origin-'));
  const request=approval(p),result=await deskAct(f,request);
  assert.equal(result.state,'applied');
  assert.deepEqual(await deskAct(f,request),result);
  assert.equal(f.saves.length,1);
  const saved=f.saves[0];
  assert.deepEqual(saved.map(l=>l.status),kinds.map(k=>attendanceLabels[k]));
  assert.deepEqual(saved.map(l=>l.payMinutes),[90,0,0,90,90,90,90]);
  assert.deepEqual(saved.map(l=>l.billMinutes),[90,0,90,90,0,90,0]);
  assert.equal(saved[3].makeupOriginalId,originals[0].id);
  assert.equal(saved[4].makeupOriginalId,originals[1].id);
  assert.equal(saved[3].note,'2026-12-28 결석예고 보강\n비고 3');
  assert.equal(saved[4].note,'2026-12-28 당일취소 보충\n비고 4');
  assert.equal(saved[6].note,'비고 6');
  assert(!f.calls.some(c=>c[0]==='portal'));
});

test('original class and available minutes are verified, including prior partial makeups from another month',async()=>{
  const f=fixture(),old=syntheticOriginal();
  const rows=[row(0,'absenceMakeup','14:00','15:00',old.date),row(0,'absenceMakeup','16:00','17:00',old.date)];
  await submit(f,rows);
  assert.equal((await compare(f)).held,2);
  f.stored.push({...old,className:'영어-개별-'+teacher.name});
  assert.equal((await compare(f)).held,2);
  f.stored.push({...old,className:'수학-개별정규-'+teacher.name+'T'});
  const available=await compare(f);assert.equal(available.ready,2);
  f.stored.push({...old,id:'partial',kind:'absenceMakeup',date:'2026-11-29',makeupOriginalId:old.id,start:'09:30'});
  const remaining=await compare(f);
  assert.equal(remaining.held,2);assert.match(remaining.items[0].reason,/부족/);
  await reject(deskAct(f,approval(available)),'PLAN_CHANGED');
  f.stored.at(-1).end='10:00';
  const partial=await compare(f);
  assert.equal(partial.held,1);
  await reject(deskAct(f,approval(partial)),'ROW_CONFLICT');
  f.stored.push({...old,id:'other-original'});
  assert.equal((await compare(f)).held,2);
  assert.equal(f.saves.length,0);
});
test('stale signoff expires on changes to registration, lesson, or staff permissions',async()=>{
  const f=fixture();await submit(f);
  const plan=await compare(f);
  f.db.data.get('students/demo-1').grade='2';
  assert.equal((await compare(f)).held,1);
  await reject(deskAct(f,approval(plan)),'PLAN_CHANGED');
  f.db.data.get('students/demo-1').grade='1';
  f.db.data.get('userAppAccess/'+teacher.uid).apps.liveTimetable=false;
  await reject(deskAct(f,approval(plan)),'TEACHER_CHANGED');
  assert.equal(f.saves.length,0);
});
test('racing desk decisions and day lease cannot duplicate a save or roll back a claimed submission',async()=>{
  const f=fixture();await submit(f);
  const plan=await compare(f);
  let release,started;
  const gate=new Promise(r=>{release=r;});
  const begin=new Promise(r=>{started=r;});
  const save=f.client.save;
  f.client.save=async rows=>{started();await gate;return save(rows);};
  const first=deskAct(f,approval(plan));
  await begin;
  const claim=await day(f);assert.equal(claim.state,'checking');
  await reject(deskAct(f,{action:'hoursReturn',key,revision:2,reason:'확인',operationId:randomUUID()}),'LOCKED');
  await reject(deskAct(f,approval(plan)),'CONFLICT');
  await reject(deskAct(f,approval(await compare(f,2),2)),'IN_PROGRESS');
  release();assert.equal((await first).state,'applied');
  assert.equal(f.saves.length,1);
  assert(!f.db.data.has('liveTimetableSnapshotJobs/hours-'+past));
});
test('unknown result is reconciled using existing IDs, and a definite rejection is available for desk correction',async()=>{
  const f=fixture();await submit(f);
  const save=f.client.save;
  f.client.save=async rows=>{await save(rows);throw Error('lost response');};
  await reject(deskAct(f,approval(await compare(f))),'RESULT_UNKNOWN');
  assert.equal((await day(f)).state,'checking');
  const p=await compare(f,2);
  assert.equal(p.ready,0);assert.equal(p.same,1);
  assert.equal((await deskAct(f,approval(p,2))).state,'applied');
  assert.equal(f.saves.length,1);
  const g=fixture();await submit(g);
  g.client.save=async()=>{throw Object.assign(Error('declined'),{code:'ROW_CONFLICT'});};
  await reject(deskAct(g,approval(await compare(g))),'ROW_CONFLICT');
  const rejected=await day(g);
  assert.equal(rejected.state,'submitted');
  assert.equal(rejected.revision,3);
  assert.equal(g.saves.length,0);
});
function transport(f,who=teacher,request=async()=>{throw Error('unexpected external request');}){
  const handler=api.createTeacherHoursApi({db:f.db,secret,now:f.now,authenticate:async()=>who,request});
  return async (body,headers={},method='POST')=>{
    const req={method,body,headers:{origin:'https://sedubanpo.github.io','content-type':'application/json',authorization:'Bearer local-id',...headers}};
    const res={headers:{},code:200,set(k,v){this.headers[k]=v;},status(code){this.code=code;return this;},json(body){this.result=body;return this;},end(){return this;}};
    return handler(req,res);
  };
}
test('HTTP gate denies lookup and foreign origins, sends no credentials or private fields into teacher responses',async()=>{
  const f=fixture(),http=transport(f),profile={action:'hoursProfile'};
  assert.equal((await http({},{} ,'OPTIONS')).code,204);
  assert.equal((await http(profile,{},'GET')).code,405);
  assert.equal((await http(profile,{origin:'https://untrusted.invalid'})).code,403);
  assert.equal((await http(profile,{'content-type':'text/plain'})).code,400);
  assert.equal((await http(profile,{authorization:''})).code,401);
  assert.equal((await http({...profile,lookupToken:'x'})).code,401);
  assert.equal((await http({action:'constructor'})).code,400);
  assert.equal((await http({...profile,uid:other.uid})).code,400);
  assert.equal((await http({action:'hoursSave',rows:['한'.repeat(96000)]})).code,400);
  assert.equal((await transport(f,{...teacher,role:'LOOKUP'})(profile)).code,403);
  const res=await http(profile);
  assert.equal(res.headers['Cache-Control'],'no-store');
  const {guideKey,...settings}=res.result;
  assert.match(guideKey,/^[a-f0-9]{24}$/);
  assert.deepEqual(settings,{ok:true,canSubmit:true,canReview:false,canApply:false,today:current,dueFrom:current,schoolLogos:[]});
  const schedule=await http(send());
  assert.equal(schedule.result.state,'submitted');
  assert(!JSON.stringify(schedule).includes('local-id'));
});
test('only the desk reaches authenticated intranet reads and a single daily-save, never portal or original sheet writes',async()=>{
  const f=fixture(),calls=[];
  const original=syntheticOriginal();
  await submit(f,[row(0,'absenceMakeup','15:00','16:00',original.date)]);
  let allowed=false;
  const request=async(url,options)=>{
    const {pathname,search,origin}=new URL(url);
    assert.equal(origin,'https://sedu-intranet-prod.web.app');
    assert.equal(options.headers.Authorization,'Bearer local-id');
    assert.equal(options.redirect,'error');
    calls.push([pathname,options.method]);
    const ok=value=>({ok:true,status:200,json:async()=>value});
    if(pathname==='/api/v1/bootstrap')return ok({actor:{uid:desk.uid,scope:{enabled:true,campusId:'banpo',sendHours:allowed}},students,teachers:[member]});
    if(pathname==='/api/v1/daily'){assert.equal(search,'?month=2027-01');return ok({lessons:[]});}
    if(pathname==='/api/v1/makeup-links'){
      assert.equal(search,'?month=2026-12&includeLessons=1');
      return ok({lessons:[original],links:[]});
    }
    assert.equal(pathname,'/api/v1/daily-save');
    const {lessons}=JSON.parse(options.body);
    assert.equal(lessons.length,1);assert.equal(lessons[0].makeupOriginalId,original.id);
    assert.equal(lessons[0].studentId,students[0].id);
    return ok({ok:true});
  };
  const staff=transport(f,desk,request),cmd={action:'hoursPreview',key,revision:1};
  assert.equal((await staff(cmd)).result.error,'INTRANET_DENIED');
  assert.equal(calls.length,1);
  allowed=true;
  const plan=(await staff(cmd)).result;
  assert.equal(plan.ready,1);assert(!calls.some(c=>c[1]==='POST'));
  const result=await staff(approval(plan));
  assert.equal(result.result.state,'applied');
  assert.deepEqual(calls.filter(c=>c[1]==='POST'),[['/api/v1/daily-save','POST']]);
});
test('both parent pages include an exact hours command routing allowlist and separate timetable command path',()=>{
  const bridge=fs.readFileSync('scripts/handoff-bridge.fragment.js','utf8');
  const actions=bridge.match(/var hoursRequest=\[(.*?)\]\.includes/)[1].replaceAll("'","").split(',');
  assert.deepEqual(actions.sort(),Object.keys(commands).sort());
  for(const name of ['Index.html','docs/index.html']){
    const source=fs.readFileSync(name,'utf8');
    assert(source.includes(bridge));
    assert(/function completeAccessSelection\(mode\).*?startAppAfterAuth\(\);\s*checkHoursOnEntry\(\);/s.test(source));
    assert(source.includes("stopLoginProgress('gate',true);completeAccessSelection('teacher');"));
    if(name==='docs/index.html')assert(/SeduHubAdapter=\{.*?completeAccessSelection\(res\.isMaster\?'all':'teacher'\)/s.test(source));
  }
});

for(const file of ['docs/index.html','Index.html']){
  test(file+' keeps the teacher shortcut labelled on narrow screens and clears it on role changes',t=>{
    const {openTimetablePage}=require('./timetable-page-fixture.cjs');
    const {window,document,evaluate}=openTimetablePage(file,t);
    const show=auth=>{evaluate('authState='+JSON.stringify(auth));window.applyRoleUi();};
    const instructor={loggedIn:true,isLookup:false,isMaster:false,loginId:'demo',teacherName:teacher.name};
    const shortcut=()=>document.getElementById('hoursTeacherShortcut');
    const intro=()=>document.getElementById('hoursEntryButton');
    show(instructor);
    assert(!shortcut().hidden&&!intro().hidden);
    assert.equal(shortcut().querySelector('.short-label').textContent,'시수');
    assert.equal(shortcut().getAttribute('onclick'),'openTimetableHandoff()');
    assert.equal(document.getElementById('hoursTransferQuickBtn').hidden,true);
    show({...instructor,isMaster:true});
    assert.equal(shortcut().hidden,true);
    assert.equal(document.getElementById('hoursTransferQuickBtn').hidden,false);
    show({...instructor,isLookup:true});
    assert.equal(shortcut(),null);assert.equal(intro().hidden,true);
    show(instructor);show(instructor);
    assert.equal(document.querySelectorAll('#hoursTeacherShortcut').length,1);
    show({loggedIn:false});assert.equal(shortcut(),null);assert.equal(intro().hidden,true);
  });
}

test('calendar preserves assigned and written names without including notes, private keys or other teachers',async()=>{
  const f=fixture();
  const many=Array.from({length:18},(_,i)=>'가상'+String.fromCharCode(44032+i)+' 가온고1 정규');
  const s=snapshot(current,[[9,11,0,teacher.name,'수학',many],[11,12,0,other.name,'수학',['김외부 가온고1 정규']]]);
  seedSnapshot(f.db,s);
  await act(f,send('hoursSave',[noteRow(0,'내부 사유')],current));
  const {days}=await act(f,{action:'hoursOverview',month:'2027-01'});
  assert.equal(days.length,1);
  assert.equal(days[0].students.length,18);
  assert.deepEqual(days[0].students.map(r=>r.name).sort(),many.map(r=>r.split(' ')[0]).sort());
  assert.deepEqual(days[0].entered.map(r=>r.name),['강하늘']);
  assert(!/김외부|내부 사유|token|demo-/.test(JSON.stringify(days)));
  f.setTime(Date.parse('2027-01-02T15:00:00Z'));
  assert.deepEqual((await act(f,{action:'hoursDue'})).dates,[{date:current,assigned:18,state:'draft'}]);
  assert.equal((await act(f,{action:'hoursDue'})).before,'');
});
test('monthly login pages stop at launch and keep revision requests separate',async()=>{
  const f=fixture();
  f.setTime(Date.parse('2027-02-02T03:00:00Z'));
  for(const d of [past,current,'2027-01-03','2027-02-01','2027-02-02'])seedSnapshot(f.db,snapshot(d,assigned));
  await submit(f,[row(0)],'2027-01-03');
  await deskAct(f,{action:'hoursReturn',key:receiptKey(teacher.uid,'2027-01-03'),revision:1,operationId:randomUUID(),reason:'수업일 확인'});
  const feb=await act(f,{action:'hoursDue'});
  assert.deepEqual(feb.dates.map(d=>d.date),['2027-02-01']);
  assert.equal(feb.before,'2027-02-01');
  const jan=await act(f,{action:'hoursDue',before:feb.before});
  assert.deepEqual(jan.dates.map(d=>d.date),[current]);
  assert.deepEqual(jan.revisions.map(d=>d.date),['2027-01-03']);
  assert.equal(jan.before,'');
  assert.deepEqual((await act(f,{action:'hoursDue',before:'2027-01-02'})).dates,[]);
});
test('old Zoom cells recover only one complete leading header and never override a conflicting owner',async()=>{
  const f=fixture(),date=current;
  const s=snapshot(date,[[9,11,0,teacher.name,'영어',['강하늘 가온고1 정규'],'zoom'],
    [13,14,1,teacher.name,'수학',['문가람 가온고2 정규'],'줌1:1']]);
  for(const h of [9,10,13])s.owners[h][h===13?1:0]=[];
  for(const h of [14,15,16,17,18])s.data.grid[h][2]=['수학 줌 '+teacher.name+'T','한여름 아람중3 정규'];
  s.owners[14][2]=[other.name];
  s.owners[15][2]=[teacher.name,other.name];
  s.data.grid[16][2].push('개별 수학 '+other.name+'T');
  s.data.grid[17][2].reverse();
  s.data.grid[18][2][0]+=' 추가 메모';
  seedSnapshot(f.db,s);
  const {rows}=await act(f,{action:'hoursImport',date});
  assert.deepEqual(rows.map(r=>[r.name,r.type]),[['강하늘','줌'],['문가람','줌1:1']]);
  assert.deepEqual((await act(f,{action:'hoursImport',date},other)).rows,[]);
  assert.deepEqual(s.owners[9][0],[]);
});
test('desk audit uses only read methods before any submission and cannot authorize a transfer',async()=>{
  const f=fixture(),date=current,command={action:'hoursAudit',date};
  seedSnapshot(f.db,snapshot(date,assigned));
  const before=JSON.stringify([...f.db.data]);
  for(const user of [teacher,other,{...desk,full:false},{...desk,intranetHours:false},{...desk,intranetHours:undefined}])await reject(act(f,command,user),'FORBIDDEN');
  await reject(deskAct(f,{...command,teacher:other.name}),'INVALID_DATA');
  const a=await deskAct(f,command);
  assert.equal(a.rawCount,5);
  assert.deepEqual(a.totals,{rows:5,registered:5,instructor:5,staff:0,same:0,new:5,hold:0});
  assert.deepEqual(a.issues,[]);
  assert.equal(a.teachers.length,2);
  assert.deepEqual(f.calls.map(x=>x[0]),['roster','month']);
  assert.equal(JSON.stringify([...f.db.data]),before);
  assert(!/token|proof|versionId|operationId|uid|studentId|receipt|demo-/.test(JSON.stringify(a)));
  f.db.data.get('students/demo-1').status='PAUSED';
  const b=await deskAct(f,command);
  assert.equal(b.totals.registered,4);
  assert.equal(b.totals.hold,1);
  assert.equal(b.issues[0].name,'강하늘');
  assert.equal(f.saves.length,0);
});
test('active school logos only, with aliases and guide preferences per account',async()=>{
  const f=fixture();
  const url='https://firebasestorage.googleapis.com/v0/b/fir-lms-prod.firebasestorage.app/o/shared-icons%2Fschools%2Ftest.png';
  const add=(id,key,data)=>f.db.data.set('sharedIconAssets/'+id,{lookupKey:'school:'+key,imageUrl:url,aliases:[key+'등학교'],category:'SCHOOL',status:'ACTIVE',updatedByName:'직원',...data});
  add('one','가온고',{});
  add('two','새봄중',{status:'DELETED'});
  add('three','단풍고',{imageUrl:'https://untrusted.invalid/path'});
  add('four','단비고',{imageUrl:url.replace('schools','users')});
  add('five','이전고',{updatedAt:'2025-01-01'});
  add('six','이전고',{updatedAt:'2026-01-01',status:'DELETED'});
  const p=await act(f,{action:'hoursProfile'});
  assert.deepEqual(p.schoolLogos,[{names:['가온고','가온고등학교'],url}]);
  assert.notEqual((await act(f,{action:'hoursProfile'},other)).guideKey,p.guideKey);
  assert.equal((await act(f,{action:'hoursProfile'})).guideKey,p.guideKey);
});
test('handoff accepts the offered ratios, special lectures and remote classes, still rejects unknown labels',async()=>{
  const f=fixture(),date=current;
  let revision=0;
  for(const type of ['개별','1:1','2:1','3:1','특강','줌','그룹','임의값']){
    const request=act(f,{action:'submit',revision,date,operationId:randomUUID(),data:{rows:[
      {id:1,name:'강하늘',start:600,end:720,schoolGrade:'가온고1',type,note:''}
    ],subjects:{10:'수학'}}});
    if(type==='임의값')await reject(request,'INVALID_DATA');
    else revision=(await request).revision;
  }
});
test('new snapshot parsing accepts remote class headers without mistaking notes for a teacher',()=>{
  const code=fs.readFileSync(require.resolve('../Code.gs'),'utf8');
  const env={};
  require('node:vm').runInNewContext(code.slice(code.indexOf('function sheetLessonFields_('),code.indexOf('function normalizeTeacherName_(')),env);
  for(const type of ['zoom','줌','Zoom 2:1','온라인 개별','비대면 특강','3:1']){
    for(const separator of ['\t',' ']){
      const value=['영어',type,'윤가람T'].join(separator);
      assert.equal(env.isTeacherHeader_(value),true,value);
      assert.equal(env.getSubjectName_(value),'영어');
      assert.equal(env.extractTeacherName_(value),'윤가람');
    }
  }
  for(const note of ['','윤가람','영어 줌 윤가람','다음 주 수업은 윤가람T','국어\t변경\t윤가람T','영어 온라인 윤가람T 메모']){
    assert.equal(env.isTeacherHeader_(note),false,note);
  }
});
test('inspection is administrator-only, read-only, bound to this viewer and revalidates every selection',async()=>{
  const f=fixture(),admin={...desk,role:'ADMIN'};
  const read=(view,params={},u=admin)=>act(f,{action:'hoursInspect',view,...params},u);
  for(const who of [teacher,other,{...desk,full:false},{...desk,role:'DESK'},{...admin,full:false}]){
    assert.ok(!(await act(f,{action:'hoursProfile'},who)).canInspect);
    await reject(read('list',{},who),'FORBIDDEN');
  }
  assert.equal((await act(f,{action:'hoursProfile'},admin)).canInspect,true);
  const {items}=await read('list');
  for(const permissions of [{canManageSchedules:true},{canManageAccounts:true},{canManageSchedules:true,canManageAccounts:true},{}]){
    const staff={...core.identity({role:'STAFF',status:'ACTIVE',name:desk.name},{},{permissions}),uid:desk.uid};
    const profile=await act(f,{action:'hoursProfile'},staff);
    assert.equal(!!profile.canInspect,staff.full);
    if(!staff.full){await reject(read('list',{},staff),'FORBIDDEN');continue;}
    const roster=await read('list',{},staff);
    assert.equal(roster.items.length,2);
    const data=await read('day',{date:current,teacherKey:roster.items[0].key},staff);
    assert.equal(data.state,'empty');
    await reject(act(f,send(),staff),'FORBIDDEN');
  }
  assert.deepEqual(items.map(x=>x.name),[teacher.name,other.name]);
  assert.ok(items.every(x=>Object.keys(x).sort().join()==='key,name'));
  const teacherKey=items[0].key,params={teacherKey,date:current};
  await reject(read('day',params,{...admin,uid:'other-admin'}),'TEACHER_CHANGED');
  await reject(read('day',{...params,teacherKey:teacher.uid}),'TEACHER_CHANGED');
  for(const view of ['hoursSave','hoursSubmit','hoursApply','submit','__proto__'])await reject(read(view,params),'INVALID_DATA');
  for(const k of ['uid','name','role','rows','operationId','token','month'])await reject(read('day',{...params,[k]:'x'}),'INVALID_DATA');
  await reject(read('day',{...params,date:'2027-01-03'}),'INVALID_DATE');
  await reject(read('overview',{teacherKey,month:'2027-02'}),'INVALID_DATE');
  await reject(act(f,send(),admin),'FORBIDDEN');
  f.db.data.get('users/'+other.uid).name=teacher.name;
  await reject(read('day',params),'TEACHER_CHANGED');
  f.db.data.get('users/'+teacher.uid).employmentStatus='퇴사';
  await reject(read('day',params),'TEACHER_CHANGED');
  assert.equal(f.calls.length,0);
});
test('preview matches teacher overview, dates, saved attendance and latest timetable without exposing write data',async()=>{
  const f=fixture(),admin={...desk,role:'ADMIN'},date=current;
  seedSnapshot(f.db,snapshot(date,assigned));
  const read=(view,params={})=>act(f,{action:'hoursInspect',view,...params},admin);
  const {items}=await read('list'),teacherKey=items[0].key,params={teacherKey,date},month=date.slice(0,7);
  await act(f,send('hoursSave',[noteRow(0,'private')],date));
  const schedule='liveTimetableHandoffDays/'+date+'/teachers/'+teacher.uid;
  const latest={operationId:randomUUID(),number:1,time:Date.now(),state:'미확인'};
  const ver={...latest,date,uid:teacher.uid,subjects:{10:'국어',11:'수학'},form:['private'],rows:[{id:1,name:'강하늘',type:'1:1',start:600,end:720,note:'문의'}]};
  f.db.data.set(schedule,{latest,draft:{rows:[{name:'private'}]}});
  f.db.data.set(schedule+'/versions/'+latest.operationId,ver);
  f.db.data.set('liveTimetableAttendanceTeachers/'+teacher.uid+'/days/'+date+'/lessons/example',{lesson:row(0),status:'결석예고',note:'기록'});
  const before=structuredClone(f.db.data);
  const own=await act(f,{action:'hoursOverview',month}),home=await read('overview',{teacherKey,month});
  assert.deepEqual(home.stats,own.stats);
  assert.deepEqual(home.days[0].students,own.days[0].students);
  assert.equal(home.days[0].students.length,4);
  const snap=await read('day',params);
  assert.equal(snap.assigned.length,4);assert.equal(snap.state,'draft');
  assert.equal((await read('day',{date,teacherKey:items[1].key})).assigned.length,1);
  assert.deepEqual(await read('due',{teacherKey,before:date}),await act(f,{action:'hoursDue',before:date}));
  const memo=await read('attendance',params);
  assert.equal(memo.rows[0].note,'기록');
  assert.equal((await read('attendance',{date,teacherKey:items[1].key})).rows.length,0);
  const timetable=await read('schedule',params);
  assert.equal(timetable.schedule.rows[0].subject,'국어 · 수학');
  assert.equal(timetable.schedule.rows[0].start,'10:00');
  assert.equal((await read('schedule',{date,teacherKey:items[1].key})).schedule,null);
  assert.doesNotMatch(JSON.stringify([snap,memo,home,timetable]),/private|operationId|revision|token|options|studentId|teacher-demo|유푸름/);
  assert.deepEqual(f.db.data,before);assert.equal(f.calls.length,0);
  ver.uid=other.uid;await reject(read('schedule',params),'CONFLICT');
});

test('admin week joins assignments with real receipts including manual, returned and checking records',async()=>{
  const f=demo(),date=f.activeDate;
  const request={action:'hoursInspect',view:'board',date};
  const before=structuredClone(f.db.data);
  const {items,days}=await deskAct(f,request);
  assert.deepEqual(days.map(d=>d.date),['12','13','14','15','16','17','18'].map(d=>'2027-01-'+d));
  const [a,b]=items;
  assert.deepEqual(items.map(p=>p.name),[teacher.name,other.name]);
  assert.deepEqual(days.map(d=>a.days[d.date]?.state),['applied','submitted','submitted',undefined,'returned','empty','empty']);
  assert.equal(a.days['2027-01-14'].assigned,4);
  assert.equal(a.days['2027-01-14'].count,3);
  assert.equal(days[3].issue,'missing');
  assert.equal(b.days['2027-01-15'].state,'submitted');
  assert.equal(b.days['2027-01-15'].assigned,0);
  assert.equal(b.days[date].assigned,1);
  assert.doesNotMatch(JSON.stringify(items),/"(?:uid|studentId|note|schoolGrade|phone|token|versionId|feedback|rows)"|강하늘/);
  for(const p of items){
    const result=await deskAct(f,{action:'hoursInspect',view:'day',teacherKey:p.key,date});
    assert.equal(result.assigned.length,p.days[date].assigned);
  }
  assert.deepEqual(f.db.data,before);
  assert.equal(f.calls.length,0);
  f.db.data.get(INBOX+'/'+receiptKey(teacher.uid,'2027-01-14')).state='checking';
  assert.equal((await deskAct(f,request)).items[0].days['2027-01-14'].state,'checking');
});
test('board rejects insufficient roles, forged parameters and future weeks and never counts pre-launch assignments or unverified dates as missing',async()=>{
  const f=fixture(),q={action:'hoursInspect',view:'board',date:current};
  for(const u of [teacher,other,{...desk,full:false},{...desk,role:'DESK'}])await reject(act(f,q,u),'FORBIDDEN');
  for(const k of ['uid','teacherKey','operationId','rows','month'])await reject(deskAct(f,{...q,[k]:'x'}),'INVALID_DATA');
  await reject(deskAct(f,{...q,date:'2027-01-03'}),'INVALID_DATE');
  for(const d of [current,past,'2026-12-31'])seedSnapshot(f.db,snapshot(d,assigned));
  seedSnapshot(f.db,snapshot(past,assigned,'1/1(금)_직보'));
  const broken=snapshot('2026-12-30',assigned);
  delete broken.owners[10];seedSnapshot(f.db,broken);
  await act(f,send('hoursSave',[noteRow(0,'private')],current));
  const before=structuredClone(f.db.data);
  const {items,days}=await act(f,q,{...desk,role:'ADMIN'});
  assert.deepEqual(days.map(d=>d.issue),['missing','missing','missing','invalid','','ambiguous','']);
  assert.deepEqual(items[0].days,{'2026-12-31':{assigned:4,state:'before'},[current]:{assigned:4,state:'empty'}});
  assert.deepEqual(f.db.data,before);
  f.db.data.get('users/'+other.uid).name=teacher.name;
  const ambiguous=await deskAct(f,q);
  assert.ok(ambiguous.items.every(t=>t.ambiguous&&!t.days[current]));
  assert.equal(ambiguous.days.at(-1).unmatched,5);
  assert.equal(f.calls.length,0);
});

async function requestPlan(f,date=f.activeDate){
  const {items}=await deskAct(f,{action:'hoursInspect',view:'board',date});
  const teacherKeys=[teacher,other].map(p=>items.find(i=>i.name===p.name).key);
  const request={action:'hoursRequestPreview',date,teacherKeys};
  const plan=await deskAct(f,request);
  const eligible=plan.items.filter(i=>!i.reason);
  const confirm={action:'hoursRequest',date,teacherKeys:eligible.map(i=>i.key),proofs:eligible.map(i=>i.proof),expires:plan.expires,confirmed:true};
  return {plan,request,confirm};
}
const alerts=f=>[...f.db.data].filter(([k])=>k.startsWith('_hubInbox/'));
test('request preview is read-only, admin only, signed for a date, a viewer and each eligible teacher',async()=>{
  const f=demo(),before=structuredClone(f.db.data);
  const {request,plan,confirm}=await requestPlan(f);
  assert.deepEqual(plan.items.map(i=>i.assigned),[4,1]);
  assert.doesNotMatch(JSON.stringify(plan),/teacher-demo|studentId|phone|uid|배정표/);
  for(const who of [teacher,other,{...desk,full:false},{...desk,role:'DESK'}]){
    await reject(act(f,request,who),'FORBIDDEN');
    await reject(act(f,confirm,who),'FORBIDDEN');
  }
  for(const date of ['2027-01-01','2027-01-19','2027-02-30'])await reject(deskAct(f,{...request,date}),'INVALID_DATE');
  for(const teacherKeys of [[],['bad'],[...request.teacherKeys,request.teacherKeys[0]]])
    await reject(deskAct(f,{...request,teacherKeys}),'INVALID_DATA');
  for(const extra of [{confirmed:false},{proofs:[]},{date:'2027-01-17'},{proofs:confirm.proofs.slice().reverse()}])
    await reject(deskAct(f,{...confirm,...extra}),'PLAN_CHANGED');
  await reject(act(f,confirm,{...desk,uid:'desk-2'}),'PLAN_CHANGED');
  f.setTime(plan.expires+1);
  await reject(deskAct(f,confirm),'PLAN_CHANGED');
  assert.deepEqual(f.db.data,before);
});
test('single and batch requests deduplicate, revalidate submission and resolve only on submit',async()=>{
  const f=demo(),date='2027-01-17';
  const {confirm}=await requestPlan(f,date);
  const single={...confirm,teacherKeys:confirm.teacherKeys.slice(0,1),proofs:confirm.proofs.slice(0,1)};
  const results=await Promise.all([deskAct(f,single),deskAct(f,single)]);
  assert.deepEqual(results.map(r=>r.sent),[1,0]);
  assert.equal(alerts(f).length,1);
  const [[path,item]]=alerts(f);
  assert.ok(path.startsWith('_hubInbox/'+teacher.uid+'/items/'));
  assert.equal(item.id,'timetable:hours-request:'+date);
  assert.equal(item.state,'active');assert.equal(item.read,false);
  assert.equal((await deskAct(f,confirm)).sent,1);
  assert.equal(alerts(f).length,2);
  assert.deepEqual((await requestPlan(f,date)).plan.items.map(i=>i.reason),['duplicate','duplicate']);
  await act(f,send('hoursSave',[row(0)],date));
  assert.equal(f.db.data.get(path).resolved,false);
  await act(f,send('hoursSubmit',[row(0)],date,1));
  assert.equal(f.db.data.get(path).resolved,true);
  assert.equal(f.db.data.get(path).state,'archived');
  assert.equal(alerts(f).find(([k])=>k!==path)[1].read,false);
  f.setTime(f.now()+86400000);
  const next=await requestPlan(f,date);
  assert.equal(next.plan.items[0].reason,'submitted');
  assert.equal((await deskAct(f,next.confirm)).sent,1);
  assert.equal(alerts(f).length,2);assert.deepEqual(f.saves,[]);
});
test('submission, access, assignment and corrections exclude recipients even after preview',async()=>{
  const f=demo(),date='2027-01-17';
  const {confirm}=await requestPlan(f,date);
  await submit(f,[row(0)],date);
  f.db.data.get('userAppAccess/'+other.uid).hubApps={timetable:false};
  assert.deepEqual((await deskAct(f,confirm)).items.map(i=>i.reason),['submitted','noHub']);
  f.db.data.get('users/'+other.uid).disabled=true;
  assert.equal((await deskAct(f,confirm)).items[1].reason,'changed');
  assert.equal(alerts(f).length,0);
  const g=demo();
  for(const d of ['2027-01-16','2027-01-14','2027-01-02']){
    const {plan}=await requestPlan(g,d);
    assert.equal(plan.items[0].reason,d==='2027-01-02'?undefined:'submitted');
  }
});

test('board reports last send and explicit read per class date, not an automatic filing',async()=>{
  const f=demo(),date='2027-01-17';
  const board=async()=> (await deskAct(f,{action:'hoursInspect',view:'board',date:f.activeDate})).items;
  assert.deepEqual((await board()).map(p=>p.requests),[{},{}]);
  const {confirm}=await requestPlan(f,date);
  await deskAct(f,confirm);
  const sentAt=new Date(f.now()).toISOString();
  const [first,second]=alerts(f);
  const readKey=first[0].startsWith('_hubInbox/'+teacher.uid+'/')?first[0]:second[0];
  Object.assign(f.db.data.get(readKey),{requestRead:true,read:true,summary:'private text'});
  const before=structuredClone(f.db.data);
  assert.deepEqual((await board()).map(p=>p.requests),[{[date]:{sentAt,read:true}},{[date]:{sentAt,read:false}}]);
  assert.deepEqual(f.db.data,before);
  assert.doesNotMatch(JSON.stringify(await board()),/private text|teacher-demo|_hubInbox|requestRead|changedAt/);
  await submit(f,[row(0)],date);
  await act(f,send('hoursSubmit',[{...row(8,'regular','16:00','18:00','',other),subject:'영어'}],date),other);
  const result=await board();
  assert.equal(result[0].days[date].state,'submitted');
  assert.deepEqual(result.map(p=>p.requests[date].read),[true,false]);
  assert.ok(alerts(f).every(([,row])=>row.read&&row.state==='archived'));
  assert.equal(f.saves.length,0);
});
test('legacy uncertainty, resend and temporary read errors remain distinct and date-scoped',async()=>{
  const f=demo(),date=f.activeDate;
  const board=async()=> (await deskAct(f,{action:'hoursInspect',view:'board',date})).items;
  await deskAct(f,(await requestPlan(f,date)).confirm);
  const records=alerts(f);
  for(const [,r] of records){delete r.requestRead;r.read=true;}
  assert.deepEqual((await board()).map(p=>p.requests[date].read),[true,true]);
  for(const [,r] of records){r.changedAt=r.createdAt;r.state='archived';}
  assert.deepEqual((await board()).map(p=>p.requests[date].read),[null,null]);
  f.setTime(f.now()+86400000);
  await deskAct(f,(await requestPlan(f,date)).confirm);
  const expected={sentAt:new Date(f.now()).toISOString(),read:false};
  assert.deepEqual((await board()).map(p=>p.requests[date]),[expected,expected]);
  const getAll=f.db.getAll;
  f.db.getAll=(...args)=>{
    if(args[0]?.path.startsWith('_hubInbox/'))throw Error('temporary');
    return getAll(...args);
  };
  const unavailable=await board();
  assert.ok(unavailable.every(p=>p.requests[date].unavailable&&p.days[date].state==='empty'));
  f.db.getAll=getAll;
  for(const [,r] of alerts(f))r.date='2027-01-02';
  assert.ok((await board()).every(p=>p.requests[date].unavailable));
  assert.equal(f.saves.length,0);
});

test('daily desk strip uses the board rules and never shows drafts, students or preview keys',async()=>{
  const f=demo(),read=date=>deskAct(f,{action:'hoursDeskDay',date});
  seedSnapshot(f.db,snapshot('2027-01-12',assigned));
  const before=structuredClone(f.db.data);
  const result=await read(f.activeDate);
  assert.deepEqual(result.groups.missing,[teacher.name,other.name]);
  assert.deepEqual(result.groups.delivered,[]);
  assert.deepEqual((await read('2027-01-16')).groups.returned,[teacher.name]);
  assert.ok((await read('2027-01-14')).groups.delivered.includes(teacher.name));
  assert.ok((await read('2027-01-12')).groups.delivered.includes(teacher.name));
  const noSnap=await read('2027-01-15');
  assert.equal(noSnap.issue,'missing');assert.deepEqual(noSnap.groups.missing,[]);
  assert.deepEqual(noSnap.groups.separate,[other.name]);
  assert.equal((await read('2026-12-29')).before,true);
  assert.deepEqual((await read('2026-12-29')).groups.missing,[]);
  assert.doesNotMatch(JSON.stringify(result),/"(?:uid|studentId|note|key|token|versionId|feedback|rows)"|강하늘/);
  await reject(act(f,{action:'hoursDeskDay',date:current}),'FORBIDDEN');
  await reject(read('2027-02-29'),'INVALID_DATE');
  assert.deepEqual(f.db.data,before);assert.equal(f.calls.length,0);
  const staff={...desk,role:'DESK',full:false};
  assert.deepEqual(await act(f,{action:'hoursDeskDay',date:f.activeDate},staff),result);
  f.setTime(f.now()-86400000);
  const invalid=await read(f.activeDate);assert.equal(invalid.issue,'invalid');
  seedSnapshot(f.db,snapshot(f.activeDate,assigned,undefined,f.now()-1000));
  const future=await read(f.activeDate);
  assert.deepEqual(future.groups.missing,[]);assert.deepEqual(future.groups.planned,[teacher.name,other.name]);
});
test('only a desk can poll recent submissions, with stable ids and a silent baseline',async()=>{
  const f=fixture(),since=f.now(),poll={action:'hoursActivity',since};
  const info=await act(f,{action:'hoursActivity'});
  assert.ok(info.canSubmit&&!info.canReview);assert.equal(info.clock,since);assert.deepEqual(info.events,[]);
  await reject(act(f,poll),'FORBIDDEN');
  await reject(deskAct(f,{...poll,since:f.now()+65000}),'INVALID_DATA');
  await reject(deskAct(f,{...poll,uid:teacher.uid}),'INVALID_DATA');
  await act(f,send('hoursSave',[row(0)],current));
  assert.deepEqual((await deskAct(f,poll)).events,[]);
  f.setTime(since+200);
  const body=send('hoursSubmit',[row(0)],current,1);
  await act(f,body);await act(f,body);
  const quiet=await deskAct(f,{action:'hoursActivity'});
  assert.ok(quiet.canReview);assert.deepEqual(quiet.events,[]);
  const before=structuredClone(f.db.data);
  const events=(await deskAct(f,poll)).events;
  assert.equal(events.length,1);
  assert.deepEqual(events[0],{id:events[0].id,teacher:teacher.name,kind:'hours',date:current,number:1,submittedAt:since+200});
  assert.match(events[0].id,/^[a-f0-9]{64}$/);
  assert.deepEqual((await deskAct(f,{...poll,since:since+300})).events,events);
  f.setTime(since+7200000);
  assert.deepEqual((await deskAct(f,poll)).events,[]);
  assert.deepEqual(f.db.data,before);assert.equal(f.calls.length,0);
});
test('schedule submissions emit a desk signal for today and upcoming dates, never for a draft or old class',async()=>{
  const f=fixture(),since=Date.now()-1000;
  const data={rows:[{id:1,name:'학생비공개',start:540,end:660,type:'개별',note:'비공개'}],subjects:{}};
  const date=new Date(since+9*3600000+86400000).toISOString().slice(0,10);
  const body={action:'saveDraft',date,operationId:randomUUID(),revision:0,data};
  const poll=async()=>{f.setTime(Date.now()+100);return (await deskAct(f,{action:'hoursActivity',since})).events;};
  await act(f,body);assert.deepEqual(await poll(),[]);
  const sent={...body,action:'submit',operationId:randomUUID(),revision:1};
  await act(f,sent);await act(f,sent);
  const events=await poll();
  assert.equal(events.length,1);
  assert.equal(events[0].kind,'schedule');assert.equal(events[0].date,date);
  assert.doesNotMatch(JSON.stringify(events),/비공개|teacher-demo|operationId/);
  await act(f,{...sent,date:'2020-03-02',revision:0,operationId:randomUUID()});
  assert.deepEqual(await poll(),events);
  await act(f,{...sent,operationId:randomUUID(),revision:2});
  const [next]=await poll();
  assert.notEqual(next.id,events[0].id);assert.equal(next.number,2);
});
