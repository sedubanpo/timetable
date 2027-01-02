'use strict';
// The browser can propose attendance. It cannot specify account IDs, pay or billing.
const {createHash,createHmac}=require('node:crypto');
const {studentNameKey,directorySchoolKey}=require('./alimtalk-contract');
const {dailyLesson,policy,fingerprint,timeSpan,isNonStudent,attendanceLabels,mergeCourse}=require('./hours-import.cjs');

const kinds=['regular','absence','cancel','absenceMakeup','cancelMakeup','special','free'];
const originKind={absenceMakeup:'absence',cancelMakeup:'cancel'};
const fail=code=>{throw Object.assign(new Error(code),{code});};
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sign=(secret,value)=>createHmac('sha256',secret).update(JSON.stringify(value)).digest('hex');
const today=now=>new Date(now+9*3600000).toISOString().slice(0,10);
const keyName=s=>String(s||'').trim().replace(/\s+/g,'').replace(/선생님$/,'').replace(/T$/i,'').replace(/[·ㆍ•]/g,'').toLowerCase();
const safeName=name=>/^[가-힣a-zA-Z]{2,25}$/.test(name)&&!isNonStudent(name);
function checkDate(d,latest='2099-12-31'){
  if(typeof d!=='string'||!/^20\d\d-\d\d-\d\d$/.test(d)||!Number.isFinite(Date.parse(d))||
      new Date(d).toISOString().slice(0,10)!==d||d>latest)fail('INVALID_DATE');
  return d;
}
function checkMonth(m){
  if(typeof m!=='string'||!/^20\d\d-(?:0[1-9]|1[0-2])$/.test(m))fail('INVALID_DATE');
  return m;
}
function checkFields(value,allowed){
  if(!value||Array.isArray(value)||typeof value!=='object'||Object.keys(value).some(k=>!allowed.includes(k)))fail('INVALID_DATA');
}
function field(value,max){
  if(typeof value!=='string'||value.length>max||/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(value))fail('INVALID_DATA');
  return value.trim();
}
function studentOptions(students,uid,secret){
  const byName=new Map();
  for(const student of students){
    const s=student;
    if(!s?.id||s.isDeleted||s.deletedAt||s.disabled||s.isAlias||s.mergedInto||s.identityStatus==='ALIAS'||
        (s.campusId&&s.campusId!=='banpo')||(s.canonicalStudentId&&s.canonicalStudentId!==s.id)||
        !['ACTIVE','RETURNED'].includes(s.status)||s.active===false||s.isActive===false||s.graduation?.hidden)continue;
    const name=studentNameKey(s.name||s.studentName);
    if(!safeName(name))continue;
    const schoolGrade=directorySchoolKey(s.school||s.schoolName,s.grade);
    // Never expose an intranet ID, birthdate, contact or any free-form student profile.
    if(!schoolGrade||schoolGrade.length>48||/[\r\n]|[0-9]{7}/.test(schoolGrade))continue;
    const token=sign(secret,['hours-student-1',uid,s.id,name,schoolGrade]);
    if(!byName.has(name))byName.set(name,[]);
    const options=byName.get(name);
    if(!options.some(o=>o.id===s.id))options.push({id:s.id,token,name,schoolGrade,first:s.firstAttendanceDate||''});
  }
  return byName;
}
function choices(options){
  return options.map(({token,name,schoolGrade})=>({
    token:options.some(o=>o.token!==token&&o.schoolGrade===schoolGrade)?'':token,name,schoolGrade
  })).sort((a,b)=>a.schoolGrade.localeCompare(b.schoolGrade,'ko'));
}
function resolveStudent(row,directory,day){
  const options=directory.get(studentNameKey(row.name))||[];
  const winner=options.find(o=>o.token===row.token);
  if(!winner||winner.schoolGrade!==row.schoolGrade||options.some(o=>o.id!==winner.id&&o.schoolGrade===winner.schoolGrade))fail('MATCH_CHANGED');
  if(winner.first&&winner.first>day)fail('BEFORE_ENROLLMENT');
  return winner;
}
function validateRows(rows,day,strict,directory){
  if(!Array.isArray(rows)||rows.length>100||(strict&&!rows.length))fail('INVALID_DATA');
  const clean=rows.map(r=>{
    checkFields(r,['name','schoolGrade','token','subject','type','start','end','kind','originalDate','note','sourceStatus','check']);
    const row={
      name:studentNameKey(field(r.name,30)),schoolGrade:field(r.schoolGrade,60),token:field(r.token,64),
      subject:field(r.subject,40),type:field(r.type,24),start:field(r.start,5),end:field(r.end,5),
      kind:field(r.kind,20),originalDate:field(r.originalDate,10),note:field(r.note,500)
    };
    if((row.kind&&!kinds.includes(row.kind))||(row.token&&!/^[a-f0-9]{64}$/.test(row.token))||
       /[\r\n]/.test(row.name+row.schoolGrade+row.subject+row.type))fail('INVALID_DATA');
    // Hints protect unmarked rows in a reopened draft. They never decide pay or attendance.
    if(r.sourceStatus!==undefined&&!['',...Object.values(attendanceLabels),'지각','시간 변경','확인 필요'].includes(r.sourceStatus))fail('INVALID_DATA');
    if(r.check!==undefined&&typeof r.check!=='boolean')fail('INVALID_DATA');
    if(r.sourceStatus)row.sourceStatus=r.sourceStatus;
    if(r.check)row.check=true;
    if(!strict)return row;
    if(!row.kind||!row.name||!row.subject||!row.type||!row.token)fail('UNFINISHED_INPUT');
    if(!/^[가-힣A-Za-z0-9 ()·+./:_-]{1,40}$/.test(row.subject)||!/^[가-힣A-Za-z0-9 :/+.]{1,24}$/.test(row.type)||
       /^(자습|자기주도(?:학습)?|자율학습|식사)$/.test(row.subject))fail('INVALID_DATA');
    if(!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.start)||!/^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/.test(row.end)||
       row.start<'08:00'||row.start>=row.end||!(timeSpan(row.start,row.end)>0))fail('INVALID_TIME');
    if(originKind[row.kind]){
      if(!row.originalDate)fail('NEED_ORIGINAL');
      checkDate(row.originalDate,row.kind==='cancelMakeup'?day:undefined);
    }else if(row.originalDate)fail('INVALID_DATA');
    if(directory)resolveStudent(row,directory,day);
    return row;
  });
  if(strict)clean.forEach((row,i)=>{
    if(clean.slice(0,i).some(o=>o.token===row.token&&o.start<row.end&&row.start<o.end))fail('OVERLAP');
  });
  return clean;
}
function totals(rows){
  const byKind=Object.fromEntries(kinds.map(k=>[k,{count:0,minutes:0}]));
  const ranges=[];
  let studentMinutes=0;
  for(const r of rows){
    const minutes=timeSpan(r.start,r.end);
    if(!kinds.includes(r.kind)||!minutes||minutes<0)continue;
    byKind[r.kind].count++;
    byKind[r.kind].minutes+=minutes;
    if(['absence','cancel'].includes(r.kind))continue;
    studentMinutes+=minutes;
    const start=Number(r.start.slice(0,2))*60+Number(r.start.slice(3));
    ranges.push([start,start+minutes]);
  }
  // Actual teaching time counts simultaneous students once. Never use this for payroll.
  let until=0,teachingMinutes=0;
  for(const [start,end] of ranges.sort((a,b)=>a[0]-b[0])){
    teachingMinutes+=Math.max(0,end-Math.max(start,until));
    until=Math.max(until,end);
  }
  return {count:rows.length,teachingMinutes,studentMinutes,byKind};
}
function buildLesson(record,row,student,index){
  const {date,teacher}=record;
  const {kind,start,end,originalDate}=row;
  const sourceMinutes=timeSpan(start,end);
  const className=[row.subject,row.type,teacher].join('-');
  const id='live-'+hash(['banpo',student.id,date,start,className,teacher]);
  const reference=originalDate?originalDate+' '+attendanceLabels[originKind[kind]]+' '+(kind==='cancelMakeup'?'보충':'보강'):'';
  const lesson={id,studentId:student.id,date,teacher,className,start,end,kind,sourceMinutes,
    status:attendanceLabels[kind],...policy(kind,sourceMinutes),rate:null,reviewed:false,reason:'',
    note:[reference,row.note].filter(Boolean).join('\n'),...(originalDate?{originalDate}:{}),
    source:'시간표 매니저_'+date+'.xlsx',sourceRow:index+2,warnings:[]};
  lesson.fingerprint=fingerprint(lesson,student.id);
  return dailyLesson(lesson);
}
const sameHours=(a,b)=>['date','start','end','teacher','className','studentId','kind','sourceMinutes','payMinutes','billMinutes']
  .every(k=>a[k]===b[k]);
