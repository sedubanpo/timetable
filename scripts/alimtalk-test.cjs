'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
// Any accidental real transport fails immediately. No Firebase SDK / credentials loaded.
global.fetch=()=>{throw Error('OUTBOUND_FORBIDDEN');};
const R=require('../assets/alimtalk-contract');
const {createService,verifyWebhook}=require('../snapshot-functions/alimtalk-service');
const {fixture}=require('./alimtalk-fixture.cjs');
function setup(){const f=fixture();return {...f,service:createService(f.deps)};}
test('single lesson: whole exact template, masked contacts, accepted is not delivered',async()=>{const f=setup(),p=await f.service.preview('',f.input);assert.equal(p.counts.messages,1);assert(!JSON.stringify(p).includes('01000000001'));assert.match(p.rows[0].text,/① 수학 정규 16:00–17:00\n가상담당T · 1:1 1시간\n본관 6강의실/);const s=await f.service.send('',{previewId:p.previewId});assert.equal(s.results[0].state,'ACCEPTED');assert.equal(f.sent[0].kakaoOptions.disableSms,true);});
test('adjacent same lessons merge; teacher/building/room/type changes never merge',()=>{const f=fixture();for(const field of ['teacher','building','room','type','subject']){const rows=[f.lesson,{...f.lesson,sourceId:'cell-2',start:'17:00',end:'18:00',[field]:'다른정보'}];assert.equal(R.compose(f.student,f.day.date,rows).lessons.length,2);}const c=R.compose(f.student,f.day.date,[f.lesson,{...f.lesson,sourceId:'cell-2',start:'17:00',end:'18:00'},{...f.lesson,sourceId:'cell-3',start:'18:00',end:'19:00'}]);assert.equal(c.lessons.length,1);assert.match(c.text,/16:00–19:00/);});
test('chronological arrival and 1:1 then individual regular preserved',()=>{const f=fixture();const c=R.compose(f.student,f.day.date,[{...f.lesson,sourceId:'2',type:'개별정규',start:'17:30',end:'19:30'},f.lesson]);assert.equal(c.lessons.length,2);assert.equal(c.variables['#{등원시각}'],'16:00');});
test('cancellations, absence, closure and generated gaps excluded identically',()=>{const f=fixture();for(const status of ['결석예고','당일취소','당취','휴강']){const c=R.compose(f.student,f.day.date,[{...f.lesson,status}]);assert.equal(c.lessons.length,0);assert(c.reasons.includes('발송할 유효 수업 없음'));}const c=R.compose(f.student,f.day.date,[f.lesson,{...f.lesson,generated:true,subject:'자기주도학습'}]);assert.equal(c.lessons.length,1);assert.equal(c.excluded.length,1);});
test('missing fields, overlap, bad date/time, overlong text held without truncation',()=>{const f=fixture();for(const field of ['teacher','building','room','type','subject','sourceId'])assert(R.compose(f.student,f.day.date,[{...f.lesson,[field]:''}]).reasons.length);assert(R.compose(f.student,f.day.date,[f.lesson,{...f.lesson,sourceId:'2',start:'16:30'}]).reasons.includes('수업 시간 충돌'));assert(R.compose(f.student,'2026-02-30',[f.lesson]).reasons.length);assert(R.compose(f.student,f.day.date,[{...f.lesson,start:'25:00'}]).reasons.length);const c=R.compose(f.student,f.day.date,[{...f.lesson,subject:'가'.repeat(1100)}]);assert(c.text.length>1000);assert(c.reasons.includes('본문 1,000자 제한 초과'));});
test('same names are isolated by ID; missing/ambiguous mapping held',async()=>{const f=setup();f.day.students.push({...structuredClone(f.student),id:'synthetic-2'});const p=await f.service.preview('',f.input);assert.equal(p.rows.length,1);f.student.mappingVerified=false;const q=await f.service.preview('',f.input);assert(q.rows[0].reasons.length);await assert.rejects(f.service.send('',{previewId:q.previewId}),{code:'HELD'});f.day.students.push(structuredClone(f.student));assert((await f.service.preview('',f.input)).rows[0].reasons.length);});
test('siblings same guardian phone produce two messages in separate groups',async()=>{const f=setup();f.day.students.push({...structuredClone(f.student),id:'synthetic-2',lessons:[{...f.lesson,studentId:'synthetic-2'}]});f.input.targets.push({studentId:'synthetic-2',recipientIds:['guardian-1']});const p=await f.service.preview('',f.input);assert.deepEqual(p.counts,{students:2,messages:2,numbers:1});const r=await f.service.send('',{previewId:p.previewId});assert.equal(f.sent.length,2);assert.notEqual(r.results[0].groupId,r.results[1].groupId);});
test('recipients never auto-selected and wrong contact IDs held',async()=>{const f=setup();for(const ids of [[],['not-owned']]){f.input.targets[0].recipientIds=ids;assert((await f.service.preview('',f.input)).rows[0].reasons.length);}assert.equal(f.sent.length,0);});
test('schedule/contact change after preview requires a new preview, zero send',async()=>{for(const mutate of [f=>f.lesson.end='18:00',f=>f.student.recipients[0].phone='01000000002']){const f=setup(),p=await f.service.preview('',f.input);mutate(f);const r=await f.service.send('',{previewId:p.previewId});assert(r.changed);assert(r.requiresNewPreview);assert.equal(f.sent.length,0);}});
test('double click and multiple admins share persistent atomic claim',async()=>{const f=setup(),p=await f.service.preview('',f.input);f.deps.authorize=async()=>({...f.actor,uid:'admin-2'});const other=createService(f.deps),q=await other.preview('',f.input);await Promise.allSettled([f.service.send('',{previewId:p.previewId}),other.send('',{previewId:q.previewId}),f.service.send('',{previewId:p.previewId})]);assert.equal(f.sent.length,1);const restarted=createService(f.deps);await restarted.send('',{previewId:q.previewId});assert.equal(f.sent.length,1);});
test('timeout cannot auto resend even after restart/new version; lookup is separate',async()=>{const f=setup();f.deps.provider.sendOne=async()=>new Promise(()=>{});const p=await f.service.preview('',f.input);const r=await f.service.send('',{previewId:p.previewId});assert.equal(r.results[0].state,'UNKNOWN');f.lesson.end='18:00';const q=await f.service.preview('',f.input);await assert.rejects(f.service.send('',{previewId:q.previewId,confirmChanges:true}),{code:'PREVIOUS_RESULT_UNCERTAIN'});const checked=await f.service.reconcile('',r.results[0].id);assert.equal(checked.state,'UNKNOWN');});
test('changed schedule reannouncement includes old/new content and explicit confirmation',async()=>{const f=setup();const p=await f.service.preview('',f.input);await f.service.send('',{previewId:p.previewId});f.lesson.end='18:00';const q=await f.service.preview('',f.input);const r=await f.service.send('',{previewId:q.previewId});assert(r.requiresChangeConfirmation);assert.notEqual(r.changes[0].previous,r.changes[0].current);assert.equal(f.sent.length,1);await f.service.send('',{previewId:q.previewId,confirmChanges:true});assert.equal(f.sent.length,2);});
test('partial provider failure kept per student, not manual delivery state',async()=>{const f=setup();f.day.students.push({...structuredClone(f.student),id:'synthetic-2',lessons:[{...f.lesson,studentId:'synthetic-2'}]});f.input.targets.push({studentId:'synthetic-2',recipientIds:['guardian-1']});let count=0;f.deps.provider.sendOne=async()=>({messageId:'m'+(++count),groupId:'g'+count,statusCode:count===1?'2000':'5000'});const p=await f.service.preview('',f.input),r=await f.service.send('',{previewId:p.previewId});assert.deepEqual(r.results.map(x=>x.state),['ACCEPTED','FAILED']);assert(!JSON.stringify(r).includes('sent:true'));});
test('official webhook SHA1 secret, duplicates and out of order protected',async()=>{const f=setup(),p=await f.service.preview('',f.input),r=await f.service.send('',{previewId:p.previewId});const row=r.results[0],header=crypto.createHash('sha1').update(f.deps.webhookSecret).digest('hex');const event={customFields:{timetableKey:row.id},messageId:row.messageId,groupId:row.groupId,statusCode:'4000'};assert(!verifyWebhook('',header));await assert.rejects(f.service.webhook('bad',[event]),{code:'UNAUTHORIZED'});await f.service.webhook(header,[event,event,{...event,statusCode:'3000'}]);assert.equal((await f.service.results('',{date:f.day.date,studentIds:[f.student.id]})).results[0].state,'DELIVERED');});
test('authorization rechecked on send/results; wrong academy and teacher denied',async()=>{for(const patch of [{role:'TEACHER'},{active:false},{academyId:'another'},{canSendTimetable:false}]){const f=setup(),p=await f.service.preview('',f.input);Object.assign(f.actor,patch);await assert.rejects(f.service.send('',{previewId:p.previewId}),{code:'FORBIDDEN'});await assert.rejects(f.service.results('',{date:f.day.date,studentIds:[f.student.id]}),{code:'FORBIDDEN'});assert.equal(f.sent.length,0);}});
test('different/stale/unapproved template blocks; no partial source accepted',async()=>{for(const field of ['templateId','channelId','name','status','content']){const f=setup();f.template[field]='wrong';assert((await f.service.preview('',f.input)).rows[0].reasons.length);}const f=setup();f.day.complete=false;await assert.rejects(f.service.preview('',f.input),{code:'SOURCE_NOT_VERIFIED'});});
test('rate limit and expired preview',async()=>{const f=setup();for(let i=0;i<30;i++)await f.service.preview('',f.input);await assert.rejects(f.service.preview('',f.input),{code:'RATE_LIMIT'});const x=fixture();let now=1000;x.deps.now=()=>now;const s=createService(x.deps),p=await s.preview('',x.input);now+=300001;await assert.rejects(s.send('',{previewId:p.previewId}),{code:'PREVIEW_EXPIRED'});});
test('embedded sources and server copy match; UI integration never infers IDs',()=>{const contract=fs.readFileSync('assets/alimtalk-contract.js','utf8'),ui=fs.readFileSync('assets/alimtalk-ui.js','utf8');assert.equal(fs.readFileSync('snapshot-functions/alimtalk-contract.js','utf8'),contract);for(const file of ['Index.html','docs/index.html']){const html=fs.readFileSync(file,'utf8');assert(html.includes(contract));assert(html.includes(ui));assert(html.includes('TimetableAlimtalk.exclusion({status:parsed.status})'));assert(html.includes('cardAlimtalkSelections[cardAlimtalkKey()]||null'));assert(html.includes('api:cardAlimtalkApi'));assert(html.includes('TimetableAlimtalkReviewUI.mount'));assert(!html.includes('ALIMTALK_NOT_CONFIGURED')); }});

