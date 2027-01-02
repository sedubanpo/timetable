'use strict';
const {fail,hash,sign,today,keyName,safeName,checkDate,checkMonth,checkFields,field,choices,
  validateRows,totals,makePlan}=require('./teacher-hours-domain');
const {calendarEntry}=require('./teacher-hours-source');
const {roster}=require('./teacher-confirmations');
const {auditDay}=require('./teacher-hours-audit');

const TEACHERS='liveTimetableHoursTeachers';
const INBOX='liveTimetableHoursInbox';
// KST teaching dates before rollout remain available for voluntary entry.
const dueFrom='2027-01-02';
const commands={
  hoursActivity:['since'],hoursDeskDay:['date'],
  hoursRequestPreview:['date','teacherKeys'],hoursRequest:['date','teacherKeys','confirmed','expires','proofs'],
  hoursInspect:['view','teacherKey','month','before','date'],
  hoursProfile:[],hoursAudit:['date'],hoursMatch:['name'],hoursOverview:['month'],hoursDue:['before'],
  hoursDay:['date'],hoursImport:['date'],hoursSave:['date','revision','operationId','rows'],
  hoursSubmit:['date','revision','operationId','rows'],hoursInbox:['month','pending'],
  hoursReview:['key'],hoursReturn:['key','revision','reason','operationId'],
  hoursPreview:['key','revision'],hoursApply:['key','revision','operationId','proof','expires']
};
function operation(b){
  if(!Number.isSafeInteger(b.revision)||b.revision<0)fail('INVALID_DATA');
  if(typeof b.operationId!=='string'||!/^[a-zA-Z0-9-]{16,80}$/.test(b.operationId))fail('INVALID_OPERATION');
}
const daysOf=(db,uid)=>db.collection(TEACHERS).doc(uid).collection('days');
const receiptKey=(uid,date)=>hash(['hours-v1',uid,date]);
const byDate=(a,b)=>b.date.localeCompare(a.date);
function summary(doc){
  const {date,revision,state,submittedAt,updatedAt,number,stats,feedback,accepted,assigned}=doc;
  return {date,revision,state,submittedAt:submittedAt||null,updatedAt,number:number||0,
    stats,feedback:feedback||'',accepted:accepted||null,assigned:assigned||0};
}
function publicReceipt(receipt){
  return {...summary(receipt),key:receipt.key,teacher:receipt.teacher};
}
function inboxState(doc){
  return {...summary(doc),month:doc.date.slice(0,7),uid:doc.uid,key:receiptKey(doc.uid,doc.date),
    teacher:doc.teacher,versionId:doc.versionId};
}
async function ownDay(db,uid,date){
  const record=(await daysOf(db,uid).doc(date).get()).data();
  if(!record)return {date,state:'empty',revision:0,number:0,rows:[]};
  if(record.uid!==uid||record.date!==date)fail('CONFLICT');
  return {...summary(record),rows:record.rows};
}
async function monthly(db,source,teacher,uid,month,last,withSchedule){
  const start=month+'-01';
  const end=month===last.slice(0,7)?last:month+'-31';
  const [records,assigned,schedule]=await Promise.all([
    daysOf(db,uid).where('date','>=',start).where('date','<=',end)
      .select('date','revision','state','submittedAt','updatedAt','number','stats','feedback','accepted','uid',...(withSchedule?['rows']:[])).get(),
    source.assignments(teacher,start,end,withSchedule),
    withSchedule?db.collection('liveTimetableHandoffDays').doc(last).collection('teachers').doc(uid).get():null
  ]);
  const days=new Map(assigned.days.map(d=>[d.date,{...d,state:'empty',revision:0}]));
  for(const snap of records.docs){
    const record=snap.data();
    if(record.uid!==uid||record.date!==snap.id)fail('CONFLICT');
    const planned=days.get(record.date);
    const calendar=withSchedule?{students:planned?.students||[],entered:(record.rows||[]).map(calendarEntry)}:{};
    days.set(record.date,{...summary(record),assigned:planned?.assigned||0,...calendar});
  }
  const latest=schedule?.data()?.latest;
  const entries=[...days.values()].sort(byDate);
  if(withSchedule){
    // Use the exact same single-match rule as the day import for missing grades.
    const missing=entries.flatMap(d=>d.students||[]).filter(s=>s.name&&!s.schoolGrade);
    const names=[...new Set(missing.map(s=>s.name))];
    for(let i=0;i<names.length;i+=100){
      const byName=await source.lookup(uid,names.slice(i,i+100));
      for(const s of missing){
        const options=choices(byName.get(s.name)||[]);
        if(options.length===1&&options[0].token)s.schoolGrade=options[0].schoolGrade;
      }
    }
  }
  const stats=totals([]);
  for(const d of entries){
    if(!['submitted','checking','applied'].includes(d.state))continue;
    const s=d.stats;
    for(const k of ['count','teachingMinutes','studentMinutes'])stats[k]+=s[k];
    for(const [k,value] of Object.entries(s.byKind)){
      stats.byKind[k].count+=value.count;stats.byKind[k].minutes+=value.minutes;
    }
  }
  return {month,days:entries,stats,skipped:assigned.skipped,
    schedule:latest?{number:latest.number,state:latest.state,time:latest.time}:null};
}
async function save(db,source,who,b,teacher,date,submitting,now){
  operation(b);
  const ref=daysOf(db,who.uid).doc(date);
  const receipt=ref.collection('operations').doc(b.operationId);
  const fingerprint=hash([b.action,b.revision,b.rows]);
  function replay(previous){
    if(previous.fingerprint!==fingerprint)fail('INVALID_OPERATION');
    return previous.response;
  }
  const previous=(await receipt.get()).data();
  if(previous)return replay(previous);
  const rows=validateRows(b.rows,date,submitting);
  if(submitting){
    const directory=await source.lookup(who.uid,rows.map(r=>r.name));
    validateRows(rows,date,true,directory);
  }
  return db.runTransaction(async tx=>{
    const [stored,already]=await Promise.all([tx.get(ref),tx.get(receipt)]);
    if(already.exists)return replay(already.data());
    const old=stored.data()||{};
    if((old.revision||0)!==b.revision)fail('CONFLICT');
    if(old.state&&!['draft','returned'].includes(old.state))fail('LOCKED');
    const updatedAt=now(),uid=who.uid;
    const current={...old,uid,teacher,date,rows,updatedAt,stats:totals(rows),revision:b.revision+1};
    if(submitting){
      const alert=requestRef(db,uid,date),existing=(await tx.get(alert)).data();
      if(existing?.kind==='hours-request'&&existing.date===date){
        tx.update(alert,{requestRead:requestRead(existing),read:true,resolved:true,request:false,state:existing.state==='deleted'?'deleted':'archived',
          summary:date+' 시수 제출을 완료했습니다.',changedAt:new Date(updatedAt).toISOString()});
      }
      Object.assign(current,{state:'submitted',feedback:'',submittedAt:updatedAt,
        number:(old.number||0)+1,versionId:b.operationId});
      tx.create(ref.collection('versions').doc(b.operationId),current);
      const entry=inboxState(current);
      tx.set(db.collection(INBOX).doc(entry.key),entry);
    }else current.state=old.state==='returned'?'returned':'draft';
    tx.set(ref,current);
    const response=summary(current);
    tx.create(receipt,{fingerprint,response});
    return response;
  });
}
async function readReceipt(db,key){
  if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))fail('INVALID_DATA');
  const ref=db.collection(INBOX).doc(key);
  const entry=(await ref.get()).data();
  if(!entry||entry.key!==key||receiptKey(entry.uid,entry.date)!==key)fail('NOT_FOUND');
  const day=daysOf(db,entry.uid).doc(entry.date);
  const submitted=(await day.collection('versions').doc(entry.versionId).get()).data();
  if(!submitted||submitted.uid!==entry.uid||submitted.date!==entry.date||
      submitted.versionId!==entry.versionId||submitted.number!==entry.number)fail('CONFLICT');
  return {ref,day,entry,record:{...submitted,...entry}};
}
async function setReviewState(db,who,target,state,change,now,op){
  return db.runTransaction(async tx=>{
    const [inbox,day]=await Promise.all([tx.get(target.ref),tx.get(target.day)]);
    const current=day.data(),entry=inbox.data();
    if(!current||!entry||entry.revision!==target.entry.revision||entry.versionId!==target.entry.versionId||
       current.versionId!==entry.versionId||current.revision!==entry.revision||current.state!==entry.state)fail('CONFLICT');
    const revision=entry.revision+1;
    const next={...current,state,revision,updatedAt:now(),...change};
    const nextEntry={...inboxState(next),reviewer:who.uid,decisionId:op};
    tx.set(target.day,next);tx.set(target.ref,nextEntry);
    tx.create(target.day.collection('decisions').doc(String(revision)),{
      state,reviewer:who.uid,versionId:entry.versionId,revision,time:next.updatedAt,operationId:op,
      feedback:change.feedback||'',accepted:change.accepted||null
    });
    return {...target,entry:nextEntry,record:next};
  });
}
async function planFor(target,who,client,source,secret,expires){
  const record=target.record;
  const months=[...new Set([record.date,...record.rows.map(r=>r.originalDate).filter(Boolean)].map(d=>d.slice(0,7)))].sort();
  if(months.length>12)fail('TOO_MANY_MONTHS');
  const [directory,teacher,currentStudents]=await Promise.all([
    client.roster(who.uid),source.teacher({uid:record.uid,name:record.teacher}),
    source.lookup(record.uid,record.rows.map(r=>r.name))
  ]);
  if(keyName(teacher)!==keyName(record.teacher))fail('TEACHER_CHANGED');
  const originMonths=new Set(record.rows.filter(r=>r.originalDate).map(r=>r.originalDate.slice(0,7)));
  // Some intranet versions omit the TEACHER alias from /bootstrap. The active
  // account was independently verified against the live instructor roster above.
  const teachers=directory.teachers.slice();
  if(!teachers.some(t=>t.uid===record.uid))teachers.push({uid:record.uid,name:teacher});
  const existing=[],byLink=new Map();
  const readMonth=async m=>originMonths.has(m)?client.makeupMonth(m):{lessons:await client.month(m),links:[]};
  for(let i=0;i<months.length;i+=3){
    for(const page of await Promise.all(months.slice(i,i+3).map(readMonth))){
      existing.push(...page.lessons);
      for(const link of page.links)byLink.set(JSON.stringify([link.studentId,link.originalId,link.makeupId]),link);
    }
  }
  const plan=makePlan(record,directory.students,teachers,existing,secret,[...byLink.values()],currentStudents);
  const proof=sign(secret,['teacher-hours-apply-v1',who.uid,record.uid,record.date,record.versionId,record.revision,
    expires,plan.digest,plan.items]);
  return {ready:plan.ready,public:{items:plan.items,ready:plan.ready.length,held:plan.held,same:plan.same,expires,proof}};
}
const emptyDue=last=>({today:last,dates:[],revisions:[],before:'',skipped:[]});
async function pendingAssignments(db,source,teacher,uid,before,last){
  if(before<=dueFrom)return emptyDue(last);
  const mostRecent=await source.lastBefore(before);
  if(!mostRecent||mostRecent<dueFrom)return emptyDue(last);
  const month=mostRecent.slice(0,7);
  const page=await monthly(db,source,teacher,uid,month,mostRecent,false);
  const assigned=page.days.filter(d=>d.date>=dueFrom&&d.date<last&&d.assigned).map(({date,assigned,state})=>({date,assigned,state}));
  // A returned version has already been submitted. Only the dashboard lists it for revision.
  return {today:last,dates:assigned.filter(d=>d.state==='empty'||d.state==='draft'),
    revisions:assigned.filter(d=>d.state==='returned'),before:month+'-01'>dueFrom?month+'-01':'',
    skipped:page.skipped.filter(date=>date>=dueFrom)};
}
// A single, server-authored Hub item per instructor and class day. The client
// only receives viewer-bound handles. A retry cannot create another copy.
const requestRef=(db,uid,date)=>db.collection('_hubInbox').doc(uid).collection('items')
  .doc(hash(['timetable-hours-request-v1',uid,date]));
