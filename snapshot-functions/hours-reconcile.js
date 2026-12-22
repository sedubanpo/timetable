'use strict';
const {mergeCourse,mergeTeacher,importChanged,reimportTarget,dailySavePayload,attendanceLabels}=require('./hours-import.cjs');
const {studentNameKey}=require('./alimtalk-contract');

const sameCourse=(a,b)=>a.studentId===b.studentId && a.date===b.date && mergeCourse(a)===mergeCourse(b);
const sameSlot=(a,b)=>mergeTeacher(a.teacher)===mergeTeacher(b.teacher) && a.start===b.start && a.end===b.end;
const eligible=l=>typeof l.id==='string' && !!l.id && !l.deletedAt && !l.medicalAbsence && !l.singleIndividual && !l.id.startsWith('history-') &&
  !['access-history','teacher-portal-history'].includes(l.source) && Number.isSafeInteger(l.draftRevision??0) && (l.draftRevision??0)>=0;
const courseLabel=l=>[l.teacher+' 강사',mergeCourse(l),l.start+'–'+l.end,attendanceLabels[l.kind]||l.status].join(' · ');
const fromLive=l=>/^live-[a-f0-9]{64}$/.test(l.id) && l.source==='라이브 시간표_'+l.date+'.xlsx';

// Dates and student IDs have already been verified. Compare the entire day, even when
// the operator is looking at one teacher, so another session cannot silently disappear.
function reconciliation({source,day,students,ids,batch,opaque,conflict,review}) {
  const changes=[],claimed=new Set();
  const directory=new Map(students.map(s=>[s.id,s]));
  const incoming=batch.map(b=>b.lesson);
  // Keep unresolved rows as possible matches, but do not mix up students who have
  // the same name and were unambiguously identified at different schools.
  function possibleRows(l,name) {
    const key=studentNameKey(name),course=mergeCourse(l);
    return source.dayRows.filter(r=>(ids[r.candidate]?ids[r.candidate]===l.studentId:studentNameKey(r.name)===key)
      && (!r.lesson.className || r.lesson.className.startsWith('수업-') || mergeCourse(r.lesson)===course));
  }
  function compare(old,entry,kind,canAdd=false) {
    claimed.add(old);
    const {lesson,item,confirmation}=entry;
    const actions=['keep'];
    if(kind==='changed')actions.push('edit');
    if(canAdd)actions.push('add');
    actions.push('delete');
    // A stable key preserves a hold on rechecking within one dialog. The signed
    // plan still binds the exact old and new values, revision, scope and expiry.
    const key=opaque(['compare',old.studentId,old.id]);
    const display={key,kind,actions,name:item.name,school:item.school,before:courseLabel(old),
      ...(lesson?{after:courseLabel(lesson)}:{}),...(confirmation?{confirmation}:{}),
      ...(lesson && old.note!==lesson.note?{noteChanged:true}:{}),
      ...(item.sourceNotes?{sourceNotes:item.sourceNotes}:{})};
    changes.push({old,lesson,item,display,mustChoose:entry.mustChoose});
  }
  function match(entry) {
    const l=entry.lesson;
    const prior=day.filter(b=>b.studentId===l.studentId);
    const active=prior.filter(b=>!b.deletedAt && sameCourse(l,b));
    const related=batch.filter(b=>sameCourse(b.lesson,l));
    const exact=active.filter(b=>sameSlot(b,l));
    const deleted=prior.find(b=>b.deletedAt && (b.id===l.id || conflict(l,b) || (!active.length && sameCourse(l,b))));
    const fullRows=possibleRows(l,entry.item.name);
    const single=active.length===1 && related.length===1 && fullRows.length===1;
    const target=exact.length===1?exact[0]:single?active[0]:null;
    const other=prior.find(b=>b!==target && !b.deletedAt && (b.id===l.id || conflict(l,b)));
    function block(reason,existing) {
      if(existing)claimed.add(existing);
      review.push({...entry.item,reason,...(existing?{existing:courseLabel(existing)}:{})});
      return 'blocked';
    }
    if(deleted)return block('삭제 이력이 있어 복원하지 않았습니다.',deleted);
    if(other)return block('기존 수업과 시간이 겹치거나 수업 유형이 다릅니다.',other);
    if(reimportTarget(l,prior,incoming)==='ambiguous')
      return block('같은 시간의 수업이 여러 건이거나 수업 방식이 다릅니다.');
    if(!target) {
      // An extra slot is new only if every previous slot still exists in the source.
      if(active.some(b=>!fullRows.some(r=>sameSlot(b,r.lesson))))
        return block('같은 과목과 방식의 수업이 여러 건이라 변경할 수업을 정할 수 없습니다.');
      return 'new';
    }
    if(claimed.has(target))return block('하나의 기존 수업에 여러 변경이 연결됩니다.',target);
    const changed=!sameSlot(l,target) || importChanged(target,l);
    if(!eligible(target)) {
      claimed.add(target);
      return changed?block('별도 처리된 수업입니다. 인트라넷에서 확인해 주세요.',target):'same';
    }
    if(changed && !single && (!sameSlot(l,target) || related.filter(b=>sameSlot(b.lesson,target)).length!==1))
      return block('기존 수업을 하나로 특정할 수 없습니다.',target);
    const canAdd=changed && target.id!==l.id && (l.start>=target.end || target.start>=l.end);
    if(!single && changed && !entry.confirmation)entry.confirmation='같은 유형의 수업이 여러 건입니다. 강사와 시간을 확인해 주세요.';
    compare(target,entry,changed?'changed':'same',canAdd);
    return changed?'changed':'same';
  }
  function finish() {
    // Only a full, verified source can attest to the absence of a previously imported lesson.
    if(!source.teacher)for(const old of day) {
      const student=directory.get(old.studentId);
      if(!student || !fromLive(old) || !eligible(old) || claimed.has(old))continue;
      if(possibleRows(old,student.name).some(r=>!ids[r.candidate] ||
        !changes.some(c=>c.lesson && sameCourse(c.lesson,old) && sameSlot(c.lesson,r.lesson))))continue;
      const item={name:student.name,school:[student.school,student.grade].filter(Boolean).join(' '),lesson:courseLabel(old)};
      compare(old,{item},'missing');
    }
    return changes.sort((a,b)=>a.display.name.localeCompare(b.display.name,'ko') ||
      a.old.start.localeCompare(b.old.start) || a.old.id.localeCompare(b.old.id));
  }
  return {match,finish};
}

