'use strict';
const {hash}=require('./alimtalk-service');
const fail=code=>{throw Object.assign(Error(code),{code});};
// Admin SDK only. Transactions preserve ownership of every source occurrence and audit history.
function firestoreReviewStore(db){
 const key=(a,d,s)=>hash([a,d,s]),maps=db.collection('timetableStudentMappings'),days=db.collection('timetableStudentMappingDays'),reviews=db.collection('timetableAlimtalkClearances'),audit=db.collection('timetableAlimtalkReviewHistory');
 const bounded=v=>{if(Buffer.byteLength(JSON.stringify(v))>800000)fail('MAPPING_LIMIT');};
 return {
  async setNoticeChannel(student,recipient,channel){
   const {contacts}=require('./alimtalk-students'),ref=db.collection('students').doc(student.id);
   return db.runTransaction(async tx=>{
    const doc=(await tx.get(ref)).data();
    if(!doc||doc.status==='MERGED'||doc.mergedInto||doc.isAlias||doc.isDeleted||doc.disabled||doc.deletedAt||doc.name?.trim()!==student.name||(doc.school||'')!==student.school||(doc.grade||'')!==student.grade||
       doc.campusId&&doc.campusId!=='banpo'||doc.canonicalStudentId&&doc.canonicalStudentId!==student.id||doc.identityStatus==='ALIAS')fail('CONTACT_CHANGED');
    if(hash(contacts(doc))!==hash(student.recipients))fail('CONTACT_CHANGED');
    const settings={...doc.timetableTextOnly};
    if(channel==='LMS')settings[recipient.id]=hash(recipient.phone);
    else delete settings[recipient.id];
    tx.update(ref,{timetableTextOnly:settings});
    return contacts({...doc,timetableTextOnly:settings});
   });
  },
  async noticeContacts(a,d,s){return (await db.collection('timetableNoticeContacts').doc(key(a,d,s)).get()).data()||null;},
  async noticeGuest(id){return (await db.collection('timetableNoticeGuests').doc(id).get()).data()||null;},
  async saveNoticeContacts({record,mapping,guest},expected,expectedMapping){
   bounded(record);bounded(mapping);
   const id=key(record.academyId,record.date,record.studentId),ref=db.collection('timetableNoticeContacts').doc(id),mapRef=maps.doc(id),dayRef=days.doc(key(record.academyId,record.date,'day'));
   return db.runTransaction(async tx=>{
    const [oldSnap,mapSnap,daySnap]=await Promise.all([tx.get(ref),tx.get(mapRef),tx.get(dayRef)]);
    const old=oldSnap.data(),prior=mapSnap.data();
    if((old?.revision||null)!==expected)fail('REVIEW_CONFLICT');
    if((prior?.revision||null)!==expectedMapping)fail('MAPPING_CONFLICT');
    if(prior?.sourceCapturedAt>mapping.sourceCapturedAt)fail('SOURCE_CHANGED');
    const assignments={...(daySnap.data()?.assignments||{})};
    for(const e of prior?.entries||[]){const k=hash(e.id);if(assignments[k]?.studentId===record.studentId)delete assignments[k];}
    for(const e of mapping.entries){const k=hash(e.id);if(assignments[k]&&assignments[k].studentId!==record.studentId)fail('ENTRY_ALREADY_ASSIGNED');assignments[k]={studentId:record.studentId,fingerprint:e.fingerprint,revision:mapping.revision};}
    const day={academyId:record.academyId,date:record.date,assignments};bounded(day);
    if(guest)tx.set(db.collection('timetableNoticeGuests').doc(guest.id),guest);
    if(mapping.identityLink)tx.set(maps.doc(key(record.academyId,'identity',record.studentId)),{academyId:record.academyId,date:'identity',studentId:record.studentId,...mapping.identityLink,identityRevision:mapping.identityRevision,revision:mapping.revision,verifiedBy:mapping.verifiedBy,verifiedAt:mapping.verifiedAt});
    tx.set(mapRef,mapping);tx.set(dayRef,day);tx.set(ref,record);
    const recipients=Object.fromEntries(Object.entries(record.recipients).map(([k,v])=>[k,{phoneHash:hash(v.phone)}]));
    tx.create(audit.doc(record.revision),{kind:'notice-contacts',...record,recipients,mappingRevision:mapping.revision});
   });
  },
  async dayAssignments(a,d){return (await days.doc(key(a,d,'day')).get()).data()?.assignments||{};},
  async mapping(a,d,s){return (await maps.doc(key(a,d,s)).get()).data()||null;},
  async clearance(a,d,s){return (await reviews.doc(key(a,d,s)).get()).data()||null;},
  async rememberedMapping(a,id){
   const ref=maps.doc(key(a,'identity',id)),saved=(await ref.get()).data();
   if(saved)return {...saved,proofKey:ref.id||key(a,'identity',id)};
   const records=await maps.where('studentId','==',id).limit(101).get();
   if(records.size>100)fail('IDENTITY_MAPPING_LIMIT');
   const candidates=records.docs.map(d=>({...d.data(),proofKey:d.id})).filter(m=>m.academyId===a&&m.studentId===id&&!m.rowCorrectionOnly&&!m.daySchoolChoice&&m.verifiedBy&&m.revision&&m.identityRevision&&Number.isFinite(m.verifiedAt)&&m.entries?.length);
   return candidates.sort((a,b)=>b.verifiedAt-a.verifiedAt)[0]||null;
  },
  async synchronizeMappings(actor,source,plans,at){
   const dayRef=days.doc(key(actor.academyId,source.date,'day'));
   return db.runTransaction(async tx=>{
    const daySnap=await tx.get(dayRef),assignments={...(daySnap.data()?.assignments||{})};
    const rows=await Promise.all(plans.map(async p=>{
     const ref=maps.doc(key(actor.academyId,source.date,p.student.id)),linkRef=maps.doc(key(actor.academyId,'identity',p.student.id));
     const [oldSnap,proofSnap,linkSnap]=await Promise.all([tx.get(ref),tx.get(maps.doc(p.proof.proofKey)),tx.get(linkRef)]);
     const proof=proofSnap.data(),old=oldSnap.data();
     if(linkSnap.data()&&linkSnap.data().revision!==p.proof.revision)fail('MAPPING_CONFLICT');
     if(!proof||proof.revision!==p.proof.revision||proof.identityRevision!==p.student.identityRevision)fail('MAPPING_CONFLICT');
     const entries=p.entries.map(e=>({id:e.id,fingerprint:e.fingerprint}));
     const unchanged=old?.identityRevision===p.student.identityRevision&&old?.entries?.length===entries.length&&entries.every(e=>old.entries.some(x=>x.id===e.id&&x.fingerprint===e.fingerprint)&&assignments[hash(e.id)]?.studentId===p.student.id&&assignments[hash(e.id)]?.revision===old.revision);
     const value={academyId:actor.academyId,date:source.date,studentId:p.student.id,sourceRevision:source.revision,revision:require('node:crypto').randomUUID(),verifiedBy:proof.verifiedBy,verifiedAt:proof.verifiedAt,identityRevision:p.student.identityRevision,entries,sourceCapturedAt:source.capturedAt,syncedAt:at,syncedBy:actor.uid,reusedIdentity:true};
     if(proof.date==='identity' && proof.confirmedSourceSchool){
       value.identityLink={name:p.student.name,school:p.student.school,grade:p.student.grade,confirmedSourceSchool:proof.confirmedSourceSchool};
     }
     const sameAlias=(old?.identityLink?.confirmedSourceSchool||null)===(value.identityLink?.confirmedSourceSchool||null);
     if(old?.sourceCapturedAt>source.capturedAt && !(source.snapshotAt && unchanged && sameAlias))fail('SOURCE_CHANGED');
     return {p,ref,linkRef,old,value,unchanged:unchanged&&sameAlias,link:linkSnap.data()};
    }));
    for(const r of rows)if(!r.unchanged)for(const e of r.old?.entries||[]){
     const k=hash(e.id),owner=assignments[k];
     if(owner?.studentId===r.value.studentId&&owner.revision===r.old.revision&&owner.fingerprint===e.fingerprint)delete assignments[k];
    }
    for(const r of rows)if(!r.unchanged)for(const e of r.value.entries){const k=hash(e.id);if(assignments[k]&&assignments[k].studentId!==r.value.studentId)fail('ENTRY_ALREADY_ASSIGNED');assignments[k]={studentId:r.value.studentId,fingerprint:e.fingerprint,revision:r.value.revision};}
    const next={academyId:actor.academyId,date:source.date,assignments};bounded(next);
    for(const r of rows){
     if(!r.link)tx.set(r.linkRef,{academyId:actor.academyId,date:'identity',studentId:r.p.student.id,name:r.p.student.name,school:r.p.student.school,grade:r.p.student.grade,identityRevision:r.p.student.identityRevision,revision:r.p.proof.revision,verifiedBy:r.p.proof.verifiedBy,verifiedAt:r.p.proof.verifiedAt});
     if(!r.unchanged){tx.set(r.ref,r.value);tx.create(audit.doc(r.value.revision),{kind:'mapping-auto-refresh',...r.value});}
    }
    if(rows.some(r=>!r.unchanged))tx.set(dayRef,next);
   });
  },
  async saveMapping(value,expected,replacements=[]){
   bounded(value);const ref=maps.doc(key(value.academyId,value.date,value.studentId)),dayRef=days.doc(key(value.academyId,value.date,'day'));
   return db.runTransaction(async tx=>{const [oldSnap,daySnap]=await Promise.all([tx.get(ref),tx.get(dayRef)]),old=oldSnap.data(),day=daySnap.data()||{assignments:{}};
    if((old?.revision||null)!==expected)fail('MAPPING_CONFLICT');
    if(value.daySchoolChoice&&old?.sourceCapturedAt>value.sourceCapturedAt)fail('SOURCE_CHANGED');
    const assignments={...day.assignments};
    if(replacements.length){
     if(old?.sourceCapturedAt>value.sourceCapturedAt)fail('SOURCE_CHANGED');
     const owners=[...new Set(replacements.map(r=>r.ownerId))];
     const previous=await Promise.all(owners.map(async owner=>{
      const ownerRef=maps.doc(key(value.academyId,value.date,owner));
      return {owner,ownerRef,mapping:(await tx.get(ownerRef)).data()};
     }));
     for(const {owner,ownerRef,mapping} of previous){
      const removed=new Set();
      for(const row of replacements.filter(r=>r.ownerId===owner)){
       const k=hash(row.id),prior=assignments[k];
       if(prior?.studentId!==owner||prior.revision!==row.revision||prior.fingerprint!==row.fingerprint||
          mapping?.revision!==row.revision||mapping.sourceCapturedAt>value.sourceCapturedAt||
          !mapping.entries.some(e=>e.id===row.id&&e.fingerprint===row.fingerprint))fail('MAPPING_CONFLICT');
       removed.add(row.id);delete assignments[k];
      }
      const entries=mapping.entries.filter(e=>!removed.has(e.id)),revision=require('node:crypto').randomUUID();
      for(const e of entries){
       const prior=assignments[hash(e.id)];
       if(prior?.studentId!==owner||prior.revision!==mapping.revision||prior.fingerprint!==e.fingerprint)fail('MAPPING_CONFLICT');
       assignments[hash(e.id)]={...prior,revision};
      }
      tx.set(ownerRef,{...mapping,revision,entries,sourceCapturedAt:value.sourceCapturedAt});
     }
    }
    for(const e of old?.entries||[]){const k=hash(e.id);if(assignments[k]?.studentId===value.studentId)delete assignments[k];}
    for(const e of value.entries){const k=hash(e.id);if(assignments[k]&&assignments[k].studentId!==value.studentId)fail('ENTRY_ALREADY_ASSIGNED');assignments[k]={studentId:value.studentId,fingerprint:e.fingerprint,revision:value.revision};}
    const next={academyId:value.academyId,date:value.date,assignments};bounded(next);
    if(value.identityLink)tx.set(maps.doc(key(value.academyId,'identity',value.studentId)),{academyId:value.academyId,date:'identity',studentId:value.studentId,...value.identityLink,identityRevision:value.identityRevision,revision:value.revision,verifiedBy:value.verifiedBy,verifiedAt:value.verifiedAt});
    tx.set(ref,value);tx.set(dayRef,next);tx.create(audit.doc(value.revision),{kind:value.daySchoolChoice?'day-school-choice':replacements.length?'row-link-correction':'mapping',...(replacements.length?{replacements}:{}),...value});
   });
  },
  async saveClearance(value,expected,mappingRevision){
   bounded(value);const id=key(value.academyId,value.date,value.studentId),ref=reviews.doc(id);
   return db.runTransaction(async tx=>{const [oldSnap,mappingSnap]=await Promise.all([tx.get(ref),tx.get(maps.doc(id))]);
    if((oldSnap.data()?.revision||null)!==expected)fail('REVIEW_CONFLICT');
    if(mappingSnap.data()?.revision!==mappingRevision)fail('MAPPING_CHANGED');
    tx.set(ref,value);tx.create(audit.doc(value.revision),{kind:'clearance',...value});
   });
  }
 };
}
module.exports={firestoreReviewStore};
