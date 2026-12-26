'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createLinkResolver}=require('../snapshot-functions/alimtalk-links');
const {firestoreReviewStore}=require('../snapshot-functions/alimtalk-review-store');
const {hash}=require('../snapshot-functions/alimtalk-service');
const {verifiedStudentDay}=require('../snapshot-functions/alimtalk-verified-day');
const {withStudentDirectory}=require('../snapshot-functions/alimtalk-students');
global.fetch=()=>{throw Error('OUTBOUND_FORBIDDEN');};
function memoryDb(){const data=new Map();let chain=Promise.resolve();const snap=(path)=>({id:path.split('/').at(-1),data:()=>structuredClone(data.get(path))});const doc=path=>({path,id:path.split('/').at(-1),get:async()=>snap(path)});const query=(c,filters=[],limit=Infinity)=>({doc:id=>doc(c+'/'+id),where:(key,op,value)=>query(c,[...filters,[key,value]],limit),limit:n=>query(c,filters,n),get:async()=>{const docs=[...data.keys()].filter(k=>k.startsWith(c+'/')&&filters.every(([key,v])=>data.get(k)[key]===v)).slice(0,limit).map(snap);return {docs,size:docs.length};}});return {data,collection:c=>query(c),runTransaction:fn=>{const run=chain.then(async()=>{const writes=[];const out=await fn({get:r=>r.get(),set:(r,v)=>writes.push([r.path,v]),create:(r,v)=>{assert(!data.has(r.path));writes.push([r.path,v]);}});writes.forEach(([k,v])=>data.set(k,structuredClone(v)));return out;});chain=run.catch(()=>{});return run;}};}
async function setup(){const db=memoryDb(),store=firestoreReviewStore(db),actor={uid:'staff',academyId:'banpo'},student={id:'s1',name:'가학생',school:'가상중',grade:'2',identityRevision:'identity-1',recipients:[{id:'mother',relation:'모',verified:true,phone:'01000000001'},{id:'student',relation:'학생',verified:true,phone:'01000000002'}]};let candidates=['s1'];const source={academyId:'banpo',date:'2026-11-08',complete:true,revision:'v2',capturedAt:200,entries:[{id:'new-cell',fingerprint:'new-fp',sourceName:'가학생',sourceSchool:'가상중2',lesson:{status:'정규'}}]};await store.saveMapping({academyId:'banpo',date:'2026-11-07',studentId:'s1',revision:'human-proof',verifiedBy:'staff',verifiedAt:100,identityRevision:student.identityRevision,entries:[{id:'old-cell',fingerprint:'old-fp'}]},null);const resolveStudent=async()=>structuredClone(student);const link=createLinkResolver({store,resolveStudent,findCandidates:async()=>candidates,now:()=>200});return {db,store,actor,student,source,link,resolveStudent,candidates:x=>candidates=x};}
test('confirmed legacy identity survives new dates and class changes without daily confirmation',async()=>{const x=await setup();const s=await x.link(x.actor,x.source);assert.deepEqual(s.linkIssues,{});assert.deepEqual(s.linkedStudentIds,['s1']);const proof=await x.store.rememberedMapping('banpo','s1');assert.equal(proof.date,'identity');assert.equal(proof.verifiedBy,'staff');const m=await x.store.mapping('banpo',s.date,'s1');assert(m.reusedIdentity);assert.equal(m.entries[0].id,'new-cell');const day=await verifiedStudentDay({actor:x.actor,date:s.date,id:'s1',allowUnchangedCells:true,loadSource:async()=>s,resolveStudent:x.resolveStudent,reviewStore:x.store});assert.equal(day.students[0].mappingVerified,true);const size=x.db.data.size;await Promise.all([x.link(x.actor,x.source),x.link(x.actor,x.source)]);assert.equal(x.db.data.size,size);x.source.entries[0].fingerprint='changed-time';x.source.capturedAt=201;await x.link(x.actor,x.source);assert.equal((await x.store.mapping('banpo',s.date,'s1')).entries[0].fingerprint,'changed-time');assert.equal((await x.store.rememberedMapping('banpo','s1')).revision,'human-proof');});
test('directory contacts are refreshed per preview and never copied into the reusable identity',async()=>{const x=await setup();const s=await x.link(x.actor,x.source);const loadMappedDay=()=>verifiedStudentDay({actor:x.actor,date:s.date,id:'s1',allowUnchangedCells:true,loadSource:async()=>s,resolveStudent:x.resolveStudent,reviewStore:x.store});const loader=audience=>withStudentDirectory({loadMappedDay,resolveStudent:x.resolveStudent,readClearance:async()=>null,audience});const before=await loader('student')(x.actor,s.date,['s1']);x.student.recipients[1].phone='01000000003';const after=await loader('student')(x.actor,s.date,['s1']);assert.equal(after.students[0].recipients[0].phone,'01000000003');assert.notEqual(after.students[0].mappingRevision,before.students[0].mappingRevision);assert.equal((await loader('guardian')(x.actor,s.date,['s1'])).students[0].recipients[0].phone,'01000000001');assert(!JSON.stringify(await x.store.rememberedMapping('banpo','s1')).includes('010'));x.student.recipients[1]={id:'student',verified:false,reason:'번호 없음'};const no=await loader('student')(x.actor,s.date,['s1']);assert.equal(no.students[0].recipientIssue,'본인 번호 없음 · 학부모만 안내');});
test('new, duplicate and changed identities stay held even if old date mapping exists',async()=>{for(const scenario of ['new','duplicate','school','identity','canonical']){const x=await setup();if(scenario==='new')x.db.data.clear();if(scenario==='duplicate')x.candidates(['s1','s2']);if(scenario==='school')x.source.entries[0].sourceSchool='다른중2';if(scenario==='identity')x.student.identityRevision='changed';if(scenario==='canonical')x.student.id='s2';const s=await x.link(x.actor,x.source);assert(s.linkIssues['가학생'],scenario);assert.deepEqual(s.linkedStudentIds,[]);assert.equal(await x.store.mapping('banpo',s.date,'s1'),null);}});
test('stale source and conflicting cell ownership cannot overwrite a verified mapping',async()=>{const x=await setup();await x.link(x.actor,x.source);x.source.capturedAt=199;x.source.entries[0].fingerprint='stale';await assert.rejects(x.link(x.actor,x.source),{code:'SOURCE_CHANGED'});assert.equal((await x.store.mapping('banpo',x.source.date,'s1')).entries[0].fingerprint,'new-fp');const y=await setup();await y.store.saveMapping({academyId:'banpo',date:y.source.date,studentId:'s2',revision:'conflicting',entries:[{id:'new-cell',fingerprint:'x'}]},null);assert.match((await y.link(y.actor,y.source)).linkIssues['가학생'],/학생 연결 확인 필요/);assert.equal((await y.store.dayAssignments('banpo',y.source.date))[hash('new-cell')].studentId,'s2');});