function makePlan(record,students,teachers,existing,secret,links=[],currentStudents){
  const teacher=teachers.filter(t=>keyName(t.name)===keyName(record.teacher));
  if(teacher.length!==1||teacher[0].uid!==record.uid)fail('TEACHER_CHANGED');
  const roster=studentOptions(students,record.uid,secret);
  const ready=[],items=[],evidence=[],reserved=new Map();
  validateRows(record.rows,record.date,true);
  record.rows.forEach((row,i)=>{
    const item={index:i,state:'new',reason:''};
    items.push(item);
    let winner;
    try{
      winner=resolveStudent(row,roster,record.date);
      if(currentStudents&&resolveStudent(row,currentStudents,record.date).id!==winner.id)fail('MATCH_CHANGED');
    }
    catch(e){item.state='hold';item.reason=e.code==='BEFORE_ENROLLMENT'?'첫 수업일 이전입니다.':'등록 학생을 다시 확인해 주세요.';return;}
    const lesson=buildLesson(record,row,winner,i);
    const subjectRows=existing.filter(l=>l.studentId===winner.id);
    const overlaps=subjectRows.filter(l=>l.date===lesson.date&&(l.id===lesson.id||(!l.deletedAt&&
      l.start<lesson.end&&lesson.start<l.end&&
      (!['absence','cancel'].some(k=>k===l.kind||k===lesson.kind)||keyName(l.teacher)===keyName(lesson.teacher)))));
    const references=row.originalDate?subjectRows.filter(l=>!l.deletedAt&&l.date===row.originalDate&&
      l.kind===originKind[row.kind]&&keyName(l.teacher)===keyName(lesson.teacher)&&mergeCourse(l)===mergeCourse(lesson)):[];
    const reference=references.length===1?references[0]:null;
    const related=reference?links.filter(l=>l.studentId===winner.id&&l.originalId===reference.id):[];
    if(reference){
      // The intranet rechecks this link and remaining time atomically with daily-save.
      lesson.makeupOriginalId=reference.id;
      evidence.push(related.map(l=>[l.makeupId,l.makeup.start,l.makeup.end,l.makeupEvidence||null])
        .sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
    }
    evidence.push([lesson,overlaps.concat(references).map(l=>[l.id,l.draftRevision,l.kind,l.start,l.end,l.className,
      l.teacher,l.payMinutes,l.billMinutes,l.note,l.deletedAt,l.supabaseStatus]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))]);
    if(overlaps.length===1&&!overlaps[0].deletedAt&&sameHours(overlaps[0],lesson)){
      if((overlaps[0].note||'')!==lesson.note){
        item.state='hold';item.reason='시수는 일치하지만 비고가 다릅니다. 인트라넷의 비고를 확인해 주세요.';return;
      }
      if(row.originalDate&&!related.some(l=>l.makeupId===overlaps[0].id)){
        item.state='hold';item.reason='기존 보강의 원수업 연결을 인트라넷에서 확인해 주세요.';return;
      }
      item.state='same';item.reason='동일한 기록이 있어 그대로 둡니다.';return;
    }
    if(overlaps.length){
      item.state='hold';item.reason='같은 시간의 기존 기록과 대조해 주세요. 기존 기록은 변경하지 않습니다.';return;
    }
    if(row.originalDate){
      if(!reference?.id){
        item.state='hold';item.reason='원수업 날짜·출결·강사·반명이 일치하는 한 건을 확인해 주세요.';return;
      }
      const key=JSON.stringify([winner.id,reference.id]);
      const duration=timeSpan(reference.start,reference.end);
      const used=related.reduce((n,l)=>n+(timeSpan(l.makeup.start,l.makeup.end)||Infinity),0)+(reserved.get(key)||0);
      const remaining=duration-used;
      if(!duration||!Number.isFinite(remaining)||lesson.sourceMinutes>remaining){
        item.state='hold';item.reason='원수업에서 보강할 수 있는 시간이 부족합니다. 기존 연결을 확인해 주세요.';return;
      }
      reserved.set(key,(reserved.get(key)||0)+lesson.sourceMinutes);
      item.reason='원수업 '+reference.date+' · 남은 '+remaining+'분 중 '+lesson.sourceMinutes+'분 연결';
    }
    ready.push(lesson);
  });
  return {items,ready,held:items.filter(i=>i.state==='hold').length,
    same:items.filter(i=>i.state==='same').length,digest:hash(evidence)};
}
module.exports={kinds,originKind,fail,hash,sign,today,keyName,safeName,checkDate,checkMonth,checkFields,
  field,studentOptions,choices,resolveStudent,validateRows,totals,makePlan};
