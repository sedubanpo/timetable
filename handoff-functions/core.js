'use strict';
const crypto=require('node:crypto');
const attendance=require('./attendance');
const fail=code=>{throw Object.assign(new Error(code),{code});};
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
function date(value){if(typeof value!=='string'||!/^20\d\d-\d\d-\d\d$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)fail('INVALID_DATE');return value;}
function text(v,max){if(typeof v!=='string'||v.length>max)fail('INVALID_DATA');return v.trim();}
function identity(user,profile={},access={},uid) {
 const role=String(user.role||'').toUpperCase();
 if(user.status!=='ACTIVE'||!['ADMIN','STAFF','DESK','TEACHER','INSTRUCTOR'].includes(role)||access.apps?.liveTimetable===false)fail('FORBIDDEN');
 const admin=role==='ADMIN'||role==='STAFF'&&(access.permissions?.canManageAccounts===true||access.permissions?.canManageSchedules===true);
 const name=String(user.name||profile.displayName||access.instructorName||'').trim();
 if(!name)fail('FORBIDDEN');
 return {uid,name,admin,canReviewHandoffs:['ADMIN','STAFF','DESK'].includes(role)};
}
function validate(value) {
 if(!value||!Array.isArray(value.rows)||value.rows.length>200||!value.subjects||
    Array.isArray(value.subjects)||typeof value.subjects!=='object')fail('INVALID_DATA');
 const ids=new Set();
 const rows=value.rows.map(r=>{
  if(!r||!Number.isSafeInteger(r.id)||r.id<1||ids.has(r.id)||!Number.isInteger(r.start)||
     !Number.isInteger(r.end)||r.start<480||r.end>1440||r.end<=r.start||
     !['개별','1:1','2:1','3:1','그룹','특강','줌'].includes(r.type))fail('INVALID_DATA');
  ids.add(r.id);
  const name=text(r.name,30);
  if(!name)fail('INVALID_DATA');
  const row={id:r.id,name,start:r.start,end:r.end,type:r.type,note:text(r.note||'',150)};
  if(r.schoolGrade!==undefined)row.schoolGrade=text(r.schoolGrade,60);
  return row;
 });
 for(let i=0;i<rows.length;i++)for(let j=0;j<i;j++){
  const a=rows[i],b=rows[j];
  if(a.name.replace(/\s/g,'')===b.name.replace(/\s/g,'')&&a.start<b.end&&a.end>b.start)fail('OVERLAP');
 }
 const subjects={};
 for(const [h,v] of Object.entries(value.subjects)){
  if(!/^(?:[89]|1\d|2[0-3])$/.test(h))fail('INVALID_DATA');
  subjects[h]=text(v,60);
 }
 const form=Array.isArray(value.form)?value.form:['','14','00','16','00','개별',''];
 if(form.length!==7)fail('INVALID_DATA');
 form.forEach((v,i)=>text(v,i===0?30:i===6?150:12));
 const editing=value.editing==null?null:value.editing;
 if(editing!==null&&!rows.some(r=>r.id===editing))fail('INVALID_DATA');
 // Keep the original seven fields and original fingerprint for older open clients.
 const draft={rows,subjects,form:[...form],editing};
 if(value.formSchoolGrade!==undefined)draft.formSchoolGrade=text(value.formSchoolGrade,60);
 return draft;
}
const empty=()=>({rows:[],subjects:{},form:['','14','00','16','00','개별',''],editing:null});
function op(value){if(typeof value!=='string'||!/^[a-zA-Z0-9-]{16,80}$/.test(value))fail('INVALID_OPERATION');return value;}
const metadata=v=>({number:v.number,time:v.time,state:v.state,statusRevision:v.statusRevision||0,operationId:v.operationId});
function keepExistingGrades(incoming, previous) {
 if(!previous)return incoming;
 const previousRows=new Map(previous.rows.map(row=>[row.id,row]));
 const rows=incoming.rows.map(row=>{
  const old=previousRows.get(row.id);
  if(row.schoolGrade===undefined&&old?.schoolGrade&&old.name===row.name)return {...row,schoolGrade:old.schoolGrade};
  return row;
 });
 const draft={...incoming,rows};
 if(draft.formSchoolGrade===undefined&&previous.formSchoolGrade&&draft.form[0]&&
    draft.form[0]===previous.form[0]&&draft.editing===previous.editing)draft.formSchoolGrade=previous.formSchoolGrade;
 return draft;
}
function scheduleChanges(before, after) {
 const beforeRows=new Map(before.rows.map(row=>[row.id,row]));
 const afterRows=new Map(after.rows.map(row=>[row.id,row]));
 const changes=[];
 for(const id of new Set([...beforeRows.keys(),...afterRows.keys()])){
  const old=beforeRows.get(id)??null, next=afterRows.get(id)??null;
  if(!old||!next||['name','start','end','type','note','schoolGrade'].some(key=>(old[key]??'')!==(next[key]??''))){
   changes.push({kind:'row',before:old,after:next});
  }
 }
 for(const key of new Set([...Object.keys(before.subjects),...Object.keys(after.subjects)])){
  const old=before.subjects[key]||'',next=after.subjects[key]||'';
  if(old!==next)changes.push({kind:'subject',hour:Number(key),before:old,after:next});
 }
 return changes;
}
async function readDescendingPage(collection, field, size, cursor) {
 let query=collection.orderBy(field,'desc').limit(size+1);
 if(cursor!=null){
  if(!Number.isSafeInteger(cursor)||cursor<=0)fail('INVALID_DATA');
  query=query.startAfter(cursor);
 }
 const {docs}=await query.get();
 const items=docs.slice(0,size).map(doc=>doc.data());
 return {items,cursor:docs.length>size?items.at(-1)[field]:null};
}
async function handle(db,who,b,services={}){const action=b.action;if(action==='identity')return {identity:who};
 if(attendance.ACTIONS.has(action))return attendance.handle(db,who,b,{loadRoster:services.loadAttendanceRoster,validateDate:date,validateOperation:op});
 const day=date(b.date),collection=db.collection('liveTimetableHandoffDays').doc(day).collection('teachers');
 const canReviewHandoffs=who.canReviewHandoffs??who.admin;
 if(action==='list'){if(!canReviewHandoffs)fail('FORBIDDEN');let q=collection.orderBy('__name__').limit(51);if(b.cursor)q=q.startAfter(text(b.cursor,128));const snap=await q.get(),docs=snap.docs.slice(0,50);return {items:docs.filter(d=>d.data().latest).map(d=>({uid:d.id,teacher:d.data().teacher,date:day,latest:d.data().latest})),cursor:snap.docs.length>50?docs.at(-1).id:null};}
 if(action==='review'){
  if(!who.admin)fail('FORBIDDEN');
  const end=date(b.endDate||day);
  if(end<day||(Date.parse(end)-Date.parse(day))/86400000>14)fail('INVALID_DATE');
  const items=[];
  for(let d=day;d<=end;d=new Date(Date.parse(d)+86400000).toISOString().slice(0,10)){
   const teachers=db.collection('liveTimetableHandoffDays').doc(d).collection('teachers');
   let cursor=null,count=0;
   do{
    let q=teachers.orderBy('__name__').limit(51);if(cursor)q=q.startAfter(cursor);
    const page=await q.get(),docs=page.docs.slice(0,50);count+=docs.length;
    if(count>300)fail('SOURCE_INCOMPLETE');
    const submitted=docs.filter(doc=>doc.data().latest);
    const refs=submitted.map(doc=>teachers.doc(doc.id).collection('versions').doc(op(doc.data().latest.operationId)));
    const versions=refs.length?(db.getAll?await db.getAll(...refs):await Promise.all(refs.map(ref=>ref.get()))):[];
    versions.forEach((version,i)=>{
     const value=version.data(),doc=submitted[i],meta=doc.data().latest;
     if(!version.exists||!value||value.date!==d||value.uid!==doc.id||value.operationId!==meta.operationId||value.number!==meta.number)fail('SOURCE_INCOMPLETE');
     const validated=validate(value);
     items.push({date:d,teacher:value.teacher,uid:value.uid,number:value.number,time:value.time,state:value.state,rows:validated.rows,subjects:validated.subjects});
    });
    if(Buffer.byteLength(JSON.stringify(items))>2000000)fail('SOURCE_INCOMPLETE');
    cursor=page.docs.length>50?docs.at(-1).id:null;
   }while(cursor);
  }
  return {items,complete:true,start:day,end};
 }
 const forSubmission=action==='versions'||action==='status';
 const uid=forSubmission?(b.uid||who.uid):who.uid;
 if(uid!==who.uid&&!canReviewHandoffs)fail('FORBIDDEN');
 if(typeof uid!=='string'||!uid||uid.length>128||uid.includes('/'))fail('INVALID_DATA');
 const ref=collection.doc(uid);
 if(action==='draft'){
  const doc=(await ref.get()).data()||{};
  let latest=null;
  if(doc.latest)latest=(await ref.collection('versions').doc(doc.latest.operationId).get()).data()||null;
  return {revision:doc.revision||0,updatedAt:doc.updatedAt??null,draft:doc.draft||empty(),latest};
 }
 if(action==='history'){
  if(b.uid!=null&&b.uid!==who.uid)fail('FORBIDDEN');
  return readDescendingPage(ref.collection('history'),'revision',15,b.cursor);
 }
 if(action==='versions'){
  const {items,cursor}=await readDescendingPage(ref.collection('versions'),'number',50,b.cursor);
  return {versions:items,cursor};
 }
 if(action==='status'){
  if(!canReviewHandoffs)fail('FORBIDDEN');
  if(!['미확인','확인 중','반영 완료'].includes(b.state)||!Number.isSafeInteger(b.statusRevision)||b.statusRevision<0)fail('INVALID_DATA');
  const ver=ref.collection('versions').doc(op(b.operationId));
  return db.runTransaction(async tx=>{
   const [ds,vs]=await Promise.all([tx.get(ref),tx.get(ver)]);
   if(!vs.exists)fail('NOT_FOUND');
   const v=vs.data(),current=v.statusRevision??0;
   if(v.state===b.state&&(current===b.statusRevision||current===b.statusRevision+1))return {version:v};
   if(current!==b.statusRevision)fail('CONFLICT');
   const change={state:b.state,statusRevision:current+1,statusAt:Date.now(),statusBy:who.uid};
   const updated={...v,...change};
   tx.update(ver,change);
   if(ds.data()?.latest?.operationId===b.operationId)tx.update(ref,{latest:metadata(updated)});
   return {version:updated};
  });
 }
 if(!['saveDraft','submit'].includes(action))fail('INVALID_ACTION');const operationId=op(b.operationId),incoming=validate(b.data),fingerprint=hash({action,payload:incoming});if(!Number.isSafeInteger(b.revision)||b.revision<0)fail('INVALID_DATA');if(action==='submit'&&(!incoming.rows.length||incoming.form[0].trim()||incoming.form[6].trim()||incoming.formSchoolGrade||incoming.editing!==null))fail('UNFINISHED_INPUT');
 return db.runTransaction(async tx=>{
  const doc=(await tx.get(ref)).data()||{},ver=ref.collection('versions').doc(operationId);
  if(action==='submit'){
   const previous=(await tx.get(ver)).data();
   if(previous){
    if(previous.fingerprint!==fingerprint)fail('INVALID_OPERATION');
    return {revision:previous.draftRevision,updatedAt:previous.time,version:previous};
   }
  }
  if(doc.lastOperation===operationId){
   if(doc.fingerprint!==fingerprint)fail('INVALID_OPERATION');
   return {revision:doc.revision,updatedAt:doc.updatedAt??null};
  }
  if((doc.revision||0)!==b.revision)fail('CONFLICT');
  const revision=b.revision+1,now=Date.now();
  const payload=keepExistingGrades(incoming,doc.draft);
  const update={teacher:who.name,revision,draft:payload,updatedAt:now,lastOperation:operationId,fingerprint};
  let version=null;
  if(action==='submit'){
   version={...payload,number:(doc.latest?.number||0)+1,operationId,fingerprint,time:now,state:'미확인',statusRevision:0,draftRevision:revision,teacher:who.name,uid:who.uid,date:day};
   tx.create(ver,version);
   update.latest=metadata(version);
   // One pointer per teacher/day. Only actual submissions reach the desk pulse;
   // editing a draft, changing review state and replaying a write do not.
   tx.set(db.collection('liveTimetableScheduleInbox').doc(hash([who.uid,day])),{
     date:day,teacher:who.name,submittedAt:now,number:version.number
   });
  }
  const changes=scheduleChanges(doc.draft||empty(),payload);
  if(changes.length||version){
   const entry={revision,time:now,operationId,action,changes};
   if(version)entry.number=version.number;
   tx.create(ref.collection('history').doc(operationId),entry);
  }
  // Replace the draft map as a unit so removed subjects stay removed on the next read.
  tx.set(ref,update,{mergeFields:Object.keys(update)});
  return {revision,updatedAt:now,...(version?{version}:{})};
 });
}
module.exports={handle,identity,validate,date,empty};
