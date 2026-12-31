'use strict';
const crypto=require('node:crypto');
const core=require('./core');
const {studentNameKey,directorySchoolKey,isBackupSheet}=require('./alimtalk-contract');
const {buildScheduleHoursRows}=require('./hours-grid');
const {selectSourceSheet}=require('./alimtalk-source');
const {reconciliation,planActions,sameCourse}=require('./hours-reconcile');
const {
  readTimesheetRows,resolveStoredOrigins,referenceMonth,reimportTarget,importChanged,
  fingerprint,timeSpan,dailyLesson,isNonStudent,attendanceLabels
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
function sourceRows(snapshot,teacher,now,compare=false) {
  const {sheet,date}=snapshot;
  if(!snapshot.sourceSheets?.includes(sheet))fail('SOURCE_INCOMPLETE');
  if(isBackupSheet(sheet))fail('ORIGINAL_HIDDEN');
  // A stale preview may point to a renamed sheet, or to one of two live candidates.
  let selected;
  try {selected=selectSourceSheet(snapshot.sourceSheets,date,now);}
  catch (e) {if(e.code==='SOURCE_SHEET_UNCONFIRMED')fail('PLAN_CHANGED');throw e;}
  if(selected!==sheet)fail('PLAN_CHANGED');
  const source=core.project(snapshot,{full:true},teacher,false,now);
  const records=buildScheduleHoursRows(source.data,sheet,true,date).filter(r=>!isNonStudent(r['이름']));
  if(!records.length && (!compare || teacher))fail('NO_LESSONS');
  if(!records.length)return {sheet,date,teacher,records,rows:[],dayRows:[],months:[date.slice(0,7)]};
  if(records.length>2000)fail('TOO_MANY_ROWS');
  // The existing /daily-save overlap and session guards identify imports by source suffix.
  // This is an origin label only. Neither transport nor storage uses an Excel file.
  const origin='라이브 시간표_'+date+'.xlsx';
  // Keep marked segments separate during import. Only this marker can be resolved
  // by the operator. All actual parser errors must still block the lesson.
  const marker='TIMETABLE_CONFIRMATION';
  const parsed=readTimesheetRows(records.length,(i,k)=>k==='수업일'?date:records[i][k],origin,Number(date.slice(0,4)),sheet,
    i=>records[i].review || (records[i].marked ? marker : ''));
  for(const row of parsed.rows) {
    if(row.errors[0]===marker)row.errors.shift();
  }
  const months=[...new Set([date.slice(0,7),...parsed.rows.map(referenceMonth).filter(Boolean)])];
  if(months.length>6)fail('SOURCE_INCOMPLETE');
  const dayRows=compare && teacher?sourceRows(snapshot,'',now).rows:parsed.rows;
  return {sheet,date,teacher,records,rows:parsed.rows,months,dayRows};
}

function connection(row,students,choice,opaque) {
  const school=fold(row.school), name=studentNameKey(row.name);
  const matches=students.filter(s=>studentNameKey(s.name)===name && !s.isAlias);
  const active=matches.filter(s=>['ACTIVE','RETURNED'].includes(s.status));
  const international=school.match(/^(.+)G([1-9]|1[0-2])$/);
  const same=matches.filter(s=>{
    if(!international)return school && [fold(s.school),fold(directorySchoolKey(s.school,s.grade))].includes(school);
    const grade=String(s.grade||'').trim().match(/^G?\s*([1-9]|1[0-2])(?:학년)?$/i);
    return fold(s.school)===international[1] && grade?.[1]===international[2];
  });
  if(same.length===1 && active.includes(same[0]))return {student:same[0]};
  // Only the server's own candidates may be picked. Do not expose account IDs or contacts.
  const options=active.map(s=>({
    key:opaque([row.candidate,s.id,s.name,s.school,s.grade]),
    label:[s.name,s.school,s.grade].filter(Boolean).join(' ')
  }));
  const distinct=options.filter(o=>options.filter(p=>p.label===o.label).length===1);
  const chosen=options.findIndex(o=>o.key===choice && distinct.includes(o));
  if(chosen!==-1)return {student:active[chosen],linked:options[chosen].label};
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
function buildPlan(source,students,stored,choices,opaque,expires,compare=false,reviewHours=false) {
  const {date,rows}=source;
  const byName=new Map();
  for(const s of students) {
    const name=studentNameKey(s.name);
    if(!byName.has(name))byName.set(name,[]);
    byName.get(name).push(s);
  }
  const connections=new Map(), ids=Object.create(null);
  for(const row of (compare && source.teacher?rows.concat(source.dayRows):rows)) {
    if(connections.has(row.candidate))continue;
    const key=opaque([row.candidate]);
    const entry=connection(row,byName.get(studentNameKey(row.name))||[],choices[key],opaque);
    connections.set(row.candidate,{...entry,key});
    if(entry.student)ids[row.candidate]=entry.student.id;
  }
  const resolved=resolveStoredOrigins(rows,ids,stored,students);
  const review=[], ready=[], selectable=[], batch=[];
  let duplicate=0;
  for(const row of resolved) {
    const {student,key,reason,options,linked}=connections.get(row.candidate);
    // Attendance ambiguities are correctable. Invalid times, headers,
    // competing lessons and unresolved identities remain blocking.
    const mustChoose=reviewHours && (row.errors.includes('출결과 수업 유형을 확인해 주세요.') ||
      row.lesson.status==='병결' || (row.lesson.status==='보강' && row.lesson.kind==='regular') ||
      row.lesson.warnings.some(w=>/보강 유형/.test(w)));
    const problem=validateLesson(mustChoose?{...row,errors:row.errors.filter(e=>e!=='출결과 수업 유형을 확인해 주세요.'),
      lesson:{...row.lesson,status:'출석',warnings:row.lesson.warnings.filter(w=>!/보강 유형/.test(w))}}:row);
    const item={name:row.name,school:row.school,lesson:label(row.lesson)};
    // Source row numbers include the workbook header. Use exact row links, never a name lookup.
    const indices=row.mergedSourceRows || [row.lesson.sourceRow];
    const marked=indices.some(n=>source.records[n-2].marked);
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
    const confirmation=[mustChoose && '출결 유형을 선택해 주세요.',marked && '시간표에 확인 표시가 있습니다.',linked && '직접 연결한 학생 · '+linked].filter(Boolean).join(' ');
    try{batch.push({item,lesson:dailyLesson(lesson),confirmation,mustChoose});}
    catch{review.push({...item,reason:'반명·강사·시간 또는 비고를 확인해 주세요.'});}
  }
  const day=stored.filter(l=>l.date===date);
  const incoming=batch.map(b=>b.lesson);
  // If the same lesson occurs twice, its unmarked copy cannot bypass confirmation.
  const seen=new Set();
  const reconciler=compare?reconciliation({source,day,students,ids,batch,opaque,conflict,review}):null;
  batch.sort((a,b)=>Number(!!b.confirmation)-Number(!!a.confirmation));
  for(const {item,lesson:l,confirmation,mustChoose} of batch) {
    const other=incoming.find(b=>b!==l && conflict(l,b) && (!sameAssignment(l,b)||importChanged(l,b)));
    if(other) {
      review.push({...item,reason:'시간표 안에서 수업이 겹칩니다.',existing:label(other)});continue;
    }
    if(seen.has(l.id)) { duplicate++;continue; }
    if(reconciler){
      seen.add(l.id);
      const match=reconciler.match({item,lesson:l,confirmation,mustChoose});
      if(match==='same')duplicate++;
      if(match!=='new')continue;
    } else {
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
      // Older clients cannot explicitly distinguish an extra slot from a moved lesson.
      if(prior.some(b=>!b.deletedAt && sameCourse(l,b)) && incoming.filter(b=>sameCourse(l,b)).length===1){
        review.push({...item,reason:'기존 수업이 있습니다. 최신 시간표에서 변경 여부를 선택해 주세요.'});continue;
      }
      seen.add(l.id);
    }
    if(confirmation) {
      const includeKey=opaque(['include',expires,l,item,confirmation]);
      review.push({...item,reason:confirmation,includeKey});
      selectable.push({item,lesson:l,includeKey,mustChoose});
    } else ready.push({item,lesson:l});
  }
  const changes=reconciler?.finish();
  if(changes && !resolved.length && !changes.length)fail('NO_LESSONS');
  if(changes?.length>2000)fail('TOO_MANY_ROWS');
  return {ready,review,selectable,duplicate,total:resolved.length,...(changes?{changes}:{})};
}

// Display the same per-student duration and status as the intranet daily workspace.
// Do not serialize internal IDs, notes or billing fields for the drill-down.
function previewLessons(plan) {
  const edits=(plan.changes||[]).filter(r=>r.display.kind==='changed' || r.display.approval).map(r=>({...r,lesson:r.display.kind==='same'?r.old:r.lesson,changeKey:r.display.key}));
  return plan.ready.concat(plan.selectable,edits).map(({item,lesson,includeKey,readyKey,changeKey})=>({
    teacher:lesson.teacher,name:item.name,start:lesson.start,end:lesson.end,
    status:attendanceLabels[lesson.kind] || lesson.status,
    minutes:absent(lesson)?0:lesson.sourceMinutes,
    ...(readyKey?{readyKey}:{}),
    ...(changeKey?{changeKey}:{}),
    ...(includeKey?{includeKey}:{})
  }));
}

// Only server-validated rows can be selected. Older previews have no readyKeys.
function applySelections(plan,include,readyKeys,choices,portalKeys=[]) {
  const requested=new Set(portalKeys);
  const portalOnly=(plan.changes||[]).filter(({display:d})=>d.portalPending && requested.has(d.key) &&
    (choices?.[d.key]??'keep')==='keep').map(r=>({lesson:r.old,item:r.item,action:'sync',changeKey:r.display.key}));
  if(portalOnly.length!==portalKeys.length)fail('PLAN_CHANGED');
  const {added,updates,deletions}=planActions(plan,choices,fail);
  const allowed=readyKeys===undefined?null:new Set(readyKeys);
  const ready=allowed?plan.ready.filter(row=>allowed.has(row.readyKey)):plan.ready;
  const keys=new Set(include);
  const selected=plan.selectable.filter(row=>keys.has(row.includeKey));
  if((allowed && ready.length!==readyKeys.length) || selected.length!==include.length ||
    (!ready.length && !selected.length && !added.length && !updates.length && !deletions.length && !portalOnly.length))fail('PLAN_CHANGED');
  const review=plan.review.filter(row=>!keys.has(row.includeKey));
  return {...plan,portalOnly,ready:ready.concat(selected,added),updates,deletions,review,excluded:plan.ready.length-ready.length};
}
module.exports={sourceRows,buildPlan,previewLessons,applySelections,hash,fail};
