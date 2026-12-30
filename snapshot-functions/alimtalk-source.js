'use strict';
// Existing GAS read contract only. No snapshot sync, DB save, fetch default or credentials.
const crypto=require('node:crypto'),core=require('./core'),rules=require('./alimtalk-contract');
const fail=code=>{throw Object.assign(new Error(code),{code});};
function createSourceReader({request,sourceUrl,secret,now=Date.now,deadline=8000}){
  if(typeof request!=='function'||!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(sourceUrl||'')||typeof secret!=='string'||secret.length<32)fail('SOURCE_NOT_CONFIGURED');
  if(!Number.isFinite(deadline)||deadline<1||deadline>45000)fail('INVALID_DEADLINE');
  return async function read({sheet,date,signal}){
    if(!rules.validDate(date)||core.dateForSheet(sheet,now())!==date)fail('INVALID_SOURCE_DATE');
    if(signal?.aborted)fail('ABORTED');
    const controller=new AbortController();let timer,rejectAbort;
    const aborted=new Promise((_,reject)=>{rejectAbort=()=>{controller.abort();reject(Object.assign(Error('ABORTED'),{code:'ABORTED'}));};});
    signal?.addEventListener('abort',rejectAbort,{once:true});
    const started=now(),body=JSON.stringify({action:'snapshot_export',sheet,issuedAt:started,nonce:crypto.randomUUID()});
    const signature=crypto.createHmac('sha256',secret).update(body).digest('base64url');
    try{
      const payload=await Promise.race([
        Promise.resolve().then(()=>{if(controller.signal.aborted)fail('ABORTED');return request(sourceUrl,{body:JSON.stringify({body,signature}),signal:controller.signal});}),
        aborted,
        new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Object.assign(Error('SOURCE_TIMEOUT'),{code:'SOURCE_TIMEOUT'}));},deadline);})
      ]);
      if(signal?.aborted)fail('ABORTED');
      return validateSourceExport(payload,sheet,date,started,now());
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',rejectAbort);}
  };
}
function validateSourceExport(payload,sheet,date,started,at){
  if(payload?.ok===false&&payload.error==='INVALID_SHEET')fail('SOURCE_SHEET_REMOVED');
  if(!payload?.ok||!Array.isArray(payload.snapshots)||payload.snapshots.length!==1)fail('SOURCE_INCOMPLETE');
  const snapshot=payload.snapshots[0];core.validate(snapshot,at);
  if(snapshot.date!==date||snapshot.sheet!==sheet||snapshot.capturedAt<started||snapshot.capturedAt>at)fail('SOURCE_NOT_FRESH');
  return {...snapshot,sourceSheets:core.sheetNames(payload.sheets)};
}
const confirmedNoticeSheets=new Map([
 ['2026-11-19','11/19(목) 수능']
]);
function selectSourceSheet(names,date,now){
 const confirmedSheet=confirmedNoticeSheets.get(date);
 const matches=core.sheetNames(names).filter(name=>{
  if(rules.isBackupSheet(name))return false;
  try{return core.dateForSheet(name,now)===date;}catch{return false;}
 });
 if(confirmedSheet&&matches.includes(confirmedSheet))return confirmedSheet;
 if(!confirmedSheet&&matches.length===1){
  const [name]=matches;
  const suffix=name.replace(/^\d{1,2}\/\d{1,2}/,'').trim();
  const weekday='일월화수목금토'[new Date(date+'T00:00:00Z').getUTCDay()];
  const dayLabel=suffix.match(/^\(([월화수목금토일])(?:요일)?\)/);
  const label=(dayLabel?suffix.slice(dayLabel[0].length):suffix).trim();
  if((!dayLabel||dayLabel[1]===weekday)&&
     (!/(?:가안|초안|사본|직보)/.test(label)||dayLabel&&/^_?\s*직보$/.test(label)))return name;
 }
 fail('SOURCE_SHEET_UNCONFIRMED');
}

module.exports={createSourceReader,selectSourceSheet,validateSourceExport};
