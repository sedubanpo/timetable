'use strict';
// Confirmation belongs to a verified instructor, a school day and the exact
// set of changes that instructor was shown. Viewing any page is read-only.
const {createHash,createHmac}=require('node:crypto');
const core=require('./core');
const changes=require('./teacher-changes');
const detail=require('./teacher-confirmation-details');
const {selectSourceSheet}=require('./alimtalk-source');
const fail=code=>{throw Object.assign(new Error(code),{code});};
const teacherRoles=['TEACHER','INSTRUCTOR'];
const actions=['teacher_changes','teacher_confirmation_read','teacher_confirmation_mark','teacher_confirmation_status','teacher_confirmation_detail'];
const revisionPattern=/^[a-f0-9]{64}$/;
function unavailable(account) {
  return account.disabled===true || account.active===false || account.isActive===false ||
    ['INACTIVE','RETIRED','RESIGNED','TERMINATED','LEAVE','ON_LEAVE','퇴사','퇴직','휴직'].includes(account.employmentStatus);
}
function instructor(who) {
  if(!who.uid || who.full || !teacherRoles.includes(who.role) || !who.name)fail('FORBIDDEN');
}
function schoolDay(sheet) {
  const date=core.dateForSheet(sheet);
  if(selectSourceSheet([sheet],date,Date.now())!==sheet)fail('INVALID_SHEET');
  return date;
}
function accountId(who,date) {
  return createHash('sha256').update(JSON.stringify(['banpo',date,who.uid,who.name])).digest('hex');
}
const accounts=(db,date)=>db.collection('liveTimetableTeacherConfirmations').doc(date).collection('accounts');
function sign(secret,date,id,record) {
  // Keep this namespace distinct from the snapshot and lookup protocols.
  if(!secret)fail('UNAVAILABLE');
  const {revision,confirmedAt,changeCount,checkedAt,previous}=record;
  return createHmac('sha256',secret).update(JSON.stringify(['teacher-confirmation-v1',date,id,
    revision,confirmedAt,changeCount,checkedAt,previous.map(p=>[p.confirmedAt,p.changeCount])])).digest('base64url');
}
function verify(snapshot,secret,date,id) {
  if(!snapshot.exists)return null;
  const row=snapshot.data();
  if(!Array.isArray(row.previous) || row.signature!==sign(secret,date,id,row))fail('UNAVAILABLE');
  return row;
}
async function read(db,who,date,revision,secret) {
  const id=accountId(who,date);
  const row=verify(await accounts(db,date).doc(id).get(),secret,date,id);
  return {date,revision,confirmedAt:row?.revision===revision?row.confirmedAt:null};
}
async function confirm(db,who,input,url,secret,reader) {
  // Ignore the short-lived source cache on writes. The posted revision and
  // version are preconditions, never evidence that the contents are current.
  let records;
  const now=await changes.handle(db,who,{sheet:input.sheet,version:input.version,includeHistory:true},url,secret,
    async args=>{
      const day=await reader({...args,fresh:true});
      records=day.records;
      return day;
    });
  const {date,revision,checkedAt}=now;
  if(now.stale || !now.changes.length || input.revision!==revision)return {date,stale:true};
  if(!Number.isSafeInteger(checkedAt))fail('UNAVAILABLE');
  const id=accountId(who,date), ref=accounts(db,date).doc(id);
  return db.runTransaction(async tx=>{
    const prior=verify(await tx.get(ref),secret,date,id);
    if(prior?.revision===revision)return {date,revision,confirmedAt:prior.confirmedAt};
    if(prior && prior.checkedAt>=checkedAt)return {date,stale:true};
    const confirmedAt=Math.max(Date.now(),(prior?.confirmedAt||0)+1);
    const previous=prior?[{confirmedAt:prior.confirmedAt,changeCount:prior.changeCount},...prior.previous].slice(0,49):[];
    const row={revision,checkedAt,confirmedAt,changeCount:now.changes.length,previous};
    detail.save(tx,ref,secret,date,id,row,prior,now,records);
    tx.set(ref,{...row,signature:sign(secret,date,id,row)});
    return {date,revision,confirmedAt};
  });
}

