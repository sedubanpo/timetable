'use strict';
const {matchTeacher,diagnoseAttendance,reviewIssues}=require('./hours-import.cjs');

const pending=l=>['unsent','changed'].includes(l.supabaseStatus);
function markPending(plan){
  for(const {display,old} of plan.changes){
    if(display.kind==='same' && !display.confirmation && pending(old) && old.kind!=='study')
      display.portalPending=true;
  }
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
        const issue=reviewIssues(l)[0] || findings.find(f=>
          (f.severity==='priority'||!(l.teacherReviewed||l.reviewed)) &&
          f.lessons.some(x=>x.id===l.id && x.studentId===l.studentId))?.title;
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
module.exports={markPending,syncPortal};