test('operator-confirmed academic label is scoped to this identity and exact source label',async()=>{
  const x=await setup();
  const entry=x.source.entries[0];
  entry.sourceSchool='홈스쿨2';
  assert.ok((await x.link(x.actor,x.source)).linkIssues[x.student.name]);
  const review=require('../snapshot-functions/alimtalk-review').createReviewService({
    authorize:async()=>({...x.actor,role:'STAFF',active:true,canSendTimetable:true}),
    loadSource:async()=>x.source, searchStudents:async()=>[{...x.student,status:'ACTIVE'}],
    resolveStudent:x.resolveStudent, store:x.store
  });
  await review.saveMapping('',{date:x.source.date,studentId:x.student.id,sourceRevision:x.source.revision,
    entryIds:[entry.id],confirmed:true,confirmSchoolAlias:true});
  const src=await x.link(x.actor,x.source);
  assert.deepEqual(src.linkIssues,{});
  await verifiedStudentDay({actor:x.actor,date:src.date,id:x.student.id,loadSource:async()=>src,resolveStudent:x.resolveStudent,reviewStore:x.store});
  entry.sourceSchool='홈스쿨3';
  assert.ok((await x.link(x.actor,x.source)).linkIssues[x.student.name]);
});
test('all-absence update refreshes an existing day only, and later reinstatement reuses the identity',async()=>{
 const x=await setup(),e=x.source.entries[0];e.lesson.status='결석예고';await x.link(x.actor,x.source);
 assert.equal(await x.store.mapping('banpo',x.source.date,x.student.id),null);
 e.lesson.status='정규';await x.link(x.actor,x.source);
 e.lesson.status='결석예고';e.fingerprint='absent';await x.link(x.actor,x.source);
 assert.equal((await x.store.mapping('banpo',x.source.date,x.student.id)).entries[0].fingerprint,'absent');
 e.lesson.status='정규';e.fingerprint='back';await x.link(x.actor,x.source);
 assert.equal((await x.store.mapping('banpo',x.source.date,x.student.id)).entries[0].fingerprint,'back');
});

