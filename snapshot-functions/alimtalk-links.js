'use strict';
const {hash}=require('./alimtalk-service');
const {studentNameKey,directorySchoolKey,exclusion}=require('./alimtalk-contract');
const {dayChoiceMatches,dayChoices}=require('./alimtalk-day-choice');
// A dispatch-only match never rewrites a former occupant's mapping. Bind the
// preview to both the current lessons and the exact day assignments reviewed.
function noticePositionRevision(source,audience,student,entries,assigned){
 return hash(['notice-positions',source.academyId,source.date,source.revision,audience,student.id,student.identityRevision,
  entries.map(e=>{
   const prior=assigned[hash(e.id)];
   return [e.id,e.fingerprint,prior?.studentId,prior?.revision,prior?.fingerprint];
  })]);
}
// Directory matches without a prior link apply only to the current notice.
function createLinkResolver({findCandidates,resolveStudent,store,now=Date.now}){
 return async(actor,source,audience,{choiceOnly=false}={})=>{
  if(!source.complete)return source;
  const groups=new Map();for(const e of source.entries){if(!groups.has(e.sourceName))groups.set(e.sourceName,[]);groups.get(e.sourceName).push(e);}
  const names=[...groups.keys()],plans=[],directPlans=[],rowRepairs={},schoolChoices={},issues={},directoryMatches=new Map(),confirmedEntries=new Set();let next=0;
  await Promise.all(Array.from({length:Math.min(6,names.length)},async()=>{while(next<names.length){
   const name=names[next++],entries=groups.get(name);
   const unresolved=entries.filter(e=>e.reviewOnly&&!exclusion(e.lesson));
   if(unresolved.length){
    const slots=[...new Set(unresolved.map(e=>e.lesson.start))];
    issues[name]='원본 시간표에서 이름·학교·학년 확인 필요 · '+slots.join(', ');
    continue;
   }
   const excludedOnly=entries.every(e=>exclusion(e.lesson));
   try{
    const candidates=await findCandidates(name,source,audience);
    const suggest=async()=>{
     const choices=await dayChoices({name,entries,source,actor,audience,ids:candidates,resolveStudent,store});
     if(choices.length)schoolChoices[name]=choices;
    };
    let selected=candidates[0];
    // A cancelled day may still need its existing mapping refreshed; never create a new one for it.
    if(excludedOnly && (candidates.length!==1 || !(await store.mapping(actor.academyId,source.date,selected))))continue;
    if(candidates.length!==1){
     // An explicit, unchanged mapping can resolve a same-name case for this date.
     const confirmed=[];
     for(const id of candidates){const m=await store.mapping(actor.academyId,source.date,id);if(m&&!m.reusedIdentity&&m.verifiedBy&&m.entries?.length===entries.length&&entries.every(e=>m.entries.some(x=>x.id===e.id&&x.fingerprint===e.fingerprint)))confirmed.push(id);}
     if(confirmed.length!==1){if(candidates.length)await suggest();issues[name]=candidates.length?'동명이인 · 학생 확인 필요':'신규·미등록 학생 · 원장 확인 필요';continue;}
     selected=confirmed[0];
    }
    const student=await resolveStudent(selected);
    if(student.id!==selected){issues[name]='원장 대표 학생 변경 · 다시 확인 필요';continue;}
    if(entries.every(e=>e.sourceSchool==='')&&studentNameKey(student.name)===name){
     const mapping=await store.mapping(actor.academyId,source.date,student.id);
     if(mapping?.confirmedMissingSchool&&mapping.verifiedBy&&mapping.identityRevision===student.identityRevision&&mapping.entries?.length===entries.length&&entries.every(e=>mapping.entries.some(x=>x.id===e.id&&x.fingerprint===e.fingerprint))){
      for(const entry of entries)confirmedEntries.add(entry);
      continue;
     }
     issues[name]=entries.some(e=>e.schoolText)?'학교 표기 확인 필요 · 수업과 수신번호 확인':'시간표 학교·학년 미기재 · 수업과 수신번호 확인';continue;
    }
    const proof=await store.rememberedMapping(actor.academyId,student.id);
    const alias=proof?.date==='identity' && proof.studentId===student.id && proof.identityRevision===student.identityRevision && proof.verifiedBy ? proof.confirmedSourceSchool : null;
    if(studentNameKey(student.name)!==name||!directorySchoolKey(student.school,student.grade)||entries.some(e=>e.sourceSchool!==directorySchoolKey(student.school,student.grade) && (!alias || e.sourceSchool!==alias))){
     const daily=await store.mapping(actor.academyId,source.date,student.id);
     if(dayChoiceMatches(daily,student,source,entries))continue;
     await suggest();
     issues[name]='이름·학교·학년 불일치 · 원장 확인 필요';continue;
    }
    const exactNotice=(audience==='guardian'||audience==='student') && candidates.length===1 &&
     !student.registrationInactive && !student.noticeDate && !!student.identityRevision &&
     entries.every(e=>e.sourceSchool===directorySchoolKey(student.school,student.grade));
    if(!proof || proof.identityRevision!==student.identityRevision){
     if(exactNotice){
      directPlans.push({student,entries,exactNotice});
      directoryMatches.set(student.id,{id:student.id,identityRevision:student.identityRevision});
      continue;
     }
     if(!proof){issues[name]='처음 연결하는 학생 · 학생 확인 필요';continue;}
    }
    if(proof.identityRevision!==student.identityRevision){issues[name]='원장 정보 변경 · 학생 연결 재확인 필요';continue;}
    plans.push({student,proof,entries,exactNotice});
   }catch(e){issues[name]=e.code==='IDENTITY_MAPPING_LIMIT'?'동명이인·원장 연결 확인 필요':'원장·기존 학생 연결 조회 확인 필요';}
  }}));
  const initialAssignments=await store.dayAssignments(actor.academyId,source.date);
  let assigned=initialAssignments;
  for(const [name,choices] of Object.entries(schoolChoices)){
   schoolChoices[name]=choices.filter(c=>c.entries.every(e=>!assigned[hash(e.id)]||assigned[hash(e.id)].studentId===c.studentId));
   if(!schoolChoices[name].length)delete schoolChoices[name];
  }
  // Cell IDs describe positions, not people. A room move or reordered cell can reuse
  // another verified student's old position. Release only through that student's
  // verified replacement plan, in the same transaction as all new assignments.
  const conflicts=new Map();
  const knownStudents=new Map([...plans,...directPlans].map(p=>[p.student.id,p.student]));
  let safe=[...plans],removed;
  do{
   removed=false;
   const byId=new Map(safe.map(p=>[p.student.id,p]));
   safe=safe.filter(p=>{
    const blocked=p.entries.filter(e=>{
     const old=assigned[hash(e.id)];
     if(!old||old.studentId===p.student.id)return false;
     const owner=byId.get(old.studentId);
     return !owner||old.fingerprint===e.fingerprint||owner.entries.some(x=>x.id===e.id);
    });
    if(blocked.length){conflicts.set(studentNameKey(p.student.name),blocked);removed=true;}
    return !blocked.length;
   });
  }while(removed);

  const foreign=p=>p.entries.filter(e=>assigned[hash(e.id)] && assigned[hash(e.id)].studentId!==p.student.id);
  if(!choiceOnly && safe.length && !source.snapshotDiffers){
   try{
    await store.synchronizeMappings(actor,source,safe,now());
    // A verified move can free some positions in a chain that ends in a
    // directory-only match. Inspect the committed state for those positions.
    if(conflicts.size||directPlans.some(p=>foreign(p).length))assigned=await store.dayAssignments(actor.academyId,source.date);
   }catch(error){
    if(!source.snapshotAt || error.code!=='SOURCE_CHANGED')throw error;
    source={...source,snapshotDiffers:true};
   }
  }
  const stale=!!(source.snapshotAt&&source.snapshotDiffers);
  const assignedCounts=new Map();
  if(stale)for(const {studentId} of Object.values(assigned)){
   assignedCounts.set(studentId,(assignedCounts.get(studentId)||0)+1);
  }
  const uniqueRows=new Set(source.entries.map(e=>e.id)).size===source.entries.length;
  const priorMappings=new Map();
  for(const p of [...plans,...directPlans]){
   const name=studentNameKey(p.student.name);
   if(!stale && p.proof && !conflicts.has(name))continue;
   if(p.entries.some(e=>{
    const old=initialAssignments[hash(e.id)];
    return old && old.studentId!==p.student.id && old.fingerprint===e.fingerprint;
   })){
    issues[name]='기존 수업의 학생 정보 확인 필요';
    continue;
   }
   const entries=foreign(p);
   const canMatch=p.exactNotice && !choiceOnly && uniqueRows && source.academyId===actor.academyId &&
    !!source.revision && Number.isFinite(source.capturedAt) &&
    p.entries.every(e=>e.id && e.fingerprint && !e.lesson.reviewReasons?.includes('원본 학생 행 확인 필요'));
   const useCurrentRows=()=>directoryMatches.set(p.student.id,{id:p.student.id,identityRevision:p.student.identityRevision,
    positionRevision:noticePositionRevision(source,audience,p.student,p.entries,assigned)});
   if(!entries.length){
    // Old snapshots are preview-only. Do not let a newer day map hide their
    // actual contents, and never overwrite that map from the old snapshot.
    // Preserve existing daily contact clearances on unaffected lessons.
    if(stale && canMatch && p.proof && (assignedCounts.get(p.student.id)!==p.entries.length ||
       p.entries.some(e=>assigned[hash(e.id)]?.fingerprint!==e.fingerprint)))useCurrentRows();
    continue;
   }
   const details=[],rows=[];
   for(const entry of entries){
    const id=assigned[hash(entry.id)].studentId;
    if(!knownStudents.has(id)){
     let student;
     try{student=await resolveStudent(id);}catch{}
     knownStudents.set(id,student?.id===id?student:null);
    }
    const previous=studentNameKey(knownStudents.get(id)?.name);
    const lesson=entry.lesson;
    const slot=[lesson.start,lesson.building,lesson.room,lesson.subject].filter(Boolean).join(' ');
    let owner=previous||'다른 학생';
    if(previous&&!groups.has(previous))owner+='(현재 시간표에 없음)';
    else if(conflicts.has(previous))owner+='(연결 확인 중)';
    const old=assigned[hash(entry.id)];
    if(previous && previous!==name && old.revision && old.fingerprint && old.fingerprint!==entry.fingerprint)
     rows.push({id:entry.id,slot,previous,current:name,ownerId:id,revision:old.revision,fingerprint:old.fingerprint});
    if(details.length<3)details.push([slot,'기존 연결 '+owner].filter(Boolean).join(' · '));
   }
   if(rows.length===entries.length && p.student.identityRevision){
    if(canMatch){
     // An edited position is safe only when its old record describes a
     // different, known person. Never copy that person's contacts or history.
     const verified=await Promise.all(rows.map(async row=>{
      if(!priorMappings.has(row.ownerId))priorMappings.set(row.ownerId,
       store.mapping(actor.academyId,source.date,row.ownerId).catch(()=>null));
      const m=await priorMappings.get(row.ownerId);
      return m?.academyId===actor.academyId && m.date===source.date && m.studentId===row.ownerId &&
       m.verifiedBy && m.revision===row.revision && !!m.identityRevision && m.identityRevision===knownStudents.get(row.ownerId).identityRevision &&
       (stale || !(m.sourceCapturedAt>source.capturedAt)) &&
       m.entries?.some(e=>e.id===row.id && e.fingerprint===row.fingerprint);
     }));
     if(verified.every(Boolean)){useCurrentRows();continue;}
    }
    const targetEntries=p.entries.map(({id,fingerprint})=>({id,fingerprint}));
    const token=hash([actor.academyId,source.date,p.student.id,p.student.identityRevision,targetEntries,rows]);
    rowRepairs[name]={studentId:p.student.id,identityRevision:p.student.identityRevision,entries:targetEntries,rows,token};
   }
   const more=entries.length>details.length?' 외 '+(entries.length-details.length)+'곳':'';
   issues[name]='학생 연결 확인 필요 — '+details.join(' / ')+more+'. 원본 시간표에서 이 자리의 학생 이름과 순서를 확인해 주세요.';
  }

  const entries=source.entries.map(e=>confirmedEntries.has(e)?{...e,lesson:{...e.lesson,reviewReasons:e.lesson.reviewReasons.filter(reason=>reason!=='학교·학년 확인 필요')}}:e);
  return {...source,entries,directoryMatches:[...directoryMatches.values()],rowRepairs,schoolChoices,linkIssues:issues,linkedStudentIds:safe.map(p=>p.student.id)};
 };
}
module.exports={createLinkResolver,noticePositionRevision};
