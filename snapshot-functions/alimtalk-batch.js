'use strict';
// A roster is a read. Only a reviewed, actor-bound ticket can cross the delivery boundary.
const {randomUUID}=require('node:crypto');
const rules=require('./alimtalk-contract');
const {afterEmptyLookup,hash,timeMemoReview,memoScheduleKey}=require('./alimtalk-service');
const {verifiedStudentDay}=require('./alimtalk-verified-day');
const {withStudentDirectory}=require('./alimtalk-students');
const fail=code=>{throw Object.assign(Error(code),{code});};
const kinds={student:'student-daily-lessons',guardian:'daily-lessons'};
const outstanding=new Set(['REQUESTING','ACCEPTED','PROCESSING','UNKNOWN']);
const newest=(a,b)=>b.createdAt-a.createdAt||b.id.localeCompare(a.id);
const reason=c=>({
 TEMPORARY_ATTENDANCE_REQUIRED:'중지생 · 이 수업일의 연락처 확인 필요',CONTACT_CLEARANCE_REQUIRED:'받는 번호 확인 필요',MAPPING_CHANGED:'수업과 학생 다시 확인',
 STUDENT_COVERAGE_INCOMPLETE:'변경된 수업 다시 연결',STUDENT_IDENTITY_REVIEW_REQUIRED:'이름·학교 확인 필요',
 STUDENT_SCHOOL_MISMATCH:'학교·학년 확인 필요',CANONICAL_RECONFIRM_REQUIRED:'학생 원장 다시 확인'
}[c]||'학생·연락처 확인 필요');
async function pooled(items,fn,concurrency=6){
 const result=new Array(items.length);let next=0;
 await Promise.all(Array.from({length:Math.min(concurrency,items.length)},async()=>{while(next<items.length){const i=next++;result[i]=await fn(items[i]);}}));
 return result;
}
function createBatch({authorize,loadSource,resolveStudent,reviewStore,store,provider,services,now=Date.now,wallNow=Date.now}){
 async function actor(session){const a=await authorize(session);if(!a?.uid||!['ADMIN','STAFF','DESK'].includes(a.role)||a.active!==true||a.academyId!=='banpo'||a.canSendTimetable!==true)fail('FORBIDDEN');return a;}
 async function reviewer(session){
  const a=await authorize(session,{reviewBatch:true});
  if(!a?.uid||a.active!==true||a.academyId!=='banpo'||!['ADMIN','STAFF','DESK'].includes(a.role))fail('FORBIDDEN');
  return a;
 }
 function validate({date,audience,studentIds}){
  if(!rules.validDate(date)||typeof audience!=='string'||!Object.hasOwn(kinds,audience))fail('INVALID_REQUEST');
  if(studentIds!==undefined&&(!Array.isArray(studentIds)||!studentIds.length||studentIds.length>20||studentIds.some(id=>typeof id!=='string'||!id||id.length>150)||new Set(studentIds).size!==studentIds.length))fail('INVALID_REQUEST');
 }
 async function selectedHistory(a,date,ids){
  // Keep Firestore 'in' queries below their operand limit for a forty-recipient batch.
  const chunks=[];for(let i=0;i<ids.length;i+=10)chunks.push(ids.slice(i,i+10));
  const rows=(await Promise.all(chunks.map(part=>store.history(a.academyId,date,part)))).flat();
  if(rows.length>200)fail('HISTORY_LIMIT');return rows;
 }
 async function scan(a,{date,audience,sheetHint,gridVersion,sourceMode},only,prepare=false,forDelivery=false,expectedSnapshot,refresh=false){
  const kind=kinds[audience];
  // Linking and presenting one roster both resolve the same IDs. Share those
  // reads only inside this display request, never with a preview or dispatch.
  const displayOnly=prepare&&!forDelivery&&!expectedSnapshot;
  const directory=new Map();
  const lookup=displayOnly?id=>{
   if(!directory.has(id))directory.set(id,Promise.resolve().then(()=>resolveStudent(id)));
   return directory.get(id);
  }:resolveStudent;
  const [src,hist]=await Promise.all([loadSource(a,date,undefined,audience,{roster:prepare,...(displayOnly?{resolveForRoster:lookup}:{}),expectedSnapshot,preparation:prepare?{forDelivery,refresh,source:sourceMode,version:typeof gridVersion==='string'?gridVersion:undefined}:undefined,sheetHint:typeof sheetHint==='string'&&sheetHint.length<=100?sheetHint:undefined}),
   only?selectedHistory(a,date,only):store.dayHistory(a.academyId,date,kind)]);
  if(!src.revision||src.date!==date||src.academyId!==a.academyId||src.entries.length>5000)fail('SOURCE_INCOMPLETE');
  if(!src.complete)throw Object.assign(Error('SOURCE_INCOMPLETE'),{code:'SOURCE_INCOMPLETE',sourceProblem:src.sourceProblem});
  const assign=await reviewStore.dayAssignments(a.academyId,date);
  const history=hist.filter(r=>r.studentId!=='__alimtalk_admin_test__'&&(r.kind||'daily-lessons')===kind).sort(newest);
  const ids=only||[...new Set([...Object.values(src.rowRepairs||{}).map(r=>r.studentId),...(src.directoryMatches||[]).map(match=>match.id),...Object.values(assign).map(v=>v.studentId),...history.map(r=>r.studentId)])];
  if(ids.length>350)fail('ROSTER_LIMIT');
  const rows=await pooled(ids,async id=>{
   const past=history.filter(r=>r.studentId===id),received=past.filter(r=>r.state==='DELIVERED');
   let student,displayName=past[0]?.variables?.['#{학생명}']||'',issue='';
   try{student=await lookup(id);displayName=student.name;if(student.id!==id)fail('CANONICAL_RECONFIRM_REQUIRED');}
   catch(e){issue=reason(e.code);}
   const name=rules.studentNameKey(displayName);
   const entries=src.entries.filter(e=>e.sourceName===name);
   // This draft is for classification/display only; never use it to authorize a recipient.
   const c=rules.compose({id,name:displayName,mappingVerified:true,timetableSaturdayArrivalChoice:student?.timetableSaturdayArrivalChoice===true},date,entries.map(e=>({...e.lesson,studentId:id})));
   const version=hash([a.academyId,date,id,c.text]);
   let verified,recipients=[],excludedOnly=false;
   if(src.linkIssues?.[name])issue=src.linkIssues[name];
   if(!issue&&entries.length){
    try{
     const getStudent=async()=>({...student});
     const mapped=await verifiedStudentDay({actor:a,date,id,audience,allowUnchangedCells:true,loadSource:async()=>src,resolveStudent:getStudent,
      reviewStore:{mapping:(...args)=>reviewStore.mapping(...args),dayAssignments:async()=>assign}});
     excludedOnly=entries.every(e=>rules.exclusion(e.lesson));
     if(excludedOnly){issue='안내 대상 수업 없음 · '+[...new Set(entries.map(e=>rules.exclusion(e.lesson)))].join(', ');}
     else {
     const day=await withStudentDirectory({loadMappedDay:async()=>mapped,resolveStudent:getStudent,
      readClearance:(actor,sid,d)=>reviewStore.clearance(actor.academyId,d,sid),readNoticeContacts:reviewStore.noticeContacts?((actor,sid,d)=>reviewStore.noticeContacts(actor.academyId,d,sid)):undefined,now,audience})(a,date,[id]);
     verified=day.students[0];
     const savedMemo=c.reasons.includes('시간 메모 확인 필요')&&await store.memoReview?.(a.academyId,date,id);
     if(savedMemo&&savedMemo.scheduleKey===memoScheduleKey(a.academyId,date,{id,lessons:entries.map(e=>e.lesson)},c)){
      c.reasons=c.reasons.filter(r=>r!=='시간 메모 확인 필요');
     }
     if(verified.holdReasons?.length)issue=reason(verified.holdReasons[0]);
     else if(!verified.recipients.length)issue=verified.recipientIssue||'이 발송 대상의 확인된 번호 없음';
     else if(c.reasons.length){
      issue=c.reasons.join(' · ');
      if(c.reasons.includes('강사 메모 확인 필요')){
       const notes=[...new Set(entries.filter(e=>!rules.exclusion(e.lesson)&&e.lesson.headerNote).map(e=>{
        const l=e.lesson;return l.building+' '+l.room+' · '+l.subject+' '+l.teacher+'T: '+l.headerNote;
       }))];
       issue+=' · '+notes.join(' / ');
      }
     }
     else recipients=verified.recipients.filter((r,i,all)=>r.verified&&all.findIndex(x=>x.phone===r.phone)===i);
     }
    }catch(e){issue=reason(e.code);}
   }else if(!entries.length)issue='현재 시간표에 수업 없음 · 직접 확인';
   const items=recipients.map(r=>{
    const records=past.filter(x=>x.phone===r.phone);
    const delivered=records.find(x=>x.state==='DELIVERED'),pending=records.find(x=>outstanding.has(x.state));
    const state=pending?'pending':!delivered?'unsent':delivered.version===version?'sent':'changed';
    const latest=records[0];
    const ticket=hash([kind,date,id,r.id,r.phone,verified.mappingRevision,version,latest?.id||'',latest?.state||'',state,...(r.channel==='LMS'?['LMS']:[])]);
    return {ticket,state,recipient:r,previous:delivered?.text||'',lastState:latest?.state||'',studentId:id,name,date,version,text:c.text,variables:c.variables};
   });
   // A removed/replaced number is not evidence that the new number has received anything.
   const byPhone=new Map();for(const r of received)if(!byPhone.has(r.phone))byPhone.set(r.phone,r);
   // A successful delivery is the durable baseline. Preserve each subsequently observed
   // revision against that receipt, including reversions before a new notice is sent.
   for(const record of byPhone.values()){
    if(!src.snapshotAt && src.capturedAt && (record.lastObservedSchedule??record.text)!==c.text){
     await store.observeSchedule(record,c.text,src.capturedAt);
    }
   }
   const comparisons=[...byPhone.values()].filter(r=>r.version!==version).map(r=>({previous:r.text||'',relation:r.relation,receivedAt:r.createdAt}));
   const changed=items.some(t=>t.state==='changed')||(!items.length&&[...byPhone.values()].some(r=>r.version!==version));
   const state=changed?'changed':items.some(t=>t.state==='unsent')?'unsent':items.some(t=>t.state==='pending')?'pending':
    items.length?'sent':past.some(r=>outstanding.has(r.state))?'pending':received.length?'held':'unsent';
   // Recognize individually reviewed receipts without granting bulk tickets for a memo hold.
   if(issue==='시간 메모 확인 필요'&&verified?.recipients.length){
    const records=verified.recipients.map(r=>past.find(p=>p.phone===r.phone&&r.verified));
    const reviewed=records.every(p=>p?.reviewedTimeMemo&&p.version===version&&
     p.reviewedTimeMemo===timeMemoReview({...a,uid:p.actor},kind,date,verified,verified.mappingRevision,c.text)?.key);
    if(reviewed&&records.every(p=>p.state==='DELIVERED'))return {id,name,state:'sent',issue:'',items:[],past,comparisons};
    if(reviewed&&records.every(p=>outstanding.has(p.state)||p.state==='DELIVERED'))return {id,name,state:'pending',issue:'',items:[],past,comparisons};
   }
   const absentSubjects=state==='changed'?[...new Set(entries.filter(e=>['결석','결석예고','당일취소','당취'].includes(rules.exclusion(e.lesson))).map(e=>e.lesson.subject).filter(Boolean))]:[];
   const repair=src.rowRepairs?.[name];
   return {id,name,state,issue,...(c.memoWarnings?{memoWarnings:c.memoWarnings}:{}),...(issue.includes('시간 메모 확인 필요')&&c.timeReviewDetails?{timeReviewDetails:c.timeReviewDetails}:{}),...(repair?.studentId===id?{repair:{token:repair.token,rows:repair.rows.map(({slot,previous,current})=>({slot,previous,current}))}}:{}),excludedOnly,absentSubjects,stoppedWithoutLessons:student?.registrationInactive===true&&!entries.length,text:c.text,policyPreview:entries.length>0&&!src.linkIssues?.[name]&&c.lessons.length>0,
    smsPreview:verified?.recipients.some(r=>r.channel==='LMS')&&c.lessons.length?require('./alimtalk-fallback').fallbackText(c.variables):null,
    smsOnly:!!verified?.recipients.length&&verified.recipients.every(r=>r.channel==='LMS'),comparisons,items,failed:items.some(t=>t.lastState==='FAILED'),past};
  },displayOnly?10:6);
  // A newer mapping or receipt can reveal a stale roster even without a
  // client revision. Rebuild once from the origin, including the history.
  const comparedAt=src.noticeOriginChecked?src.capturedAt:src.snapshotAt;
  const newerReceipt=src.snapshotAt && rows.some(row=>row.comparisons?.some(receipt=>receipt.receivedAt>comparedAt));
  if(prepare && src.snapshotRef && (src.snapshotDiffers||newerReceipt) && (forDelivery||sourceMode==='snapshot')){
   if(refresh)fail('SNAPSHOT_OUTDATED');
   return scan(a,{date,audience,sheetHint,gridVersion,sourceMode},only,true,forDelivery,undefined,true);
  }
  if(prepare && newerReceipt)return scan(a,{date,audience,sheetHint},only);
  if(!only){
   const seen=new Set(rows.map(r=>r.name));
   for(const e of src.entries)if(!seen.has(e.sourceName)&&!rules.exclusion(e.lesson)){
    seen.add(e.sourceName);rows.push({id:null,name:e.sourceName,state:'unsent',issue:src.linkIssues?.[e.sourceName]||'학생과 받는 번호 확인 필요',items:[],past:[]});
   }
  }
  if(a.canSendTimetable&&!src.snapshotDiffers){
   for(const row of rows){
    const choices=src.schoolChoices?.[row.name];
    if(row.issue&&Array.isArray(choices)&&choices.length){
     row.schoolChoices=choices.map(({studentId,school,sourceSchool,contacts,token})=>({studentId,school,sourceSchool,contacts,token}));
     row.issue='학교·학년이 달라요 · 학생 선택';
    }
   }
  }
  // Keep removed students in history/change review if a delivery was attempted.
  const currentNames=new Set(src.entries.map(e=>e.sourceName));
  const buildings=new Map();
  for(const {sourceName,lesson} of src.entries){
   if(rules.exclusion(lesson))continue;
   if(!buildings.has(sourceName))buildings.set(sourceName,new Set());
   buildings.get(sourceName).add(lesson.building==='본관'?'1관':lesson.building||'관 미확인');
  }
  for(const row of rows){
   const halls=buildings.get(row.name);
   row.building=!halls?.size||halls.has('관 미확인')?'관 미확인':halls.size===1?[...halls][0]:'혼합';
  }
  const visibleRows=rows.filter(row=>only||(currentNames.has(row.name)&&!row.excludedOnly)||row.past.length).sort((a,b)=>a.name.localeCompare(b.name,'ko'));
  return {rows:visibleRows,originChecked:!!src.noticeOriginChecked,snapshotRef:src.snapshotRef||{sheet:src.sheet||'',version:src.revision},sourceProblem:src.sourceProblem,snapshotAt:src.snapshotAt,snapshotDiffers:src.snapshotDiffers};
 }
 function waitReason(row){
  const waiting=row.items.filter(item=>item.state==='unsent');
  if(waiting.some(item=>item.lastState==='NOT_ACCEPTED'))return '이전 요청이 미접수로 확인됨';
  if(waiting.some(item=>item.lastState==='FAILED'))return '이전 발송 실패 · 수신 완료 기록 없음';
  if(!row.past.length)return '이 수업일의 발송 기록 없음';
  if(row.items.some(item=>item.state==='sent'))return '일부 수신자만 수신 완료';
  return '현재 수신 번호로 수신 완료된 기록 없음';
 }
 const summary=r=>({studentId:r.id,...(r.schoolChoices?{schoolChoices:r.schoolChoices}:{}),name:r.name,state:r.state,issue:r.issue,building:r.building,...(r.memoWarnings?{memoWarnings:r.memoWarnings}:{}),...(r.timeReviewDetails?{timeReviewDetails:r.timeReviewDetails}:{}),...(r.repair?{repair:r.repair}:{}),
  ...(r.state==='unsent'&&!r.issue?{waitReason:waitReason(r)}:{}),
  ...(r.policyPreview?{policyPreview:r.text,...(r.smsPreview?{smsPreview:r.smsPreview,smsOnly:r.smsOnly}:{})}:{}),
  ...(r.state==='changed'?{current:r.text,comparisons:r.comparisons,...(r.absentSubjects?.length?{absentSubjects:r.absentSubjects}:{}),...(r.stoppedWithoutLessons?{stoppedWithoutLessons:true}:{})}:{}),failed:!!r.failed,trackingMissing:(r.past||[]).some(x=>outstanding.has(x.state)&&(!x.messageId||!x.groupId))});
 // Let the open dispatch window compare a freshly read grid with its saved
 // copy even when the main timetable loaded first or has not finished loading.
 const liveVersion=ref=>ref?.source==='live' && typeof ref.version==='string'?{liveGridVersion:ref.version}:{};
 const savedVersion=(snapshotAt,ref,differs,checked)=>snapshotAt?{
  snapshotAt,snapshotGridVersion:ref.version,snapshotDiffers:!!differs,...(checked?{originChecked:true}:{})
 }:{};
 async function roster(session,input){
  const a=await reviewer(session);validate(input);await store.rate(a.uid,'batchRoster',now(),30);
  const {rows,sourceProblem,snapshotAt,snapshotDiffers,snapshotRef,originChecked}=await scan(a,input,input.studentIds,true);const access=await reviewer(session);
  if(!access.canSendTimetable)for(const row of rows)delete row.schoolChoices;
  return {rows:rows.map(summary),...liveVersion(snapshotRef),...savedVersion(snapshotAt,snapshotRef,snapshotDiffers,originChecked),...(sourceProblem?{sourceProblem}:{})};
 }
 async function prepare(session,input){
  const {date,audience,mode}=input;
  const a=await reviewer(session);validate(input);
  if(!['unsent','changed'].includes(mode))fail('INVALID_REQUEST');
  await store.rate(a.uid,'batchPreview',now(),15);
  const {rows,snapshotAt,snapshotDiffers,snapshotRef,originChecked}=await scan(a,input,input.studentIds,true,true);
  if(snapshotDiffers&&!input.compareOnly)fail('SNAPSHOT_OUTDATED');
  const changes=mode==='changed'?rows.filter(r=>r.comparisons?.length).map(r=>({
   name:r.name,studentId:r.id,current:r.text,issue:r.issue,comparisons:r.comparisons
  })):[];
  const tickets=rows.flatMap(r=>r.items.filter(x=>x.state===mode));
  if(tickets.some(x=>x.recipient.channel!=='LMS')&&(mode==='unsent'||a.canSendTimetable)&&!rules.verifyTemplate(await provider.getTemplate(rules.templateId)))fail('TEMPLATE_MISMATCH');
  const access=await reviewer(session);
  if(!access.canSendTimetable||!a.canSendTimetable){
   for(const row of rows)delete row.schoolChoices;
   const eligibleStudents=mode==='unsent'?rows.flatMap(r=>{
    const n=r.items.filter(x=>x.state==='unsent').length;
    return n?[{name:r.name,count:n,text:r.text}]:[];
   }):[];
   return {date,audience,mode,...liveVersion(snapshotRef),...savedVersion(snapshotAt,snapshotRef,snapshotDiffers,originChecked),readOnly:true,eligibleStudents,changes,rows:rows.map(summary),items:[]};
  }
  const previewId=randomUUID(),expires=now()+15*60000;
  await actor(session);
  if(tickets.length&&!snapshotDiffers)await store.savePreview(previewId,{kind:'bulk',academyId:a.academyId,actor:a.uid,date,audience,mode,expires,snapshotRef,
   tickets:Object.fromEntries(tickets.map(x=>[x.ticket,x.studentId]))});
  return {date,audience,mode,...liveVersion(snapshotRef),...savedVersion(snapshotAt,snapshotRef,snapshotDiffers,originChecked),batchSize:40,previewId,expires,changes,rows:rows.map(summary),items:tickets.map(x=>({
   ticket:x.ticket,studentId:x.studentId,name:x.name,relation:x.recipient.relation,masked:rules.mask(x.recipient.phone),previous:x.previous,...(x.recipient.channel==='LMS'?{channel:'LMS',text:require('./alimtalk-fallback').fallbackText(x.variables)}:{text:x.text}),retry:x.lastState==='FAILED'
  }))};
 }
 async function preflight(session,input,checkOnly){
  const start=wallNow(),a=await actor(session),{previewId,tickets}=input;
  if((!checkOnly&&input.confirmed!==true)||!Array.isArray(tickets)||!tickets.length||tickets.length>40||
   tickets.some(t=>typeof t!=='string'||!/^[a-f0-9]{64}$/.test(t))||new Set(tickets).size!==tickets.length)fail('INVALID_REQUEST');
  const p=await store.preview(previewId);
  if(!p||p.kind!=='bulk'||p.academyId!==a.academyId||p.actor!==a.uid||p.expires<=now()||
    p.audience!==input.audience||p.date!==input.date||p.mode!==input.mode||tickets.some(t=>!Object.hasOwn(p.tickets,t)))fail('PREVIEW_EXPIRED');
  if(!p.snapshotRef?.version)fail('PREVIEW_EXPIRED');
  const action=checkOnly?'batchCheck':'batchSend';
  await store.rate(a.uid,action,now(),36);await store.rate('academy:'+a.academyId,action,now(),48);
  const ids=[...new Set(tickets.map(t=>p.tickets[t]))];
  let rows,selected;
  try{
   const current=await scan(a,p,ids,false,false,p.snapshotRef);
   if(input.gridVersion && input.gridVersion!==p.snapshotRef.version)fail('SNAPSHOT_OUTDATED');
   if(current.snapshotDiffers)fail('SNAPSHOT_OUTDATED');
   rows=current.rows;
   const fresh=new Map(rows.flatMap(r=>r.items.filter(x=>x.state===p.mode)).map(x=>[x.ticket,x]));
   selected=tickets.map(t=>fresh.get(t));
   if(selected.some(x=>!x))fail('BATCH_CHANGED');
   if(selected.some(x=>x.recipient.channel!=='LMS')&&!rules.verifyTemplate(await provider.getTemplate(rules.templateId)))fail('TEMPLATE_MISMATCH');
   if(wallNow()-start>65000||p.expires<=now())fail('PREVIEW_EXPIRED');
  }catch(error){
   error.beforeDispatch=true;
   throw error;
  }
  return {start,a,p,previewId,rows,selected};
 }
 async function check(session,input){
  const {selected}=await preflight(session,input,true);
  return {checked:selected.length};
 }
 async function send(session,input){
  const {start,a,p,previewId,rows,selected}=await preflight(session,input,false);
  let stopped=false;
  const settled=await pooled(selected,async x=>{
   try{
    // Stop taking new work on an unexpected error or before the HTTP deadline.
    // Already claimed deliveries remain in durable history and are never replayed here.
    if(stopped||wallNow()-start>80000||p.expires<=now())fail('RESULT_UNCERTAIN');
    const r=await services[p.audience].dispatch(session,a,p.date,x,x.recipient,rows.find(r=>r.id===x.studentId).past,previewId,true);
    return {status:'fulfilled',value:{id:r.id,studentId:x.studentId,relation:r.relation,masked:r.masked,state:r.state,errorCode:r.errorCode}};
   }catch(e){stopped=true;return {status:'rejected'};}
  },8);
  if(settled.some(x=>x.status==='rejected'))fail('RESULT_UNCERTAIN');
  return {results:settled.map(x=>x.value)};
 }
 // This resolves an operator-verified missing receipt; it never sends or erases the attempt.
 async function releaseUnreceived(session,input){
  const a=await actor(session);validate(input);
  const {id,studentId,date,audience}=input;
  if(input.confirmedNotReceived!==true||typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)||typeof studentId!=='string'||!studentId)fail('INVALID_REQUEST');
  await store.rate(a.uid,'releaseUnreceived',now(),10);
  const old=await store.get(id);
  if(!old||old.academyId!==a.academyId||old.date!==date||old.kind!==kinds[audience]||old.studentId!==studentId||studentId==='__alimtalk_admin_test__')fail('FORBIDDEN');
  if(old.state==='NOT_ACCEPTED'&&old.recoveryResolution)return {resolved:true,id};
  if(old.state!=='UNKNOWN'||old.messageId||old.groupId||old.trackingIssue!=='RECEIPT_NOT_FOUND')fail('RECEIPT_REVIEW_REQUIRED');
  if(now()-old.createdAt<600000)fail('RECEIPT_REVIEW_TOO_EARLY');
  // An operator must first inspect the provider console. An empty API result alone is insufficient.
  const event=await provider.lookup({key:old.id,phone:old.phone,createdAt:old.createdAt,smsFallback:old.smsFallback,channel:old.channel},AbortSignal.timeout(8000));
  if(event){await services[audience].apply(old.id,event);fail('RECEIPT_FOUND');}
  await actor(session);
  await store.update(id,current=>{
   if(current.state==='NOT_ACCEPTED'&&current.recoveryResolution)return current;
   if(current.state!=='UNKNOWN'||current.messageId||current.groupId)fail('RECEIPT_FOUND');
   return {...current,state:'NOT_ACCEPTED',updatedAt:now(),lastResultCheckAt:now(),
    recoveryResolution:{previousState:current.state,previousErrorCode:current.errorCode||null,confirmedBy:a.uid,confirmedAt:now(),basis:'PROVIDER_CONSOLE_NO_RECEIPT'},errorCode:null};
  });
  return {resolved:true,id};
 }
 async function refresh(session,input){
  const a=await actor(session);validate(input);const {ids,date,audience}=input;
  if(!Array.isArray(ids)||!ids.length||ids.length>5||ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)))fail('INVALID_REQUEST');
  await store.rate(a.uid,'batchRefresh',now(),32);
  const records=await Promise.all([...new Set(ids)].map(id=>store.get(id)));
  if(records.some(r=>!r||r.academyId!==a.academyId||r.date!==date||r.kind!==kinds[audience]||r.studentId==='__alimtalk_admin_test__'))fail('FORBIDDEN');
  const events=await Promise.allSettled(records.map(async r=>{
   if(!outstanding.has(r.state))return null;
   return provider.lookup({messageId:r.messageId,groupId:r.groupId,key:r.id,phone:r.phone,createdAt:r.createdAt,smsFallback:r.smsFallback,channel:r.channel},AbortSignal.timeout(8000));
  }));
  await actor(session);
  const writes=await Promise.allSettled(records.map(async (r,i)=>{
   const lookup=events[i];
   if(lookup.status==='rejected')throw lookup.reason;
   if(lookup.value)return services[audience].apply(r.id,lookup.value);
   if(outstanding.has(r.state))return store.update(r.id,current=>afterEmptyLookup(current,now()));
  }));
  const failure=writes.find(result=>result.status==='rejected');
  if(failure)throw failure.reason;
  return {checked:records.length};
 }
 async function history(session,input){
  const a=await actor(session);validate(input);await store.rate(a.uid,'batchHistory',now(),30);
  let rows=await store.dayHistory(a.academyId,input.date,kinds[input.audience]);await actor(session);
  // Repair missing receipts on history reads, at most five and no more than once a minute.
  const missing=rows.filter(r=>r.studentId!=='__alimtalk_admin_test__'&&outstanding.has(r.state)&&(!r.messageId||!r.groupId)&&now()-(r.lastResultCheckAt||r.createdAt)>60000).slice(0,5);
  let recoveryDeferred=false;
  if(missing.length){
   try{await refresh(session,{...input,ids:missing.map(r=>r.id)});}catch{recoveryDeferred=true;}
   rows=await store.dayHistory(a.academyId,input.date,kinds[input.audience]);
  }
  await actor(session);
  const events=new Map();
  if(input.studentIds){
   rows=rows.filter(r=>input.studentIds.includes(r.studentId));
   await pooled(rows.filter(r=>r.scheduleObservedAt),async r=>events.set(r.id,await store.recentChanges(r.id)));
  }
  return {recoveryDeferred,recoveryChecked:missing.length,results:rows.filter(r=>r.studentId!=='__alimtalk_admin_test__').sort(newest).map(r=>({id:r.id,studentId:r.studentId,name:r.variables?.['#{학생명}']||'',createdAt:r.createdAt,
   trackingMissing:!r.messageId||!r.groupId,trackingIssue:r.trackingIssue||null,lastResultCheckAt:r.lastResultCheckAt||null,state:r.state,channel:r.channel||'ATA',originalDeliveryId:r.originalDeliveryId||null,retryOf:r.retryOf||null,recoveryResolution:r.recoveryResolution||null,updatedAt:r.updatedAt||null,fallbackResult:r.fallbackResult||null,ataErrorCode:r.ataErrorCode||null,relation:r.relation,masked:rules.mask(r.phone),errorCode:r.errorCode,text:r.messageText||r.text,hasScheduleChanges:!!r.scheduleObservedAt,scheduleChanges:events.get(r.id),batch:!!r.batchId}))};
 }
 return {batchRoster:roster,batchPreview:prepare,batchSend:send,batchCheck:check,batchHistory:history,batchRefresh:refresh,batchReleaseUnreceived:releaseUnreceived};
}
module.exports={createBatch};