test('provider receipt survives a transient result-store failure without a second send',async()=>{
 const f=setup(),original=f.deps.store.update;let calls=0;
 f.deps.store.update=(id,fn)=>{if(++calls===1)throw Error('temporary write failure');return original(id,fn);};
 const p=await f.service.preview('',f.input),r=await f.service.send('',{previewId:p.previewId});
 assert.equal(f.sent.length,1);assert.equal(r.results[0].messageId,'mock-message-1');assert.equal(r.results[0].groupId,'mock-group-1');assert.equal(r.results[0].requestErrorCode,'RECEIPT_SAVE_INTERRUPTED');
 f.deps.provider.lookup=async({key,messageId,groupId})=>({key,messageId,groupId,statusCode:'4000'});
 assert.equal((await f.service.reconcile('',r.results[0].id)).state,'DELIVERED');assert.equal(f.sent.length,1);
});

test('staff may acknowledge the reviewed time memo for one individual preview and only its current schedule',async()=>{
 const {parseSnapshot}=require('../snapshot-functions/alimtalk-grid'),f=fixture();
 const date='2026-11-14',note='11/14(토) 하루만 기존 11-14시 수업이나, 10-13시 구성';
 const grid={},owners={};
 for(let h=8;h<=23;h++){grid[h]=[[]];owners[h]=[[]];}
 for(const h of [10,11,12,16,17,18])grid[h]=[['개별 사탐 검증T','가학생 가상중2 신규생'+(h<13?' '+note:'')]];
 const now=Date.parse(date+'T00:00:00Z');
 const src=parseSnapshot({schema:1,date,sheet:'11/14(토)',capturedAt:now,data:{headers:['6강의실'],version:'v1',grid},owners,rooms:{rooms:['6강의실'],rows:[]}},now);
 f.student.lessons=src.entries.map(e=>({...e.lesson,studentId:f.student.id}));
 f.day.date=date;f.input.date=date;
 const parent=createService(f.deps),student=createService({...f.deps,kind:'student-daily-lessons'});
 let priorKey;
 for(const service of [parent,student]){
  const held=await service.preview('',f.input),row=held.rows[0];
  assert.deepEqual(row.reasons,['시간 메모 확인 필요']);assert.deepEqual(row.memoReview.notes,[note]);
  assert.match(row.text,/10:00–13:00/);assert.match(row.text,/16:00–19:00/);assert(!row.text.includes('기존'));
  await assert.rejects(service.send('',{previewId:held.previewId}),{code:'HELD'});
  if(priorKey)assert.notEqual(priorKey,row.memoReview.key);
  priorKey=row.memoReview.key;f.input.targets[0].reviewedMemo=priorKey;
  const approved=await service.preview('',f.input);assert.equal(approved.counts.messages,1);
  f.student.lessons[0].timeNoteText+=' 수정';
  assert.equal((await service.send('',{previewId:approved.previewId})).changed,true);
  f.student.lessons[0].timeNoteText=note;f.student.lessons[0].room='';
  assert((await service.preview('',f.input)).rows[0].reasons.includes('필수 수업 정보 누락'));
  f.student.lessons[0].room='6강의실';
 }
 assert.equal(f.sent.length,0);
 const result=await student.send('',{previewId:(await student.preview('',f.input)).previewId});
 assert.equal(result.results[0].reviewedTimeMemo,priorKey);assert.equal(f.sent.length,1);
});


