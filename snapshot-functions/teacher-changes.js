'use strict';
// Read only. No recipient, message text, staff notes or other teachers' lessons leave this module.
const {createHash} = require('node:crypto');
const core = require('./core');
const rules = require('./alimtalk-contract');
const {parseSnapshot} = require('./alimtalk-grid');
const {readObservations,historyFor}=require('./teacher-history');
const {createSourceReader,selectSourceSheet} = require('./alimtalk-source');
const kinds = ['daily-lessons', 'student-daily-lessons'];
const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const fail = code => { throw Object.assign(Error(code), {code}); };
const key = s => String(s || '').trim().replace(/\s+/g,'').replace(/선생님$/,'').replace(/T$/,'').replace(/[·ㆍ•]/g,'').toLowerCase();
const clock = n => String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
const order = (a,b) => a.time.localeCompare(b.time) || a.subject.localeCompare(b.subject,'ko') || a.room.localeCompare(b.room,'ko');
function scope(who, teacher) {
  if (!who.uid || who.role === 'LOOKUP') fail('FORBIDDEN');
  if (who.full && ['ADMIN','STAFF'].includes(who.role)) {
    if (typeof teacher !== 'string' || !/^[가-힣A-Za-z ]{1,40}$/.test(teacher) || !key(teacher)) fail('FORBIDDEN');
    return key(teacher);
  }
  if (!['TEACHER','INSTRUCTOR'].includes(who.role) || !who.name || (teacher && key(teacher)!==who.name)) fail('FORBIDDEN');
  return who.name;
}
// Reconstruct only the fields actually present in formatLesson. Fail closed on unknown formats.
function sentLessons(text, owner) {
  if (typeof text!=='string' || text.length>12000) return null;
  const lessons = [];
  for (const block of text.trim().split(/\n\s*\n/)) {
    const [head,staff,place,arrival,...rest] = block.split(/\r?\n/);
    // Teacherless periods use two lines. A staffed clinic still has a tutor and a place.
    if (staff && place===undefined && /^(?:[①-⑳]|\d+\.) (?:자기주도학습\(자습\)|클리닉|식사) (?:\d\d:\d\d–\d\d:\d\d|10:00 또는 11:00 시작 · \d\d:\d\d 종료)$/.test(head) &&
        /^(?:본관|[123]관)(?:\([^()]+\))? (?:\d+강의실|스터디카페)$/.test(staff)) continue;
    const tutor = staff?.match(/^([가-힣A-Za-z]+)T · (.+?)(?: \d+(?:시간|분)(?: \d+분)?)?$/);
    if (!tutor) return null;
    if (key(tutor[1]) !== owner) continue;
    const line = head.match(/^(?:[①-⑳]|\d+\.) (.+?) (\d\d:\d\d–\d\d:\d\d|10:00 또는 11:00 시작 · \d\d:\d\d 종료)(?:\(자정\))?$/);
    const location = place?.match(/^(본관|[123]관)(?:\([^()]+\))?(?: (\d+강의실|스터디카페))?$/);
    if (!line || !location || rest.length || (arrival && !/^\d\d:\d\d 도착 가능$/.test(arrival))) return null;
    const label = line[1].match(/^(.+?)(?: ((?:정규|보충|보강|결석보강|당취보충|오늘만|첫수업|신규생)(?: · 오늘만)?))?$/);
    // Lesson names may be custom (IB, AP, etc.). Reject prose, identifiers
    // and unsupported formats instead of copying them into the teacher view.
    if (!label || !/^[\p{L}][\p{L}\p{N}·&()+./ -]{0,29}$/u.test(label[1]) ||
        !/^(?:개별정규|개별|정규|[1-9]\d?:1|특강|보강|보충|직보|상담|컨설팅|[\p{L}\d: ()-]{0,12}(?:줌|zoom|비대면|온라인)[\p{L}\d: ()-]{0,12})$/iu.test(tutor[2])) return null;
    lessons.push({subject:label[1], status:label[2]||'', time:line[2], type:tutor[2],
      room:location.slice(1).filter(Boolean).join(' '), arrival:arrival||''});
  }
  return lessons.sort(order);
}
// Require an explicit statement in a date-applicable clause. A possible arrival
// or a question in a memo is not evidence that a student has arrived.
function attendance(note,date) {
  const marks = new Set();
  for(const part of rules.timeNoteForDate(note,date).split(/[,，;\n]/)) {
    const clause=part.trim().replace(/[.!]$/,'').replace(/^(?:(?:오전|오후)\s*)?(?:[01]?\d|2[0-3]):[0-5]\d\s*/,'');
    if (/^(?:등원|도착)\s*완료$/.test(clause)) marks.add('등원 완료');
    if (/^미등원(?:\s*확인)?$/.test(clause)) marks.add('미등원');
  }
  return marks.size>1?'확인 필요':[...marks][0]||'';
}
function currentLessons(entries, date, before) {
  const active = entries.map(e=>{
    const r={...e.lesson,studentId:'own'};
    if(r.saturdayChoiceNote && before.some(l=>l.subject===r.subject && l.time.startsWith('10:00 또는 11:00'))) {
      r.reviewReasons=r.reviewReasons.filter(reason=>reason!=='시간 메모 확인 필요');
    }
    return r;
  });
  const normalized = rules.normalize(active,'own',date);
  let missing = normalized.reasons.some(reason=>reason!=='발송할 유효 수업 없음');
  const byId = new Map(active.map(r=>[r.sourceId,r]));
  const lessons = normalized.lessons.map(l=>{
    const rows = l.sourceIds.map(id=>byId.get(id));
    const marks=new Set(rows.map(r=>r.attendance).filter(Boolean));
    if(marks.size>1 || marks.has('확인 필요')) missing=true;
    const choice = [600,660].includes(l.start) && l.end>660 &&
      before.some(p=>p.subject===l.subject && p.time.startsWith('10:00 또는 11:00'));
    const status = rows.some(r=>r.status==='지각') ? '지각' : l.status==='병결' ? '병결' : rules.lessonStatusLabel(l.status,l.todayOnly);
    return {subject:l.subject, status,
      time:(choice?'10:00 또는 11:00 시작 · ':'')+(choice?'':clock(l.start)+'–')+clock(l.end)+(choice?' 종료':''),
      type:l.type, room:rules.isRemoteType(l.type) && /^\d+강의실$/.test(l.room) ? l.building : l.building+' '+l.room,
      arrival:Number.isFinite(l.possibleArrival)?clock(l.possibleArrival)+' 도착 가능':'',
      ...(marks.size===1?{attendance:[...marks][0]}:{})};
  });
  // A partial absence remains visible even when the remaining class is still scheduled.
  for (const r of active.filter(r=>rules.exclusion(r)).sort((a,b)=>a.start.localeCompare(b.start))) {
    // Absences outside a previously announced interval were omitted by the template.
    if (!before.some(l=>{
      const times=l.time.match(/\d\d:\d\d/g);
      return l.subject===r.subject && r.start<times.at(-1) && r.end>times[0];
    })) continue;
    if(r.attendance==='등원 완료' || r.attendance==='확인 필요') missing=true;
    const last = lessons.at(-1);
    if (last && last.subject===r.subject && last.status===r.status && last.room===r.building+' '+r.room && last.type===r.type &&
        last.time.endsWith('–'+r.start)) last.time=last.time.split('–')[0]+'–'+r.end;
    else lessons.push({subject:r.subject,status:r.status,time:r.start+'–'+r.end,type:r.type,room:r.building+' '+r.room,arrival:''});
    if(r.attendance) lessons.at(-1).attendance=r.attendance;
  }
  return {lessons:lessons.sort(order), missing};
}
function changeTitle(before, after) {
  if (!after.length) return '배정 제외';
  if (!before.length) return '수업 추가';
  if (before.length !== after.length) {
    if (after.some(l=>rules.exclusion(l))) return '출결 · 시간 변경';
    return before.length < after.length ? '수업 추가' : '수업 축소';
  }
  const fields = [['attendance','등원 기록'],['status','출결'],['time','시간'],['arrival','등원 예정'],['room','강의실'],['subject','과목'],['type','수업 방식']];
  const changed=fields.filter(([field])=>before.map(x=>x[field]).join('|')!==after.map(x=>x[field]).join('|')).map(x=>x[1]);
  if (changed.length===1 && changed[0]==='등원 기록') return '등원 기록';
  return changed.length>2?'수업 변경':changed.join(' · ')+' 변경';
}
function validReceipt(r,date) {
  return r.state==='DELIVERED' && r.academyId==='banpo' && r.date===date && kinds.includes(r.kind||'daily-lessons') &&
    !!r.studentId && r.studentId!=='__alimtalk_admin_test__' && Number.isSafeInteger(Number(r.createdAt)) && Number(r.createdAt)>0 &&
    (!r.variables?.['#{수업일}'] || r.variables['#{수업일}']===date);
}
function compare(records, source, owner) {
  const latest = new Map(), names = new Map(), grid = new Map(), schools = new Map(), disputed = new Set();
  for (const r of records) {
    if (!validReceipt(r,source.date)) continue;
    const old = latest.get(r.studentId);
    if (!old || Number(r.createdAt)>Number(old.createdAt)) latest.set(r.studentId,r);
  }
  for (const r of latest.values()) {
    const name = rules.studentNameKey(r.variables?.['#{학생명}']);
    if (!name) continue;
    names.set(name,names.has(name)?null:r);
  }
  for (const e of source.entries) {
    const name=e.sourceName;
    if (!schools.has(name)) schools.set(name,new Set());
    if (e.sourceSchool) schools.get(name).add(e.sourceSchool);
    if (key(e.lesson.teacher)!==owner) continue;
    // The signed grid and parsed lesson must agree on a single instructor.
    if (e.lesson.owners?.length!==1 || key(e.lesson.owners[0])!==owner) {
      disputed.add(name);
      continue;
    }
    if (!grid.has(name)) grid.set(name,[]);
    grid.get(name).push(e);
  }
  const changes = [];
  for (const [name, record] of names) {
    if (!/^[가-힣a-zA-Z]{1,30}$/.test(name)) continue;
    const entries=grid.get(name)||[];
    const before=record && sentLessons(record.variables['#{수업목록}'],owner);
    if (!before?.length && !entries.length) continue;
    if (!before?.length && entries.every(e=>rules.exclusion(e.lesson))) continue;
    const ambiguous=!before || schools.get(name)?.size>1 || disputed.has(name);
    const {lessons:after,missing}=ambiguous?{lessons:[],missing:true}:currentLessons(entries,source.date,before);
    const uncertain=missing || (source.issues.length && !after.length);
    // Excluded rows were never included in the original notice.
    if (!uncertain && !before.length && !after.length) continue;
    if (!uncertain && JSON.stringify(before)===JSON.stringify(after)) continue;
    const item={name,title:uncertain?'원본 확인 필요':changeTitle(before,after),before:ambiguous?[]:before,after:uncertain?[]:after,review:!!uncertain};
    changes.push({...item, sentAt:record?Number(record.createdAt):null,
      id:digest([source.date,owner,record?.createdAt,item])});
  }
  return changes.sort((a,b)=>a.name.localeCompare(b.name,'ko'));
}
async function receipts(db,date) {
  const result=await db.collection('timetableAlimtalkDeliveries').where('date','==',date)
    .select('studentId','academyId','kind','state','date','createdAt','variables','scheduleObservedAt').limit(3001).get();
  if (result.size>3000) fail('HISTORY_LIMIT');
  return result.docs.map(doc=>({...doc.data(),ref:doc.ref})).filter(r=>validReceipt(r,date));
}
// Only share a short-lived input read. Project after authentication on every request.
const pending=new Map();
async function readDay({db,sheet,date,url,secret,version,fresh=false}) {
  const cacheKey=JSON.stringify([sheet,date]);
  const now=Date.now();
  for (const [k,v] of pending) if (v.until<=now) pending.delete(k);
  const cached=pending.get(cacheKey);
  if (!fresh && cached && (!cached.version || cached.version===version)) return cached.promise;
  const entry={until:now+45000};
  entry.promise=(async()=>{
    const records=await receipts(db,date);
    if (!records.length) return {records};
    const read=createSourceReader({sourceUrl:url,secret,deadline:30000,request:async(endpoint,options)=>{
      const response=await fetch(endpoint,{...options,method:'POST',headers:{'Content-Type':'application/json'}});
      if (!response.ok) fail('SOURCE_UNAVAILABLE');
      return response.json();
    }});
    const snapshot=await read({sheet,date});
    if (selectSourceSheet(snapshot.sourceSheets,date,Date.now())!==sheet) fail('INVALID_SHEET');
    entry.version=snapshot.data.version;
    let ledger;
    return {records,source:parseSnapshot(snapshot,Date.now(),{},attendance),
      observations:()=>ledger ||= readObservations(records)};
  })();
  if (pending.size<8 || cached) pending.set(cacheKey,entry);
  try { return await entry.promise; }
  catch(error) { if(pending.get(cacheKey)===entry) pending.delete(cacheKey); throw error; }
}
async function handle(db,who,input,url,secret,reader=readDay) {
  const owner=scope(who,input.teacher),sheet=input.sheet,date=core.dateForSheet(sheet);
  if (typeof input.version!=='string' || !input.version || input.version.length>160) fail('INVALID_ACTION');
  if (selectSourceSheet([sheet],date,Date.now())!==sheet) fail('INVALID_SHEET');
  const {records,source,observations}=await reader({db,sheet,date,url,secret,version:input.version});
  if (source && source.revision!==input.version) return {date,stale:true,changes:[]};
  const changes=source?compare(records,source,owner):[];
  const response={date,changes,revision:digest([who.uid,owner,date,changes.map(c=>c.id)])};
  if (input.includeHistory===true && source) {
    const eligible=records.filter(r=>validReceipt(r,date));
    response.checkedAt=source.capturedAt;
    // History must not prevent a teacher from seeing a current cancellation.
    try {
      const ledger=await (observations?observations():readObservations(eligible));
      Object.assign(response,historyFor(eligible,source,owner,changes,ledger,sentLessons,changeTitle));
      const recent=new Map(response.history.map(g=>[g.name,g.events.at(-1)]));
      if(changes.length)response.revision=digest([response.revision,changes.map(c=>recent.get(c.name)?.at||0)]);
    } catch {response.historyPartial=true;response.history=[];}
  }
  return response;
}
module.exports={handle,compare,sentLessons,receipts,attendance,readDay,scope,key};