async function movedStudents(){
 const db=memoryDb(),store=firestoreReviewStore(db),actor={uid:'staff',academyId:'banpo'},date='2026-11-12';
 const students=['a','b','c'].map((id,i)=>({id,name:['가학생','나학생','다학생'][i],school:'가상중',grade:'2',identityRevision:'identity-'+id}));
 for(const [i,s] of students.entries())await store.saveMapping({academyId:'banpo',date,studentId:s.id,revision:'old-'+s.id,verifiedBy:'staff',verifiedAt:100,identityRevision:s.identityRevision,sourceRevision:'old',sourceCapturedAt:100,entries:[{id:'cell-'+i,fingerprint:'old-fp-'+s.id}]},null);
 const source={academyId:'banpo',date,complete:true,revision:'new',capturedAt:200,entries:students.map((s,i)=>({id:'cell-'+(i+1),fingerprint:'new-fp-'+s.id,sourceName:s.name,sourceSchool:'가상중2',lesson:{status:'정규'}}))};
 const resolveStudent=async id=>students.find(s=>s.id===id);
 const link=createLinkResolver({store,resolveStudent,findCandidates:async name=>students.filter(s=>s.name===name).map(s=>s.id),now:()=>200});
 return {db,store,actor,source,students,resolveStudent,link};
}
test('room moves release vacated positions atomically across verified students and keep all current lessons',async()=>{
 const x=await movedStudents(),src=await x.link(x.actor,x.source);
 assert.deepEqual(src.linkIssues,{});assert.equal(src.linkedStudentIds.length,3);
 const assignments=await x.store.dayAssignments('banpo',src.date);assert.equal(assignments[hash('cell-0')],undefined);
 for(const s of x.students){const day=await verifiedStudentDay({actor:x.actor,date:src.date,id:s.id,allowUnchangedCells:true,loadSource:async()=>src,resolveStudent:x.resolveStudent,reviewStore:x.store});assert.equal(day.students[0].lessons.length,1);}
 // Idempotent reads and older source revisions cannot reverse the move.
 await x.link(x.actor,x.source);
 await assert.rejects(x.link(x.actor,{...x.source,capturedAt:150}),{code:'SOURCE_CHANGED'});
});
test('a broken identity in a relocation chain keeps dependent students held without stealing positions',async()=>{
 const x=await movedStudents();x.students[2].identityRevision='changed';
 const src=await x.link(x.actor,x.source);assert.equal(src.linkedStudentIds.length,0);assert.equal(Object.keys(src.linkIssues).length,3);
 const assignments=await x.store.dayAssignments('banpo',src.date);assert.equal(assignments[hash('cell-1')].studentId,'b');assert.equal(assignments[hash('cell-2')].studentId,'c');
});
test('a removed student and a dependent hold identify the previous owner and affected lesson',async()=>{
 const x=await movedStudents();
 x.source.entries.pop();
 for(const entry of x.source.entries)Object.assign(entry.lesson,{start:'10:00',building:'본관',room:'4강의실',subject:'수학'});
 const src=await x.link(x.actor,x.source);
 assert.match(src.linkIssues['나학생'],/10:00 본관 4강의실 수학 · 기존 연결 다학생\(현재 시간표에 없음\)/);
 assert.match(src.linkIssues['가학생'],/기존 연결 나학생\(연결 확인 중\)/);
 assert.deepEqual(src.linkedStudentIds,[]);
 x.students.pop();
 const missing=await x.link(x.actor,x.source);
 assert.match(missing.linkIssues['나학생'],/10:00 본관 4강의실 수학 · 기존 연결 다른 학생/);
 assert.deepEqual(missing.linkedStudentIds,[]);
});
test('same-fingerprint ownership conflict is not treated as a room move',async()=>{
 const x=await movedStudents();x.source.entries[0].fingerprint='old-fp-b';
 const src=await x.link(x.actor,x.source);assert(src.linkIssues['가학생']);assert(!src.linkedStudentIds.includes('a'));
});
test('transaction rechecks ownership revision before releasing a vacated position',async()=>{
 const x=await movedStudents();
 const real=x.store.synchronizeMappings;x.store.synchronizeMappings=async(...args)=>{
  const key='timetableStudentMappingDays/'+hash(['banpo',x.source.date,'day']);
  const day=x.db.data.get(key);day.assignments[hash('cell-1')].revision='concurrent-manual-review';
  return real(...args);
 };
 await assert.rejects(x.link(x.actor,x.source),{code:'ENTRY_ALREADY_ASSIGNED'});
 assert.equal((await x.store.mapping('banpo',x.source.date,'a')).revision,'old-a');
});