test('saved memo review survives service restart, audience/operator switch and harmless note/source changes',async()=>{
 const f=fixture();f.lesson.reviewReasons=['시간 메모 확인 필요'];f.lesson.timeNoteText='오늘만 16–17시';
 const service=createService(f.deps),p=await service.preview('',f.input);
 await service.saveMemoReview('',{previewId:p.previewId,confirmed:true});assert.equal(f.sent.length,0);
 f.lesson.timeNoteText='문구만 보완';f.day.revision='new-source';f.day.mappingRevision='new-map';f.lesson.sourceId='moved-cell';
 const other=createService({...f.deps,kind:'student-daily-lessons',authorize:async()=>({...f.actor,uid:'other'})});
 const next=await other.preview('',f.input);assert.equal(next.rows[0].memoReview.persisted,true);assert.equal(next.counts.messages,1);
 f.student.recipients=[];const missing=await other.preview('',f.input);assert.equal(missing.counts.messages,0);assert(!missing.rows[0].reasons.includes('시간 메모 확인 필요'));
 assert.equal(f.sent.length,0);
});
test('saved memo review expires only for changed lesson content and never clears other holds',async()=>{
 for(const [field,value] of Object.entries({start:'15:00',end:'18:00',subject:'국어',teacher:'다른강사',building:'2관',room:'7강의실',type:'개별',status:'오늘만',todayOnly:true})){
  const f=fixture();f.lesson.reviewReasons=['시간 메모 확인 필요'];f.lesson.timeNoteText='시간 확인';const service=createService(f.deps);
  const p=await service.preview('',f.input);await service.saveMemoReview('',{previewId:p.previewId,confirmed:true});
  f.lesson[field]=value;const q=await service.preview('',f.input);assert(q.rows[0].reasons.includes('시간 메모 확인 필요'),field);
  assert.equal(f.sent.length,0);
 }
 const f=fixture();f.lesson.reviewReasons=['시간 메모 확인 필요'];f.lesson.timeNoteText='시간 확인';const service=createService(f.deps);
 await service.saveMemoReview('',{previewId:(await service.preview('',f.input)).previewId,confirmed:true});
 f.student.holdReasons=['CONTACT_CLEARANCE_REQUIRED'];assert.equal((await service.preview('',f.input)).counts.messages,0);
 f.student.holdReasons=[];f.lesson.reviewReasons.push('강사 메모 확인 필요');assert((await service.preview('',f.input)).rows[0].reasons.includes('강사 메모 확인 필요'));
 f.lesson.reviewReasons=['시간 메모 확인 필요'];f.day.date='2026-10-29';f.lesson.date=f.day.date;f.input.date=f.day.date;
 assert((await service.preview('',f.input)).rows[0].reasons.includes('시간 메모 확인 필요'));
});
test('memo save is actor-bound, explicitly confirmed, revalidates displayed content and authorization',async()=>{
 for(const scenario of ['unchecked','otherActor','staleSchedule','staleNote','expired','revoked']){
  const f=fixture();let tick=1000;f.deps.now=()=>tick;f.lesson.reviewReasons=['시간 메모 확인 필요'];f.lesson.timeNoteText='시간 확인';
  const service=createService(f.deps),p=await service.preview('',f.input);let saving=service;
  if(scenario==='otherActor')saving=createService({...f.deps,authorize:async()=>({...f.actor,uid:'other'})});
  if(scenario==='staleSchedule')f.lesson.end='18:00';if(scenario==='staleNote')f.lesson.timeNoteText+=' 수정';
  if(scenario==='expired')tick+=300001;if(scenario==='revoked')f.actor.active=false;
  await assert.rejects(saving.saveMemoReview('',{previewId:p.previewId,confirmed:scenario!=='unchecked'}));
  assert.equal(await f.deps.store.memoReview('banpo',f.input.date,f.student.id),undefined);assert.equal(f.sent.length,0);
 }
});

