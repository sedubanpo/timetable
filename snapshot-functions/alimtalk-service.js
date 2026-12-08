'use strict';
// Delivery core; all transports and authorization are injected server-side.
const crypto=require('node:crypto');
const rules=require('./alimtalk-contract');
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const fail=code=>{throw Object.assign(new Error(code),{code});};
const bounded=async(fn,ms=8000)=>{let timer;const controller=new AbortController();try{return await Promise.race([Promise.resolve().then(()=>fn(controller.signal)),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Object.assign(new Error('TIMEOUT'),{code:'TIMEOUT'}));},ms);})]);}finally{clearTimeout(timer);}};
function deliveryId(academy,row,date,phone,kind,history,retryFailed){
  const base=[academy,row.studentId,date,phone,kind,row.version];
  const records=history.filter(r=>r.studentId===row.studentId&&r.phone===phone&&(r.kind||'daily-lessons')===kind)
    .sort((a,b)=>b.createdAt-a.createdAt||b.id.localeCompare(a.id));
  const latest=records[0];
  if(latest?.version===row.version&&!(retryFailed&&['FAILED','NOT_ACCEPTED'].includes(latest.state)))return latest.id;
  // A → B → A is a new notification; a reviewed retry also retains the original failed attempt.
  return hash(records.some(r=>r.version===row.version)?[...base,latest.id]:base);
}
function status(code){const c=String(code);if(['3014','3048'].includes(c))return 'UNKNOWN';return {'2000':'ACCEPTED','3000':'PROCESSING','4000':'DELIVERED','5000':'FAILED'}[c]||(/^[123]\d{3}$/.test(c)?'FAILED':'UNKNOWN');}
// A completed empty lookup cannot prove non-delivery. Keep an abandoned claim held
// for operator review, and never overwrite a terminal receipt delivered concurrently.
function afterEmptyLookup(record,checkedAt,deadline=8000){
  if(!['REQUESTING','ACCEPTED','PROCESSING','UNKNOWN'].includes(record.state))return record;
  const next={...record,lastResultCheckAt:checkedAt};
  if(!record.messageId||!record.groupId)next.trackingIssue='RECEIPT_NOT_FOUND';
  if(record.state==='REQUESTING'&&checkedAt-record.createdAt>deadline){
    next.state='UNKNOWN';next.errorCode='RESULT_UNCERTAIN';next.updatedAt=checkedAt;
  }
  return next;
}
function verifyWebhook(secret,header){
  if(typeof secret!=='string'||!secret||typeof header!=='string'||!/^[a-f0-9]{40}$/.test(header))return false;
  return crypto.timingSafeEqual(Buffer.from(crypto.createHash('sha1').update(secret).digest('hex')),Buffer.from(header));
}
function timeMemoReview(actor,kind,date,student,revision,text){
  const notes=[...new Set(student.lessons.filter(l=>!rules.exclusion(l)).map(l=>l.timeNoteText).filter(Boolean))];
  if(!notes.length)return null;
  return {notes,key:hash([actor.uid,actor.academyId,kind,date,student.id,revision,text,notes])};
}
// Memo wording, source-cell IDs, directory revisions and audience are not lesson content.
function memoScheduleKey(academyId,date,student,c){
  const lessons=c.lessons.map(({sourceIds,...lesson})=>lesson);
  const excluded=student.lessons.filter(l=>rules.exclusion(l)).map(l=>
    ['subject','teacher','building','room','type','start','end','status'].map(k=>String(l[k]||'').trim()));
  excluded.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return hash(['memo-schedule-v1',academyId,date,student.id,c.text,lessons,excluded]);
}
function createService({authorize,loadDay,store,provider,now=Date.now,deadline=8000,loadDayDeadline=deadline,webhookSecret,kind='daily-lessons'}){
  async function auth(session){const a=await bounded(()=>authorize(session),deadline);if(!a?.uid||!['ADMIN','STAFF','DESK'].includes(a.role)||a.active!==true||a.academyId!=='banpo'||a.canSendTimetable!==true)fail('FORBIDDEN');return a;}
  async function plan(actor,input,expectedSnapshot){
    if(!rules.validDate(input.date)||!Array.isArray(input.targets)||!input.targets.length||input.targets.length>20)fail('INVALID_REQUEST');
    if(input.targets.some(t=>typeof t.studentId!=='string'||!t.studentId||t.studentId.length>128))fail('STUDENT_ID_REQUIRED');
    if(input.targets.some(t=>t.recipientIds!==undefined&&(!Array.isArray(t.recipientIds)||t.recipientIds.length>10||t.recipientIds.some(id=>typeof id!=='string'||id.length>128))))fail('INVALID_RECIPIENTS');
    if(new Set(input.targets.map(t=>t.studentId)).size!==input.targets.length)fail('DUPLICATE_STUDENT');
    const day=await bounded(signal=>loadDay(actor,input.date,input.targets.map(t=>t.studentId),signal,expectedSnapshot?{expectedSnapshot}:{preparation:{source:input.sourceMode,version:input.gridVersion,forDelivery:true},sheetHint:input.sheetHint}),loadDayDeadline);
    if(day.academyId!==actor.academyId||day.date!==input.date||day.complete!==true||!day.revision||!day.mappingRevision)fail('SOURCE_NOT_VERIFIED');
    const selectedFor=(s,t)=>(s.recipients||[]).filter(r=>!t.recipientIds?.length||t.recipientIds.includes(r.id));
    const needsKakao=input.targets.some(t=>!selectedFor(day.students.find(s=>s.id===t.studentId)||{},t).every(r=>r.channel==='LMS'));
    const templateVerified=needsKakao&&rules.verifyTemplate(await bounded(signal=>provider.getTemplate(rules.templateId,signal),deadline));
    const rows=[];
    for(const target of input.targets){
      const matches=day.students.filter(s=>s.id===target.studentId);
      if(matches.length!==1){rows.push({studentId:target.studentId,reasons:['학생 ID 연결 불명확'],excluded:[],recipients:[]});continue;}
      const s=matches[0],c=rules.compose(s,input.date,s.lessons),recipients=[];
      const only=s.recipients?.length===1?s.recipients[0]:null;
      let recipientIds=target.recipientIds||[];
      if(input.selectOnlyRecipient===true&&input.targets.length===1&&!recipientIds.length&&only?.verified&&
         (kind==='daily-lessons'&&['mother','father'].includes(only.id)||kind==='student-daily-lessons'&&only.id==='student')){
        recipientIds=[only.id];
      }
      for(const reason of s.holdReasons||[]){
        c.reasons.push(reason==='CONTACT_CLEARANCE_REQUIRED'?'받는 번호·연락 가능 여부 확인 필요':'학생 원장·대표 ID·연락처 연결 재확인 필요');
      }
      if(selectedFor(s,target).some(r=>r.channel!=='LMS')&&!templateVerified)c.reasons.push('템플릿 승인·본문·변수 재확인 필요');
      if(!(s.recipients||[]).length && !(s.holdReasons||[]).length)c.reasons.push(s.recipientIssue||'이 발송 대상의 확인된 번호 없음');
      else if(!recipientIds.length)c.reasons.push('수신자를 직접 선택해 주세요');
      for(const id of new Set(recipientIds)){
        const candidates=(s.recipients||[]).filter(r=>r.id===id);
        const r=candidates[0];
        if(candidates.length!==1||!r.relation||r.verified!==true||!/^010\d{8}$/.test(r.phone||'')){c.reasons.push('수신자 관계·번호 연결 확인 필요');continue;}
        if(!recipients.some(p=>p.phone===r.phone))recipients.push({id:r.id,relation:r.relation,...(r.channel==='LMS'?{channel:'LMS'}:{}),phone:r.phone,masked:rules.mask(r.phone)});
      }
      const reviewRevision=s.mappingRevision||day.mappingRevision;
      const version=['daily-lessons','student-daily-lessons'].includes(kind)?hash([actor.academyId,input.date,s.id,c.text]):hash([actor.academyId,input.date,s.id,c.lessons,c.excluded,reviewRevision]);
      const memoSchedule=memoScheduleKey(actor.academyId,input.date,s,c);
      const savedMemo=await store.memoReview?.(actor.academyId,input.date,s.id);
      const persisted=!!savedMemo&&savedMemo.scheduleKey===memoSchedule;
      if(persisted)c.reasons=c.reasons.filter(r=>r!=='시간 메모 확인 필요');
      // A save requires an actor-bound preview; the saved lesson confirmation is shared across audiences.
      let memoReview;
      if(input.targets.length===1&&['daily-lessons','student-daily-lessons'].includes(kind)&&
         (persisted||c.reasons.includes('시간 메모 확인 필요'))&&c.reasons.every(r=>['시간 메모 확인 필요','수신자를 직접 선택해 주세요'].includes(r))){
        const review=timeMemoReview(actor,kind,input.date,s,reviewRevision,c.text);
        if(review){
          const confirmed=persisted||target.reviewedMemo===review.key;
          memoReview={...review,confirmed,persisted,...(persisted?{checkedAt:savedMemo.checkedAt}:{})};
          if(confirmed)c.reasons=c.reasons.filter(r=>r!=='시간 메모 확인 필요');
        }
      }
      rows.push({studentId:s.id,name:s.name,date:input.date,version,reviewRevision,memoSchedule,...(c.memoWarnings?{memoWarnings:c.memoWarnings}:{}),...(c.timeReviewDetails&&c.reasons.includes('시간 메모 확인 필요')?{timeReviewDetails:c.timeReviewDetails}:{}),...(memoReview?{memoReview}:{}),text:c.text,variables:c.variables,reasons:[...new Set(c.reasons)],excluded:c.excluded,recipients,
        ...(recipients.some(r=>r.channel==='LMS')&&c.variables?.['#{수업목록}']?{messageText:require('./alimtalk-fallback').fallbackText(c.variables)}:{}),
        choices:(s.recipients||[]).map(r=>({id:r.id,relation:r.relation||'관계 확인 필요',...(r.channel==='LMS'?{channel:'LMS'}:{}),masked:rules.mask(r.phone||'')}))});
    }
    const fingerprint=hash(rows);
    return {rows,fingerprint,date:input.date,templateVerified,snapshotRef:day.snapshotRef||{sheet:day.sheet||'',version:day.revision},...(day.snapshotAt?{snapshotAt:day.snapshotAt,snapshotDiffers:!!day.snapshotDiffers}:{})};
  }
  function publicPlan(p){return {...p,rows:p.rows.map(r=>({...r,recipients:r.recipients.map(({phone,...r})=>r)})),counts:{students:p.rows.filter(r=>!r.reasons.length).length,messages:p.rows.filter(r=>!r.reasons.length).reduce((n,r)=>n+r.recipients.length,0),numbers:new Set(p.rows.filter(r=>!r.reasons.length).flatMap(r=>r.recipients.map(x=>x.phone))).size}};}
  function publicRecord(r){if(!r)return null;const {phone,variables,...rest}=r;return {...rest,trackingMissing:!r.messageId||!r.groupId,masked:rules.mask(phone),label:rules.labels[r.state]};}
  async function preview(session,input){const a=await auth(session);await store.rate(a.uid,'preview',now(),30);const p=await plan(a,input);await auth(session);const id=crypto.randomUUID();await store.savePreview(id,{actor:a.uid,academyId:a.academyId,input,kind,plan:p,expires:now()+300000});await auth(session);return {...publicPlan(p),previewId:id};}
  async function saveMemoReview(session,{previewId,confirmed}){
    const a=await auth(session);await store.rate(a.uid,'saveMemoReview',now(),20);
    if(confirmed!==true||!['daily-lessons','student-daily-lessons'].includes(kind))fail('INVALID_REQUEST');
    const saved=await store.preview(previewId);
    if(!saved||saved.kind!==kind||saved.actor!==a.uid||saved.academyId!==a.academyId||saved.expires<=now())fail('PREVIEW_EXPIRED');
    if(saved.plan.snapshotDiffers)fail('SNAPSHOT_OUTDATED');
    if(!saved.plan.snapshotRef?.version)fail('PREVIEW_EXPIRED');
    const fresh=await plan(a,saved.input,saved.plan.snapshotRef),row=fresh.rows[0],before=saved.plan.rows[0];
    if(fresh.rows.length!==1||!row?.memoReview||!before?.memoReview)fail('MEMO_REVIEW_REQUIRED');
    // The operator must have seen the current memo and schedule before saving.
    if(row.memoSchedule!==before.memoSchedule||row.memoReview.key!==before.memoReview.key)fail('MEMO_REVIEW_CHANGED');
    if(row.reasons.some(r=>!['시간 메모 확인 필요','수신자를 직접 선택해 주세요'].includes(r)))fail('HELD');
    await auth(session);
    await store.saveMemoReview({academyId:a.academyId,date:fresh.date,studentId:row.studentId,
      scheduleKey:row.memoSchedule,checkedBy:a.uid,checkedAt:now(),notes:row.memoReview.notes});
    return {saved:true,studentId:row.studentId,date:fresh.date};
  }
  async function send(session,{previewId,confirmChanges=false,gridVersion}){
    const a=await auth(session);await store.rate(a.uid,'send',now(),10);await store.rate('academy:'+a.academyId,'send',now(),30);
    const saved=await store.preview(previewId);
    if(!saved||(saved.kind||'daily-lessons')!==kind||saved.actor!==a.uid||saved.academyId!==a.academyId||saved.expires<=now())fail('PREVIEW_EXPIRED');
    if(saved.plan.snapshotDiffers)fail('SNAPSHOT_OUTDATED');
    if(!saved.plan.snapshotRef?.version)fail('PREVIEW_EXPIRED');
    if(gridVersion&&saved.plan.snapshotRef&&gridVersion!==saved.plan.snapshotRef.version)fail('SNAPSHOT_OUTDATED');
    const fresh=await plan(a,saved.input,saved.plan.snapshotRef);
    if(fresh.snapshotDiffers)fail('SNAPSHOT_OUTDATED');
    if(fresh.fingerprint!==saved.plan.fingerprint)return {changed:true,previous:publicPlan(saved.plan),current:publicPlan(fresh),requiresNewPreview:true};
    if(fresh.rows.some(r=>r.reasons.length))fail('HELD');
    const prior=(await store.history(a.academyId,fresh.date,fresh.rows.map(r=>r.studentId))).filter(r=>(r.kind||'daily-lessons')===kind);
    if(prior.some(p=>['REQUESTING','UNKNOWN'].includes(p.state)))fail('PREVIOUS_RESULT_UNCERTAIN');
    const changes=fresh.rows.flatMap(r=>prior.filter(p=>p.studentId===r.studentId&&p.version!==r.version).map(p=>({studentId:r.studentId,previous:p.text,current:r.text})));
    if(changes.length&&!confirmChanges)return {requiresChangeConfirmation:true,changes};
    // Revalidate authorization after source/template I/O and before each irreversible boundary.
    const results=[];
    for(const row of fresh.rows)for(const recipient of row.recipients){
      results.push(await dispatch(session,a,fresh.date,row,recipient,prior));
    }
    return {results};
  }
  // Internal only: both single and batch paths must verify the server plan before claiming.
  async function dispatch(session,a,date,row,recipient,prior,batchId=null,retryFailed=false){
      await auth(session);
      const previous=prior.filter(r=>r.studentId===row.studentId&&r.phone===recipient.phone&&(r.kind||'daily-lessons')===kind).sort((a,b)=>b.createdAt-a.createdAt||b.id.localeCompare(a.id))[0];
      if(previous?.state==='NOT_ACCEPTED'){
        const checked=await lookupRecord(previous);
        if(checked.state!=='NOT_ACCEPTED')fail('RECEIPT_FOUND');
      }
      const id=deliveryId(a.academyId,row,date,recipient.phone,kind,prior,retryFailed);
      const retryOf=retryFailed&&['FAILED','NOT_ACCEPTED'].includes(previous?.state)?previous.id:null;
      const direct=recipient.channel==='LMS';
      if(direct&&!provider.smsFallback)fail('SMS_SENDER_REQUIRED');
      const record={id,academyId:a.academyId,studentId:row.studentId,date,version:row.version,phone:recipient.phone,...(direct?{channel:'LMS',messageText:require('./alimtalk-fallback').fallbackText(row.variables)}:{}),smsFallback:!direct&&provider.smsFallback===true,relation:recipient.relation,text:row.text,variables:row.variables,kind,...(row.memoReview?.confirmed?{reviewedTimeMemo:row.memoReview.key}:{}),...(batchId?{batchId}:{}),...(retryOf?{retryOf}:{}),actor:a.uid,createdAt:now(),state:'REQUESTING',messageId:null,groupId:null,errorCode:null};
      const claim=retryOf&&store.claimRetry?await store.claimRetry(id,record,retryOf,previous.state):await store.claim(id,record);
      if(!claim.created){return publicRecord(claim.record);}
      let receipt;
      try{
        // One message per provider group: siblings sharing a number never suppress one another.
        const r=await bounded(signal=>provider.sendOne({to:recipient.phone,...(direct?{type:'LMS',variables:row.variables}:{type:'ATA',kakaoOptions:{pfId:rules.pfId,templateId:rules.templateId,variables:row.variables,disableSms:!record.smsFallback}}),customFields:{timetableKey:id}},signal),deadline);
        if(!r?.messageId||!r?.groupId)fail('UNKNOWN_RESULT');
        receipt=r;
        await apply(id,{...r,key:id});
      }catch(e){
        const rejected=['PROVIDER_REQUEST_REJECTED','PROVIDER_AUTH_REJECTED','PROVIDER_ACCESS_DENIED','PROVIDER_RATE_LIMIT','PROVIDER_KEY_INVALID','PROVIDER_SIGNATURE_MISMATCH'].includes(e.code);
        await store.update(id,old=>(['DELIVERED','FAILED'].includes(old.state)?old:{...old,...(receipt?{messageId:receipt.messageId,groupId:receipt.groupId}:{}),state:rejected?'FAILED':'UNKNOWN',errorCode:rejected?e.code:'RESULT_UNCERTAIN',requestErrorCode:receipt?'RECEIPT_SAVE_INTERRUPTED':rejected?e.code:['TIMEOUT','UNKNOWN_RESULT','RESULT_MISMATCH','PROVIDER_UNAVAILABLE'].includes(e.code)?e.code:'REQUEST_INTERRUPTED',updatedAt:now()}));
      }
      const saved=await store.get(id);
      // A response timeout never triggers a second send. Recover the receipt by read only.
      if(saved.state==='UNKNOWN'&&(!saved.messageId||!saved.groupId)){
        try{await lookupRecord(saved);}catch{}
      }
      return publicRecord(await store.get(id));
  }
  async function results(session,input){const a=await auth(session);if(!rules.validDate(input.date)||!Array.isArray(input.studentIds)||input.studentIds.length>20||input.studentIds.some(id=>typeof id!=='string'||!id))fail('INVALID_REQUEST');await store.rate(a.uid,'results',now(),30);const records=(await store.history(a.academyId,input.date,input.studentIds)).filter(r=>(r.kind||'daily-lessons')===kind);for(let i=0;i<records.length;i++){const r=records[i];if(r.state==='REQUESTING'&&now()-r.createdAt>deadline)records[i]=await store.update(r.id,old=>old.state==='REQUESTING'?{...old,state:'UNKNOWN',errorCode:'RESULT_UNCERTAIN'}:old);}await auth(session);return {results:records.map(publicRecord)};}
  async function reconcile(session,id){const a=await auth(session);await store.rate(a.uid,'reconcile',now(),10);const old=await store.get(id);if(!old||old.academyId!==a.academyId||(old.kind||'daily-lessons')!==kind)fail('FORBIDDEN');
    if(['LMS','SMS'].includes(old.channel)&&['DELIVERED','FAILED'].includes(old.state))return publicRecord(old);
    const result=await lookupRecord(old);await auth(session);return publicRecord(result);
  }
  async function lookupRecord(old){
    const r=await bounded(signal=>provider.lookup({messageId:old.messageId,groupId:old.groupId,key:old.id,phone:old.phone,createdAt:old.createdAt,smsFallback:old.smsFallback,channel:old.channel},signal),deadline);
    if(r){if(r.key!==old.id||!r.messageId||!r.groupId)fail('RESULT_MISMATCH');return apply(old.id,r);}
    // An empty provider search does not prove non-delivery; keep retries blocked.
    return store.update(old.id,current=>afterEmptyLookup(current,now(),deadline));
  }
  function nextResult(id,old,event){
    if(!old||event.key!==id||(old.messageId&&old.messageId!==event.messageId)||(old.groupId&&old.groupId!==event.groupId))fail('RESULT_MISMATCH');
    const next=event.registrationFailed===true?'FAILED':status(event.statusCode),terminal=['DELIVERED','FAILED'];
    if(terminal.includes(old.state))return old; // duplicate and stale events cannot undo a final result
    if(old.smsFallback && next==='FAILED' && !event.registrationFailed){
      const result=event.fallbackResult;
      const state=result==='NOT_SENT'||result==='FAILED'?'FAILED':result==='DELIVERED'?'DELIVERED':'PROCESSING';
      return {...old,state,messageId:event.messageId,groupId:event.groupId,lastResultCheckAt:now(),trackingIssue:null,
        fallbackResult:result||'CHECKING',ataErrorCode:String(event.statusCode),
        errorCode:result==='NOT_SENT'?String(event.statusCode):null,updatedAt:now()};
    }
    if(old.fallbackResult==='CHECKING')return old;
    if(old.state==='PROCESSING'&&next==='ACCEPTED')return old;
    return {...old,state:next,messageId:event.messageId,groupId:event.groupId,lastResultCheckAt:now(),trackingIssue:null,errorCode:next==='FAILED'||next==='UNKNOWN'?String(event.statusCode):null,updatedAt:now()};
  }
  async function apply(id,event){return store.update(id,old=>nextResult(id,old,event));}
  async function webhook(header,events){
    if(!verifyWebhook(webhookSecret,header))fail('UNAUTHORIZED');
    if(!Array.isArray(events))fail('INVALID_RESULT');
    const reports=new Map();
    for(const e of events){
      const id=e?.customFields?.timetableKey;
      if(id===undefined)continue;
      if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)||!e.messageId||!e.groupId)fail('INVALID_RESULT');
      if(!reports.has(id))reports.set(id,[]);
      reports.get(id).push(e);
    }
    await store.updateWebhookRecords([...reports.keys()],(id,old)=>{
      let current=old;
      for(const e of reports.get(id)){
        // Reconciliation owns replacement reports with a different provider message ID.
        if(old.channel==='LMS'&&(e.replacement===true||e.type&&e.type!=='LMS'))continue;
        if(old.smsFallback&&(e.replacement===true||['SMS','LMS'].includes(e.type)))continue;
        current=nextResult(id,current,{messageId:e.messageId,groupId:e.groupId,statusCode:e.statusCode,key:id});
      }
      return current;
    });
    return {ok:true};
  }
  return {preview,saveMemoReview,send,results,reconcile,webhook,dispatch,apply};
}
module.exports={createService,afterEmptyLookup,status,verifyWebhook,hash,timeMemoReview,memoScheduleKey};
