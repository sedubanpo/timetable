'use strict';
const {matchTeacher,diagnoseAttendance,reviewIssues}=require('./hours-import.cjs');

const pending=l=>['unsent','changed'].includes(l.supabaseStatus);
function markPending(plan){
  for(const {display,old} of plan.changes){
    if(display.kind!=='same' || old.kind==='study')continue;
    if(old.supabaseStatus==='sent')display.portalSent=true;
    else if(!display.confirmation && pending(old))display.portalPending=true;
  }
}

// The intranet reviewer uses the last time range. Remove an explicitly
// historical range from its input only when the other range matches this
// lesson exactly. Never rewrite the original note or choose a new duration.
function reviewTiming(l){
  const note=l.note||'';
  if(!/기존|원래/.test(note))return {note};
  const ranges=[...note.matchAll(/(?<![\d:])(\d{1,2})(?::([0-5]\d))?\s*시?\s*[-~–～]\s*(\d{1,2})(?::([0-5]\d))?(?![\d:])\s*시?/g)];
  if(ranges.length!==2)return {note};
  const historical=ranges.filter(r=>/(?:기존|원래)(?:\s*수업)?(?:\s*시간)?\s*[:：]?\s*$/.test(note.slice(0,r.index)));
  if(historical.length!==1)return {note};
  if(/확인\s*중|미확정|미정|협의\s*중/.test(note))return {issue:'비고의 미확정 내용 확인 필요'};
  const old=historical[0],current=ranges.find(r=>r!==old);
  const clock=(h,m='00')=>h.padStart(2,'0')+':'+m;
  if(clock(current[1],current[2])!==l.start || clock(current[3],current[4])!==l.end)
    return {issue:'변경 시간과 시간표가 다릅니다. 수업 시간을 확인해 주세요.'};
  return {note:note.slice(0,old.index)+' '+note.slice(old.index+old[0].length)};
}

// Billing reminders do not alter teacher credit. Only ignore the exact
// reminder for a resolved makeup with the full recorded teaching duration.
// Keep the intranet's original warning and re-run every other review rule.
function portalIssue(l,findings,approved=false){
  if(approved)l={...l,teacherReviewed:true};
  const fullCredit=l.sourceMinutes>0 && l.payMinutes===l.sourceMinutes;
  const warnings=(l.warnings||[]).filter(w=>{
    if(!fullCredit)return true;
    if(l.kind==='absenceMakeup' && l.status==='결석보강')
      return w!=='출결 보강: 청구 기준 확인';
    if(l.kind==='cancelMakeup' && ['보충','당취보충'].includes(l.status))
      return w!=='출결 보충: 청구 기준 확인';
    return true;
  });
  const timing=reviewTiming(l);
  if(timing.issue && !(l.teacherReviewed||l.reviewed))return timing.issue;
  // A morning slot ending at noon must not turn 10–11:30 into 10–23:30.
  // Suggest only a single, unambiguous range fully inside this morning slot.
  const ranges=[...(timing.note||'').matchAll(/(?<![\d:./])(\d{1,2})(?::([0-5]\d))?\s*[-~–～]\s*(\d{1,2})(?::([0-5]\d))?(?![\d:./])/g)];
  if(!l.teacherReviewed && !l.reviewed && !['absence','cancel'].includes(l.kind) &&
      l.start<'12:00' && l.end>='12:00' && ranges.length===1 && +ranges[0][3]<12){
    const [,a,b,c,d]=ranges[0],start=+a*60+Number(b||0),end=+c*60+Number(d||0);
    if(start>=Number(l.start.slice(0,2))*60+Number(l.start.slice(3)) && start<end)return '비고 '+ranges[0][0]+' · '+(end-start)+'분, 강사 인정 시수를 확인해 주세요.';
  }
  const issue=reviewIssues({...l,warnings,note:timing.note??l.note})[0];
  if(issue)return issue;
  // Historical patterns are hints. The current timetable and the saved
  // revision must still agree and the active teacher must match uniquely.
  return findings.find(f=>
    (f.severity==='priority' || (!(l.teacherReviewed||l.reviewed) &&
      !['unfamiliar-teacher','unusual-time'].includes(f.kind))) &&
    f.lessons.some(x=>x.id===l.id && x.studentId===l.studentId))?.title;
}