test('webhook bulk storage reads distinct deliveries in chunks and skips unknown and unchanged records',async()=>{
 const {firestoreStore}=require('../snapshot-functions/alimtalk-store'),reads=[],writes=[];
 const db={collection:()=>({doc:id=>({id})}),runTransaction:async fn=>fn({
  getAll:async(...refs)=>{reads.push(refs.length);return refs.map(ref=>({ref,id:ref.id,exists:ref.id!=='missing',data:()=>({state:'PROCESSING'})}));},
  set:(ref,value)=>writes.push([ref.id,value.state])
 })};
 const ids=['missing','done',...Array.from({length:133},(_,i)=>String(i))];
 await firestoreStore(db).updateWebhookRecords(ids,(id,old)=>id==='done'?old:{state:'DELIVERED'});
 assert.deepEqual(reads,[100,35]);assert.equal(writes.length,133);
});

test('one eligible recipient can be prepared on the first read, and a later changed number needs a new preview',async()=>{
 const f=setup(),target=f.input.targets[0];
 f.student.recipients[0].id='mother';target.recipientIds=[];f.input.selectOnlyRecipient=true;
 const p=await f.service.preview('',f.input);
 assert.equal(p.counts.messages,1);assert.equal(p.rows[0].recipients[0].id,'mother');
 f.student.recipients[0].phone='01000000003';
 const changed=await f.service.send('',{previewId:p.previewId});
 assert.equal(changed.requiresNewPreview,true);
 f.student.recipients.push({...f.student.recipients[0],id:'father',phone:'01000000004'});
 assert.equal((await f.service.preview('',f.input)).counts.messages,0);assert.equal(f.sent.length,0);
});
