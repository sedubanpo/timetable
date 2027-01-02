'use strict';
const {service,commands}=require('./teacher-hours');
const {makeSource}=require('./teacher-hours-source');
const {intranetClient,withDayLock}=require('./hours-api');
const {fail}=require('./teacher-hours-domain');
const webOrigin='https://sedubanpo.github.io';
const statuses={
  UNAUTHORIZED:401,FORBIDDEN:403,INTRANET_DENIED:403,NOT_FOUND:404,CONFLICT:409,INVALID_OPERATION:409,
  SNAPSHOT_CHANGED:409,SNAPSHOT_AMBIGUOUS:409,TEACHER_CHANGED:409,ROW_CONFLICT:409,MATCH_CHANGED:409,
  PLAN_CHANGED:409,LOCKED:409,IN_PROGRESS:409,BEFORE_ENROLLMENT:422,UNFINISHED_INPUT:422,
  NEED_ORIGINAL:422,NEED_REASON:422,INVALID_DATE:400,INVALID_TIME:400,OVERLAP:400,TOO_MANY_MONTHS:400,
  INVALID_DATA:400,INVALID_ACTION:400,TOO_MANY_ROWS:422,SNAPSHOT_INVALID:503,SOURCE_INCOMPLETE:503,
  RESULT_UNKNOWN:503,INTRANET_UNAVAILABLE:503,UNAVAILABLE:503
};
function createTeacherHoursApi({db,authenticate,secret,request=fetch,now=Date.now}){
  const source=makeSource(db,secret,now);
  return async function handle(req,res){
    res.set('Cache-Control','no-store');res.set('Vary','Origin');
    const origin=req.headers.origin;
    if(origin&&origin!==webOrigin&&!/^https:\/\/[a-z0-9-]+\.googleusercontent\.com$/.test(origin))
      return res.status(403).json({ok:false,error:'FORBIDDEN'});
    res.set('Access-Control-Allow-Origin',origin||webOrigin);
    res.set('Access-Control-Allow-Headers','Authorization, Content-Type');
    res.set('Access-Control-Allow-Methods','POST, OPTIONS');
    if(req.method==='OPTIONS')return res.status(204).end();
    if(req.method!=='POST')return res.status(405).json({ok:false,error:'INVALID_ACTION'});
    try{
      if(!req.headers['content-type']?.startsWith('application/json')||!req.body||
         Buffer.byteLength(JSON.stringify(req.body))>280000)fail('INVALID_DATA');
      if(typeof req.body.action!=='string'||!Object.hasOwn(commands,req.body.action))fail('INVALID_ACTION');
      if(!/^Bearer \S+$/.test(req.headers.authorization||'')||Object.hasOwn(req.body,'lookupToken'))fail('UNAUTHORIZED');
      const who=await authenticate(req);
      if(!who.uid||who.role==='LOOKUP'||!secret||secret.length<32)fail('FORBIDDEN');
      const client=intranetClient(request,req.headers.authorization);
      const handle=service({db,source,secret,client,withDayLock,now});
      return res.json({ok:true,...await handle(who,req.body)});
    }catch(error){
      const code=Object.hasOwn(statuses,error.code)?error.code:'UNAVAILABLE';
      return res.status(statuses[code]).json({ok:false,error:code});
    }
  };
}
module.exports={createTeacherHoursApi};
