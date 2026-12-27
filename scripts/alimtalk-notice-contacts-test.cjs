'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createRuntime}=require('../snapshot-functions/alimtalk-runtime');
const R=require('../snapshot-functions/alimtalk-contract');
const {createStudentAdapter,contacts,withStudentDirectory}=require('../snapshot-functions/alimtalk-students');
const {applyNoticeContacts,validRecord}=require('../snapshot-functions/alimtalk-notice-contacts');
function memoryDb(seed){
 const data=new Map(Object.entries(seed));let chain=Promise.resolve();
 const snap=(id,v)=>({id,exists:v!==undefined,data:()=>structuredClone(v)});
 const doc=path=>({id:path.split('/').at(-1),path,get:async()=>snap(path.split('/').at(-1),data.get(path)),create:async v=>{assert(!data.has(path));data.set(path,structuredClone(v));}});
 const query=(c,filters=[],limit=Infinity)=>({doc:id=>doc(c+'/'+id),select:()=>query(c,filters,limit),where:(k,op,v)=>query(c,[...filters,[k,op,v]],limit),limit:n=>query(c,filters,n),get:async()=>{const docs=[...data].filter(([p,v])=>p.startsWith(c+'/')&&filters.every(([k,op,x])=>op==='=='?v[k]===x:op==='array-contains'?(v[k]||[]).includes(x):op==='in'?x.includes(v[k]):false)).slice(0,limit).map(([p,v])=>snap(p.split('/').at(-1),v));return {docs,size:docs.length};}});
 return {data,collection:c=>query(c),runTransaction:fn=>{const p=chain.then(async()=>{const writes=[];const result=await fn({get:r=>r.get(),update:(r,v)=>writes.push([r.path,{...data.get(r.path),...v}]),set:(r,v)=>writes.push([r.path,v]),create:(r,v)=>{assert(!data.has(r.path));writes.push([r.path,v]);}});for(const [p,v]of writes)data.set(p,structuredClone(v));return result;});chain=p.catch(()=>{});return p;}};
}
function fixture({guest=false,missing=false}={}){
 let now=Date.parse('2026-11-14T07:00:00Z');const date='2026-11-15',name='가상학생';
 const grid={},owners={};for(let h=8;h<=23;h++){grid[h]=[[]];owners[h]=[[]];}grid[19]=[['특강 한국사 검증T',name+' 가상고3 오늘만']];
 const snapshot={schema:1,date,sheet:'11/15(일)',capturedAt:now,data:{headers:['1강의실'],version:'v1',grid},owners,rooms:{rooms:['1강의실'],rows:[]}};
 const seed={'users/admin':{status:'ACTIVE',role:'ADMIN'},'userAppAccess/admin':{apps:{deskPortal:true,liveTimetable:true}},'intranetStaffScopes/admin':{enabled:true,campusId:'banpo'},'liveTimetableSnapshotJobs/catalog':{sheets:['11/15(일)']}};
 if(!guest)seed['students/s1']={name,school:'가상고',grade:'3',status:'INACTIVE',...(!missing?{studentContact:'01000000001',motherContact:'01000000002'}:{})};
 const db=memoryDb(seed),sent=[];
 const request=async(url,options)=>{
  if(url.includes('/macros/'))return {ok:true,json:async()=>({ok:true,sheets:[snapshot.sheet],snapshots:[snapshot]})};
  if(options.method==='GET')return {ok:true,json:async()=>({templateId:R.templateId,channelId:R.pfId,name:R.templateName,status:'APPROVED',content:R.content})};
  assert.equal(url,'https://api.solapi.com/messages/v4/send-many/detail');const messages=JSON.parse(options.body).messages;sent.push(...messages);
  return {ok:true,json:async()=>({groupInfo:{groupId:'g'},messageList:messages.map((m,i)=>({messageId:'m'+i,customFields:m.customFields,statusCode:'2000'}))})};
 };
 const handler=createRuntime({db,auth:{verifyIdToken:async()=>({uid:'admin'})},sourceUrl:'https://script.google.com/macros/s/mock/exec',sourceSecret:'x'.repeat(32),apiKey:'test',apiSecret:'test',fallbackFrom:'0212345678',request,now:()=>now});
 const api=async(action,input)=>{let code=200,result;await handler({method:'POST',path:'/',headers:{origin:'https://sedubanpo.github.io',authorization:'Bearer synthetic','content-type':'application/json'},body:{action,input}}, {set(){},status(c){code=c;return this;},json(v){result=v;return this;}});return {code,...result};};
 async function form(){const result=await api('noticeContactOptions',{date,name});assert.equal(result.code,200);const c=result.candidates[0];return {...c,date,name,studentId:c.id,sourceFingerprint:result.sourceFingerprint,temporary:{},confirmed:true};}
 return {db,api,form,date,name,snapshot,sent};
}
test('stopped student: explicitly confirm the day, use registration contacts in both audiences, keep status unchanged',async()=>{
 const f=fixture();let r=await f.api('batchRoster',{date:f.date,audience:'student'});assert(r.rows.every(r=>r.issue));
 const input=await f.form();assert.equal(input.inactive,true);assert(!JSON.stringify(input).includes('01000000001'));
 assert.equal((await f.api('saveNoticeContacts',input)).code,200);
 for(const [audience,phone] of [['student','01000000001'],['guardian','01000000002']]){
  const p=await f.api('batchPreview',{date:f.date,audience,mode:'unsent'});assert.equal(p.items.length,1);assert.equal(p.items[0].studentId,'s1');
  const sent=await f.api('batchSend',{date:f.date,audience,mode:'unsent',previewId:p.previewId,tickets:p.items.map(i=>i.ticket),confirmed:true});assert.equal(sent.code,200);assert.equal(f.sent.at(-1).to,phone);
 }
 assert.equal(f.db.data.get('students/s1').status,'INACTIVE');
});
for(const guest of [false,true])test((guest?'unregistered guest':'stopped student')+': missing phone can be saved per relationship and used in preview',async()=>{
 const f=fixture({guest,missing:true}),input=await f.form();input.temporary={student:'010-0000-0003',mother:'01000000004'};
 const saved=await f.api('saveNoticeContacts',input);assert.equal(saved.code,200);
 for(const audience of ['student','guardian']){const p=await f.api('batchPreview',{date:f.date,audience,mode:'unsent'});assert.equal(p.items.length,1);assert.match(p.items[0].masked,audience==='student'?/0003$/:/0004$/);}
 const form=await f.form();assert(form.choices.find(c=>c.id==='student').temporary);assert(!JSON.stringify(form).includes('01000000003'));
 const records=[...f.db.data].filter(([k])=>k.startsWith('timetableAlimtalkReviewHistory/'));assert(records.length);assert(!JSON.stringify(records).includes('01000000003'));
 if(guest)assert(![...f.db.data.keys()].some(k=>k.startsWith('students/')));
 assert.equal(f.sent.length,0);
});
test('temporary phone modification invalidates previous batch tickets before provider send',async()=>{
 const f=fixture({missing:true});let input=await f.form();input.temporary={student:'01000000003'};assert.equal((await f.api('saveNoticeContacts',input)).code,200);
 const p=await f.api('batchPreview',{date:f.date,audience:'student',mode:'unsent'});
 input=await f.form();input.temporary={student:'01000000005'};assert.equal((await f.api('saveNoticeContacts',input)).code,200);
 const result=await f.api('batchSend',{date:f.date,audience:'student',mode:'unsent',previewId:p.previewId,tickets:p.items.map(i=>i.ticket),confirmed:true});assert.notEqual(result.code,200);assert.equal(f.sent.length,0);
});
test('unknown relationship, bad phone, missing confirmation and overriding registration phone rejected',async()=>{
 for(const patch of [{temporary:{student:'010999'}},{temporary:{other:'01000000003'}},{confirmed:false},{temporary:{student:'01000000003'}}]){
  const f=fixture(),input=await f.form();Object.assign(input,patch);const r=await f.api('saveNoticeContacts',input);assert.notEqual(r.code,200);assert.equal(f.sent.length,0);assert(![...f.db.data.keys()].some(k=>k.startsWith('timetableNoticeContacts/')));
 }
});
test('source, contact, identity and concurrent changes fail before saving',async()=>{
 for(const kind of ['source','phone','identity','concurrent']){
  const f=fixture(),input=await f.form();
  if(kind==='source')f.snapshot.data.grid[20]=[['특강 한국사 검증T',f.name+' 가상고3 오늘만']];
  if(kind==='phone')f.db.data.get('students/s1').motherContact='01000000009';
  if(kind==='identity')f.db.data.get('students/s1').school='다른고';
  if(kind==='concurrent')assert.equal((await f.api('saveNoticeContacts',input)).code,200);
  assert.notEqual((await f.api('saveNoticeContacts',input)).code,200,kind);
 }
});
test('lesson memo holds stay held after contacts are saved',async()=>{
 const f=fixture();f.snapshot.data.grid[19][0][1]+=' 19:30-21:30 수업';const input=await f.form();assert.equal((await f.api('saveNoticeContacts',input)).code,200);
 const p=await f.api('batchPreview',{date:f.date,audience:'student',mode:'unsent'});assert.equal(p.items.length,0);assert(p.rows.some(r=>r.issue.includes('시간 메모')));
});
test('same-name candidates require explicit identity and cannot use mismatching school',async()=>{
 const f=fixture();f.db.data.set('students/s2',{name:f.name,school:'다른고',grade:'3',status:'INACTIVE',studentContact:'01000000008'});
 const opts=await f.api('noticeContactOptions',{date:f.date,name:f.name});assert.equal(opts.candidates.length,2);assert.equal(opts.candidates.filter(c=>c.matches).length,1);
 const input=await f.form();input.studentId='s2';assert.equal((await f.api('saveNoticeContacts',input)).code,'STUDENT_SCHOOL_MISMATCH');
});
test('registration contact has priority; date/identity mismatch never grants temporary attendance',async()=>{
 const student={id:'s',identityRevision:'i',registrationInactive:true,recipients:contacts({studentContact:'01000000001'})},actor={academyId:'banpo'},date='2026-11-15';
 const record={academyId:'banpo',date,studentId:'s',identityRevision:'i',checkedBy:'a',checkedAt:1,confirmed:true,revision:'r',recipients:{student:{phone:'01000000002'}}};
 assert.equal(applyNoticeContacts(student,record).recipients[0].phone,'01000000001');assert(validRecord(record,actor,date,student));assert(!validRecord(record,actor,'2026-11-16',student));assert(!validRecord(record,actor,date,{...student,identityRevision:'changed'}));
 const load=withStudentDirectory({loadMappedDay:async()=>({students:[{id:'s',mappingVerified:true,mappingRevision:'m'}]}),resolveStudent:async()=>student,readClearance:async()=>null,readNoticeContacts:async()=>record});
 assert((await load(actor,'2026-11-16',['s'])).students[0].holdReasons.includes('TEMPORARY_ATTENDANCE_REQUIRED'));
});
test('teacher, disabled, deleted and wrong campus cannot use temporary contacts',async()=>{
 const f=fixture();f.db.data.get('users/admin').role='TEACHER';assert.equal((await f.api('noticeContactOptions',{date:f.date,name:f.name})).code,'FORBIDDEN');
 for(const patch of [{disabled:true},{isDeleted:true},{campusId:'other'},{status:'UNKNOWN'}]){const resolve=createStudentAdapter({allowInactiveNotices:true,readStudent:async()=>({name:'가상',status:'INACTIVE',...patch}),findMappings:async()=>[]});await assert.rejects(resolve('s'),{code:'STUDENT_NOT_ACTIVE'});}
});
test('removing the last temporary number holds the student and invalidates prepared tickets',async()=>{
 const f=fixture({missing:true});let input=await f.form();input.temporary={student:'01000000003'};assert.equal((await f.api('saveNoticeContacts',input)).code,200);
 const prepared=await f.api('batchPreview',{date:f.date,audience:'student',mode:'unsent'});
 input=await f.form();input.temporary={};assert.equal((await f.api('saveNoticeContacts',input)).code,200);
 const preview=await f.api('batchPreview',{date:f.date,audience:'student',mode:'unsent'});assert.equal(preview.items.length,0);
 const send=await f.api('batchSend',{date:f.date,audience:'student',mode:'unsent',previewId:prepared.previewId,tickets:prepared.items.map(i=>i.ticket),confirmed:true});assert.notEqual(send.code,200);assert.equal(f.sent.length,0);
});
test('inactive flags change identity proof even when status remains ACTIVE',async()=>{
 const doc={name:'가상학생',status:'ACTIVE',school:'가상고',grade:'3'};
 const resolve=createStudentAdapter({allowInactiveNotices:true,readStudent:async()=>doc,findMappings:async()=>[]});
 const active=await resolve('s');doc.isActive=false;const inactive=await resolve('s');assert(inactive.registrationInactive);assert.notEqual(active.identityRevision,inactive.identityRevision);
});
test('same-name stopped and active records remain selectable and an explicit daily choice prepares only that student',async()=>{
 const f=fixture();f.db.data.set('students/s2',{name:f.name,school:'가상고',grade:'3',status:'ACTIVE',studentContact:'01000000008'});
 const opts=await f.api('noticeContactOptions',{date:f.date,name:f.name});assert.equal(opts.candidates.filter(c=>c.matches).length,2);
 const input=await f.form();assert.equal((await f.api('saveNoticeContacts',input)).code,200);
 const p=await f.api('batchPreview',{date:f.date,audience:'student',mode:'unsent'});assert.equal(p.items.length,1);assert.equal(p.items[0].studentId,'s1');
});
test('deleted or foreign-campus registry entries cannot be bypassed by creating a guest',async()=>{
 for(const patch of [{isDeleted:true},{disabled:true},{campusId:'other'}]){const f=fixture();Object.assign(f.db.data.get('students/s1'),patch);const r=await f.api('noticeContactOptions',{date:f.date,name:f.name});assert.notEqual(r.code,200);assert(!r.candidates);}
});