// Publish only acknowledged writes and explicitly selected identical rows. Never
// publish a whole month, even when other drafts belong to the same student.
async function syncPortal(client,date,teachers,rows,remaining){
  const result={sent:0,skipped:0,issues:[]};
  if(!rows.length)return result;
  const hold=(row,reason)=>result.issues.push({name:row.item.name,lesson:row.item.lesson,reason});
  const month=date.slice(0,7);
  const [year,m]=month.split('-').map(Number);
  let current,findings;
  try{
    if(remaining()<27000)throw Error();
    const months=await Promise.all([0,1,2].map(n=>client.month(new Date(Date.UTC(year,m-1-n,1)).toISOString().slice(0,7))));
    current=months[0].filter(l=>l.date===date);
    const selected=current.filter(l=>!l.deletedAt && !['access-history','teacher-portal-history'].includes(l.source));
    findings=diagnoseAttendance({selected,history:months.flat(),selectedDate:date}).findings;
  }catch{
    for(const row of rows)hold(row,'출결 내역을 다시 조회하지 못했습니다. 다시 확인해 주세요.');
    return result;
  }
  const groups=new Map();
  for(const row of rows){
    const {lesson,action}=row;
    const deleting=action==='delete';
    const l=current.find(r=>r.studentId===lesson.studentId && r.id===lesson.id);
    const revision=(lesson.draftRevision??0)+(action==='sync'?0:1);
    if(!l || (l.draftRevision??0)!==revision || !!l.deletedAt!==deleting ||
      (!deleting && ['teacher','className','kind','start','end','payMinutes','sourceMinutes','note'].some(k=>(l[k]??'')!==(lesson[k]??'')))){
      hold(row,'저장된 수업이 달라졌습니다. 다시 대조해 주세요.');continue;
    }
    if(['sent','removed','legacy'].includes(l.supabaseStatus) || (deleting && l.supabaseStatus==='unsent')){
      result.skipped++;continue;
    }
    if(!pending(l)){hold(row,'인트라넷에서 이전 전송 상태를 확인해 주세요.');continue;}
    const change={lessonId:l.id,draftRevision:revision};
    if(!deleting){
      try{
        if(row.approved && l.status!==lesson.status){hold(row,'저장된 출결이 달라졌습니다. 다시 확인해 주세요.');continue;}
        const issue=portalIssue(l,findings,row.approved);
        if(issue){hold(row,issue);continue;}
        const match=matchTeacher(l.teacher,teachers);
        if(!match.id || (l.teacherUid && l.teacherUid!==match.id)){
          hold(row,match.id?'기존 강사 계정과 다릅니다.':match.reason);continue;
        }
        change.teacherUid=match.id;
      }catch{hold(row,'강사와 인정 시수를 확인해 주세요.');continue;}
    }
    if(!groups.has(l.studentId))groups.set(l.studentId,[]);
    groups.get(l.studentId).push({row,change});
  }
  const queue=groups.entries();
  async function worker(){
    for(const [id,batch] of queue){
      if(remaining()<97000){
        for(const {row} of batch)hold(row,'전송 시간이 부족합니다. 다시 확인해 주세요.');
        continue;
      }
      try{
        await client.portal(id,month,batch.map(r=>r.change));
        result.sent+=batch.length;
      }catch{
        // The intranet owns the idempotent operation and its receipt. Never
        // repeat an uncertain POST or discard the successful intranet result.
        for(const {row} of batch)hold(row,'전송 완료를 확인하지 못했습니다. 인트라넷에서 전송 상태를 확인해 주세요.');
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(groups.size,4)},worker));
  return result;
}
module.exports={markPending,syncPortal,portalIssue};
