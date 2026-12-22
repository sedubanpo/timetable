'use strict';
const {diagnoseAttendance,dailyLesson,dailySavePayload,fingerprint,timeSpan,attendanceLabels}=require('./hours-import.cjs');
const {portalIssue}=require('./hours-portal');
const labels={...attendanceLabels,free:'프리'};
delete labels.study;
const zero=kind=>['absence','cancel'].includes(kind);
const pending=l=>['unsent','changed'].includes(l.supabaseStatus);
const valid=(l,kind,minutes)=>Object.hasOwn(labels,kind) && Number.isSafeInteger(minutes) &&
  (zero(kind)?minutes===0:minutes>0 && minutes<=l.sourceMinutes);

// Bind an override to the source and the exact saved result. A later sheet
// edit, staff correction or new revision must not inherit that approval.
function receipt(sign,source,saved,revision){
  const basis=l=>[l.studentId,l.date,l.className,l.teacher,l.start,l.end,l.sourceMinutes,l.kind,l.status,l.note];
  return sign(['hours-decision-v1',basis(source),saved.id,basis(saved),saved.payMinutes,revision]);
}

function prepareReviews(plan,history,date,opaque,sign){
  const candidates=plan.ready.concat(plan.selectable,plan.changes.filter(c=>c.lesson));
  const shortOrLong=candidates.map(c=>c.display?.kind==='same'?c.old:c.lesson).filter(l=>l.sourceMinutes<=60 || l.sourceMinutes>240);
  const findings=diagnoseAttendance({selected:shortOrLong,history,selectedDate:date}).findings
    .filter(f=>f.kind==='invalid-duration' && f.severity==='review');
  function issue(l){
    return portalIssue(l,findings);
  }
  function editor(l,unresolved=false){
    return {kind:unresolved?'':l.kind,minutes:l.payMinutes,max:l.sourceMinutes};
  }
  for(const row of plan.selectable){
    const review=plan.review.find(r=>r.includeKey===row.includeKey);
    const warning=issue(row.lesson);
    if(warning && !review.reason.includes(warning))review.reason+=' · '+warning;
    review.approval=editor(row.lesson,row.mustChoose);
  }
  plan.ready=plan.ready.filter(row=>{
    const reason=issue(row.lesson);
    if(!reason)return true;
    const includeKey=opaque(['review',row.lesson.id]);
    plan.review.push({...row.item,includeKey,reason,approval:editor(row.lesson)});
    plan.selectable.push({...row,includeKey});
    return false;
  });
  for(const row of plan.changes){
    const {old,lesson,display:d}=row;
    if(!lesson || old.kind==='study')continue;
    const accepted=old.liveHoursApproval===receipt(sign,lesson,old,old.draftRevision);
    if(accepted){
      if(d.kind==='changed')plan.duplicate++;
      d.kind='same';d.actions=['keep','delete'];d.after=d.before;
      delete d.confirmation;
      row.approved=true;
      continue;
    }
    if(d.kind==='same'){
      if(!pending(old) || old.teacherReviewed || old.reviewed){
        delete d.confirmation;
        continue;
      }
      const warning=issue(old);
      if(!warning && !d.confirmation)continue;
      d.confirmation=[d.confirmation,warning].filter(Boolean).join(' · ');
      d.approval=editor(old,row.mustChoose);
      d.portalPending=true;
    }else{
      const warning=issue(lesson);
      if(old.liveHoursApproval || old.teacherReviewed && old.kind!==lesson.kind)
        d.confirmation=d.confirmation||'이미 확인한 수업과 시간표가 다릅니다.';
      if(!warning && !d.confirmation)continue;
      d.confirmation=[d.confirmation,warning].filter(Boolean).join(' · ');
      const keep=old.kind===lesson.kind && old.start===lesson.start && old.end===lesson.end;
      d.approval=editor(keep?old:lesson,row.mustChoose);
    }
  }
}

// Only accept decisions for the exact selected review rows of the verified
// preview. Leave the original slot and separately determined tuition intact.
function applyReviews(plan,selected,decisions,sign,fail,stored){
  const keys=new Set(Object.keys(decisions));
  const changes=new Map(plan.changes.map(c=>[c.display.key,c]));
  function approve(row,key,source){
    const choice=decisions[key],l=row.lesson;
    if(!keys.delete(key) || !choice || !valid(l,choice.kind,choice.minutes) ||
      timeSpan(l.start,l.end)!==l.sourceMinutes)fail('BAD_REQUEST');
    const {kind,minutes}=choice;
    row.approved=true;
    if(row.action==='sync'){
      if(l.kind===kind && l.payMinutes===minutes && (labels[kind]===l.status || (kind==='cancelMakeup' && l.status==='보충')))return;
      row.action='edit';
      row.lesson=dailySavePayload(l,l.studentId);
      delete row.lesson.supabaseStatus;
    }
    const out=row.lesson;
    if(out.kind!==kind){
      out.billMinutes=['absence','cancelMakeup','lateMakeup','free'].includes(kind)?0:
        kind==='late'?null:out.sourceMinutes;
      out.reviewed=false;
    }
    out.kind=kind;out.status=labels[kind];out.payMinutes=minutes;
    out.fingerprint=fingerprint(out,out.studentId);
    out.warnings=(out.warnings||[]).filter(w=>!/^출결 .*: 청구 기준 확인$/.test(w) && w!=='보강 유형·원수업 확인');
    out.teacherReviewed=true;
    out.reason=row.reason='라이브 시간표 근무자 확인 · '+out.status+' · 강사 인정 '+minutes+'분';
    out.liveHoursApproval=receipt(sign,source,out,(out.draftRevision||0)+1);
    row.item={...row.item,lesson:[out.start+'–'+out.end,out.className,out.status,minutes+'분'].join(' · ')};
    try{dailyLesson(out);}catch{fail('BAD_REQUEST');}
  }
  for(const row of [...selected.ready,...selected.updates,...selected.portalOnly]){
    if(row.includeKey)approve(row,row.includeKey,{...row.lesson});
    else if(row.changeKey){
      const c=changes.get(row.changeKey);
      if(c.display.approval)approve(row,row.changeKey,c.lesson);
      else if(c.approved && row.action==='sync')row.approved=true;
    }
  }
  if(keys.size)fail('PLAN_CHANGED');
  const revised=selected.portalOnly.filter(r=>r.action==='edit');
  selected.duplicate-=revised.length;
  selected.updates.push(...revised);
  selected.portalOnly=selected.portalOnly.filter(r=>r.action==='sync');
  // Turning a cancellation into attendance can introduce a new overlap.
  const writes=selected.ready.concat(selected.updates);
  const conflict=row=>{
    const l=row.lesson;
    if(!row.approved || zero(l.kind))return false;
    const overlaps=b=>!b.deletedAt && b.studentId===l.studentId && b.date===l.date &&
      !zero(b.kind) && b.start<l.end && l.start<b.end;
    return stored.some(b=>b.id!==l.id && overlaps(b)) ||
      writes.some(other=>other!==row && overlaps(other.lesson));
  };
  const held=new Set(writes.filter(conflict));
  for(const row of held)selected.review.push({...row.item,reason:'변경한 출결이 같은 학생의 다른 수업 시간과 겹칩니다.'});
  selected.ready=selected.ready.filter(row=>!held.has(row));
  selected.updates=selected.updates.filter(row=>!held.has(row));
}
module.exports={prepareReviews,applyReviews};