for(const status of ['신규생','정규'])test(status+' without a prior link qualifies for individual and bulk guardian previews',async()=>{
 const x=await setup();
 x.db.data.clear();
 x.source.entries[0].lesson={...require('./alimtalk-fixture.cjs').fixture().lesson,date:x.source.date,status};
 const loadSource=(actor,date,signal,audience)=>x.link(actor,x.source,audience);
 const loadDay=withStudentDirectory({
  loadMappedDay:(actor,date,[id],signal)=>verifiedStudentDay({
   actor,date,id,signal,audience:'guardian',loadSource,resolveStudent:x.resolveStudent,reviewStore:x.store
  }),resolveStudent:x.resolveStudent,readClearance:async()=>null
 });
 const day=await loadDay(x.actor,x.source.date,[x.student.id]);
 assert.deepEqual(day.students[0].recipients.map(r=>r.id),['mother']);
 const {deps,sent}=require('./alimtalk-fixture.cjs').fixture();
 deps.store.dayHistory=async()=>[];
 const batch=require('../snapshot-functions/alimtalk-batch').createBatch({
  ...deps,loadSource,resolveStudent:x.resolveStudent,reviewStore:x.store
 });
 const args={date:x.source.date,audience:'guardian',mode:'unsent'};
 const preview=await batch.batchPreview('',args);
 assert.deepEqual(preview.items.map(r=>[r.studentId,r.relation]),[['s1','모']]);
 assert.equal((await batch.batchRoster('',args)).rows[0].issue,'');
 assert.deepEqual((await batch.batchPreview('',{...args,audience:'student'})).items.map(r=>[r.studentId,r.relation]),[['s1','학생']]);
 assert.equal(await x.store.rememberedMapping('banpo','s1'),null);
 assert.equal(sent.length,0);
 x.student.recipients[0].verified=false;
 assert.equal((await batch.batchPreview('',args)).items.length,0);
});

test('automatic guardian matching requires a unique active student and free schedule cells',async()=>{
 for(const scenario of ['duplicate','inactive','school','ownership']){
  const x=await setup();
  x.db.data.clear();
  x.source.entries[0].lesson.status='첫수업';
  if(scenario==='duplicate')x.candidates(['s1','s2']);
  if(scenario==='inactive')x.student.registrationInactive=true;
  if(scenario==='school')x.source.entries[0].sourceSchool='다른중2';
  if(scenario==='ownership')await x.store.saveMapping({academyId:'banpo',date:x.source.date,studentId:'other',revision:'existing',entries:[{id:'new-cell',fingerprint:'prior'}]},null);
  await assert.rejects(verifiedStudentDay({
   actor:x.actor,date:x.source.date,id:'s1',audience:'guardian',resolveStudent:x.resolveStudent,reviewStore:x.store,
   loadSource:(actor,date,signal,audience)=>x.link(actor,x.source,audience)
  }),scenario);
 }
});

