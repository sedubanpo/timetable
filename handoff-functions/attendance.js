'use strict';

const crypto = require('node:crypto');

const ACTIONS = new Set(['attendanceDay', 'attendanceSave', 'attendanceCandidates']);
const STATUSES = new Set(['', '출석', '지각', '당일취소', '결석예고', '시간 변경', '당취보충', '결석보강', '무료보충']);
const RELATED_STATUS = new Map([['당취보충', '당일취소'], ['결석보강', '결석예고']]);
const INDEX_FOR = new Map([['당일취소', 'cancellations'], ['결석예고', 'absences']]);
const GAS_URL = 'https://script.google.com/macros/s/AKfycbyI3P-cTCEMrk0mqe3QTorgXQZGoaITzqs-oqCQQ3eIbsZofe8B3wj6WTruKaCfpmUIQA/exec';
const idPattern = /^[a-f0-9]{64}$/;
const pageSize = 25;

function fail(code) {
  throw Object.assign(new Error(code), {code});
}
function digest(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function lessonId(value) {
  if (typeof value !== 'string' || !idPattern.test(value)) fail('INVALID_DATA');
  return value;
}

// Send the ID token only in the POST body to the known Apps Script. ContentService
// normally returns a 302 to its single-use, read-only googleusercontent URL.
async function fetchRoster(token, day, fetchImpl = fetch) {
  const signal = AbortSignal.timeout(23000);
  const first = await fetchImpl(GAS_URL, {
    method: 'POST', redirect: 'manual', signal,
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({action:'attendance_roster', date:day, idToken:token})
  });
  let result = first;
  if ([302, 303].includes(first.status)) {
    const location = new URL(first.headers.get('location'), GAS_URL);
    if (location.origin !== 'https://script.googleusercontent.com') fail('UNAVAILABLE');
    result = await fetchImpl(location, {method:'GET', redirect:'error', signal});
  }
  if (!result.ok) fail('UNAVAILABLE');
  const payload = await result.json();
  if (!payload || payload.ok !== true) {
    if (payload?.error === 'FORBIDDEN' || payload?.error === 'UNAUTHORIZED') fail(payload.error);
    fail('UNAVAILABLE');
  }
  return payload;
}

function studentKey(row) {
  const canonical = s => s.normalize('NFC').replace(/\s+/g, '');
  return digest([canonical(row.name), canonical(row.schoolGrade)]);
}
async function currentDay(who, day, loadRoster) {
  if (typeof loadRoster !== 'function') fail('UNAVAILABLE');
  const source = await loadRoster(day);
  if (!source || source.ok !== true || source.date !== day || source.uid !== who.uid ||
      !Array.isArray(source.lessons) || source.lessons.length > 1500) fail('UNAVAILABLE');
  const ids = new Set();
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/;
  const rows = source.lessons.map(r => {
    if (!r || typeof r.id !== 'string' || !idPattern.test(r.id) || ids.has(r.id) ||
        typeof r.student !== 'string' || !r.student.trim() || typeof r.schoolGrade !== 'string' ||
        typeof r.start !== 'string' || typeof r.end !== 'string' ||
        !clock.test(r.start) || !clock.test(r.end) || r.end <= r.start) fail('UNAVAILABLE');
    ids.add(r.id);
    return {id:r.id, name:r.student, schoolGrade:r.schoolGrade, start:r.start, end:r.end,
      type:r.type || '', subject:r.subject || '', room:r.room || '', sourceStatus:r.sourceStatus || ''};
  });
  const time = typeof source.capturedAt === 'number' ? source.capturedAt : Date.parse(source.capturedAt);
  return {date:day, teacher:source.teacher || who.name, sheetAvailable:source.sheetAvailable !== false,
    sourceVersion:source.sourceVersion || '', capturedAt:Number.isFinite(time) ? time : null, rows};
}
function eligibleIndex(owner, student, status) {
  return owner.collection('students').doc(student).collection(INDEX_FOR.get(status));
}
function candidateRef(owner, student, status, date, id) {
  return eligibleIndex(owner, student, status).doc(date + '_' + id);
}
function publicLink(target) {
  return {date:target.date, id:target.id, status:target.status,
    subject:target.subject, start:target.start, end:target.end};
}
function publicRecord(doc, target) {
  const link = doc.link && target && target.generation === doc.link.generation ? publicLink(target) : null;
  return {status:doc.status, note:doc.note, link, revision:doc.revision, updatedAt:doc.updatedAt};
}
function linkedRef(owner, doc) {
  const link = doc.link;
  return link && candidateRef(owner, doc.studentKey, link.status, link.date, link.id);
}
async function readMany(db, refs) {
  if (!refs.length) return [];
  return db.getAll ? db.getAll(...refs) : Promise.all(refs.map(ref => ref.get()));
}
async function attachRecords(db, owner, records, roster) {
  const snapshots = await records.get();
  const saved = new Map(snapshots.docs.map(doc => [doc.id, doc.data()]));
  const linked = new Map();
  for (const doc of saved.values()) {
    if (doc.link) {
      const ref = linkedRef(owner, doc);
      linked.set(ref.path, ref);
    }
  }
  const refs = [...linked.values()];
  const targets = await readMany(db, refs);
  refs.forEach((ref, i) => linked.set(ref.path, targets[i].data()));
  function recordFor(doc) {
    return doc ? publicRecord(doc, doc.link && linked.get(linkedRef(owner, doc).path)) : null;
  }
  const currentIds = new Set(roster.rows.map(row => row.id));
  const detachedRows = [];
  for (const [id, doc] of saved) {
    if (!currentIds.has(id) && doc.lesson && (doc.status || doc.note)) {
      detachedRows.push({...doc.lesson, record:recordFor(doc)});
    }
  }
  detachedRows.sort((a, b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name, 'ko'));
  return {...roster, rows:roster.rows.map(row => ({...row, record:recordFor(saved.get(row.id))})), detachedRows};
}
function changeInput(b, validateDate, validateOperation) {
  const operationId = validateOperation(b.operationId);
  if (!Number.isSafeInteger(b.revision) || b.revision < 0 || !STATUSES.has(b.status) ||
      typeof b.note !== 'string' || b.note.length > 500) fail('INVALID_DATA');
  let link = null;
  if (b.link != null) {
    if (!RELATED_STATUS.has(b.status)) fail('INVALID_DATA');
    link = {date:validateDate(b.link.date), id:lessonId(b.link.id)};
    if (link.date === b.date && link.id === b.id) fail('LINK_CHANGED');
  }
  return {operationId, status:b.status, note:b.note.trim(), link};
}
async function listCandidates(owner, row, b) {
  const status = RELATED_STATUS.get(b.status);
  if (!status) fail('INVALID_DATA');
  let query = eligibleIndex(owner, studentKey(row), status).orderBy('sortKey', 'desc');
  if (b.cursor != null) {
    if (typeof b.cursor !== 'string' || !/^20\d{2}-\d{2}-\d{2}_[a-f0-9]{64}$/.test(b.cursor)) fail('INVALID_DATA');
    query = query.startAfter(b.cursor);
  }
  const snap = await query.limit(pageSize + 1).get();
  const page = snap.docs.slice(0, pageSize);
  const items = page.map(doc => doc.data()).filter(doc => doc.date !== b.date || doc.id !== row.id)
    .map(doc => ({...publicLink(doc), name:doc.name, schoolGrade:doc.schoolGrade}));
  return {items, cursor:snap.docs.length > pageSize ? page.at(-1).id : null};
}

async function replay(receipt, fingerprint, docRef, owner, read = ref => ref.get()) {
  if (receipt.fingerprint !== fingerprint) fail('INVALID_OPERATION');
  const doc = (await read(docRef)).data();
  if (!doc) fail('UNAVAILABLE');
  const target = doc.link && (await read(linkedRef(owner, doc))).data();
  return {record:publicRecord(doc, target)};
}

async function saveRecord(db, owner, docRef, receiptRef, fingerprint, b, row, change) {
  const student = studentKey(row);
  return db.runTransaction(async tx => {
    const receipt = (await tx.get(receiptRef)).data();
    if (receipt) return replay(receipt, fingerprint, docRef, owner, ref => tx.get(ref));
    const previous = (await tx.get(docRef)).data();
    if ((previous?.revision || 0) !== b.revision) fail('CONFLICT');
    const status = change.status;
    const target = change.link && (await tx.get(candidateRef(owner, student, RELATED_STATUS.get(status),
      change.link.date, change.link.id))).data();
    if (change.link && !target) fail('LINK_CHANGED');
    const revision = b.revision + 1;
    const updatedAt = Date.now();
    const generation = INDEX_FOR.has(status)
      ? (previous?.status === status && previous.studentKey === student ? previous.generation : revision) : null;
    const doc = {lesson:row, status, note:change.note, revision, updatedAt, studentKey:student,
      link:target ? {...change.link, status:target.status, generation:target.generation} : null, generation};
    if (previous && INDEX_FOR.has(previous.status) && (previous.status !== status || previous.studentKey !== student)) {
      tx.delete(candidateRef(owner, previous.studentKey, previous.status, b.date, row.id));
    }
    if (INDEX_FOR.has(status)) {
      tx.set(candidateRef(owner, student, status, b.date, row.id),
        {sortKey:b.date + '_' + row.id, date:b.date, id:row.id, name:row.name, schoolGrade:row.schoolGrade, subject:row.subject,
          start:row.start, end:row.end, status, generation});
    }
    tx.set(docRef, doc);
    tx.create(receiptRef, {fingerprint, revision, updatedAt});
    return {record:publicRecord(doc, target)};
  });
}

async function handle(db, who, b, {loadRoster, validateDate, validateOperation}) {
  if (b.uid != null && b.uid !== who.uid) fail('FORBIDDEN');
  const day = validateDate(b.date);
  const owner = db.collection('liveTimetableAttendanceTeachers').doc(who.uid);
  const records = owner.collection('days').doc(day).collection('lessons');
  if (b.action === 'attendanceDay') {
    return attachRecords(db, owner, records, await currentDay(who, day, loadRoster));
  }
  const id = lessonId(b.id);
  const docRef = records.doc(id);
  let change, receiptRef, fingerprint;
  if (b.action === 'attendanceSave') {
    change = changeInput(b, validateDate, validateOperation);
    fingerprint = digest([b.revision, change.status, change.note, change.link]);
    receiptRef = docRef.collection('operations').doc(change.operationId);
    // A response-lost retry still succeeds if the source sheet was edited after the commit.
    const receipt = (await receiptRef.get()).data();
    if (receipt) return replay(receipt, fingerprint, docRef, owner);
  }
  const roster = await currentDay(who, day, loadRoster);
  const row = roster.rows.find(item => item.id === id);
  if (!row) fail('NOT_ON_ROSTER');
  if (b.action === 'attendanceCandidates') return listCandidates(owner, row, b);
  return saveRecord(db, owner, docRef, receiptRef, fingerprint, b, row, change);
}

module.exports = {ACTIONS, handle, fetchRoster};
