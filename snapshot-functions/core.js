'use strict';
const crypto = require('node:crypto');
const COLLECTION = 'liveTimetableSnapshots';
const MAX_AGE = 24 * 60 * 60 * 1000;
function fail(code, reason) { const error = new Error(code); error.code = code; if (reason) error.reason = reason; throw error; }
function normalize(s) { return String(s || '').replace(/\u00a0/g,' ').trim().replace(/\s+/g,'').replace(/선생님$/i,'').replace(/T$/i,'').replace(/[·ㆍ•]/g,'').toLowerCase(); }
function isSnapshotRestTime(now=Date.now()) {
  const hour=new Date(now+9*3600000).getUTCHours();
  return hour>=1 && hour<9;
}
function dates(now = Date.now()) {
  return [0,1].map(offset => new Date(now + 9*3600000 + offset*86400000).toISOString().slice(0,10));
}
function dateForSheet(sheet, now = Date.now()) {
  if (typeof sheet !== 'string' || sheet.length > 100) fail('INVALID_SHEET');
  const match = sheet.match(/^(\d{1,2})\/(\d{1,2})(?:\(|\s|[_-]?직보\s*$|$)/);
  if (!match) fail('INVALID_SHEET');
  const year = Number(dates(now)[0].slice(0,4));
  const candidates = [year-1,year,year+1].map(y => `${y}-${match[1].padStart(2,'0')}-${match[2].padStart(2,'0')}`)
    .filter(d => Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d);
  if (!candidates.length) fail('INVALID_SHEET');
  return candidates.sort((a,b)=>Math.abs(Date.parse(a)-now)-Math.abs(Date.parse(b)-now))[0];
}
function key(sheet, date) { return crypto.createHash('sha256').update(date+'\n'+sheet).digest('hex'); }
function verifyLookup(token, secret, now = Date.now()) {
  if (!secret || secret.length < 32 || typeof token !== 'string' || token.length > 1000) fail('UNAUTHORIZED');
  const parts = token.split('.');
  if (parts.length !== 2) fail('UNAUTHORIZED');
  const expected = crypto.createHmac('sha256',secret).update(parts[0]).digest('base64url');
  if (parts[1].length !== expected.length || !crypto.timingSafeEqual(Buffer.from(parts[1]),Buffer.from(expected))) fail('UNAUTHORIZED');
  let payload; try { payload=JSON.parse(Buffer.from(parts[0],'base64url').toString()); } catch { fail('UNAUTHORIZED'); }
  if (payload.aud !== 'timetable-snapshot-lookup' || !Number.isFinite(payload.exp) || payload.exp <= now || payload.exp > now+21600000) fail('UNAUTHORIZED');
  return { role:'LOOKUP', full:true, name:'' };
}
function identity(user, profile = {}, access = {}) {
  const role = String(user.role || '').toUpperCase();
  if (user.status !== 'ACTIVE' || !['ADMIN','STAFF','DESK','TEACHER','INSTRUCTOR'].includes(role) || access.apps?.liveTimetable === false) fail('FORBIDDEN');
  const full = role === 'ADMIN' || (role === 'STAFF' && (access.permissions?.canManageAccounts === true || access.permissions?.canManageSchedules === true));
  const name = normalize(user.name || profile.displayName || access.instructorName || '');
  if (!full && !name) fail('FORBIDDEN');
  return {role,full,name};
}
function validate(snapshot, now = Date.now()) {
  if (!snapshot || snapshot.schema !== 1) fail('INVALID_SNAPSHOT','schema');
  if (snapshot.date !== dateForSheet(snapshot.sheet,now)) fail('INVALID_SNAPSHOT','date');
  if (!Number.isFinite(snapshot.capturedAt)) fail('INVALID_SNAPSHOT','captured_at');
  if (snapshot.capturedAt > now+60000) fail('INVALID_SNAPSHOT','future');
  if (now-snapshot.capturedAt > MAX_AGE) fail('SNAPSHOT_EXPIRED','expired');
  const data=snapshot.data;
  if (!data || typeof data.version !== 'string' || !data.version || !Array.isArray(data.headers) || !data.headers.length || data.headers.length > 100 || !data.headers.every(s=>typeof s==='string' && s.length<200) || !data.grid || !snapshot.owners || !snapshot.rooms) fail('INVALID_SNAPSHOT','data_shape');
  for (let hour=8;hour<=23;hour++) {
    const row=data.grid[hour], owners=snapshot.owners[hour];
    if (!Array.isArray(row) || row.length!==data.headers.length || !Array.isArray(owners) || owners.length!==row.length) fail('INVALID_SNAPSHOT','row_shape');
    row.forEach((cell,i)=>{if (!Array.isArray(cell) || !cell.every(s=>typeof s==='string' && s.length<10000) || !Array.isArray(owners[i]) || !owners[i].every(s=>typeof s==='string')) fail('INVALID_SNAPSHOT','cell_owners');});
  }
  if (Buffer.byteLength(JSON.stringify(snapshot)) > 850000) fail('SNAPSHOT_TOO_LARGE','size');
  return snapshot;
}
// Recover physical room labels from signed source headers, including on older snapshots.
function publicRoomLabels(headers) {
  const guideRooms = [];
  const rooms = headers.map((value, index) => {
    const match = value.trim().match(/^(?:(본관|[1-9]관)\s*(?:-\s*)?)?(\d+)\s*강의실$/);
    guideRooms.push(!!match);
    return match ? (match[1] ? match[1] + ' ' : '') + match[2] + '강의실' : (index + 1) + '강의실';
  });
  return {rooms, guideRooms};
}
function project(snapshot, who, teacher = '', roomView = false, now = Date.now()) {
  validate(snapshot,now);
  if (roomView) {
    const rooms={...publicRoomLabels(snapshot.data.headers),rows:snapshot.rooms.rows.map(row=>({hour:row.hour,cells:row.cells.map(cell=>({occupied:!!cell.occupied,lessons:cell.lessons.map(lesson=>({teacher:lesson.teacher,subject:lesson.subject,own:!!who.name && normalize(lesson.teacher)===who.name}))}))}))};
    return {data:rooms,savedAt:snapshot.capturedAt,sheet:snapshot.sheet,date:snapshot.date};
  }
  const selected=who.full ? normalize(teacher) : who.name;
  const data={headers:who.full?snapshot.data.headers:publicRoomLabels(snapshot.data.headers).rooms,version:snapshot.data.version,grid:{}};
  for (let h=8;h<=23;h++) data.grid[h]=snapshot.data.grid[h].map((cell,i)=>{
    const owners=snapshot.owners[h][i];
    return !selected || (owners.length===1 && normalize(owners[0])===selected) ? cell : [];
  });
  return {data,savedAt:snapshot.capturedAt,sheet:snapshot.sheet,date:snapshot.date};
}
function verifyReceipt(receipt, secret, sheet, now=Date.now()) {
  if (!receipt || typeof receipt.body!=='string' || Buffer.byteLength(receipt.body)>900000 || typeof receipt.signature!=='string') fail('INVALID_RECEIPT');
  const expected=crypto.createHmac('sha256',secret).update(receipt.body).digest('base64url');
  if (receipt.signature.length!==expected.length || !crypto.timingSafeEqual(Buffer.from(receipt.signature),Buffer.from(expected))) fail('INVALID_RECEIPT');
  let payload;try{payload=JSON.parse(receipt.body);}catch{fail('INVALID_RECEIPT');}
  if (payload.aud!=='timetable-snapshot-capture' || payload.snapshot?.sheet!==sheet) fail('INVALID_RECEIPT');
  validate(payload.snapshot,now);
  if (now-payload.snapshot.capturedAt>7200000) fail('RECEIPT_EXPIRED');
  return payload.snapshot;
}
function changedCells(previous, next) {
  if (!previous) return null;
  let count=0;
  for(let h=8;h<=23;h++) for(let i=0;i<Math.max(previous.data.headers.length,next.data.headers.length);i++) {
    if (previous.data.headers[i]!==next.data.headers[i] || JSON.stringify(previous.data.grid[h]?.[i]||[])!==JSON.stringify(next.data.grid[h]?.[i]||[])) count++;
  }
  return count;
}
async function history(db,sheet,now=Date.now()) {
  const doc=await db.collection(COLLECTION).doc(key(sheet,dateForSheet(sheet,now))).get();
  const value=doc.data()||{};
  return {items:value.history||[],legacySavedAt:value.history?.length?null:value.capturedAt||null};
}
async function save(db, snapshot, now = Date.now(), actor = {name:'자동 저장',source:'scheduled'}) {
  validate(snapshot,now);
  const ref=db.collection(COLLECTION).doc(key(snapshot.sheet,snapshot.date));
  return db.runTransaction(async tx=>{
    const old=await tx.get(ref);
    if (old.exists && old.data().capturedAt >= snapshot.capturedAt) return false;
    let previous;try{previous=old.exists?JSON.parse(old.data().json):null;}catch{previous=null;}
    // Concurrent notice lookups for the same revision share one history entry.
    if(actor.reuseCurrent && previous?.sheet===snapshot.sheet && previous.date===snapshot.date &&
       previous.capturedAt===old.data().capturedAt && now-previous.capturedAt<=86400000 &&
       previous.data?.version===snapshot.data.version){
      try{validate(previous,now);return false;}catch{/* replace damaged cache */}
    }
    const entry={savedAt:now,capturedAt:snapshot.capturedAt,date:snapshot.date,changes:changedCells(previous,snapshot),actor:String(actor.name||'관리자').slice(0,100),source:actor.source||'scheduled'};
    // A bounded metadata history commits atomically with the last known good snapshot.
    const entries=[entry,...(old.data()?.history||[])].slice(0,50);
    // Store serialized grids: Firestore does not accept arrays nested directly in arrays.
    tx.set(ref,{sheet:snapshot.sheet,date:snapshot.date,capturedAt:snapshot.capturedAt,json:JSON.stringify(snapshot),history:entries});
    return true;
  });
}
async function read(db, sheet, who, teacher, roomView, now = Date.now()) {
  const date=dateForSheet(sheet,now);
  const doc=await db.collection(COLLECTION).doc(key(sheet,date)).get();
  if (!doc.exists) fail('SNAPSHOT_NOT_FOUND');
  let snap; try {snap=JSON.parse(doc.data().json);} catch {fail('INVALID_SNAPSHOT','json');}
  if (snap.sheet!==sheet || snap.date!==date) fail('INVALID_SNAPSHOT','document_key');
  return project(snap,who,teacher,roomView,now);
}
function sheetNames(names) {
  if (!Array.isArray(names) || names.length > 1500) return [];
  return [...new Set(names.filter(s=>typeof s==='string' && s.length<=100 && /^\d{1,2}\/\d{1,2}(?:\(|\s|[_-]?직보\s*$|$)/.test(s)))];
}
async function saveCatalog(db, names, capturedAt, now=Date.now()) {
  const sheets=sheetNames(names);
  if (!sheets.length || !Number.isFinite(capturedAt) || capturedAt>now+60000 || now-capturedAt>MAX_AGE) return;
  const ref=db.collection('liveTimetableSnapshotJobs').doc('catalog');
  await db.runTransaction(async tx=>{
    const old=await tx.get(ref);
    if (old.exists && old.data().capturedAt>=capturedAt) return;
    tx.set(ref,{sheets,capturedAt});
  });
}
async function catalog(db, now=Date.now()) {
  const [metadata,recent]=await Promise.all([
    db.collection('liveTimetableSnapshotJobs').doc('catalog').get(),
    db.collection(COLLECTION).where('capturedAt','>=',now-MAX_AGE).select('sheet','date','capturedAt').get()
  ]);
  const saved=recent.docs.map(d=>d.data()).filter(d=>d.capturedAt<=now+60000 && sheetNames([d.sheet]).length && d.date===dateForSheet(d.sheet,now));
  const meta=metadata.data()||{};
  const sheets=meta.capturedAt<=now+60000 && now-meta.capturedAt<=7*MAX_AGE ? sheetNames(meta.sheets) : [];
  return {sheets:sheetNames(sheets.concat(saved.map(d=>d.sheet))),savedSheets:saved.map(d=>({sheet:d.sheet,savedAt:d.capturedAt})),catalogSavedAt:meta.capturedAt||null};
}
module.exports={isSnapshotRestTime,verifyReceipt,changedCells,history,COLLECTION,dates,dateForSheet,key,verifyLookup,identity,validate,project,save,read,sheetNames,saveCatalog,catalog};