test('a changed prior identity still requires explicit review of that day only',async()=>{
 const x=await movedStudents();x.source.entries.pop();
 x.students[2].identityRevision='prior-identity-changed';
 const loadSource=(actor,date,signal,audience)=>x.link(actor,x.source,audience);
 const review=require('../snapshot-functions/alimtalk-review').createReviewService({
  authorize:async()=>({...x.actor,role:'STAFF',active:true,canSendTimetable:true}),loadSource,store:x.store
 });
 const preview=await loadSource(x.actor,x.source.date,undefined,'guardian');
 const repair=preview.rowRepairs['나학생'];
 assert.deepEqual(repair.rows.map(r=>[r.previous,r.current]),[['다학생','나학생']]);
 const args={date:x.source.date,audience:'guardian',studentId:'b',token:repair.token};
 await assert.rejects(review.correctRowLinks('',{...args,token:'stale'}),{code:'SOURCE_CHANGED'});
 await review.correctRowLinks('',args);
 const assigned=await x.store.dayAssignments('banpo',args.date);
 assert.equal(assigned[hash('cell-2')].studentId,'b');
 assert.deepEqual((await x.store.mapping('banpo',args.date,'c')).entries,[]);
 const day=await verifiedStudentDay({actor:x.actor,date:args.date,id:'b',audience:'guardian',loadSource,resolveStudent:x.resolveStudent,reviewStore:x.store});
 assert.equal(day.students[0].mappingVerified,true);
 await assert.rejects(review.correctRowLinks('',args),{code:'SOURCE_CHANGED'});
});

async function daySchoolFixture(){
 const x=await setup();
 Object.assign(x.actor,{role:'STAFF',active:true,canSendTimetable:true});
 const entry=x.source.entries[0];
 Object.assign(entry,{sourceSchool:'재수생',originalSchool:'교육청1'});
 Object.assign(entry.lesson,{start:'12:00',end:'13:00',teacher:'가상',type:'개별',subject:'수학',room:'1강의실',building:'1관',date:x.source.date,sourceId:entry.id,reviewReasons:[]});
 const loadSource=async(a,d,signal,audience)=>x.link(a,x.source,audience);
 const authorize=async()=>x.actor;
 const review=require('../snapshot-functions/alimtalk-review').createReviewService({authorize,loadSource,store:x.store,resolveStudent:x.resolveStudent});
 const service=require('../snapshot-functions/alimtalk-batch').createBatch({authorize,loadSource,reviewStore:x.store,resolveStudent:x.resolveStudent,store:{dayHistory:async()=>[],rate:async()=>{}}});
 const roster=async(audience='guardian')=>(await service.batchRoster('',{date:x.source.date,audience})).rows[0];
 const choose=(choice,more={})=>review.confirmDayStudent('',{date:x.source.date,audience:'guardian',studentId:choice.studentId,token:choice.token,confirmed:true,...more});
 return {...x,roster,choose};
}
test('a school spelling difference offers a single day link, retaining normal phone checks and no permanent alias',async()=>{
 const x=await daySchoolFixture(),before=await x.roster();
 assert(before.issue);assert.equal(before.schoolChoices.length,1);
 const [choice]=before.schoolChoices;
 assert.equal(choice.sourceSchool,'교육청1');assert.equal(choice.school,'가상중2');
 assert.deepEqual(choice.contacts,['모 010-****-0001']);
 assert(!JSON.stringify(before).includes('01000000001'));assert(!choice.entries);assert(!choice.identityRevision);
 assert.equal(await x.store.mapping('banpo',x.source.date,'s1'),null);
 await x.choose(choice);
 const after=await x.roster();assert.equal(after.issue,'');assert.equal(after.studentId,'s1');assert.equal(after.state,'unsent');assert(!after.schoolChoices);
 assert.equal((await x.roster('student')).issue,'');
 const mapping=await x.store.mapping('banpo',x.source.date,'s1');
 assert.equal(mapping.daySchoolChoice,'재수생');assert(!mapping.identityLink);
 assert.equal((await x.store.rememberedMapping('banpo','s1')).revision,'human-proof');
 await assert.rejects(x.choose(choice),{code:'SOURCE_CHANGED'});
 x.student.recipients[0].verified=false;assert.match((await x.roster()).issue,/학부모 번호/);
 x.source.entries[0].fingerprint='edited';assert((await x.roster()).schoolChoices);
 x.source.date='2026-11-09';assert((await x.roster()).schoolChoices);
});
test('school choice rejects stale sheet, switched audience, replacement identity, changed phone, unauthorized or forged input',async()=>{
 for(const change of ['sheet','audience','identity','phone','auth','id','token','confirmation','inactive','mixed']){
  const x=await daySchoolFixture(),[c]=(await x.roster()).schoolChoices,more={};
  if(change==='sheet')x.source.revision='v3';
  if(change==='audience')more.audience='student';
  if(change==='identity')x.student.identityRevision='new';
  if(change==='phone')x.student.recipients[0].phone='01000000003';
  if(change==='auth')x.actor.canSendTimetable=false;
  if(change==='id')more.studentId='s2';
  if(change==='token')more.token='bad';
  if(change==='confirmation')more.confirmed=false;
  if(change==='inactive')x.student.registrationInactive=true;
  if(change==='mixed')x.source.entries.push({...x.source.entries[0],id:'cell2',sourceSchool:'가상고2'});
  await assert.rejects(x.choose(c,more),{code:change==='auth'?'FORBIDDEN':change==='confirmation'?'INVALID_REQUEST':'SOURCE_CHANGED'});
  assert.equal(await x.store.mapping('banpo',x.source.date,'s1'),null);
 }
});
test('a school choice cannot steal a cell or appear on an outdated snapshot',async()=>{
 const x=await daySchoolFixture(),[choice]=(await x.roster()).schoolChoices;
 x.source.snapshotDiffers=true;assert(!(await x.roster()).schoolChoices);
 delete x.source.snapshotDiffers;
 await x.store.saveMapping({academyId:'banpo',date:x.source.date,studentId:'other',revision:'other',entries:[{id:'new-cell',fingerprint:'other'}]},null);
 await assert.rejects(x.choose(choice),{code:'SOURCE_CHANGED'});
});
test('same-name candidates stay distinct and only the chosen one can pass verification',async()=>{
 const x=await daySchoolFixture();
 const second={...x.student,id:'s2',school:'다른고',identityRevision:'other'};
 const resolveStudent=async id=>id==='s2'?second:x.student;
 const link=createLinkResolver({store:x.store,resolveStudent,findCandidates:async()=>['s1','s2']});
 const loadSource=async()=>link(x.actor,x.source,'guardian');
 const svc=require('../snapshot-functions/alimtalk-review').createReviewService({authorize:async()=>x.actor,loadSource,resolveStudent,store:x.store});
 const choices=(await loadSource()).schoolChoices[x.student.name];assert.equal(choices.length,2);
 const c=choices.find(c=>c.studentId==='s2');
 await svc.confirmDayStudent('',{studentId:c.studentId,token:c.token,audience:'guardian',date:x.source.date,confirmed:true});
 const verify=id=>verifiedStudentDay({actor:x.actor,date:x.source.date,id,audience:'guardian',loadSource,resolveStudent,reviewStore:x.store});
 assert((await verify('s2')).students[0].mappingVerified);
 await assert.rejects(verify('s1'));assert.equal(await x.store.rememberedMapping('banpo','s2'),null);
 assert(!(await loadSource()).schoolChoices[x.student.name]);
});