const previewKey=(secret,who,p)=>sign(secret,['hours-inspect-v1',who.uid,p.uid,p.name]);
async function requestHours(db,source,secret,who,b,now){
  const sending=b.action==='hoursRequest';
  const last=today(now()),date=checkDate(b.date,last);
  if(date<dueFrom)fail('INVALID_DATE');
  const keys=b.teacherKeys;
  if(!Array.isArray(keys)||!keys.length||keys.length>100||new Set(keys).size!==keys.length||
      keys.some(k=>typeof k!=='string'||!/^[a-f0-9]{64}$/.test(k)))fail('INVALID_DATA');
  const expires=sending?b.expires:now()+300000;
  const proof=k=>sign(secret,['request-hours-v1',who.uid,last,date,k,expires]);
  if(sending&&(b.confirmed!==true||!Number.isSafeInteger(expires)||expires>now()+300000||
      !Array.isArray(b.proofs)||b.proofs.length!==keys.length||keys.some((k,i)=>b.proofs[i]!==proof(k))))fail('PLAN_CHANGED');
  const title=Number(date.slice(5,7))+'월 '+Number(date.slice(8))+'일 시수 제출 요청';
  const summary=date+' 수업의 출결과 비고를 확인하고 데스크에 시수를 제출해 주세요.';
  return db.runTransaction(async tx=>{
    const day=(await source.assignmentCounts(date,date,tx)).get(date);
    if(!day||!day.assigned)fail('SNAPSHOT_CHANGED');
    const people=await roster(db,new Set(day.assigned.keys()),tx);
    const byKey=new Map(people.filter(p=>!p.full&&['TEACHER','INSTRUCTOR'].includes(p.role))
      .map(p=>[previewKey(secret,who,p),p]));
    const rows=await Promise.all(keys.map(async key=>{
      const p=byKey.get(key);
      if(!p||people.filter(t=>t.name===p.name).length!==1||!day.assigned.has(p.name))return {key,reason:'changed'};
      const {uid}=p,ref=requestRef(db,uid,date);
      const [receipt,record,previous,access,profile]=await tx.getAll(
        db.collection(INBOX).doc(receiptKey(uid,date)),daysOf(db,uid).doc(date),ref,
        db.collection('userAppAccess').doc(uid),db.collection('userProfiles').doc(uid));
      if(receipt.exists||(record.exists&&record.data().state!=='draft'))return {key,reason:'submitted'};
      const grants=access.data()?.hubApps;
      if((grants&&grants.timetable!==true)||profile.data()?.active===false)return {key,reason:'noHub'};
      const prior=previous.data();
      if(prior&&(prior.kind!=='hours-request'||prior.date!==date||prior.appId!=='timetable'))fail('CONFLICT');
      if(prior?.requestedOn===last)return {key,reason:'duplicate',sentAt:prior.createdAt};
      return {key,uid,ref,assigned:day.assigned.get(p.name),proof:proof(key)};
    }));
    const issued=now();
    if(issued>=expires||today(issued)!==last)fail('PLAN_CHANGED');
    const createdAt=new Date(issued).toISOString();
    const items=rows.map(({key,reason,sentAt,ref,assigned,proof})=>{
      if(reason)return {key,reason,...(sentAt?{sentAt}:{})};
      if(!sending)return {key,assigned,proof};
      tx.set(ref,{kind:'hours-request',appId:'timetable',id:'timetable:hours-request:'+date,date,
        requestedOn:last,title,summary,createdAt,receivedAt:createdAt,state:'active',request:true,read:false,requestRead:false,resolved:false});
      return {key,sentAt:createdAt};
    });
    return {date,items,...(sending?{sent:items.filter(i=>!i.reason).length}:{title,summary,expires})};
  },{readOnly:!sending});
}
// A prior version also set read=true when filing, deleting or submitting.
// Preserve an unknown result if the legacy flag cannot prove a user read.
function requestRead(row){
  if(typeof row.requestRead==='boolean')return row.requestRead;
  if(row.read===false)return false;
  return row.read===true&&row.state==='active'&&!row.resolved&&!row.changedAt?true:null;
}
// Fetch only deterministic request documents for active, uniquely identified
// teachers. Keep a sent request visible even when an assignment is removed.
async function boardRequests(db,byUid,dates){
  const mask=['kind','appId','id','date','createdAt','requestRead','read','state','resolved','changedAt'];
  const lookups=[];
  for(const [uid,person] of byUid){
    if(person.ambiguous)continue;
    person.requests={};
    for(const date of dates)if(date>=dueFrom)lookups.push({person,date,ref:requestRef(db,uid,date)});
  }
  for(let start=0;start<lookups.length;start+=200){
    const batch=lookups.slice(start,start+200);
    let docs;
    try{
      docs=await db.getAll(...batch.map(x=>x.ref),{fieldMask:mask});
    }catch{
      // A temporary inbox read problem must not disable the submission board.
      for(const {person,date} of batch)person.requests[date]={unavailable:true};
      continue;
    }
    const records=new Map(docs.map(doc=>[doc.id,doc]));
    for(const {person,date,ref} of batch){
      const doc=records.get(ref.id);
      if(doc?.exists===false)continue;
      const row=doc?.data();
      if(!row||row.kind!=='hours-request'||row.appId!=='timetable'||row.date!==date||
        row.id!=='timetable:hours-request:'+date||typeof row.createdAt!=='string'||!Number.isFinite(Date.parse(row.createdAt))){
        person.requests[date]={unavailable:true};
        continue;
      }
      person.requests[date]={sentAt:new Date(row.createdAt).toISOString(),read:requestRead(row)};
    }
  }
}
// Return a rolling week of counts and receipt states. Only a signed preview
// key crosses the boundary, never a UID, draft, student, note or receipt key.
async function submissionBoard(db,source,end,last,key){
  const dates=Array.from({length:7},(_,i)=>new Date(Date.parse(end)-(6-i)*86400000).toISOString().slice(0,10))
    .filter(d=>d>='2000-01-01');
  const {days,byUid}=await submissionPeriod(db,source,dates,key);
  await boardRequests(db,byUid,dates);
  return {today:last,days,items:[...byUid.values()].sort((a,b)=>a.name.localeCompare(b.name,'ko'))};
}
async function submissionPeriod(db,source,dates,key,unknown){
  const end=dates.at(-1);
  const [assignments,receipts]=await Promise.all([
    source.assignmentCounts(dates[0],end),
    db.collection(INBOX).where('date','>=',dates[0]).where('date','<=',end)
      .select('uid','date','state','submittedAt','stats.count').limit(2001).get()
  ]);
  if(receipts.size>2000)fail('SOURCE_INCOMPLETE');
  const names=new Set();
  for(const day of assignments.values())day.assigned?.forEach((_,name)=>names.add(name));
  const accounts=await roster(db,names);
  const people=accounts.filter(p=>!p.full&&['TEACHER','INSTRUCTOR'].includes(p.role));
  const byName=new Map(),byUid=new Map();
  for(const p of accounts)byName.set(p.name,byName.has(p.name)?null:p);
  for(const p of people)byUid.set(p.uid,{
    key:key?.(p),name:p.label.replace(/선생님$|T$/i,'').trim(),ambiguous:!byName.get(p.name),days:{}
  });
  const days=dates.map(date=>{
    const snapshot=assignments.get(date);
    const day={date,issue:snapshot?snapshot.issue||'':'missing',unmatched:0,staff:0,unlinked:0};
    if(snapshot?.assigned)for(const [name,assigned] of snapshot.assigned){
      const owner=byName.get(name);
      if(!owner){day.unmatched+=assigned;unknown?.add(name);continue;}
      if(owner.full){day.staff+=assigned;continue;}
      const person=byUid.get(owner.uid);
      if(!person){day.unmatched+=assigned;unknown?.add(name);continue;}
      person.days[date]={state:date<dueFrom?'before':'empty',assigned};
    }
    return day;
  });
  for(const doc of receipts.docs){
    const r=doc.data(),day=days.find(d=>d.date===r.date);
    if(!day||!r.uid||doc.id!==receiptKey(r.uid,r.date)||!['submitted','returned','checking','applied'].includes(r.state))fail('CONFLICT');
    const person=byUid.get(r.uid);
    if(!person||person.ambiguous){day.unlinked++;continue;}
    // A real submission is visible even when entered manually or when the
    // snapshot changed after submission. A draft alone is never a receipt.
    person.days[r.date]={state:r.state,assigned:person.days[r.date]?.assigned||0,
      count:r.stats?.count||0,submittedAt:r.submittedAt||null};
  }
  return {days,byUid};
}
// Visible desks use a server clock, not the device clock. Overlap reads so a
// transaction committing during a poll isn't lost. A version keeps its own id.
async function deskActivity(db,since,clock,last){
  if(!Number.isSafeInteger(since)||since<0||since>clock+60000)fail('INVALID_DATA');
  const start=Math.max(clock-3600000,since-30000);
  const entries=await Promise.all([INBOX,'liveTimetableScheduleInbox'].map(async (path,i)=>{
    const list=await db.collection(path).where('submittedAt','>=',start)
      .orderBy('submittedAt','desc').select('teacher','date','number','submittedAt').limit(501).get();
    if(list.size>500)fail('SOURCE_INCOMPLETE');
    const events=[];
    for(const doc of list.docs){
      const {date,teacher,number,submittedAt}=doc.data();
      if(!Number.isSafeInteger(submittedAt)||submittedAt>clock||typeof teacher!=='string'||
        !teacher.trim()||!Number.isSafeInteger(number)||number<1)continue;
      try{checkDate(date);}catch{continue;}
      if(i?date<last:date>last)continue;
      const kind=i?'schedule':'hours';
      events.push({id:hash([kind,doc.id,number,submittedAt]),kind,date,teacher,number,submittedAt});
    }
    return events;
  }));
  return entries.flat().sort((a,b)=>a.submittedAt-b.submittedAt||a.id.localeCompare(b.id));
}
// The desk strip uses the same verified assignments and receipt states as the
// board, but never requests preview handles or a teacher's notification inbox.
async function deskDay(db,source,date,last){
  const unknown=new Set();
  const {days,byUid}=await submissionPeriod(db,source,[date],null,unknown);
  const info=days[0],groups={delivered:[],missing:[],returned:[],planned:[],separate:[],unknown:[...unknown]};
  for(const person of byUid.values()){
    const item=person.days[date];
    if(!item||person.ambiguous)continue;
    const group=!item.assigned?'separate':item.state==='before'?null:date>last?'planned':
      item.state==='empty'?'missing':item.state==='returned'?'returned':'delivered';
    if(group)groups[group].push(person.name);
  }
  for(const values of Object.values(groups))values.sort((a,b)=>a.localeCompare(b,'ko'));
  return {date,today:last,issue:info.issue,unlinked:info.unlinked,before:date<dueFrom,groups};
}
// The caller always remains the administrator. No impersonated session or write dispatcher.
async function inspect(db,source,secret,who,b,last){
  const fields={list:[],board:['date'],overview:['teacherKey','month'],due:['teacherKey','before'],
    day:['teacherKey','date'],schedule:['teacherKey','date'],attendance:['teacherKey','date']};
  if(typeof b.view!=='string'||!Object.hasOwn(fields,b.view))fail('INVALID_DATA');
  checkFields(b,['action','view',...fields[b.view]]);
  const key=p=>previewKey(secret,who,p);
  if(b.view==='board')return submissionBoard(db,source,checkDate(b.date,last),last,key);
  const people=(await roster(db,new Set())).filter(p=>!p.full&&['TEACHER','INSTRUCTOR'].includes(p.role));
  if(b.view==='list'){
    const items=people.map(p=>({key:key(p),name:p.label.replace(/선생님$|T$/i,'').trim()}));
    return {items:items.sort((a,b)=>a.name.localeCompare(b.name,'ko'))};
  }
  const person=people.find(p=>key(p)===b.teacherKey);
  if(!person)fail('TEACHER_CHANGED');
  // Recheck uniqueness, employment and timetable access just as for the teacher's own import.
  const teacher=await source.teacher(person),uid=person.uid;
  if(b.view==='overview'){
    const month=checkMonth(b.month);
    if(month>last.slice(0,7))fail('INVALID_DATE');
    const result=await monthly(db,source,teacher,uid,month,last,true);
    result.days=result.days.map(({date,assigned,state,students,entered,stats})=>({date,assigned,state,students,entered,stats}));
    return {today:last,...result};
  }
  if(b.view==='due')return pendingAssignments(db,source,teacher,uid,checkDate(b.before,last),last);
  const date=checkDate(b.date,b.view==='schedule'?undefined:last);
  if(b.view==='attendance'){
    const saved=await db.collection('liveTimetableAttendanceTeachers').doc(uid).collection('days')
      .doc(date).collection('lessons').limit(1501).get();
    if(saved.size>1500)fail('SOURCE_INCOMPLETE');
    const rows=saved.docs.map(d=>d.data()).filter(r=>r.lesson&&(r.status||r.note)).map(r=>({
      ...calendarEntry(r.lesson),label:r.status||'메모만 기록',note:r.note||'',originalDate:r.link?.date||''
    })).sort((a,b)=>a.start.localeCompare(b.start)||a.name.localeCompare(b.name,'ko'));
    return {date,rows};
  }
  const [snapshot,record]=await Promise.all([source.load(uid,teacher,date),
    b.view==='schedule'?submittedSchedule(db,uid,date):ownDay(db,uid,date)]);
  const assigned=snapshot.rows.map(r=>({...calendarEntry(r),label:r.sourceStatus||'확인 필요'}));
  const base={date,assigned,available:snapshot.available,capturedAt:snapshot.capturedAt||null};
  if(b.view==='schedule')return {...base,schedule:record};
  const {state,number,submittedAt,rows}=record;
  return {...base,state,number,submittedAt,rows:rows.map(r=>({...calendarEntry(r),
    kind:r.kind,originalDate:r.originalDate,note:state==='draft'?'':r.note}))};
}
async function submittedSchedule(db,uid,date){
  const ref=db.collection('liveTimetableHandoffDays').doc(date).collection('teachers').doc(uid);
  const meta=(await ref.get()).data()?.latest;
  if(!meta)return null;
  const doc=(await ref.collection('versions').doc(meta.operationId).get()).data();
  if(!doc||doc.uid!==uid||doc.date!==date||doc.operationId!==meta.operationId||doc.number!==meta.number)fail('CONFLICT');
  const clock=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
  const rows=doc.rows.map(({name,schoolGrade,type,start,end,note})=>{
    const subjects=new Set();
    for(let h=Math.floor(start/60);h*60<end;h++)if(doc.subjects[h])subjects.add(doc.subjects[h]);
    return {name,schoolGrade,type,subject:[...subjects].join(' · '),start:clock(start),end:clock(end),note};
  });
  return {number:doc.number,time:doc.time,state:doc.state,rows:rows.sort((a,b)=>a.start.localeCompare(b.start))};
}
function service({db,source,client,secret,withDayLock,now=Date.now}){
  return async function handle(who,b){
    if(!who?.uid||!['TEACHER','INSTRUCTOR','ADMIN','STAFF','DESK'].includes(who.role)||who.disabled)fail('FORBIDDEN');
    if(!b||!Object.hasOwn(commands,b.action))fail('INVALID_ACTION');
    checkFields(b,['action',...commands[b.action]]);
    const canReview=['ADMIN','STAFF','DESK'].includes(who.role);
    const canSubmit=['TEACHER','INSTRUCTOR'].includes(who.role)&&!who.full;
    const canApply=who.full===true&&['ADMIN','STAFF'].includes(who.role)&&who.intranetHours===true;
    const clock=now(),last=today(clock);
    // Match core.identity and the live timetable's isMaster flag, not general inbox access.
    const canInspect=who.full===true&&['ADMIN','STAFF'].includes(who.role);
    if(b.action==='hoursActivity'){
      if(b.since!==undefined&&!canReview)fail('FORBIDDEN');
      const events=b.since===undefined?[]:await deskActivity(db,b.since,clock,last);
      return {today:last,clock,canReview,canSubmit,canInspect,events,guideKey:sign(secret,['guide',who.uid]).slice(-24)};
    }
    if(b.action==='hoursDeskDay'){
      if(!canReview)fail('FORBIDDEN');
      return deskDay(db,source,checkDate(b.date),last);
    }
    if(b.action==='hoursRequestPreview'||b.action==='hoursRequest'){
      if(!canInspect)fail('FORBIDDEN');
      return requestHours(db,source,secret,who,b,now);
    }
    if(b.action==='hoursInspect'){
      if(!canInspect)fail('FORBIDDEN');
      return inspect(db,source,secret,who,b,last);
    }
    if(b.action==='hoursProfile')return {...(canInspect?{canInspect}:{}),canReview,canApply,canSubmit,today:last,
      dueFrom,guideKey:sign(secret,['guide',who.uid]).slice(-24),schoolLogos:await source.logos()};
    if(b.action==='hoursMatch'){
      if(!canSubmit)fail('FORBIDDEN');
      const name=field(b.name,30);
      if(!safeName(name))fail('INVALID_DATA');
      const roster=await source.lookup(who.uid,[name]);
      return {options:choices([...roster.values()][0]||[])};
    }
    if(['hoursDue','hoursOverview','hoursDay','hoursImport','hoursSave','hoursSubmit'].includes(b.action)){
      if(!canSubmit)fail('FORBIDDEN');
      const before=b.action==='hoursDue'&&b.before!==undefined?checkDate(b.before,last):last;
      if(b.action==='hoursDue'&&before<=dueFrom)return emptyDue(last);
      if(b.action==='hoursDay')return ownDay(db,who.uid,checkDate(b.date,last));
      const teacher=await source.teacher(who);
      if(b.action==='hoursOverview'){
        const month=checkMonth(b.month);
        if(month>last.slice(0,7))fail('INVALID_DATE');
        return {today:last,...await monthly(db,source,teacher,who.uid,month,last,true)};
      }
      if(b.action==='hoursDue')return pendingAssignments(db,source,teacher,who.uid,before,last);
      const date=checkDate(b.date,last);
      if(b.action==='hoursImport')return source.load(who.uid,teacher,date);
      return save(db,source,who,b,teacher,date,b.action==='hoursSubmit',now);
    }
    if(!canReview)fail('FORBIDDEN');
    if(b.action==='hoursAudit'){
      if(!canApply)fail('FORBIDDEN');
      return auditDay(who,checkDate(b.date,last),source,client,secret);
    }
    if(b.action==='hoursInbox'){
      if(b.pending!==undefined&&typeof b.pending!=='boolean')fail('INVALID_DATA');
      const inbox=db.collection(INBOX);
      const query=b.pending?inbox.where('state','in',['submitted','checking']):inbox.where('month','==',checkMonth(b.month));
      const list=await query.limit(2001).get();
      if(list.size>2000)fail('SOURCE_INCOMPLETE');
      const items=list.docs.map(doc=>publicReceipt(doc.data())).sort((a,b)=>byDate(a,b)||a.teacher.localeCompare(b.teacher,'ko'));
      return {items};
    }
    const target=await readReceipt(db,b.key);
    const {record,entry}=target;
    if(b.action==='hoursReview')return {...publicReceipt(entry),rows:record.rows.map(({token,...r})=>r)};
    if(entry.uid===who.uid)fail('FORBIDDEN');
    if(b.action!=='hoursPreview'){
      operation(b);
      if(b.operationId===entry.decisionId&&who.uid===entry.reviewer&&
          ((b.action==='hoursApply'&&entry.state==='applied')||
          (b.action==='hoursReturn'&&entry.state==='returned'&&entry.feedback===b.reason?.trim())))return publicReceipt(entry);
    }
    if(b.revision!==entry.revision)fail('CONFLICT');
    if(b.action==='hoursReturn'){
      if(entry.state!=='submitted')fail('LOCKED');
      const reason=field(b.reason,500);
      if(!reason)fail('NEED_REASON');
      const decision=await setReviewState(db,who,target,'returned',{feedback:reason},now,b.operationId);
      return publicReceipt(decision.entry);
    }
    if(!canApply)fail('FORBIDDEN');
    if(!['submitted','checking'].includes(entry.state))fail('LOCKED');
    if(b.action==='hoursPreview')return (await planFor(target,who,client,source,secret,now()+300000)).public;
    if(!Number.isSafeInteger(b.expires)||b.expires<=now()||b.expires>now()+300000||typeof b.proof!=='string')fail('PLAN_CHANGED');
    return withDayLock(db,record.date,async()=>{
      const plan=await planFor(target,who,client,source,secret,b.expires);
      if(plan.public.proof!==b.proof||b.expires<=now())fail('PLAN_CHANGED');
      if(plan.public.held)fail('ROW_CONFLICT');
      // Claim the submitted version before the external transaction. A desk
      // return or concurrent apply must lose its revision race before any save.
      const claimed=await setReviewState(db,who,target,'checking',{},now,b.operationId);
      if(plan.ready.length){
        try{await client.save(plan.ready);}
        catch(e){
          if(e.code==='ROW_CONFLICT'||e.code==='INTRANET_DENIED'){
            await setReviewState(db,who,claimed,entry.state,{},now,b.operationId);
            throw e;
          }
          // Unknown outcome stays locked for edits. A new signed comparison
          // reconciles the deterministic IDs, never a blind replay of the write.
          fail('RESULT_UNKNOWN');
        }
      }
      const accepted={saved:plan.ready.length,same:plan.public.same};
      try{
        const result=await setReviewState(db,who,claimed,'applied',{accepted},now,b.operationId);
        return publicReceipt(result.entry);
      }catch{fail('RESULT_UNKNOWN');}
    });
  };
}
module.exports={service,commands,receiptKey,TEACHERS,INBOX};