test('mixed-case timetable lessons use a single directory ID, complete preview, and distinct homonyms',async()=>{
 const f=fixture(),base=f.name,reg=f.db.data.get('students/s1');
 f.db.data.set('students/s1',{...reg,name:base+'B',status:'ACTIVE'});
 f.db.data.set('students/s2',{...reg,name:base+'c',status:'ACTIVE'});
 f.snapshot.data.grid[13]=[['개별 수학 검증T',base+'b 가상고3 첫수업']];
 f.snapshot.data.grid[19]=[['개별 국어 강사T',base+'B 가상고3 정규',base+'C 가상고3 첫수업']];
 const roster=await f.api('batchRoster',{date:f.date,audience:'guardian'});
 assert.equal(roster.code,200);
 assert.deepEqual(roster.rows.map(r=>[r.studentId,r.name,r.issue]),[['s1',base+'b',''],['s2',base+'c','']]);
 const preview=await f.api('preview',{date:f.date,targets:[{studentId:'s1',recipientIds:['mother']}]});
 assert.equal(preview.code,200);
 const notice=JSON.stringify(preview.rows[0]);
 assert.match(notice,/13:00–14:00/);assert.match(notice,/19:00–20:00/);
 const options=await f.api('noticeContactOptions',{date:f.date,name:base+'b'});
 assert.equal(options.candidates[0].matches,true);assert.equal(options.lessons.length,2);
 f.db.data.set('students/duplicate',{...reg,name:base+'b',status:'ACTIVE'});
 const ambiguous=await f.api('batchRoster',{date:f.date,audience:'guardian'});
 assert.match(ambiguous.rows.find(r=>r.name===base+'b').issue,/동명이인/);
 assert.equal(f.sent.length,0);
});
test('registered number can select direct LMS; stale tickets stop, guardian keeps Kakao, new numbers use the default',async()=>{
 const f=fixture(),ctx={date:f.date,audience:'student',mode:'unsent'};
 const form=await f.form();
 assert.equal((await f.api('saveNoticeContacts',form)).code,200);
 const old=await f.api('batchPreview',ctx);
 const change=(v,channel)=>f.api('saveNoticeChannel',{...form,relation:'student',channel,contactVersion:v});
 const updated=await change(form.contactVersion,'LMS');
 assert.equal(updated.code,200);
 assert.equal((await change(form.contactVersion,'ATA')).code,'CONTACT_CHANGED');
 const current=await f.form();
 assert.equal(current.choices.find(r=>r.id==='student').channel,'LMS');
 assert.equal(current.choices.find(r=>r.id==='mother').channel,'ATA');
 assert.equal((await f.api('batchSend',{...ctx,previewId:old.previewId,tickets:old.items.map(i=>i.ticket),confirmed:true})).code,'BATCH_CHANGED');
 assert.equal(f.sent.length,0);
 const single=await f.api('studentPreview',{date:f.date,targets:[{studentId:'s1',recipientIds:['student']}]});
 assert.equal(single.rows[0].recipients[0].channel,'LMS');
 const fresh=await f.api('batchPreview',ctx);assert.equal(fresh.items[0].channel,'LMS');
 assert.equal((await f.api('batchSend',{...ctx,previewId:fresh.previewId,tickets:fresh.items.map(i=>i.ticket),confirmed:true})).code,200);
 assert.equal(f.sent[0].type,'LMS');assert.equal(f.sent[0].text,single.rows[0].messageText);assert.equal(f.sent[0].text,fresh.items[0].text);
 assert(!f.sent[0].kakaoOptions&&!f.sent[0].replacements);
 const g=await f.api('preview',{date:f.date,targets:[{studentId:'s1',recipientIds:['mother']}]});
 assert.equal((await f.api('send',{previewId:g.previewId})).code,200);assert.equal(f.sent[1].type,'ATA');assert.equal(f.sent[1].replacements[0].type,'LMS');
 assert.equal((await change(updated.contactVersion,'ATA')).code,200);
 assert.equal((await f.api('batchPreview',ctx)).items.length,0);
 assert.equal((await change((await f.form()).contactVersion,'LMS')).code,200);
 f.db.data.get('students/s1').studentContact='01000000008';
 assert.equal((await f.form()).choices.find(r=>r.id==='student').channel,'ATA');
});
test('staff can select a directory student for an unlabelled day; only unchanged reviewed lessons become sendable',async()=>{
 const f=fixture();f.snapshot.data.grid[19][0][1]=f.name+' 오늘만';
 const form=await f.form();assert.equal(form.matches,true);
 assert.equal((await f.api('saveNoticeContacts',form)).code,'STUDENT_SCHOOL_MISMATCH');
 assert.equal((await f.api('saveNoticeContacts',{...form,confirmRecommended:true})).code,200);
 const request={date:f.date,audience:'guardian',mode:'unsent'};
 const result=await f.api('batchPreview',request);assert.equal(result.items.length,1,JSON.stringify(result.rows));
 f.snapshot.data.grid[20]=[[...f.snapshot.data.grid[19][0]]];
 f.snapshot.data.version='v2';
 assert.equal((await f.api('batchPreview',{...request,gridVersion:'v2'})).code,'SNAPSHOT_OUTDATED');
 f.snapshot.capturedAt++;
 await require('../snapshot-functions/core').save(f.db,f.snapshot,f.snapshot.capturedAt);
 assert.equal((await f.api('batchPreview',request)).items.length,0);
 assert.equal(f.sent.length,0);
});
for(const [guest,school] of [[false,''],[true,''],[false,'KIS제주2012'],[true,'KIS제주2012'],[true,'가상국제G7']])test('newcomer guardian review '+JSON.stringify({guest,school}),async()=>{
 const f=fixture({guest});f.snapshot.data.grid[19]=[[]];
 for(const hour of [14,15])f.snapshot.data.grid[hour]=[['수학 1:1 검증T',[f.name,school,'신규생'].filter(Boolean).join(' ')]];
 if(!guest && school==='KIS제주2012'){
  const otherSchool=await f.form();assert.equal(otherSchool.matches,false);
  assert.equal((await f.api('saveNoticeContacts',{...otherSchool,confirmRecommended:true})).code,'STUDENT_SCHOOL_MISMATCH');
  assert.equal(f.sent.length,0);
  Object.assign(f.db.data.get('students/s1'),{school:'KIS제주',grade:'2012'});
 }
 const input=await f.form();assert(input.matches);
 const before=await f.api('batchPreview',{date:f.date,audience:'guardian',mode:'unsent'});assert(!before.items?.length);
 input.confirmRecommended=true;if(guest)input.temporary={mother:'01000000004'};
 assert.equal((await f.api('saveNoticeContacts',input)).code,200);
 const p=await f.api('batchPreview',{date:f.date,audience:'guardian',mode:'unsent'});
 assert.equal(p.items.length,1);assert.equal(p.items[0].studentId,input.studentId);
 const send=await f.api('batchSend',{date:f.date,audience:'guardian',mode:'unsent',previewId:p.previewId,tickets:p.items.map(i=>i.ticket),confirmed:true});
 assert.equal(send.code,200);assert.equal(f.sent[0].to,guest?'01000000004':'01000000002');
 assert.match(JSON.stringify(f.sent[0]),/14:00–16:00/);
});

