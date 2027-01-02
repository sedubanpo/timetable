'use strict';
const {initializeApp}=require('firebase-admin/app');
const {getAuth}=require('firebase-admin/auth');
const {getFirestore}=require('firebase-admin/firestore');
const {onRequest}=require('firebase-functions/v2/https');
const {onSchedule}=require('firebase-functions/v2/scheduler');
const {defineSecret,defineString}=require('firebase-functions/params');
const crypto=require('node:crypto');
const core=require('./core');
initializeApp();
const secret=defineSecret('TIMETABLE_SNAPSHOT_SECRET');
const source='https://script.google.com/macros/s/AKfycbyI3P-cTCEMrk0mqe3QTorgXQZGoaITzqs-oqCQQ3eIbsZofe8B3wj6WTruKaCfpmUIQA/exec';
function sourceFormatKind(text) {
  // Emit a fixed category only, never a title/body that could contain private data.
  if (/maximum execution time/i.test(text)) return 'EXECUTION_LIMIT';
  if (/too many requests|too many times|quota|rate limit/i.test(text)) return 'RATE_LIMIT';
  if (/authorization is required|permission to access|accounts\.google\.com\/(?:ServiceLogin|v3\/signin)/i.test(text)) return 'AUTH_PAGE';
  if (/Google Drive|Google Apps Script|unable to open|temporarily unavailable/i.test(text)) return 'GOOGLE_ERROR_PAGE';
  return 'NON_JSON';
}
async function sync(sheet, actor) {
  const db=getFirestore(), lease=db.collection('liveTimetableSnapshotJobs').doc('writer');
  const owner=crypto.randomUUID(), now=Date.now();
  let stage='lease';
  try {
  await db.runTransaction(async tx=>{
    const current=await tx.get(lease);
    if(current.exists && current.data().until>now) coreFail('SAVE_IN_PROGRESS');
    tx.set(lease,{owner,until:now+180000});
  });
  try {
    stage='source';
    const body=JSON.stringify({action:'snapshot_export',issuedAt:Date.now(),sheet:sheet||'',nonce:owner});
    const signature=crypto.createHmac('sha256',secret.value()).update(body).digest('base64url');
    let response;
    try { response=await fetch(source,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({body,signature}),signal:AbortSignal.timeout(75000)}); }
    catch(error) { console.warn('snapshotSourceTransport',{name:error.name||'Error',code:error.cause?.code||'UNKNOWN'});coreFail('SOURCE_UNAVAILABLE'); }
    if(!response.ok) {console.warn('snapshotSourceHttp',{status:response.status});coreFail(response.status===429?'SOURCE_RATE_LIMIT':'SOURCE_UNAVAILABLE');}
    const sourceText=await response.text();
    let payload;try{payload=JSON.parse(sourceText);}catch{
      console.warn('snapshotSourceFormat',{status:response.status,kind:sourceFormatKind(sourceText),
        endpoint:String(response.url||'').startsWith('https://script.googleusercontent.com/')?'content':String(response.url||'').startsWith('https://script.google.com/')?'script':'other'});
      coreFail(sourceFormatKind(sourceText)==='RATE_LIMIT'?'SOURCE_RATE_LIMIT':'SOURCE_UNAVAILABLE');
    }
    if(!payload.ok || !Array.isArray(payload.snapshots) || !payload.snapshots.length || payload.snapshots.length>2) {
      const reasons=['UNAUTHORIZED','INVALID_SHEET','AMBIGUOUS_SHEET','NO_SHEETS','INCOMPLETE_GRID'];
      console.warn('snapshotSourceRejected',{reason:reasons.includes(payload.error)?payload.error:'EXPORT_FAILED'});
      coreFail('SOURCE_UNAVAILABLE');
    }
    stage='validate';
    for(const snapshot of payload.snapshots) {
      core.validate(snapshot);
      if(sheet ? snapshot.sheet!==sheet : !core.dates().includes(snapshot.date)) coreFail('INVALID_SNAPSHOT');
    }
    const saved=[];
    stage='save';
    for(const snapshot of payload.snapshots) { const written=await core.save(db,snapshot,Date.now(),actor); saved.push({sheet:snapshot.sheet,savedAt:snapshot.capturedAt,outcome:written?'saved':'already-newer'}); }
    stage='catalog';
    try{await core.saveCatalog(db,payload.sheets,payload.catalogCapturedAt);}catch{console.warn('snapshotCatalogUnavailable',{stage:'catalog'});}
    console.info('snapshotSyncComplete',{run:owner,elapsedMs:Date.now()-now,count:saved.length});
    return saved;
  } finally {
    try {await db.runTransaction(async tx=>{const current=await tx.get(lease);if(current.data()?.owner===owner)tx.delete(lease);});}
    catch(error){console.warn('snapshotLeaseReleaseUnavailable',{stage:'release'});}
  }
  } catch(error) {
    // Never log raw upstream errors (which can contain URLs or response bodies).
    const safeCodes=['SAVE_IN_PROGRESS','SOURCE_UNAVAILABLE','SOURCE_RATE_LIMIT','INVALID_SNAPSHOT','SNAPSHOT_TOO_LARGE','INVALID_SHEET'];
    const code=safeCodes.includes(error.code)?error.code:(Number.isInteger(error.code)?'GRPC_'+error.code:'UNAVAILABLE');
    console.warn('snapshotSyncStage',{run:owner,stage,code,elapsedMs:Date.now()-now});
    throw error;
  }
}
function coreFail(code){const e=new Error(code);e.code=code;throw e;}
const confirmations=require('./teacher-confirmations');
async function authenticate(req) {
  if(req.body?.lookupToken) return core.verifyLookup(req.body.lookupToken,secret.value());
  const token=String(req.headers.authorization||'').match(/^Bearer (.+)$/)?.[1];
  if(!token)coreFail('UNAUTHORIZED');
  let user;try{user=await getAuth().verifyIdToken(token,true);}catch{coreFail('UNAUTHORIZED');}
  const db=getFirestore();
  const docs=await Promise.all(['users','userProfiles','userAppAccess'].map(c=>db.collection(c).doc(user.uid).get()));
  const account=docs[0].data()||{}, profile=docs[1].data()||{}, access=docs[2].data()||{};
  const who=core.identity(account,profile,access);
  if((confirmations.actions.includes(req.body?.action)||String(req.body?.action||'').startsWith('hours')) &&
      confirmations.unavailable(account))coreFail('FORBIDDEN');
  if(who.full&&['hoursProfile','hoursAudit','hoursPreview','hoursApply'].includes(req.body?.action)){
    const scope=(await db.collection('intranetStaffScopes').doc(user.uid).get()).data();
    who.intranetHours=access.apps?.deskPortal===true&&scope?.enabled===true&&
      scope.campusId==='banpo'&&scope.sendHours===true;
  }
  const name=String(account.name||profile.displayName||access.instructorName||'').trim();
  let loginId=String(account.loginId||profile.instructorId||String(user.email||'').split('@')[0]||user.uid).trim();
  if (/^\d[\d -]+$/.test(loginId)) { loginId=loginId.replace(/\D/g,''); if(loginId.length===8)loginId='010'+loginId; else if(loginId.length===10 && loginId.startsWith('10'))loginId='0'+loginId; }
  who.uid=user.uid;
  who.login={ok:true,success:true,authSource:'firebase',firebaseUid:user.uid,loginId,teacherName:name,name,
    isMaster:who.full,isLookup:false,role:who.full?'ADMIN':'TEACHER',teacherNames:[],teacherRosterDeferred:who.full};
  return who;
}
exports.timetableSnapshotApi=onRequest({region:'asia-northeast3',timeoutSeconds:100,memory:'256MiB',maxInstances:3,cors:true,secrets:[secret]},async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).json({ok:false,error:'METHOD_NOT_ALLOWED'});
  try {
    const who=await authenticate(req), {action,sheet,teacher}=req.body||{};
    if(confirmations.actions.includes(action)) {
      return res.json({ok:true,...await confirmations.handle(getFirestore(),who,req.body,source,secret.value())});
    }
    if(['annex_guide_read','annex_guide_mark'].includes(action))return res.json({ok:true,...await require('./annex-guides').handle(getFirestore(),who,who.uid,req.body)});
    if(action==='visitor_media') return res.json({ok:true,...await require('./visitor-media').read(getFirestore())});
    if(['visitor_banner_save','visitor_banner_hide'].includes(action)){
      if(!(who.role==='ADMIN'||(who.role==='STAFF'&&who.full===true)))coreFail('FORBIDDEN');
      const media=require('./visitor-media');
      await media.save(getFirestore(),require('firebase-admin/storage').getStorage().bucket(media.BUCKET),who,req.body);
      return res.json({ok:true});
    }
    if(action==='bootstrap') {
      // Identity is verified before any date metadata is read; no Apps Script dependency.
      let dates;try{dates=await core.catalog(getFirestore());}catch{dates={sheets:[],savedSheets:[],catalogSavedAt:null};}
      return res.json({ok:true,identity:who.login||null,...dates});
    }
    if(!['read','rooms','save','history'].includes(action))coreFail('INVALID_ACTION');
    core.dateForSheet(sheet);
    if(action==='history') {
      if(!['ADMIN','STAFF','DESK'].includes(who.role))coreFail('FORBIDDEN');
      return res.json({ok:true,...await core.history(getFirestore(),sheet)});
    }
    if(action==='save') {
      if(!['ADMIN','STAFF','DESK'].includes(who.role))coreFail('FORBIDDEN');
      const actor={name:who.login.name||'관리자',source:req.body.receipt?'manual-capture':'manual-origin'};
      if(req.body.receipt) {
        const snapshot=core.verifyReceipt(req.body.receipt,secret.value(),sheet);
        const written=await core.save(getFirestore(),snapshot,Date.now(),actor);
        return res.json({ok:true,saved:[{sheet,savedAt:snapshot.capturedAt}],outcome:written?'saved':'already-newer'});
      }
      const saved=await sync(sheet,actor);
      return res.json({ok:true,saved,outcome:saved.every(item=>item.outcome==='already-newer')?'already-newer':'saved'});
    }
    return res.json({ok:true,...await core.read(getFirestore(),sheet,who,teacher,action==='rooms')});
  }catch(error){
    const known=['INVALID_IMAGE','UNAUTHORIZED','FORBIDDEN','INVALID_ACTION','INVALID_SHEET','SNAPSHOT_EXPIRED','INVALID_SNAPSHOT','SNAPSHOT_NOT_FOUND','SAVE_IN_PROGRESS','SOURCE_UNAVAILABLE','SOURCE_RATE_LIMIT','INVALID_RECEIPT','RECEIPT_EXPIRED','SNAPSHOT_TOO_LARGE'];
    const code=known.includes(error.code)?error.code:'UNAVAILABLE';
    console.warn('timetableSnapshotApi',{code,reason:['schema','date','captured_at','future','expired','data_shape','row_shape','cell_owners','size','json','document_key'].includes(error.reason)?error.reason:undefined,action:[...confirmations.actions,'read','rooms','save','history','bootstrap','visitor_media','annex_guide_read','annex_guide_mark','visitor_banner_save','visitor_banner_hide'].includes(req.body?.action)?req.body.action:'unknown'});
    res.status(code==='UNAUTHORIZED'?401:code==='FORBIDDEN'?403:code==='SNAPSHOT_NOT_FOUND'?404:code==='SAVE_IN_PROGRESS'?409:code==='SNAPSHOT_EXPIRED'?410:code==='INVALID_SNAPSHOT'||code==='SNAPSHOT_TOO_LARGE'?422:503).json({ok:false,error:code});
  }
});
// Duration stays zero so retryCount is the exact cap, not a minimum within a retry window.
exports.timetableSnapshotEveryTwoHours=onSchedule({schedule:'0 0,10-22/2 * * *',timeZone:'Asia/Seoul',region:'asia-northeast3',timeoutSeconds:120,memory:'256MiB',maxInstances:1,retryCount:2,minBackoffSeconds:60,maxBackoffSeconds:120,maxRetrySeconds:0,secrets:[secret]},async()=>{
  if(core.isSnapshotRestTime(Date.now())) {console.info('snapshotSyncRestHours');return;}
  try {await sync('');}catch(error){console.error('timetableSnapshotSync',{code:error.code==='SAVE_IN_PROGRESS'?'SAVE_IN_PROGRESS':'FAILED'});throw new Error('SNAPSHOT_SYNC_FAILED');}
});

