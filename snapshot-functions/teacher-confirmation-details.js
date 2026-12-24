'use strict';
// Only the projected, teacher-visible differences are frozen at acknowledgement.
// No recipient data, raw grid, private notes, account names or student identifiers
// are stored here. The list endpoint never reads these per-confirmation documents.
const {createCipheriv,createDecipheriv,createHmac,hkdfSync,randomBytes}=require('node:crypto');
const {gzipSync,gunzipSync}=require('node:zlib');
const {studentNameKey}=require('./alimtalk-contract');
const key=(secret,values)=>createHmac('sha256',secret).update(JSON.stringify(values)).digest('base64url');
const detailKey=(secret,date,id)=>key(secret,['teacher-confirmation-row-v1',date,id]);
const context=(date,id,record)=>Buffer.from(JSON.stringify(['teacher-confirmed-lessons-v1',date,id,record.confirmedAt,record.changeCount]));
const encryptionKey=secret=>hkdfSync('sha256',secret,'','timetable/confirmed-lessons/v1',32);
const child=(ref,at)=>ref.collection('details').doc(String(at));

// Resolve the student from the same day's eligible delivery ledger. A later
// reassignment of a name must not attach an older pupil's record to a new one.
function index(date,id,records,secret) {
  const identities=new Map();
  for(const r of records) {
    const name=studentNameKey(r.variables?.['#{학생명}']);
    if(!name||!r.studentId)continue;
    if(!identities.has(name))identities.set(name,new Set());
    identities.get(name).add(r.studentId);
  }
  const labels=new Map(),tokens=new Map();
  for(const [name,ids] of identities) {
    const token=key(secret,['teacher-confirmed-student-v1',date,id,name,[...ids].sort()]);
    labels.set(token,name);
    tokens.set(name,token);
  }
  return {labels,tokens};
}
function project(data,tokens) {
  const latest=new Map((data.history||[]).map(g=>[g.name,g.events.at(-1)?.at||0]));
  return data.changes.map(c=>{
    const student=tokens.get(c.name);
    if(!student)throw Error('UNRESOLVED_STUDENT');
    return {student,fact:c.id,observedAt:latest.get(c.name)||0,
      title:c.title,before:c.before,after:c.after,review:c.review,sentAt:c.sentAt};
  });
}
function visible(item,labels) {
  const name=labels.get(item.student);
  if(!name)return {unresolved:true};
  const {title,before,after,review,sentAt}=item;
  return {name,title,before,after,review,sentAt};
}
function save(tx,ref,secret,date,id,record,prior,data,records) {
  const {tokens}=index(date,id,records,secret);
  const items=project(data,tokens);
  const raw=Buffer.from(JSON.stringify({items,partial:!!data.historyPartial}));
  if(raw.length>8*1024*1024)throw Error('DETAIL_TOO_LARGE');
  const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey(secret),nonce);
  cipher.setAAD(context(date,id,record));
  const content=Buffer.concat([cipher.update(gzipSync(raw)),cipher.final()]);
  if(content.length>960000)throw Error('DETAIL_TOO_LARGE');
  tx.set(child(ref,record.confirmedAt),{v:1,nonce,content,tag:cipher.getAuthTag()});
  // The parent keeps the current + 49 previous confirmations.
  for(const old of prior?.previous.slice(48)||[])tx.delete(child(ref,old.confirmedAt));
}
function unpack(doc,secret,date,id,record) {
  const data=doc.data();
  if(data?.v!==1)throw Error('UNSUPPORTED_DETAIL');
  const decipher=createDecipheriv('aes-256-gcm',encryptionKey(secret),data.nonce);
  decipher.setAAD(context(date,id,record));
  decipher.setAuthTag(data.tag);
  const zipped=Buffer.concat([decipher.update(data.content),decipher.final()]);
  const saved=JSON.parse(gunzipSync(zipped,{maxOutputLength:8*1024*1024}).toString('utf8'));
  if(!Array.isArray(saved.items)||saved.items.length!==record.changeCount)throw Error('INVALID_COUNT');
  return saved;
}
async function read({db,ref,secret,date,id,data,records,prior,unavailable}) {
  const {labels,tokens}=index(date,id,records,secret);
  const current=project(data,tokens);
  const exact=!!prior&&!!current.length&&data.revision===prior.revision;
  const recordsToRead=prior?[{confirmedAt:prior.confirmedAt,changeCount:prior.changeCount},...prior.previous]:[];
  const checks=[];
  let last=null,docs;
  if(recordsToRead.length) {
    try {docs=await db.getAll(...recordsToRead.map(r=>child(ref,r.confirmedAt)));}
    catch {docs=null;}
  }
  const byTime=new Map(docs?.map(doc=>[doc.id,doc]));
  for(const [i,record] of recordsToRead.entries()) {
    const doc=byTime.get(String(record.confirmedAt));
    const check={...record};
    if(!i&&exact) {
      // An intact aggregate signature also proves full coverage of the exact
      // same revision for pre-upgrade confirmations that lack an item document.
      check.items=current.map(item=>visible(item,labels));
    } else if(doc?.exists) {
      try {
        const saved=unpack(doc,secret,date,id,record);
        check.items=saved.items.map(item=>visible(item,labels));
        if(!i)last=saved;
      } catch {check.unavailable=true;}
    } else if(!doc)check.unavailable=true;
    else check.legacy=true;
    checks.push(check);
  }
  const priorItems=new Map(last?.items.map(i=>[i.student,i]));
  const changes=current.map(item=>{
    const row=visible(item,labels);
    const prev=priorItems.get(item.student);
    // No inference from time or counts. A new observation can repeat the same
    // lesson values. A different student's change must not unset this one.
    const unchanged=prev&&prev.fact===item.fact&&prev.observedAt===item.observedAt;
    if(exact||(unchanged&&!item.review&&!data.historyPartial&&!last.partial))row.confirmedAt=prior.confirmedAt;
    else if(prev) {
      row.lastConfirmed={at:prior.confirmedAt,...visible(prev,labels)};
      // Do not claim the student changed just because an event log is incomplete,
      // the same information was resent, or the source was ambiguous.
      row.recheckOnly=item.review||prev.review||JSON.stringify([prev.before,prev.after])===JSON.stringify([item.before,item.after]);
    }
    return row;
  });
  return {changes,history:data.history||[],historyPartial:!!data.historyPartial,checks,
    confirmedAt:exact?prior.confirmedAt:null,unavailable:!!unavailable,checkedAt:data.checkedAt,date};
}
module.exports={detailKey,save,read};
