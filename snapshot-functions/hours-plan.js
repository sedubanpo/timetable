'use strict';
const crypto=require('node:crypto');
const core=require('./core');
const {studentNameKey,directorySchoolKey,isBackupSheet}=require('./alimtalk-contract');
const {buildScheduleHoursRows}=require('./hours-grid');
const {
  readTimesheetRows,resolveStoredOrigins,referenceMonth,reimportTarget,importChanged,
  fingerprint,timeSpan,dailyLesson,isNonStudent
}=require('./hours-import.cjs');

const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail=code=>{throw Object.assign(Error(code),{code});};
const fold=school=>String(school||'').replace(/\s/g,'').replace(/고등학교(?=\d*$)/,'고')
  .replace(/중학교(?=\d*$)/,'중').replace(/초등학교(?=\d*$)/,'초');
const times=l=>l.start+'–'+l.end;
const label=l=>[times(l),l.className,l.status].join(' · ');
const overlaps=(a,b)=>a.start<b.end && b.start<a.end;
const absent=l=>['absence','cancel'].includes(l.kind);
function sameAssignment(a,b) {
  return a.teacher===b.teacher && a.className===b.className && a.start===b.start && a.end===b.end;
}
// Cancellations and a replacement in a different class can legitimately coexist.
function conflict(a,b) {
  return a.studentId===b.studentId && a.date===b.date && overlaps(a,b) &&
    ((!absent(a)&&!absent(b)) || (a.teacher===b.teacher && a.className===b.className));
}
function sourceRows(snapshot,teacher,now) {
  const {sheet,date}=snapshot;
  if(!snapshot.sourceSheets?.includes(sheet))fail('SOURCE_INCOMPLETE');
  if(isBackupSheet(sheet) && snapshot.sourceSheets.some(name=>{
    if(isBackupSheet(name))return false;
    try{return core.dateForSheet(name,now)===date;}catch{return false;}
  }))fail('ORIGINAL_HIDDEN');
  const source=core.project(snapshot,{full:true},teacher,false,now);
  const records=buildScheduleHoursRows(source.data,sheet,true).filter(r=>!isNonStudent(r['이름']));
  if(!records.length)fail('NO_LESSONS');
  if(records.length>2000)fail('TOO_MANY_ROWS');
  // The existing /daily-save overlap and session guards identify imports by source suffix.
  // This is an origin label only. Neither transport nor storage uses an Excel file.
  const origin='라이브 시간표_'+date+'.xlsx';
  const parsed=readTimesheetRows(records.length,(i,k)=>k==='수업일'?date:records[i][k],origin,Number(date.slice(0,4)),sheet,i=>records[i].review);
  const months=[...new Set([date.slice(0,7),...parsed.rows.map(referenceMonth).filter(Boolean)])];
  if(months.length>6)fail('SOURCE_INCOMPLETE');
  return {sheet,date,teacher,records,rows:parsed.rows,months};
}