// Alimtalk administration and preview only. All actual dispatch is server-disabled.
const timetableSmsFrom=defineString('TIMETABLE_SMS_FROM',{description:'SOLAPI verified Banpo sender number for failed timetable notifications'});
const timetableSolapiKey=defineSecret('TIMETABLE_SOLAPI_API_KEY');
const timetableSolapiSecret=defineSecret('TIMETABLE_SOLAPI_API_SECRET');
const timetableSolapiTestPhone=defineSecret('TIMETABLE_SOLAPI_TEST_PHONE');
const timetableSolapiWebhook=defineSecret('TIMETABLE_SOLAPI_WEBHOOK_SECRET');
exports.timetableAlimtalkApi=onRequest({region:'asia-northeast3',timeoutSeconds:120,memory:'256MiB',maxInstances:2,cors:false,secrets:[secret,timetableSolapiKey,timetableSolapiSecret,timetableSolapiTestPhone,timetableSolapiWebhook]},async(req,res)=>{
  try{
    const handler=require('./alimtalk-runtime').createRuntime({db:getFirestore(),auth:getAuth(),sourceUrl:source,sourceSecret:secret.value(),apiKey:timetableSolapiKey.value(),apiSecret:timetableSolapiSecret.value(),fallbackFrom:timetableSmsFrom.value(),testPhone:timetableSolapiTestPhone.value().trim(),webhookSecret:timetableSolapiWebhook.value(),enableTestSend:true,request:fetch});
    return await handler(req,res);
  }catch{res.status(503).json({code:'ALIMTALK_UNAVAILABLE'});}
});

// Separate deployment and permissions. No scheduled invocation or messaging provider.
exports.timetableHoursApi=onRequest({
  region:'asia-northeast3',timeoutSeconds:300,memory:'512MiB',maxInstances:3,
  concurrency:4,cors:false,secrets:[secret]
},async(req,res)=>{
  const {createHoursApi}=require('./hours-api');
  return createHoursApi({authenticate,db:getFirestore(),sourceUrl:source,secret:secret.value()})(req,res);
});

// Isolated teacher submissions. Only an authorized desk comparison can reach daily-save.
exports.timetableTeacherHoursApi=onRequest({
  region:'asia-northeast3',timeoutSeconds:300,memory:'512MiB',maxInstances:3,
  concurrency:4,cors:false,secrets:[secret]
},async(req,res)=>{
  const {createTeacherHoursApi}=require('./teacher-hours-api');
  return createTeacherHoursApi({db:getFirestore(),authenticate,secret:secret.value()})(req,res);
});