test('two international school lessons appear once in both rosters and previews, with no alias or name-only match',async()=>{
 const f=fixture(),core=require('../snapshot-functions/core');
 const {date,snapshot,db,name}=f;
 const student=db.data.get('students/s1');
 Object.assign(student,{status:'ACTIVE',school:'가상국제',grade:'G7'});
 db.data.set('students/old',{...student,status:'MERGED',isAlias:true,mergedInto:'s1'});
 snapshot.data.headers=['3관 1강의실'];
 snapshot.data.grid[19]=[[]];
 for(const hour of [17,18])snapshot.data.grid[hour]=[['영어\t개별\t검증T',name+' 가상국제G7 정규 11/15(일)확정']];
 await core.save(db,snapshot,snapshot.capturedAt);
 for(const sourceMode of ['snapshot','live'])for(const audience of ['guardian','student']){
  const request={date,audience,sourceMode,sheetHint:snapshot.sheet};
  const roster=await f.api('batchRoster',request);
  assert.equal(roster.code,200);
  assert.equal(roster.sourceProblem,undefined);
  assert.equal(roster.rows.length,1);
  const [row]=roster.rows;
  assert.equal(row.studentId,'s1');
  assert.equal(row.state,'unsent');
  assert.equal(row.building,'3관');
  assert.match(row.policyPreview,/영어 정규 17:00–19:00/);
  const preview=await f.api('batchPreview',{...request,mode:'unsent'});
  assert.deepEqual(preview.items.map(item=>item.relation),[audience==='guardian'?'모':'학생']);
  assert.match(preview.items[0].text,/영어 정규 17:00–19:00/);
 }
 for(const changes of [{school:'다른학교',grade:'G7'},{school:'가상국제',grade:'G8'},{school:'가상국제',grade:'G7'}]){
  Object.assign(student,changes);
  if(student.grade==='G7'&&student.school==='가상국제')db.data.set('students/second',{...student});
  const ctx={date,audience:'guardian',sourceMode:'snapshot'};
  const roster=await f.api('batchRoster',ctx);
  assert.equal(roster.rows.length,1);
  assert.ok(roster.rows[0].issue);
  assert.deepEqual((await f.api('batchPreview',{...ctx,mode:'unsent'})).items,[]);
 }
 assert.equal(f.sent.length,0);
});

