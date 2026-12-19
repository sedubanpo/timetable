'use strict';
const {hash}=require('./alimtalk-service');
const {directorySchoolKey,studentNameKey,mask,exclusion}=require('./alimtalk-contract');

// A spelling chosen for a single day never becomes a permanent school alias.
function dayChoiceMatches(mapping,student,source,entries){
 return !!(mapping?.daySchoolChoice && mapping.verifiedBy && mapping.revision &&
   mapping.academyId===source.academyId && mapping.date===source.date &&
   mapping.studentId===student.id && mapping.identityRevision===student.identityRevision &&
   !student.registrationInactive && !student.noticeDate && entries.length &&
   mapping.entries?.length===entries.length && entries.every(e=>
     e.sourceName===studentNameKey(student.name) && e.sourceSchool===mapping.daySchoolChoice &&
     mapping.entries.some(row=>row.id===e.id && row.fingerprint===e.fingerprint)));
}

async function dayChoices({name,entries,source,actor,audience,ids,resolveStudent,store}){
 if(!['guardian','student'].includes(audience)||!actor.canSendTimetable||source.snapshotDiffers||
    !ids.length||ids.length>20||entries.every(e=>exclusion(e.lesson)))return [];
 const label=entries[0].sourceSchool,display=entries[0].originalSchool||label;
 if(!label||entries.some(e=>e.sourceSchool!==label||(e.originalSchool||e.sourceSchool)!==display))return [];
 const rows=entries.map(({id,fingerprint})=>({id,fingerprint}));
 const choices=[];
 for(const id of ids){
   const s=await resolveStudent(id);
   const directory=directorySchoolKey(s.school,s.grade);
   if(s.id!==id||studentNameKey(s.name)!==name||!s.identityRevision||!directory||s.noticeDate||s.registrationInactive)continue;
   if(directory===label)return [];
   const old=await store.mapping(actor.academyId,source.date,id);
   if(old?.sourceCapturedAt>source.capturedAt)continue;
   const expectedRevision=old?.revision||null;
   const token=hash(['day-school',actor.academyId,source.date,source.revision,audience,name,label,rows,id,s.identityRevision,hash(s.recipients),expectedRevision]);
   const contacts=s.recipients.filter(r=>r.verified&&(audience==='student'?r.id==='student':['mother','father'].includes(r.id)))
     .map(r=>r.relation+' '+mask(r.phone));
   choices.push({studentId:id,token,school:directory,sourceSchool:display,contacts,expectedRevision,
     identityRevision:s.identityRevision,daySchoolChoice:label,entries:rows});
 }
 return choices;
}
module.exports={dayChoiceMatches,dayChoices};
