'use strict';
// HTTP adapter for the existing Functions codebase. Deployment export is intentionally separate.
function createHandler({review,delivery,allowedOrigins,allowSend=false,batch,studentDelivery,testDelivery,realTestDelivery,allowTestSend=false,deadline=8000,lessonRequestDeadline=deadline}){
 if(!Array.isArray(allowedOrigins)||!allowedOrigins.length)throw Error('ORIGIN_CONFIG_REQUIRED');
 return async(req,res)=>{
  if(req.path==='/webhook'){
   if(req.method!=='POST')return res.status(405).json({code:'METHOD_NOT_ALLOWED'});
   if(!Array.isArray(req.body))return res.status(400).json({code:'INVALID_RESULT'});
   // SOLAPI bundles reports up to about 500 KB, including on retry.
   if((req.rawBody?.length??Buffer.byteLength(JSON.stringify(req.body)))>1024*1024)return res.status(413).json({code:'REQUEST_LIMIT'});
   try{
    await delivery.webhook(req.headers['x-solapi-secret'],req.body);
    return res.status(200).json({ok:true});
   }catch(e){
    if(e.code==='UNAUTHORIZED')return res.status(401).json({code:'UNAUTHORIZED'});
    if(e.code==='INVALID_RESULT')return res.status(400).json({code:'INVALID_RESULT'});
    console.warn('timetableWebhookNotApplied',{count:req.body.length,reason:e.code==='RESULT_MISMATCH'?'RESULT_MISMATCH':'STORAGE'});
    return res.status(503).json({code:'WEBHOOK_NOT_APPLIED'});
   }
  }
  const origin=req.headers.origin;
  if(origin&&!allowedOrigins.includes(origin))return res.status(403).json({code:'FORBIDDEN'});
  if(origin){res.set('Access-Control-Allow-Origin',origin);res.set('Vary','Origin');}
  res.set('Cache-Control','no-store');res.set('Access-Control-Allow-Headers','Authorization, Content-Type');res.set('Access-Control-Allow-Methods','POST, OPTIONS');
  if(req.method==='OPTIONS')return res.status(204).end();
  if(req.method!=='POST')return res.status(405).json({code:'METHOD_NOT_ALLOWED'});
  if(!req.headers['content-type']?.startsWith('application/json'))return res.status(415).json({code:'JSON_REQUIRED'});
  if(!req.body||Buffer.byteLength(JSON.stringify(req.body))>100000)return res.status(413).json({code:'REQUEST_LIMIT'});
  const {action,input}=req.body,session={authorization:req.headers.authorization};
  const routes={batchConfirmDayStudent:review.confirmDayStudent,batchCorrectRowLinks:review.correctRowLinks,noticeContactOptions:review.noticeContactOptions,saveNoticeChannel:review.saveNoticeChannel,saveNoticeContacts:review.saveNoticeContacts,reviewState:review.reviewState,inspect:review.inspect,candidates:review.candidates,saveMapping:review.saveMapping,contactChoices:review.contactChoices,saveClearance:review.saveClearance,preview:delivery.preview,saveMemoReview:delivery.saveMemoReview,send:delivery.send,results:delivery.results,reconcile:(s,i)=>delivery.reconcile(s,i.id)};
  if(batch)Object.assign(routes,batch);
  if(studentDelivery)Object.assign(routes,{studentPreview:studentDelivery.preview,studentSaveMemoReview:studentDelivery.saveMemoReview,studentSend:studentDelivery.send,studentResults:studentDelivery.results,studentReconcile:(s,i)=>studentDelivery.reconcile(s,i.id)});
  if(testDelivery)Object.assign(routes,{testPreview:testDelivery.preview,testSend:testDelivery.send,testResults:testDelivery.results,testReconcile:(s,i)=>testDelivery.reconcile(s,i.id)});
  if(realTestDelivery)Object.assign(routes,{realTestPreview:realTestDelivery.preview,realTestSend:realTestDelivery.send,realTestResults:realTestDelivery.results,realTestReconcile:(s,i)=>realTestDelivery.reconcile(s,i.id)});
  if(!Object.hasOwn(routes,action)||!input||typeof input!=='object'||Array.isArray(input))return res.status(400).json({code:'INVALID_REQUEST'});
  if((['send','studentSend','batchSend','batchReleaseUnreceived'].includes(action)&&!allowSend)||(['testSend','realTestSend'].includes(action)&&!allowTestSend))return res.status(409).json({code:'SENDING_DISABLED'});
  // HTTP timeout cannot cancel an already issued transaction/provider request.
  // Mutation timeout is explicitly uncertain; clients must reconcile, never auto-replay.
  // Deployment remains gated on durable recovery UI and hosting deadline validation.
  const started=Date.now();let timer;
  try{const result=await Promise.race([routes[action](session,input),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('TIMEOUT'),{code:'TIMEOUT'})),action==='batchSend'?105000:['timetableQuality','batchConfirmDayStudent','preview','studentPreview','send','studentSend','batchRoster','batchPreview','batchCheck'].includes(action)?lessonRequestDeadline:(action.startsWith('batch')||['noticeContactOptions','saveNoticeChannel','saveNoticeContacts','saveMemoReview','studentSaveMemoReview'].includes(action))?25000:deadline);})]);return res.json(['preview','studentPreview','testPreview','realTestPreview'].includes(action)?{...result,sendEnabled:['preview','studentPreview'].includes(action)?allowSend:allowTestSend}:result);}
  catch(e){
   const mutation=(action==='timetableQuality'&&['set','new','sync'].includes(input.op))||
    ['batchConfirmDayStudent','batchCorrectRowLinks','saveMemoReview','studentSaveMemoReview','saveNoticeChannel','saveNoticeContacts','saveMapping','saveClearance','send','studentSend','testSend','realTestSend','batchSend','batchReleaseUnreceived'].includes(action);
   const beforeDispatch=action==='batchSend'&&e.beforeDispatch===true;
   const code=typeof e.code==='string'&&/^[A-Z_]{1,60}$/.test(e.code)?e.code:'REQUEST_FAILED';
   const held=code==='DAY_NOT_CONFIRMED';
   const state=held&&['미확정','확인 필요','확정','기존 양식'].includes(e.dayState)?{dayState:e.dayState}:{};
   // Record only the day and the allowed status, never the original sheet or any recipients.
   const context=held&&typeof input.date==='string'&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(input.date)?{date:input.date,...state}:{};
   const event=beforeDispatch?'notice_dispatch_precheck_failed':['batchRoster','batchPreview','preview','studentPreview'].includes(action)?'notice_read_failed':held?'notice_day_held':null;
   if(event)console.warn(JSON.stringify({event,action,code,...context,elapsedMs:Date.now()-started}));
   if(code==='TIMEOUT'&&mutation&&!beforeDispatch)return res.status(504).json({code:'RESULT_UNCERTAIN',retry:false});
   return res.status(code==='FORBIDDEN'?403:code==='TIMEOUT'?504:409).json({
    code,...state,...(beforeDispatch?{beforeDispatch:true}:{}),
    ...(code==='SOURCE_INCOMPLETE'&&e.sourceProblem?{sourceProblem:e.sourceProblem}:{})
   });
  }
  finally{clearTimeout(timer);}
 };
}
module.exports={createHandler};
