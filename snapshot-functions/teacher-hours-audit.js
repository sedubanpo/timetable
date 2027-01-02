'use strict';
// A desk can check the integration even before there is a submission. Compare
// the scheduled status, never invent an attendance mark or issue a write proof.
const {attendanceLabels}=require('./hours-import.cjs');
const {kinds,originKind,choices,keyName,makePlan,fail}=require('./teacher-hours-domain');

async function auditDay(who,date,source,client,secret){
  const directory=await client.roster(who.uid);
  const [day,existing]=await Promise.all([source.checkAssignments(date),client.month(date.slice(0,7))]);
  const totals={rows:0,registered:0,instructor:0,staff:0,same:0,new:0,hold:0};
  const teachers=[],issues=[];
  for(let i=0;i<day.groups.length;i+=4){
    const groups=day.groups.slice(i,i+4);
    const lists=await Promise.all(groups.map(({person,assigned})=>source.lookup(person.uid,assigned.map(r=>r.name))));
    groups.forEach(({person,assigned},j)=>{
      const {uid,name,full}=person;
      const teacher=person.label.replace(/선생님$|T$/i,'').trim();
      const accountList=directory.teachers.slice();
      // Same treatment of the TEACHER alias as the submitted-hours comparison.
      if(person.role==='TEACHER'&&!accountList.some(t=>t.uid===uid))accountList.push({name:teacher,uid});
      const current=lists[j];
      const entry={teacher,staff:!!full,rows:assigned.length,registered:0,same:0,new:0,hold:0};
      totals[full?'staff':'instructor']+=assigned.length;
      for(const row of assigned){
        const list=current.get(row.name)||[];
        const options=choices(list);
        const match=options.length===1&&options[0].token&&(!row.schoolGrade||options[0].schoolGrade===row.schoolGrade)?options[0]:null;
        const kind=kinds.find(k=>attendanceLabels[k]===row.sourceStatus);
        let state='hold',reason='';
        if(match)entry.registered++;
        if(!match)reason=options.length?'학교·학년 또는 동명이인 확인':'등록 학생 확인';
        else if(!kind||row.check)reason='배정표의 출결 확인';
        else if(originKind[kind])reason='보강할 원수업일 확인';
        else{
          try{
            const candidate={...row,...match,kind};
            const plan=makePlan({uid,date,teacher,rows:[candidate]},directory.students,accountList,existing,secret,[],current);
            ({state,reason}=plan.items[0]);
          }catch(e){
            if(!['TEACHER_CHANGED','INVALID_DATA','INVALID_TIME','UNFINISHED_INPUT'].includes(e.code))throw e;
            reason=e.code==='TEACHER_CHANGED'?'인트라넷 강사 계정 확인':'수업 정보 확인';
          }
        }
        entry[state]++;
        if(state==='hold')issues.push({teacher:teacher||keyName(name),name:row.name,schoolGrade:row.schoolGrade,
          subject:row.subject,type:row.type,start:row.start,end:row.end,reason});
      }
      teachers.push(entry);
      for(const k of ['rows','registered','same','new','hold'])totals[k]+=entry[k];
    });
  }
  if(totals.rows!==totals.same+totals.new+totals.hold)fail('SOURCE_INCOMPLETE');
  teachers.sort((a,b)=>a.teacher.localeCompare(b.teacher,'ko'));
  issues.sort((a,b)=>a.teacher.localeCompare(b.teacher,'ko')||a.start.localeCompare(b.start));
  return {date,sheet:day.sheet,capturedAt:day.capturedAt,rawCount:day.rawCount,totals,teachers,issues};
}
module.exports={auditDay};