async function noticeMoves({stale=false,direct=false}={}){
 const x=await movedStudents();
 const {deps,sent,records,lesson}=require('./alimtalk-fixture.cjs').fixture();
 for(const [i,s] of x.students.entries())s.recipients=[
  {id:'mother',relation:'모',phone:'0100000000'+(i+1),verified:true},
  {id:'student',relation:'학생',phone:'0100000000'+(i+4),verified:true}
 ];
 const {source}=x;
 source.entries.pop();
 if(direct){
  x.students.push({id:'d',name:'라학생',school:'가상중',grade:'2',identityRevision:'fresh',recipients:[{id:'mother',relation:'모',verified:true,phone:'01000000009'}]});
  source.entries[1].sourceName='라학생';
 }
 source.entries.push({...source.entries[1],id:'cell-3',fingerprint:'next-hour'});
 source.entries.forEach((entry,i)=>{
  entry.lesson={...lesson,date:source.date,sourceId:entry.id,room:'8강의실',start:(11+i)+':00',end:(12+i)+':00',reviewReasons:[]};
 });
 if(stale)Object.assign(source,{snapshotAt:200,snapshotDiffers:true});
 const loadSource=(actor,date,signal,audience)=>x.link(actor,source,audience);
 deps.store.dayHistory=async()=>[...records.values()];
 deps.store.observeSchedule=async()=>{};
 const batch=require('../snapshot-functions/alimtalk-batch').createBatch({...deps,loadSource,resolveStudent:x.resolveStudent,reviewStore:x.store});
 const args={date:source.date,audience:'guardian',mode:'unsent'};
 return {...x,sent,records,batch,args,loadSource};
}
test('an edited sheet position follows the exact current student in both audiences without changing stored links',async()=>{
 for(const direct of [false,true]){
  const x=await noticeMoves({direct}),original=structuredClone(x.db.data);
  const target=direct?'d':'b';
  const roster=await x.batch.batchRoster('',x.args);
  assert.deepEqual(roster.rows.map(r=>r.studentId),['a',target]);
  assert(roster.rows.every(r=>!r.issue&&!r.repair&&r.policyPreview.includes(r.name)));
  const second=roster.rows.find(r=>r.studentId===target);
  assert.match(second.policyPreview,/12:00–14:00/);
  assert(!second.policyPreview.includes('다학생'));
  const preview=await x.batch.batchPreview('',x.args);
  const item=preview.items.find(t=>t.studentId===target);
  assert.equal(item.masked,direct?'010-****-0009':'010-****-0002');
  assert.equal(item.text,second.policyPreview);
  const checked={...x.args,previewId:preview.previewId,tickets:[item.ticket]};
  assert.deepEqual(await x.batch.batchCheck('',checked),{checked:1});
  if(!direct){
   const student=await x.batch.batchPreview('',{...x.args,audience:'student',studentIds:['b']});
   assert.equal(student.items[0].masked,'010-****-0005');
  }else assert.equal(await x.store.rememberedMapping('banpo','d'),null);
  assert.deepEqual(x.db.data,original);
  assert.equal(x.sent.length,0);
 }
});
test('a changed room and time compare against the correct receipt and the departed student stays separate',async()=>{
 const x=await noticeMoves();
 const original=(await x.batch.batchRoster('',x.args)).rows.find(r=>r.studentId==='b').policyPreview;
 const previous=original.replaceAll('8강의실','3강의실').replaceAll('12:00','11:00');
 for(const [index,id] of ['b','c'].entries()){
  const name=x.students[index+1].name,text=previous.replaceAll('나학생',name);
  x.records.set(id,{id,studentId:id,state:'DELIVERED',createdAt:100,academyId:'banpo',date:x.source.date,phone:x.students[index+1].recipients[0].phone,relation:'모',text,version:hash(['banpo',x.source.date,id,text])});
 }
 const preview=await x.batch.batchPreview('',{...x.args,mode:'changed'});
 const current=preview.rows.find(r=>r.studentId==='b');
 assert.equal(current.issue,'');assert.equal(current.comparisons[0].previous,previous);
 assert.equal(current.current,original);assert.equal(current.policyPreview,original);
 assert.match(preview.rows.find(r=>r.studentId==='c').issue,/현재 시간표에 수업 없음/);
 assert.deepEqual(preview.items.map(r=>r.studentId),['b']);
 assert.equal(x.sent.length,0);
});
test('an outdated snapshot can show edited lessons but yields no deliverable preview and cannot replace newer mappings',async()=>{
 const x=await noticeMoves({stale:true}),before=structuredClone(x.db.data);
 x.source.entries[0].id='cell-0';
 const roster=await x.batch.batchRoster('',x.args);
 assert.equal(roster.snapshotDiffers,true);
 assert(roster.rows.every(r=>!r.issue&&!r.repair&&r.policyPreview.includes(r.name)));
 await assert.rejects(x.batch.batchPreview('',x.args),{code:'SNAPSHOT_OUTDATED'});
 assert.deepEqual(x.db.data,before);assert.equal(x.sent.length,0);
});
test('a roster match is bound to the source, audience, previous occupant, identity and verified numbers',async()=>{
 for(const change of ['number','owner','edit','identity','school','missing-owner','fingerprint','malformed','duplicate']){
  const x=await noticeMoves(),p=await x.batch.batchPreview('',x.args),ticket=p.items.find(i=>i.studentId==='b').ticket;
  const before=await x.link(x.actor,x.source,'guardian');
  const verify=(audience='guardian')=>verifiedStudentDay({actor:x.actor,date:x.source.date,id:'b',audience,loadSource:async()=>before,resolveStudent:x.resolveStudent,reviewStore:x.store});
  await assert.rejects(verify('student'));
  if(change==='number')x.students[1].recipients[0].verified=false;
  if(change==='owner'){
   x.db.data.get('timetableStudentMappingDays/'+hash(['banpo',x.source.date,'day'])).assignments[hash('cell-2')].revision='another-review';
   await assert.rejects(verify(),{code:'MAPPING_CHANGED'});
  }
  if(change==='edit'){x.source.entries[1].fingerprint='new-fp';await assert.rejects(verify(),{code:'MAPPING_CHANGED'});}
  if(change==='identity'){x.students[1].identityRevision='edited';await assert.rejects(verify(),{code:'MAPPING_CHANGED'});}
  if(change==='school')x.source.entries[1].sourceSchool='다른고1';
  if(change==='missing-owner')x.students.pop();
  if(change==='fingerprint')x.source.entries[1].fingerprint='old-fp-c';
  if(change==='malformed')x.source.entries[1].lesson.reviewReasons.push('원본 학생 행 확인 필요');
  if(change==='duplicate')x.students.push({...x.students[1],id:'other'});
  await assert.rejects(x.batch.batchCheck('',{...x.args,previewId:p.previewId,tickets:[ticket]}),{code:'BATCH_CHANGED'},change);
  assert.equal(x.sent.length,0);
 }
});

