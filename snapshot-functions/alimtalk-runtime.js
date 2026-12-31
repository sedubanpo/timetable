'use strict';
const crypto=require('node:crypto'),rules=require('./alimtalk-contract'),core=require('./core');
const {createAuthorizer,firestoreAccountReader}=require('./alimtalk-auth');
const {createStudentAdapter,firestoreStudentReader,withStudentDirectory}=require('./alimtalk-students');
const {createSourceReader,selectSourceSheet}=require('./alimtalk-source');
const {parseSnapshot}=require('./alimtalk-grid');
const {createReviewService}=require('./alimtalk-review');
const {firestoreReviewStore}=require('./alimtalk-review-store');
const {firestoreStore}=require('./alimtalk-store');
const {createService}=require('./alimtalk-service');
const {createHandler}=require('./alimtalk-http');
const fail=code=>{throw Object.assign(Error(code),{code});};
const templateProvider=options=>require('./alimtalk-provider').createProvider(options);
// Keep only sheet names as a hint between requests. Each signed export must
// independently confirm the choice against the catalog returned with its grid.
let noticeCatalog={};
async function savedPreparationGrid(db,date,sheetHint,version,at,sourceUrl){
 const [stored,recent]=await Promise.all([
  db.collection('liveTimetableSnapshotJobs').doc('catalog').get(),
  db.collection(core.COLLECTION).where('date','==',date).select('sheet','capturedAt').limit(32).get()
 ]);
 if(!recent.size || recent.size===32)return null;
 const savedNames=recent.docs.map(doc=>doc.data()).filter(row=>
  Number.isFinite(row.capturedAt) && row.capturedAt<=at+60000 && at-row.capturedAt<=86400000
 ).map(row=>row.sheet);
 const catalog=stored.data()||{};
 const latest=noticeCatalog.url===sourceUrl && noticeCatalog.at>=(catalog.capturedAt||0)
  ? {sheets:noticeCatalog.names,capturedAt:noticeCatalog.at} : catalog;
 const catalogAge=at-latest.capturedAt;
 // Use the same operating-sheet rules for saved schedules and fresh exports.
 const candidate=selectSourceSheet(savedNames,date,at);
 if(sheetHint && candidate!==sheetHint)return null;
 if(catalogAge>=0 && catalogAge<=7200000 && selectSourceSheet(latest.sheets,date,at)!==candidate)return null;
 const record=(await db.collection(core.COLLECTION).doc(core.key(candidate,date)).get()).data();
 if(record?.sheet!==candidate || record.date!==date)return null;
 const saved=core.validate(JSON.parse(record.json),at);
 if(saved.sheet!==candidate || saved.date!==date || saved.capturedAt!==record.capturedAt)return null;
 return {...saved,noticeSnapshotAt:saved.capturedAt,snapshotDiffers:!!version && saved.data.version!==version};
}
function createNoticeReader(sourceUrl,request,now,readGrid,db){
 return async(date,signal,sheetHint,preparation,expectedSnapshot,origin=readGrid)=>{
  let names=noticeCatalog.url===sourceUrl?noticeCatalog.names:[];
  async function metadata(query){
   const timeout=AbortSignal.timeout(15000);
   let payload;
   try{
    const response=await request(sourceUrl+'?mode=api&action='+query,{method:'GET',signal:signal?AbortSignal.any([signal,timeout]):timeout});
    if(!response.ok)fail('SOURCE_UNAVAILABLE');
    payload=await response.json();
   }catch{fail(signal?.aborted?'ABORTED':timeout.aborted?'SOURCE_TIMEOUT':'SOURCE_UNAVAILABLE');}
   if(payload?.ok!==true)fail('SOURCE_UNAVAILABLE');
   return payload;
  }
  async function liveNames(){
   const payload=await metadata('sheets');
   if(!Array.isArray(payload.sheets))fail('SOURCE_UNAVAILABLE');
   noticeCatalog={url:sourceUrl,names:payload.sheets,at:now()};
   return payload.sheets;
  }
  const live=expectedSnapshot ? expectedSnapshot.source==='live' : preparation?.source==='live';
  const reviewed=date>='2026-12-29' && !!(expectedSnapshot||preparation?.forDelivery);
  const automatic=!!(expectedSnapshot||preparation?.forDelivery||preparation?.version||preparation?.source==='snapshot');
  let saved;
  if(expectedSnapshot){
   if(!expectedSnapshot.sheet || !expectedSnapshot.version)fail('PREVIEW_EXPIRED');
   sheetHint=expectedSnapshot.sheet;
  }
  if(db && !live && (expectedSnapshot||preparation)){
   try{
    saved=await savedPreparationGrid(db,date,sheetHint,expectedSnapshot?.version||preparation?.version,now(),sourceUrl);
   }catch(error){console.warn('noticeSnapshotFallback',{code:String(error.code||'STORAGE').slice(0,40)});}
   // The hint can trigger a fresh read, but can never select the content to save.
   // A calendar read without an explicit source stays read-only.
   if(!reviewed && !preparation?.refresh && saved){
    if(expectedSnapshot && saved.snapshotDiffers)fail('SNAPSHOT_OUTDATED');
    if(!automatic || (!saved.snapshotDiffers && (preparation?.version||preparation?.source!=='snapshot')))return saved;
   }
   if(!sheetHint && saved)sheetHint=saved.sheet;
  }
  let sheet;
  try{
   if(typeof sheetHint!=='string'||sheetHint.length>100)throw Error();
   sheet=selectSourceSheet([sheetHint],date,now());
  }catch{
   try{sheet=selectSourceSheet(names,date,now());}
   catch{sheet=selectSourceSheet(await liveNames(),date,now());}
  }
  for(let attempt=0;attempt<2;attempt++){
   let snapshot;
   try{snapshot=await origin({sheet,date,signal});}
   catch(error){
    if(error.code!=='SOURCE_SHEET_REMOVED'||attempt)throw error;
    sheet=selectSourceSheet(await liveNames(),date,now());
    continue;
   }
   names=snapshot.sourceSheets;
   noticeCatalog={url:sourceUrl,names,at:now()};
   const current=selectSourceSheet(names,date,now());
   if(current===sheet){
    if(live){
     if(expectedSnapshot && (sheet!==expectedSnapshot.sheet || snapshot.data.version!==expectedSnapshot.version))fail('LIVE_CHANGED');
     return {...snapshot,noticeLive:true};
    }
    if(!automatic||!db)return snapshot;
    // The signed gate supplies the complete grid and review from the same read.
    // Never save the catalog, review holds, a local grid or a student projection.
    const {sourceSheets,...grid}=snapshot;
    core.validate(grid,now());
    if(grid.sheet!==sheet||grid.date!==date)fail('SOURCE_NOT_FRESH');
    if(signal?.aborted)fail('ABORTED');
    const matches=record=>record?.sheet===sheet && record.date===date && record.data.version===grid.data.version;
    let at=matches(saved)?saved.capturedAt:null;
    if(!at){
     try{
      const written=await core.save(db,grid,now(),{name:'알림톡 원본 확인',source:'notice-origin',reuseCurrent:true});
      if(written)at=grid.capturedAt;
      else{
       // Another writer may have won. A different winner needs a new signed
       // read, never a stale response combined with the winner's review.
       const doc=(await db.collection(core.COLLECTION).doc(core.key(sheet,date)).get()).data();
       const winner=doc && core.validate(JSON.parse(doc.json),now());
       if(!matches(winner)||winner.capturedAt!==doc.capturedAt){
        if(!attempt)continue;
        fail('SNAPSHOT_OUTDATED');
       }
       at=winner.capturedAt;
      }
     }catch(error){
      if(error.code==='SNAPSHOT_OUTDATED')throw error;
      // A cache outage must not discard a verified export. Pin this plan to
      // live verification, never claim that the snapshot was saved.
      console.warn('noticeSnapshotWriteDeferred',{date});
     }
    }
    if(expectedSnapshot && (sheet!==expectedSnapshot.sheet || grid.data.version!==expectedSnapshot.version))fail('SNAPSHOT_OUTDATED');
    return at?{...grid,noticeSnapshotAt:at,noticeOriginChecked:true}:{...grid,noticeLive:true};
   }
   sheet=current;
  }
  fail('SOURCE_SHEET_UNCONFIRMED');
 };
}
// Keep review data local to this read, out of persisted snapshots and visitor responses.
async function readReviewedNotice(readNotice,quality,date,signal,options){
 let check;
 const {sheetHint,preparation,expectedSnapshot}=options;
 const verify=date>='2026-12-29' && !!(expectedSnapshot||preparation?.forDelivery||preparation?.source==='live');
 const checkOnRead=verify||date>='2026-12-29'&&!!(preparation?.version||preparation?.source==='snapshot');
 const origin=checkOnRead?async input=>{
  check=await quality.noticeSource(input,true);
  return check.grid;
 }:undefined;
 const snapshot=await readNotice(date,signal,sheetHint,preparation,expectedSnapshot,origin);
 if(verify||check){
  if(!check)check=await quality.noticeSource({sheet:snapshot.sheet,date,signal},false);
  if(check.sheet!==snapshot.sheet||check.version!==snapshot.data.version)fail('SNAPSHOT_OUTDATED');
 }
 return {snapshot,held:check?.held};
}
function applyLessonReview(parsed,held){
 if(held?.size)for(const entry of parsed.entries){
  if(held.has(entry.sourceName)&&!rules.exclusion(entry.lesson))entry.lesson.reviewReasons.push('원본 수업 확인 필요');
 }
 return parsed;
}
// Share only simultaneous display reads. A send or a later refresh always reads again.
const pendingRosterGrids=new Map();
function rosterGrid(key,read){
 if(!pendingRosterGrids.has(key)){
  const pending=Promise.resolve().then(read).finally(()=>pendingRosterGrids.delete(key));
  pendingRosterGrids.set(key,pending);
 }
 return pendingRosterGrids.get(key);
}
function createRuntime({db,auth,sourceUrl,sourceSecret,apiKey,apiSecret,request,fallbackFrom='',testPhone='',webhookSecret='',enableTestSend=false,now=Date.now}){
 if(typeof request!=='function')fail('TRANSPORT_REQUIRED');
 const authorize=createAuthorizer({verifyIdToken:(t,r)=>auth.verifyIdToken(t,r),readAccount:firestoreAccountReader(db)});
 const rs=firestoreReviewStore(db),store=firestoreStore(db);
 const quality=require('./timetable-quality').qualityService({db,authorize,store,request,sourceUrl,sourceSecret,now});
 const directoryStudent=createStudentAdapter({...firestoreStudentReader(db),allowInactiveNotices:true});
 const resolveStudent=async(id,signal)=>{
  if(/^notice_[a-f0-9]{64}$/.test(id)){const guest=await rs.noticeGuest(id);if(!guest||guest.id!==id||!guest.noticeDate)fail('STUDENT_NOT_FOUND');return guest;}
  return directoryStudent(id,signal);
 };
 async function directoryNameDocs(name){
  const snapshots=await Promise.all(rules.studentNameSpellings(name).map(spelling=>db.collection('students').where('name','==',spelling).limit(21).get()));
  const docs=[...new Map(snapshots.flatMap(s=>s.docs.map(doc=>[doc.id,doc]))).values()];
  if(docs.length>20)fail('CANDIDATE_LIMIT');
  return docs;
 }
 const searchStudents=async(actor,name)=>{
  const docs=await directoryNameDocs(name);
  const candidates=docs.filter(d=>{const s=d.data();return !s.isDeleted&&!s.deletedAt&&!s.isAlias&&!s.mergedInto&&s.identityStatus!=='ALIAS'&&s.status!=='MERGED'&&s.disabled!==true&&(!s.campusId||s.campusId===actor.academyId);}).map(d=>({...d.data(),id:d.id}));
  if(docs.length&&!candidates.length)fail('STUDENT_IDENTITY_REVIEW_REQUIRED');
  return candidates;
 };
 const readGrid=createSourceReader({sourceUrl,secret:sourceSecret,deadline:45000,now,request:async(url,options)=>{
  const response=await request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:options.body,signal:options.signal});
  if(!response.ok)fail('SOURCE_UNAVAILABLE');return response.json();
 }});
 const readNotice=createNoticeReader(sourceUrl,request,now,readGrid,db);
 const findCandidates=async(name,source,audience)=>{
  const candidates=await searchStudents({academyId:'banpo'},name);
  const usable=candidates.filter(s=>['ACTIVE','RETURNED','INACTIVE','STOPPED','PAUSED','SUSPENDED','중지','휴원','퇴원'].includes(s.status));
  const schools=[...new Set(source.entries.filter(e=>e.sourceName===name).map(e=>e.sourceSchool))];
  if(usable.length){
   if((audience==='guardian'||audience==='student') && schools.length===1 && schools[0]){
    const exact=usable.filter(s=>rules.directorySchoolKey(s.school,s.grade)===schools[0]);
    if(exact.length===1)return [exact[0].id];
   }
   return usable.map(s=>s.id);
  }
  if(schools.length===1)return (await require('./alimtalk-notice-contacts').existingGuests(rs,source.date,name,schools[0])).map(s=>s.id);
  return [];

 };
 const loadSource=async(actor,date,signal,audience,options={})=>{
  if(actor.academyId!=='banpo'||!rules.validDate(date))fail('FORBIDDEN');
  const read=()=>readReviewedNotice(readNotice,quality,date,signal,options);
  const [{snapshot,held},assignments]=await Promise.all([options.roster
   ?rosterGrid(JSON.stringify([sourceUrl,actor.academyId,date,options.sheetHint,options.preparation?.version,options.preparation?.source,!!options.preparation?.forDelivery,!!options.preparation?.refresh]),read)
   :read(),rs.dayAssignments(actor.academyId,date)]);
  const parsed=applyLessonReview(parseSnapshot(snapshot,now(),assignments),held);
  if(snapshot.noticeSnapshotAt){
   parsed.snapshotAt=snapshot.noticeSnapshotAt;
   if(snapshot.noticeOriginChecked)parsed.noticeOriginChecked=true;
   parsed.snapshotRef={sheet:snapshot.sheet,version:snapshot.data.version};
  }
  if(snapshot.noticeLive)parsed.snapshotRef={sheet:snapshot.sheet,version:snapshot.data.version,source:'live'};
  if(snapshot.snapshotDiffers)parsed.snapshotDiffers=true;
  const display=options.roster&&!options.expectedSnapshot&&options.preparation?.forDelivery===false;
  const linkSource=require('./alimtalk-links').createLinkResolver({store:rs,findCandidates,now,
   resolveStudent:display&&options.resolveForRoster||resolveStudent});
  if(options.dayChoiceStudent){
   const candidate=await resolveStudent(options.dayChoiceStudent,signal);
   parsed.entries=parsed.entries.filter(e=>e.sourceName===rules.studentNameKey(candidate.name));
   return linkSource(actor,parsed,audience,{choiceOnly:true});
  }
  return linkSource(actor,parsed,audience);
 };
 const review=createReviewService({authorize,loadSource,resolveStudent,store:rs,now,searchStudents:async(actor,query)=>{
  // Exact-name candidates only; no bootstrap/full roster and never auto choose.
  if(query.includes('/'))fail('INVALID_QUERY');
  const direct=await db.collection('students').doc(query).get();
  let docs=direct.exists?[direct]:[];
  if(!docs.length)docs=await directoryNameDocs(query);
  return docs.filter(d=>{const s=d.data();return !s.isDeleted&&!s.deletedAt&&!s.isAlias&&!s.mergedInto&&s.identityStatus!=='ALIAS';}).map(d=>{const s=d.data();return {id:d.id,name:s.name||'',school:s.school||'',grade:s.grade||'',status:s.status||''};});
 }});
 const mapped=async(actor,date,ids,signal,audience,options)=>{
  if(ids.length!==1)fail('SELECT_ONE_STUDENT');
  return require('./alimtalk-verified-day').verifiedStudentDay({actor,date,id:ids[0],signal,audience,loadSource:(...args)=>loadSource(...args,options),resolveStudent,reviewStore:rs,allowUnchangedCells:true});
 };
 function deliveryFor(audience,kind){
  const loadDay=withStudentDirectory({
   loadMappedDay:(actor,date,ids,signal,options)=>mapped(actor,date,ids,signal,audience,options),resolveStudent,readClearance:(actor,id,date)=>rs.clearance(actor.academyId,date,id),readNoticeContacts:(actor,id,date)=>rs.noticeContacts(actor.academyId,date,id),now,audience
  });
  return createService({authorize,loadDay,loadDayDeadline:78000,store,provider:templateProvider({apiKey,apiSecret,request,verifiedRecipientSend:true,fallbackFrom}),webhookSecret,now,kind});
 }
 const delivery=deliveryFor('guardian','daily-lessons');
 const studentDelivery=deliveryFor('student','student-daily-lessons');
 Object.assign(review,require('./alimtalk-notice-contacts').createNoticeContactsService({authorize,loadSource,searchStudents,resolveStudent,store:rs,now}));
 const batch=require('./alimtalk-batch').createBatch({authorize,loadSource,resolveStudent,reviewStore:rs,store,
  provider:templateProvider({apiKey,apiSecret,request}),services:{student:studentDelivery,guardian:delivery},now});
 batch.timetableQuality=quality.review;
 // Every review action is rate limited too; permission is checked before rate-store writes.
 for(const action of Object.keys(review)){const original=review[action];review[action]=async(session,input)=>{const a=await authorize(session);await store.rate(a.uid,'review:'+action,now(),20);return original(session,input);};}
 const testDelivery=require('./alimtalk-admin-test').createAdminTest({authorize,store,provider:templateProvider({apiKey,apiSecret,request,testPhone,enableTestSend}),testPhone,now});
 const realTestDelivery=require('./alimtalk-real-admin-test').createRealAdminTest({authorize,store,provider:templateProvider({apiKey,apiSecret,request,testPhone,enableTestSend}),testPhone,loadSource,resolveStudent,reviewStore:rs,now});
 const handle=createHandler({review,delivery,lessonRequestDeadline:90000,studentDelivery,batch,testDelivery,realTestDelivery,allowTestSend:enableTestSend&&require('./alimtalk-test-recipients').testRecipients(testPhone).length>0,allowedOrigins:['https://sedubanpo.github.io'],allowSend:true});
 const lookup=require('./timetable-quality').sheetSchool({db,sourceSecret,now});
 return (req,res)=>req.body?.action==='sheetSchool'?lookup(req,res):handle(req,res);
}
module.exports={createRuntime,templateProvider,selectSourceSheet,createNoticeReader,rosterGrid,readReviewedNotice,applyLessonReview};