function connection(row,students,choice,opaque) {
  const school=fold(row.school), name=studentNameKey(row.name);
  const matches=students.filter(s=>studentNameKey(s.name)===name && !s.isAlias);
  const active=matches.filter(s=>['ACTIVE','RETURNED'].includes(s.status));
  const same=matches.filter(s=>school && [fold(s.school),fold(directorySchoolKey(s.school,s.grade))].includes(school));
  if(same.length===1 && active.includes(same[0]))return {student:same[0]};
  // Only the server's own candidates may be picked. Do not expose account IDs or contacts.
  const options=active.map(s=>({
    key:opaque([row.candidate,s.id,s.name,s.school,s.grade]),
    label:[s.name,s.school,s.grade].filter(Boolean).join(' ')
  }));
  const distinct=options.filter(o=>options.filter(p=>p.label===o.label).length===1);
  const chosen=options.findIndex(o=>o.key===choice && distinct.includes(o));
  if(chosen!==-1)return {student:active[chosen]};
  const reason=!matches.length?'이름이 일치하는 학생이 없습니다.':
    !active.length?'재원 상태를 확인해 주세요.':
    same.length>1?'이름과 학교가 같은 학생이 여러 명입니다.':'학교와 학년을 확인해 주세요.';
  return {reason,options:distinct};
}
function validateLesson(row) {
  const l=row.lesson;
  if(row.errors.length)return row.errors.join(' · ');
  if(!l.teacher || !l.className || l.className.startsWith('수업-'))return '과목과 강사를 확인해 주세요.';
  if(l.sourceMinutes<=0 || timeSpan(l.start,l.end)!==l.sourceMinutes)return '시작·종료와 시수가 다릅니다.';
  if(l.status==='병결'||(l.status==='보강'&&l.kind==='regular')||
    l.warnings.some(w=>/보강 유형|비고 시간과|원본 시수 불일치/.test(w)))return '출결 유형과 원수업을 확인해 주세요.';
  return '';
}
function buildPlan(source,students,stored,choices,opaque) {
  const {date,rows}=source;
  const byName=new Map();
  for(const s of students) {
    const name=studentNameKey(s.name);
    if(!byName.has(name))byName.set(name,[]);
    byName.get(name).push(s);
  }
  const connections=new Map(), ids=Object.create(null);
  for(const row of rows) {
    if(connections.has(row.candidate))continue;
    const key=opaque([row.candidate]);
    const entry=connection(row,byName.get(studentNameKey(row.name))||[],choices[key],opaque);
    connections.set(row.candidate,{...entry,key});
    if(entry.student)ids[row.candidate]=entry.student.id;
  }
  const resolved=resolveStoredOrigins(rows,ids,stored,students);
  const review=[], ready=[], batch=[];
  let duplicate=0;
  for(const row of resolved) {
    const {student,key,reason,options}=connections.get(row.candidate);
    const problem=validateLesson(row);
    const item={name:row.name,school:row.school,lesson:label(row.lesson)};
    // Source row numbers include the workbook header. Use exact row links, never a name lookup.
    const indices=row.mergedSourceRows || [row.lesson.sourceRow];
    const notes=new Set(indices.flatMap(n=>source.records[n-2].sourceNotes || []));
    if(notes.size)item.sourceNotes=[...notes];
    if(problem || !student) {
      review.push({...item,reason:problem||reason,...(!problem&&options?.length?{key,options}:{})});
      continue;
    }
    if(student.firstAttendanceDate && student.firstAttendanceDate>date){
      review.push({...item,reason:'등록된 첫 수업일보다 이른 수업입니다.'});continue;
    }
    const l=row.lesson;
    // Stable across new tabs, retry, sheet version, notes, changed duration and teacher filters.
    const id='live-'+hash(['banpo',student.id,date,l.start,l.className,l.teacher]);
    const lesson={...l,id,studentId:student.id,fingerprint:fingerprint(l,student.id)};
    try{batch.push({item,lesson:dailyLesson(lesson)});}
    catch{review.push({...item,reason:'반명·강사·시간 또는 비고를 확인해 주세요.'});}
  }
  const day=stored.filter(l=>l.date===date);
  const incoming=batch.map(b=>b.lesson);
  for(const {item,lesson:l} of batch) {
    const other=incoming.find(b=>b!==l && conflict(l,b) && (!sameAssignment(l,b)||importChanged(l,b)));
    if(other) {
      review.push({...item,reason:'시간표 안에서 수업이 겹칩니다.',existing:label(other)});continue;
    }
    if(ready.some(r=>r.lesson.id===l.id)) { duplicate++;continue; }
    const prior=day.filter(b=>b.studentId===l.studentId);
    const target=reimportTarget(l,prior,incoming);
    const deleted=prior.find(b=>b.deletedAt && (b.id===l.id || conflict(l,b)));
    const collision=prior.find(b=>b!==target && (b.id===l.id || conflict(l,b)));
    if(target==='ambiguous'||deleted||collision||target) {
      if(target && target!=='ambiguous' && !deleted && !collision && !importChanged(target,l)){
        duplicate++;continue;
      }
      const old=deleted||collision||(target!=='ambiguous'&&target);
      review.push({...item,reason:deleted?'삭제 이력이 있어 복원하지 않았습니다.':
        '기존 수업과 시간 또는 내용이 다릅니다.',...(old?{existing:label(old)}:{})});
      continue;
    }
    ready.push({item,lesson:l});
  }
  return {ready,review,duplicate,total:resolved.length};
}
module.exports={sourceRows,buildPlan,hash,fail};