test('malformed lessons are searchable in both audiences but never generate partial or guessed sends',async()=>{
 const f=fixture(),{snapshot,db,name,date}=f;
 const student=db.data.get('students/s1');student.status='ACTIVE';
 db.data.set('students/s2',{...student,name:name+'b'});
 db.data.set('students/s3',{...student,name:'다른학생'});
 snapshot.data.grid[17]=[['수학 개별 검증T',name+' 저 정규',name+' b 가상고 보충','다른학생 가상고3 정규','취소학생 잘못 결석예고']];
 snapshot.data.grid[18]=[['자기주도학습','나학생',name+' B 가상고 보충']];
 await require('../snapshot-functions/core').save(db,snapshot,snapshot.capturedAt);
 for(const sourceMode of ['snapshot','live'])for(const audience of ['guardian','student']){
  const ctx={date,sourceMode,audience,sheetHint:snapshot.sheet};
  const roster=await f.api('batchRoster',ctx);
  assert.equal(roster.code,200);
  assert.deepEqual(roster.rows.map(r=>r.name).sort(),[name,name+'b','다른학생','나학생'].sort());
  for(const r of roster.rows.filter(r=>r.name!=='다른학생')){
   assert.match(r.issue,/원본 시간표/);
   assert(!r.policyPreview&&!r.schoolChoices&&!r.studentId);
  }
  assert.match(roster.rows.find(r=>r.name===name+'b').issue,/17:00, 18:00/);
  const plan=await f.api('batchPreview',{...ctx,mode:'unsent'});
  assert.deepEqual(plan.items.map(i=>i.studentId),['s3']);
 }
 assert.deepEqual(f.sent,[]);
});