// Never accept an intranet record, student ID, revision or date from the browser.
function planActions(plan,choices,fail) {
  const byKey=new Map((plan.changes||[]).map(row=>[row.display.key,row]));
  const added=[],updates=[],deletions=[];
  for(const [key,action] of Object.entries(choices||{})) {
    const row=byKey.get(key);
    if(!row || !row.display.actions.includes(action))fail('PLAN_CHANGED');
    const {old,lesson,item}=row;
    if(action==='add'){added.push({lesson:{...lesson},item,changeKey:key});continue;}
    if(action==='keep')continue;
    const identity={id:old.id,date:old.date,studentId:old.studentId,draftRevision:old.draftRevision||0};
    if(action==='delete') {
      deletions.push({item,action,lesson:identity,duplicate:row.display.kind==='same',reason:'라이브 시간표 대조 후 기존 수업 삭제'});
      continue;
    }
    const base=dailySavePayload(old,old.studentId);
    const keepMinutes=old.kind===lesson.kind && old.start===lesson.start && old.end===lesson.end;
    const edit={...base,...identity,className:lesson.className,teacher:lesson.teacher,
      start:lesson.start,end:lesson.end,status:lesson.status,kind:lesson.kind,sourceMinutes:lesson.sourceMinutes,
      fingerprint:lesson.fingerprint,note:lesson.note,warnings:lesson.warnings,
      ...(!keepMinutes?{payMinutes:lesson.payMinutes,billMinutes:lesson.billMinutes}:{})};
    if(mergeTeacher(old.teacher)!==mergeTeacher(lesson.teacher)){
      delete edit.teacherUid;delete edit.teacherId;
    }
    delete edit.supabaseStatus;
    updates.push({item,action,changeKey:key,lesson:edit,reason:'시수표 재가져오기: '+lesson.source});
  }
  return {added,updates,deletions};
}
module.exports={reconciliation,planActions,sameCourse};
