'use strict';
const crypto=require('node:crypto');
const {markPending,syncPortal}=require('./hours-portal');
const core=require('./core');
const {prepareReviews,applyReviews}=require('./hours-review');
const {createSourceReader}=require('./alimtalk-source');
const {buildPlan,previewLessons,applySelections,sourceRows,hash,fail}=require('./hours-plan');
const ORIGIN='https://sedubanpo.github.io';
const INTRANET='https://sedu-intranet-prod.web.app/api/v1';
const opaquePattern=/^[\w-]{43}$/;
const errors={
  BAD_REQUEST:400, INVALID_SHEET:400, UNAUTHORIZED:401, FORBIDDEN:403, INTRANET_DENIED:403,
  ORIGINAL_HIDDEN:409, PLAN_CHANGED:409, IN_PROGRESS:409, NO_LESSONS:422, TOO_MANY_ROWS:422,
  SOURCE_UNAVAILABLE:503,SOURCE_INCOMPLETE:503,SOURCE_TIMEOUT:504,INTRANET_UNAVAILABLE:503
};
const sign=(key,value)=>crypto.createHmac('sha256',key).update(JSON.stringify(value)).digest('base64url');

// These are the same authenticated operations as the intranet's attendance workspace.
// Targets cannot be supplied by callers. Never forward the bearer token to the timetable source.
function intranetClient(request,authorization) {
  async function call(path,body) {
    let response,data;
    try {
      response=await request(INTRANET+path,{method:body?'POST':'GET',redirect:'error',
        cache:'no-store',headers:{'Content-Type':'application/json',Authorization:authorization},
        signal:AbortSignal.timeout(path==='/portal-changes'?95000:body?55000:25000),...(body?{body:JSON.stringify(body)}:{})});
      if(response.status===401 || response.status===403)fail('INTRANET_DENIED');
      data=await response.json();
    }catch(err){fail(err.code==='INTRANET_DENIED'?err.code:'INTRANET_UNAVAILABLE');}
    if(!response.ok) {
      if(body && [400,404,409].includes(response.status) && typeof data?.error==='string')fail('ROW_CONFLICT');
      fail('INTRANET_UNAVAILABLE');
    }
    return data;
  }
  return {
    async roster(uid) {
      const {actor,students,teachers}=await call('/bootstrap');
      if(actor?.uid!==uid || actor.scope?.enabled!==true || actor.scope.campusId!=='banpo' || actor.scope.sendHours!==true)fail('INTRANET_DENIED');
      if(!Array.isArray(students)||!students.every(s=>s && typeof s.id==='string' && typeof s.name==='string'))fail('INTRANET_UNAVAILABLE');
      return {students,teachers:Array.isArray(teachers)?teachers.filter(t=>t && typeof t.name==='string' && typeof t.uid==='string'):[]};
    },
    async portal(studentId,month,changes){
      const data=await call('/portal-changes',{studentId,month,changes,confirmed:true});
      if(data?.status!=='sent')fail('INTRANET_UNAVAILABLE');
    },
    async month(month) {
      if(!/^20\d\d-(0[1-9]|1[0-2])$/.test(month))fail('BAD_REQUEST');
      const data=await call('/daily?month='+month);
      if(!Array.isArray(data?.lessons))fail('INTRANET_UNAVAILABLE');
      return data.lessons;
    },
    async makeupMonth(month){
      if(!/^20\d\d-(0[1-9]|1[0-2])$/.test(month))fail('BAD_REQUEST');
      const data=await call('/makeup-links?month='+month+'&includeLessons=1');
      if(!Array.isArray(data?.lessons)||!Array.isArray(data?.links)||
         data.links.some(l=>!l?.studentId||!l?.originalId||!l?.makeupId||
           l.makeup?.id!==l.makeupId||l.makeup.studentId!==l.studentId))fail('INTRANET_UNAVAILABLE');
      return {lessons:data.lessons,links:data.links};
    },
    async save(lessons) {
      const data=await call('/daily-save',{lessons});
      if(data?.ok!==true)fail('INTRANET_UNAVAILABLE');
    },
    async change({action,lesson,reason}) {
      const data=await call('/daily-change',{action,lesson,reason});
      if(data?.ok!==true || data.lesson?.id!==lesson.id || data.lesson?.studentId!==lesson.studentId ||
        data.lesson?.date!==lesson.date || data.draftRevision!==lesson.draftRevision+1 ||
        !!data.lesson.deletedAt!==(action==='delete'))fail('INTRANET_UNAVAILABLE');
    }
  };
}

