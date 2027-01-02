'use strict';
const {fail,hash,sign,today,keyName,safeName,checkDate,checkMonth,checkFields,field,choices,
  validateRows,totals,makePlan}=require('./teacher-hours-domain');
const {calendarEntry}=require('./teacher-hours-source');
const {auditDay}=require('./teacher-hours-audit');

const TEACHERS='liveTimetableHoursTeachers';
const INBOX='liveTimetableHoursInbox';
// KST teaching dates before rollout remain available for voluntary entry.
const dueFrom='2027-01-02';
const commands={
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
function service({db,source,client,secret,withDayLock,now=Date.now}){
  return async function handle(who,b){
    if(!who?.uid||!['TEACHER','INSTRUCTOR','ADMIN','STAFF','DESK'].includes(who.role)||who.disabled)fail('FORBIDDEN');
    if(!b||!Object.hasOwn(commands,b.action))fail('INVALID_ACTION');
    checkFields(b,['action',...commands[b.action]]);
    const canReview=['ADMIN','STAFF','DESK'].includes(who.role);
    const canSubmit=['TEACHER','INSTRUCTOR'].includes(who.role)&&!who.full;
    const canApply=who.full===true&&['ADMIN','STAFF'].includes(who.role)&&who.intranetHours===true;
    const last=today(now());
    if(b.action==='hoursProfile')return {canReview,canApply,canSubmit,today:last,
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
      const emptyPage={today:last,dates:[],revisions:[],before:'',skipped:[]};
      if(b.action==='hoursDue'&&before<=dueFrom)return emptyPage;
      if(b.action==='hoursDay')return ownDay(db,who.uid,checkDate(b.date,last));
      const teacher=await source.teacher(who);
      if(b.action==='hoursOverview'){
        const month=checkMonth(b.month);
        if(month>last.slice(0,7))fail('INVALID_DATE');
        return {today:last,...await monthly(db,source,teacher,who.uid,month,last,true)};
      }
      if(b.action==='hoursDue'){
        const mostRecent=await source.lastBefore(before);
        if(!mostRecent||mostRecent<dueFrom)return emptyPage;
        const month=mostRecent.slice(0,7);
        const page=await monthly(db,source,teacher,who.uid,month,mostRecent,false);
        const assigned=page.days.filter(d=>d.date>=dueFrom&&d.date<last&&d.assigned).map(({date,assigned,state})=>({date,assigned,state}));
        // A returned version has already been submitted. Only the dashboard lists it for revision.
        return {today:last,dates:assigned.filter(d=>d.state==='empty'||d.state==='draft'),
          revisions:assigned.filter(d=>d.state==='returned'),before:month+'-01'>dueFrom?month+'-01':'',
          skipped:page.skipped.filter(date=>date>=dueFrom)};
      }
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