async function fields(db,collection,ids,mask,tx) {
  const result=new Map();
  for(let i=0;i<ids.length;i+=100) {
    const refs=ids.slice(i,i+100).map(id=>db.collection(collection).doc(id));
    for(const doc of await (tx||db).getAll(...refs,{fieldMask:mask}))result.set(doc.id,doc.data()||{});
  }
  return result;
}
async function roster(db,names,tx) {
  // Use the same account fields, name precedence and permissions as bootstrap.
  const query=db.collection('users').where('status','==','ACTIVE')
    .select('role','status','name','disabled','active','isActive','employmentStatus').limit(2001);
  const users=await (tx?tx.get(query):query.get());
  if(users.size>2000)fail('UNAVAILABLE');
  const people=users.docs.map(doc=>({uid:doc.id,user:doc.data()}))
    .filter(({user})=>{
      if(unavailable(user))return false;
      const role=String(user.role||'').toUpperCase();
      return teacherRoles.includes(role) || (['ADMIN','STAFF'].includes(role) &&
        (!user.name || names.has(changes.key(user.name))));
    });
  const [profiles,accesses]=await Promise.all([
    fields(db,'userProfiles',people.filter(p=>!p.user.name).map(p=>p.uid),['displayName'],tx),
    fields(db,'userAppAccess',people.map(p=>p.uid),['apps.liveTimetable','instructorName',
      'permissions.canManageSchedules','permissions.canManageAccounts'],tx)
  ]);
  const result=[];
  for(const {uid,user} of people) {
    const profile=profiles.get(uid)||{},access=accesses.get(uid)||{};
    if(access.apps?.liveTimetable===false)continue;
    const label=String(user.name||profile.displayName||access.instructorName||'').trim();
    if(!changes.key(label))continue;
    const who=core.identity(user,profile,access);
    if(teacherRoles.includes(who.role)||who.full)result.push({...who,uid,label});
  }
  return result;
}
function teacherNames(day) {
  const names=new Map();
  function include(value) {
    const name=String(value||'').trim().replace(/선생님$|T$/,'');
    const key=changes.key(name);
    if(key && /^[가-힣A-Za-z ]{1,40}$/.test(name))names.set(key,name);
  }
  for(const entry of day.source.entries)include(entry.lesson.teacher);
  // Include instructors whose only class was removed after the notice.
  for(const record of day.records) {
    const text=record.variables?.['#{수업목록}'];
    if(typeof text!=='string'||text.length>12000)continue;
    for(const match of text.matchAll(/^([가-힣A-Za-z]+)T · /gm))include(match[1]);
  }
  return names;
}
function authorizeManager(who) {
  if(!who.uid || !who.full || !['ADMIN','STAFF'].includes(who.role))fail('FORBIDDEN');
}
async function readDetail(db,who,input,url,secret,reader) {
  authorizeManager(who);
  if(input.teacher || input.uid || input.accountId || typeof input.detailKey!=='string' ||
     !/^[A-Za-z0-9_-]{43}$/.test(input.detailKey))fail('FORBIDDEN');
  const sheet=input.sheet,date=schoolDay(sheet);
  // A row handle is scoped to a date and one active instructor. Resolve it
  // on the server every time, including after an account or role change.
  const people=await roster(db,new Map());
  const person=people.find(p=>!p.full&&detail.detailKey(secret,date,accountId(p,date))===input.detailKey);
  if(!person)fail('FORBIDDEN');
  const id=accountId(person,date),ref=accounts(db,date).doc(id);
  const request={db,sheet,date,url,secret,version:input.version,fresh:input.refresh===true};
  const [snapshot,snap]=await Promise.all([reader(request),ref.get()]);
  let prior=null,unavailable=false;
  try {prior=verify(snap,secret,date,id);} catch {unavailable=true;}
  // A second instance can still hold the day from before the teacher's check.
  // Never present an older schedule as a change made after that confirmation.
  let day=snapshot;
  if(prior&&!request.fresh&&(!day.source||day.source.capturedAt<prior.checkedAt))
    day=await reader({...request,fresh:true});
  if(prior&&day.source&&day.source.capturedAt<prior.checkedAt)fail('UNAVAILABLE');
  if(!day.records.length||!day.source||day.source.date!==date)return {date,missing:true};
  if(!teacherNames(day).has(person.name)&&!snap.exists)return {date,missing:true};
  const data=await changes.handle(db,person,{sheet,version:day.source.revision,includeHistory:true},url,secret,async()=>day);
  if(data.stale)fail('UNAVAILABLE');
  const result=await detail.read({db,ref,secret,date,id,data,records:day.records,prior,unavailable});
  return {...result,teacher:person.label};
}
async function status(db,who,input,url,secret,reader) {
  authorizeManager(who);
  const sheet=input.sheet,date=schoolDay(sheet);
  const day=await reader({db,sheet,date,url,secret,version:input.version,fresh:input.refresh===true});
  if(!day.records.length)return {date,noDeliveries:true,rows:[],checkedAt:Date.now()};
  if(!day.source || day.source.date!==date)fail('UNAVAILABLE');
  const names=teacherNames(day);
  const [people,saved]=await Promise.all([roster(db,names),accounts(db,date).limit(2001).get()]);
  if(saved.size>2000)fail('UNAVAILABLE');
  const receipts=new Map(saved.docs.map(s=>[s.id,s]));
  const matched=new Set(), managers=new Set(), rows=[];
  // Reuse the signed grid and a single observation read. The revision is
  // recomputed as each instructor, never with the previewing manager's UID.
  for(const person of people) {
    if(person.full) {
      managers.add(person.name);
      continue;
    }
    const id=accountId(person,date);
    if(!names.has(person.name)&&!receipts.has(id))continue;
    matched.add(person.name);
    const data=await changes.handle(db,person,{sheet,version:day.source.revision,includeHistory:true},url,secret,async()=>day);
    const row={teacher:person.label,changeCount:data.changes.length,confirmedAt:null,previous:[]};
    const snap=receipts.get(id);
    if(snap) {
      try {
        const prior=verify(snap,secret,date,id);
        if(data.changes.length && prior.revision===data.revision) {
          row.confirmedAt=prior.confirmedAt;
          row.previous=prior.previous;
        } else row.previous=[{confirmedAt:prior.confirmedAt,changeCount:prior.changeCount},...prior.previous];
      } catch {row.unavailable=true;}
    }
    if(row.changeCount||row.previous.length||data.history?.length||row.unavailable) {
      row.detailKey=detail.detailKey(secret,date,id);
    }
    rows.push(row);
  }
  const unlinked=[],excludedManagers=[];
  for(const [name,label] of names) {
    if(!matched.has(name))(managers.has(name)?excludedManagers:unlinked).push(label);
  }
  return {date,checkedAt:day.source.capturedAt,rows,unlinked,excludedManagers};
}
async function handle(db,who,input,url,secret,reader=changes.readDay) {
  if(input.action==='teacher_changes') {
    const result=await changes.handle(db,who,input,url,secret,reader);
    if(input.includeConfirmation!==true || !result.changes.length || who.full)return result;
    instructor(who);
    try {
      const state=await read(db,who,result.date,result.revision,secret);
      result.confirmedAt=state.confirmedAt;
    } catch {result.confirmationUnavailable=true;}
    return result;
  }
  if(input.action==='teacher_confirmation_status')return status(db,who,input,url,secret,reader);
  if(input.action==='teacher_confirmation_detail')return readDetail(db,who,input,url,secret,reader);
  instructor(who);
  if(input.teacher || input.uid || input.accountId || input.confirmedAt!=null)fail('FORBIDDEN');
  if(typeof input.revision!=='string'||!revisionPattern.test(input.revision))fail('INVALID_ACTION');
  if(input.action==='teacher_confirmation_mark')return confirm(db,who,input,url,secret,reader);
  if(input.action==='teacher_confirmation_read')return read(db,who,schoolDay(input.sheet),input.revision,secret);
  fail('INVALID_ACTION');
}
module.exports={handle,actions,unavailable,roster};