async function withDayLock(db,date,fn) {
  const ref=db.collection('liveTimetableSnapshotJobs').doc('hours-'+date);
  const owner=crypto.randomUUID();
  await db.runTransaction(async tx=>{
    if((await tx.get(ref)).data()?.until>Date.now())fail('IN_PROGRESS');
    tx.set(ref,{owner,until:Date.now()+310000});
  });
  try{return await fn();}
  finally {
    // Failure to release does not undo an acknowledged write. Lease expiration permits recovery.
    try{await db.runTransaction(async tx=>{if((await tx.get(ref)).data()?.owner===owner)tx.delete(ref);});}
    catch{console.warn('hoursLockReleaseFailed');}
  }
}
async function saveReady(client,plan,remaining,accepted=[]) {
  let saved=0,uncertain=0,stop='',splits=0;
  const review=plan.review.slice();
  async function send(batch) {
    if(stop)return;
    if(remaining()<58000){stop='TIME_LIMIT';return;}
    try{
      await client.save(batch.map(r=>r.lesson));
      accepted.push(...batch);
      saved+=batch.length;
    }catch(error) {
      // A rejected transaction wrote no lessons. Isolate a conflicting row without
      // replaying a batch for which the server never returned a definitive answer.
      if(error.code==='ROW_CONFLICT') {
        if(batch.length>1 && splits++<10){
          const mid=Math.floor(batch.length/2);
          await send(batch.slice(0,mid));
          await send(batch.slice(mid));
          return;
        }
        for(const r of batch)review.push({...r.item,reason:'인트라넷에서 저장을 거절했습니다. 기존 수업과 포털 전송 상태를 확인해 주세요.'});
        return;
      }
      if(error.code==='INTRANET_DENIED')stop='INTRANET_DENIED';
      else{uncertain=batch.length;stop='RESULT_UNKNOWN';}
    }
  }
  for(let n=0;!stop && n<plan.ready.length;n+=60)await send(plan.ready.slice(n,n+60));
  const updates=plan.updates||[],deletions=plan.deletions||[];
  let edited=0,deleted=0,duplicate=plan.duplicate;
  // Existing records use the intranet's revision-checked, history-preserving route.
  // A lost response cannot be retried safely. Run explicit deletions last.
  for(const row of updates.concat(deletions)){
    if(stop)break;
    if(remaining()<58000){stop='TIME_LIMIT';break;}
    try{
      await client.change(row);
      accepted.push(row);
      if(row.action==='delete'){deleted++;if(row.duplicate)duplicate--;}
      else edited++;
    }catch(error){
      if(error.code==='ROW_CONFLICT'){
        review.push({...row.item,reason:'기존 수업이 바뀌었거나 수정할 수 없습니다. 다시 대조해 주세요.'});
      }else if(error.code==='INTRANET_DENIED')stop='INTRANET_DENIED';
      else{uncertain=1;stop='RESULT_UNKNOWN';}
    }
  }
  const rejected=review.length-plan.review.length;
  return {saved:saved+edited,edited,deleted,duplicate,review,uncertain,stop,excluded:plan.excluded||0,
    remaining:plan.ready.length+updates.length+deletions.length-saved-edited-deleted-uncertain-rejected};
}
function validateInput(body) {
  if(!body || Object.keys(body).some(k=>!['action','sheet','teacher','choices','expires','proof','include','readyKeys','withDetails','changes','autoPortal','portalKeys','reviewHours','decisions'].includes(k)))fail('BAD_REQUEST');
  const {action,sheet,teacher='',choices={},expires,proof,include=[],readyKeys,withDetails=false,changes}=body;
  const {autoPortal=false,portalKeys,reviewHours=false,decisions}=body;
  if(typeof reviewHours!=='boolean' || (reviewHours&&!autoPortal) ||
      (decisions!==undefined && (!reviewHours || action!=='send')) ||
      (reviewHours && action==='send' && (!decisions || typeof decisions!=='object' || Array.isArray(decisions) ||
        Object.keys(decisions).length>2000 || Object.entries(decisions).some(([key,v])=>!opaquePattern.test(key) ||
          !v || typeof v.kind!=='string' || !Number.isSafeInteger(v.minutes) || Object.keys(v).length!==2))))fail('BAD_REQUEST');
  if(typeof autoPortal!=='boolean' || (!autoPortal && portalKeys!==undefined) ||
    (autoPortal && (action==='preview'?withDetails!=='reconcile':!changes || !Array.isArray(portalKeys))))fail('BAD_REQUEST');
  if(![true,false,'selectable','reconcile'].includes(withDetails) || (action!=='preview' && Object.hasOwn(body,'withDetails')))fail('BAD_REQUEST');
  if(Object.hasOwn(body,'changes') && (action!=='send' || !Array.isArray(readyKeys) || !changes ||
    typeof changes!=='object' || Array.isArray(changes) || Object.keys(changes).length>2000 ||
    Object.entries(changes).some(([k,v])=>!opaquePattern.test(k)||!['keep','edit','add','delete'].includes(v))))fail('BAD_REQUEST');
  if(!['preview','send'].includes(action)||typeof sheet!=='string'||typeof teacher!=='string'||
      teacher.length>80 || /[\r\n]/.test(sheet+teacher) || !choices || typeof choices!=='object'||Array.isArray(choices) ||
      Object.keys(choices).length>200 || Object.entries(choices).some(([k,v])=>!opaquePattern.test(k)||typeof v!=='string'||!opaquePattern.test(v)))fail('BAD_REQUEST');
  if(action==='send' && (!Number.isSafeInteger(expires)||typeof proof!=='string'||!opaquePattern.test(proof)))fail('BAD_REQUEST');
  for(const field of ['include','readyKeys','portalKeys']) {
    if(!Object.hasOwn(body,field))continue;
    const keys=body[field];
    if(action!=='send' || !Array.isArray(keys) || keys.length>2000 ||
      keys.some(k=>typeof k!=='string'||!opaquePattern.test(k)) || new Set(keys).size!==keys.length)fail('BAD_REQUEST');
  }
  return {action,sheet,teacher,choices,expires,proof,include,readyKeys,withDetails,changes,autoPortal,portalKeys,reviewHours,decisions};
}
function createHoursApi({authenticate,db,sourceUrl,secret,request=fetch,now=Date.now}) {
  const readSource=createSourceReader({sourceUrl,secret,deadline:45000,now,request:async(url,options)=>{
    const response=await request(url,{...options,method:'POST',headers:{'Content-Type':'application/json'}});
    if(!response.ok)fail('SOURCE_UNAVAILABLE');
    return response.json();
  }});
  return async function handle(req,res) {
    res.set('Cache-Control','no-store');
    res.set('Vary','Origin');
    if(req.headers.origin && req.headers.origin!==ORIGIN)return res.status(403).json({code:'FORBIDDEN'});
    res.set('Access-Control-Allow-Origin',ORIGIN);
    res.set('Access-Control-Allow-Headers','Authorization, Content-Type');
    res.set('Access-Control-Allow-Methods','POST, OPTIONS');
    if(req.method==='OPTIONS')return res.status(204).end();
    if(req.method!=='POST')return res.status(405).json({code:'METHOD_NOT_ALLOWED'});
    if(!req.headers['content-type']?.startsWith('application/json'))return res.status(415).json({code:'BAD_REQUEST'});
    const started=now();
    try{
      const {action,sheet,teacher,choices,expires,proof,include,readyKeys,withDetails,changes,autoPortal,portalKeys,reviewHours,decisions}=validateInput(req.body);
      if(!/^Bearer \S+$/.test(req.headers.authorization||''))fail('UNAUTHORIZED');
      const who=await authenticate(req);
      if(!who.uid || !who.full || !['ADMIN','STAFF'].includes(who.role))fail('FORBIDDEN');
      const date=core.dateForSheet(sheet,now());
      const client=intranetClient(request,req.headers.authorization);
      const {students,teachers}=await client.roster(who.uid);
      const sending=action==='send';
      if(sending && (expires<=now() || expires>now()+300000))fail('PLAN_CHANGED');
      async function execute() {
        let snapshot;
        try{snapshot=await readSource({sheet,date});}
        catch(error){fail(error.code==='SOURCE_TIMEOUT'?'SOURCE_TIMEOUT':'SOURCE_UNAVAILABLE');}
        const compare=sending?changes!==undefined:withDetails==='reconcile';
        const source=sourceRows(snapshot,teacher,now(),compare);
        const months=new Set(source.months);
        if(reviewHours && source.rows.some(r=>r.lesson.sourceMinutes<=60 || r.lesson.sourceMinutes>240)){
          const [year,m]=date.split('-').map(Number);
          for(const n of [1,2])months.add(new Date(Date.UTC(year,m-1-n,1)).toISOString().slice(0,7));
        }
        const existing=(await Promise.all([...months].map(client.month))).flat();
        // Bind the selection protocol into the proof. A missing selection must never
        // silently fall back to saving all ready rows for an editable preview.
        const editable=compare || (sending?readyKeys!==undefined:withDetails==='selectable');
        const scope=[reviewHours?'hours-v6':autoPortal?'hours-v5':compare?'hours-v4':editable?'hours-v3':'hours-v2',who.uid,date,sheet,teacher];
        const until=sending?expires:now()+300000;
        const opaque=value=>sign(secret,['choice',scope,value]);
        const plan=buildPlan(source,students,existing,choices,opaque,until,compare,reviewHours);
        const signReview=value=>sign(secret,value);
        if(reviewHours)prepareReviews(plan,existing,date,opaque,signReview);
        // A stable lesson key retains opt-outs across student matching within the
        // same dialog. The expiring proof still covers the full source and plan.
        if(editable)for(const row of plan.ready)row.readyKey=opaque(['ready',row.lesson.id]);
        if(autoPortal)markPending(plan);
        const directory=autoPortal?[hash(teachers.map(t=>[t.uid,t.name]).sort())]:[];
        const expected=sign(secret,['plan',scope,until,hash(source.records),hash(plan),...directory]);
        const counts={date,sheet,teacher,total:plan.total,duplicate:plan.duplicate};
        if(!sending)return {...counts,ready:plan.ready.length,review:plan.review,proof:expected,expires:until,
          ...(compare?{changes:plan.changes.map(r=>r.display)}:{}),
          ...(withDetails?{details:previewLessons(plan)}:{})};
        if(now()>=until || !crypto.timingSafeEqual(Buffer.from(expected),Buffer.from(proof)))fail('PLAN_CHANGED');
        const selected=applySelections(plan,include,readyKeys,changes,portalKeys);
        if(reviewHours)applyReviews(plan,selected,decisions,signReview,fail,existing);
        const remaining=()=>270000-(now()-started),accepted=[];
        const result={...counts,...await saveReady(client,selected,remaining,accepted)};
        if(autoPortal){
          const matches=plan.changes.filter(r=>r.display.kind==='same' && changes[r.display.key]!=='delete');
          if(reviewHours){
            const picked=new Set(portalKeys);
            for(const {display:d,item} of plan.changes){
              if(!d.approval || picked.has(d.key) || (changes[d.key]||'keep')!=='keep')continue;
              result.review.push({...item,retained:true,reason:'기존 기록 유지 · 승인 전이라 이번 전송에서 제외했습니다.'});
            }
          }
          result.existingSame=matches.length;
          result.previouslySent=matches.filter(r=>r.display.portalSent).length;
          result.portal=await syncPortal(client,date,teachers,accepted.concat(selected.portalOnly),remaining);
        }
        return result;
      }
      const result=sending?await withDayLock(db,date,execute):await execute();
      return res.json({ok:true,...result});
    }catch(error) {
      const code=Object.hasOwn(errors,error.code)?error.code:'INTRANET_UNAVAILABLE';
      return res.status(errors[code]).json({ok:false,code});
    }
  };
}
module.exports={createHoursApi,saveReady,intranetClient,withDayLock};