test('an actual grid overwrite keeps both hours and uses the new classroom for the current recipient only',async()=>{
 const {parseSnapshot}=require('../snapshot-functions/alimtalk-grid');
 const x=await noticeMoves(),now=Date.parse('2026-11-07T03:00:00Z'),date='2026-11-07';
 const {deps,sent}=require('./alimtalk-fixture.cjs').fixture();
 const grid={},owners={},headers=['1관 1강의실','1관 8강의실'];
 for(let h=8;h<=23;h++){grid[h]=[[],[]];owners[h]=[[],[]];}
 const s={schema:1,date,sheet:'11/7(토)',capturedAt:now,data:{headers,version:'v1',grid},owners,rooms:{rooms:headers,rows:[]}};
 for(const h of [11,12])grid[h]=[['개별 수학 가상T','가학생 가상중2 정규'],['개별 수학 가상T','나학생 가상중2 정규']];
 const initial=parseSnapshot(s,now);
 for(const student of x.students.slice(0,2)){
  const entries=initial.entries.filter(e=>e.sourceName===student.name).map(({id,fingerprint})=>({id,fingerprint}));
  assert.equal(entries.length,2);
  await x.store.saveMapping({academyId:'banpo',date,studentId:student.id,verifiedBy:'staff',verifiedAt:now,identityRevision:student.identityRevision,revision:'initial-'+student.id,sourceRevision:'v1',sourceCapturedAt:now,entries},null);
 }
 for(const h of [11,12])grid[h]=[[],['개별 수학 가상T','가학생 가상중2 정규']];
 s.data.version='v2';s.capturedAt+=1000;
 const previous=await x.store.dayAssignments('banpo',date);
 const loadSource=async(actor,date,signal,audience)=>x.link(actor,parseSnapshot(s,s.capturedAt,await x.store.dayAssignments('banpo',date)),audience);
 deps.store.dayHistory=async()=>[];deps.store.observeSchedule=async()=>{};
 const batch=require('../snapshot-functions/alimtalk-batch').createBatch({...deps,loadSource,resolveStudent:x.resolveStudent,reviewStore:x.store});
 for(const audience of ['guardian','student']){
  const input={date,audience,mode:'unsent'};
  const r=await batch.batchRoster('',input);
  assert.equal(r.rows.length,1);
  const [row]=r.rows;
  assert.equal(row.studentId,'a');assert(!row.issue&&!row.repair);
  assert.match(row.policyPreview,/11:00–13:00/);assert.match(row.policyPreview,/8강의실/);
  assert.doesNotMatch(row.policyPreview,/나학생|1강의실/);
  const preview=await batch.batchPreview('',input);
  assert.deepEqual(preview.items.map(i=>i.masked),[audience==='guardian'?'010-****-0001':'010-****-0004']);
  assert.equal(preview.items[0].text,row.policyPreview);
 }
 assert.deepEqual(await x.store.dayAssignments('banpo',date),previous);
 assert.equal(sent.length,0);
});
test('unrelated edits to a snapshot keep the existing mapping revision for unchanged lessons',async()=>{
 const x=await noticeMoves({stale:true});
 Object.assign(x.source.entries[0],{id:'cell-0',fingerprint:'old-fp-a'});
 const day=await verifiedStudentDay({actor:x.actor,date:x.source.date,id:'a',audience:'guardian',allowUnchangedCells:true,
   loadSource:x.loadSource,resolveStudent:x.resolveStudent,reviewStore:x.store});
 assert.equal(day.mappingRevision,'old-a');
});
