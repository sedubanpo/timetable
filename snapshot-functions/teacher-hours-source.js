'use strict';
// Read the archived timetable only. No source refresh, sheet writes, phone numbers or staff memos.
const core=require('./core');
const {studentNameKey,studentNameSpellings,isOperatingSheet,parseLessonHeader}=require('./alimtalk-contract');
const {selectSourceSheet}=require('./alimtalk-source');
const {buildScheduleHoursRows}=require('./hours-grid');
const {readTimesheetRows,isNonStudent,attendanceLabels}=require('./hours-import.cjs');
const {roster}=require('./teacher-confirmations');
const {fail,hash,keyName,kinds,studentOptions,safeName,choices,originKind}=require('./teacher-hours-domain');

async function verifyTeacher(db,account){
  const key=keyName(account.name);
  if(!key||!account.uid)fail('FORBIDDEN');
  const matches=(await roster(db,new Set([key]))).filter(p=>p.name===key);
  if(matches.length!==1||matches[0].uid!==account.uid||matches[0].full)fail('TEACHER_CHANGED');
  const teacher=matches[0].label.replace(/선생님$|T$/i,'').trim();
  if(!/^[가-힣a-zA-Z0-9 ()·ㆍ•]{1,40}$/.test(teacher))fail('TEACHER_CHANGED');
  return teacher;
}
const fields=['name','studentName','school','schoolName','grade','status','isDeleted','deletedAt','disabled',
  'isAlias','mergedInto','canonicalStudentId','identityStatus','campusId','active','isActive','graduation.hidden',
  'firstAttendanceDate','firstAttendedAt'];
async function directory(db,uid,secret,names){
  const keys=[...new Set(names.map(studentNameKey).filter(safeName))];
  if(keys.length>100)fail('INVALID_DATA');
  const terms=[...new Set(keys.flatMap(studentNameSpellings))], students=new Map();
  for(let i=0;i<terms.length;i+=30){
    const term=terms.slice(i,i+30);
    const batches=await Promise.all(['name','studentName'].map(field=>
      db.collection('students').where(field,'in',term).select(...fields).limit(151).get()));
    for(const result of batches){
      if(result.size>150)fail('INVALID_DATA');
      for(const doc of result.docs){
        const s=doc.data();
        if(!keys.includes(studentNameKey(s.name||s.studentName)))continue;
        students.set(doc.id,{...s,id:doc.id,firstAttendanceDate:String(s.firstAttendanceDate||s.firstAttendedAt||'').slice(0,10)});
      }
    }
  }
  return studentOptions([...students.values()],uid,secret);
}
function archived(snapshot,doc,now){
  // A saved historical day must pass the normal grid/owner/size checks at its
  // capture time. The live timetable's 24-hour freshness check stays unchanged.
  if(!snapshot||snapshot.sheet!==doc.sheet||snapshot.date!==doc.date||snapshot.capturedAt!==doc.capturedAt||
      snapshot.capturedAt>now+60000||doc.id!==core.key(doc.sheet,doc.date))fail('SNAPSHOT_INVALID');
  core.validate(snapshot,snapshot.capturedAt);
  return snapshot;
}
function recoverRemoteOwners(snapshot){
  // Older archives omitted the owner on Zoom blocks. Accept only a single,
  // complete first-line remote header. Never override an existing assignment.
  let copy;
  for(let h=8;h<=23;h++){
    snapshot.data.grid[h].forEach((cell,i)=>{
      if(snapshot.owners[h][i].length||cell.length<2||!/(줌|zoom|온라인|비대면)/i.test(cell[0]))return;
      const head=parseLessonHeader(cell[0]);
      if(!head?.teacher||!head.subject||head.note||!/[가-힣A-Za-z]\s*T$/.test(cell[0].trim())||
         !/^(?:줌|zoom|비대면|온라인)(?:\s*(?:개별(?:정규)?|[1-9]\d*:1|특강))?$/i.test(head.type)||
         cell.slice(1).some(s=>parseLessonHeader(s)))return;
      if(!copy)copy={...snapshot,owners:{...snapshot.owners}};
      if(copy.owners[h]===snapshot.owners[h])copy.owners[h]=snapshot.owners[h].slice();
      copy.owners[h][i]=[head.teacher];
    });
  }
  return copy||snapshot;
}
function rowsForOwner(snapshot,teacher){
  // Filter by verified owner *and* parsed teacher before any projection to a client.
  const name=keyName(teacher);
  if(!name)fail('TEACHER_CHANGED');
  const projected=core.project(recoverRemoteOwners(snapshot),{full:false,name},'',false,snapshot.capturedAt);
  // Restore the actual header for server-side checks, e.g. skipping a 휴강 column.
  projected.data.headers=snapshot.data.headers;
  const rows=buildScheduleHoursRows(projected.data,snapshot.sheet,true,snapshot.date)
    .filter(r=>keyName(r.TR)===keyName(teacher)&&!isNonStudent(r['이름'])&&r.review!=='수업 정보가 한 칸에 여러 개 있습니다.');
  return rows;
}
function toRow(record,meta){
  const read=readTimesheetRows(1,(_,k)=>k==='수업일'?meta.date:k==='참고'?'':record[k],
    '시간표 매니저_'+meta.date+'.xlsx',Number(meta.date.slice(0,4)),meta.sheet);
  const parsed=read.rows[0],lesson=parsed?.lesson;
  if(!lesson||!lesson.start||!lesson.end||lesson.start>=lesson.end)return null;
  const parts=lesson.className.split('-');
  parts.pop();
  const type=parts.pop()||'개별';
  const subject=parts.join('-');
  if(!subject||subject==='자습'||subject==='식사')return null;
  const sourceStatus=Object.values(attendanceLabels).includes(lesson.status)?lesson.status:'확인 필요';
  return {name:studentNameKey(parsed.name),schoolGrade:parsed.school||'',subject,type,start:lesson.start,
    end:lesson.end,kind:'',note:'',token:'',originalDate:'',sourceStatus,
    check:Boolean(record.review||record.marked||parsed.errors.length||sourceStatus==='확인 필요')};
}
function recordKey(r){
  return JSON.stringify([studentNameKey(r.name),r.schoolGrade,r.subject,r.type==='개별정규'?'개별':r.type,r.start,r.end]);
}
async function attachPrivateRecords(db,uid,date,rows){
  const owner=db.collection('liveTimetableAttendanceTeachers').doc(uid);
  const saved=await owner.collection('days').doc(date).collection('lessons').limit(1501).get();
  if(saved.size>1500)fail('SOURCE_INCOMPLETE');
  const records=new Map();
  for(const doc of saved.docs){
    const item=doc.data();
    if(!item.lesson)continue;
    const key=recordKey(item.lesson);
    records.set(key,records.has(key)?null:item);
  }
  for(const r of rows){
    const item=records.get(recordKey(r));
    if(!item)continue;
    const kind=kinds.find(k=>attendanceLabels[k]===item.status);
    if(!kind&&!item.status&&!item.note)continue;
    r.kind=kind||'';r.note=String(item.note||'').slice(0,500);r.fromAttendance=true;
    if(!kind&&item.status){
      r.check=true;
      r.sourceStatus=['지각','시간 변경'].includes(item.status)?item.status:'확인 필요';
    }
    if(originKind[kind]&&item.link?.status===attendanceLabels[originKind[kind]])r.originalDate=item.link.date;
  }
}
function makeSource(db,secret,now=Date.now){
  const archive=db.collection(core.COLLECTION);
  if(!countCaches.has(db))countCaches.set(db,new Map());
  const counts=countCaches.get(db);
  async function metadata(start,end,limit=180,tx){
    const query=archive.where('date','>=',start).where('date','<=',end).orderBy('date','desc')
      .select('date','sheet','capturedAt').limit(limit+1);
    const snap=await (tx?tx.get(query):query.get());
    if(snap.size>limit)fail('SOURCE_INCOMPLETE');
    const byDate=new Map();
    for(const s of snap.docs){
      const d=s.data();
      if(!isOperatingSheet(d.sheet))continue;
      if(!byDate.has(d.date))byDate.set(d.date,[]);
      byDate.get(d.date).push({...d,id:s.id});
    }
    const metas=[],skipped=[];
    for(const [date,docs] of byDate){
      try{
        const selected=selectSourceSheet(docs.map(d=>d.sheet),date,Date.parse(date+'T03:00:00Z'));
        if(docs.length!==1||docs[0].sheet!==selected)fail('SNAPSHOT_INVALID');
        metas.push(docs[0]);
      }catch{skipped.push(date);}
    }
    return {metas,skipped};
  }
  async function read(meta,tx){
    const ref=archive.doc(meta.id);
    const raw=(await (tx?tx.get(ref):ref.get())).data();
    if(!raw||raw.capturedAt!==meta.capturedAt)fail('SNAPSHOT_CHANGED');
    let snapshot;
    try{
      snapshot=JSON.parse(raw.json);
      archived(snapshot,meta,now());
    }catch{fail('SNAPSHOT_INVALID');}
    return snapshot;
  }
  async function load(uid,teacher,date){
    const {metas,skipped}=await metadata(date,date);
    if(skipped.length)fail('SNAPSHOT_AMBIGUOUS');
    if(!metas.length)return {rows:[],available:false};
    const meta=metas[0],snapshot=await read(meta);
    const raw=rowsForOwner(snapshot,teacher);
    const rows=raw.map(r=>toRow(r,meta)).filter(Boolean);
    if(rows.length>100)fail('TOO_MANY_ROWS');
    const [,list]=await Promise.all([attachPrivateRecords(db,uid,date,rows),directory(db,uid,secret,rows.map(r=>r.name))]);
    for(const row of rows){
      const options=choices(list.get(row.name)||[]);
      row.options=options;
      // A school from a previous grade or a homonym must be confirmed manually.
      if(options.length===1&&(!row.schoolGrade||row.schoolGrade===options[0].schoolGrade))Object.assign(row,options[0]);
    }
    return {rows:rows.sort((a,b)=>a.start.localeCompare(b.start)||a.name.localeCompare(b.name,'ko')),
      date,available:true,sheet:meta.sheet,capturedAt:meta.capturedAt};
  }
  async function assignments(teacher,start,end,includeStudents=false){
    const {metas,skipped}=await metadata(start,end);
    const result=[];
    // The login reminder caches numbers only. Names are projected anew, only
    // for the month actually opened by the verified instructor.
    for(let idx=0;idx<metas.length;idx+=4){
      await Promise.all(metas.slice(idx,idx+4).map(async meta=>{
        const key=hash([meta.id,meta.capturedAt,keyName(teacher)]);
        let count=counts.get(key),students;
        if(count===undefined||includeStudents){
          try{
            const snapshot=await read(meta);
            const rows=rowsForOwner(snapshot,teacher).map(r=>toRow(r,meta)).filter(Boolean);
            count=rows.length;
            if(includeStudents)students=rows.map(calendarEntry);
            if(counts.size>=2000)counts.delete(counts.keys().next().value);
            counts.set(key,count);
          }catch(error){
            if(!['SNAPSHOT_INVALID','SNAPSHOT_CHANGED','INVALID_SNAPSHOT'].includes(error.code))throw error;
            skipped.push(meta.date);return;
          }
        }
        if(count)result.push({date:meta.date,assigned:count,...(students?{students}:{})});
      }));
    }
    return {days:result.sort((a,b)=>a.date.localeCompare(b.date)),skipped:skipped.sort()};
  }
  // Find nonempty ranges using indexed metadata, including gaps between terms.
  async function lastBefore(day){
    const result=await archive.where('date','<',day).orderBy('date','desc').select('date').limit(1).get();
    return result.docs[0]?.data().date||'';
  }
  // Read each day's archive once for the entire staff. Never persist a dashboard
  // or turn a missing, changed or ambiguous snapshot into zero expected classes.
  async function assignmentCounts(start,end,tx){
    const {metas,skipped}=await metadata(start,end,180,tx);
    const days=new Map(skipped.map(day=>[day,{issue:'ambiguous'}]));
    for(let i=0;i<metas.length;i+=3){
      await Promise.all(metas.slice(i,i+3).map(async meta=>{
        let snapshot;
        try{snapshot=await read(meta,tx);}
        catch(e){
          if(!['SNAPSHOT_CHANGED','SNAPSHOT_INVALID','INVALID_SNAPSHOT'].includes(e.code))throw e;
          days.set(meta.date,{issue:'invalid'});return;
        }
        const all=buildScheduleHoursRows(snapshot.data,meta.sheet,true,meta.date);
        const names=new Set(all.filter(r=>!isNonStudent(r['이름'])).map(r=>keyName(r.TR)).filter(Boolean));
        const assigned=new Map();
        for(const name of names){
          const count=rowsForOwner(snapshot,name).map(r=>toRow(r,meta)).filter(Boolean).length;
          if(count)assigned.set(name,count);
        }
        days.set(meta.date,{assigned,capturedAt:meta.capturedAt});
      }));
    }
    return days;
  }
  async function checkAssignments(date){
    const {metas,skipped}=await metadata(date,date);
    if(skipped.length)fail('SNAPSHOT_AMBIGUOUS');
    if(!metas.length)fail('NOT_FOUND');
    const meta=metas[0],snapshot=await read(meta);
    const rows=buildScheduleHoursRows(snapshot.data,meta.sheet,true,date).filter(r=>!isNonStudent(r['이름']));
    const teachers=new Set(rows.map(r=>keyName(r.TR)).filter(Boolean));
    const people=await roster(db,teachers);
    const groups=[];
    for(const name of teachers){
      const matches=people.filter(p=>p.name===name);
      if(matches.length!==1)continue;
      const person=matches[0];
      const assigned=rowsForOwner(snapshot,person.name).map(r=>toRow(r,meta)).filter(Boolean);
      if(assigned.length)groups.push({person,assigned});
    }
    return {date,sheet:meta.sheet,capturedAt:meta.capturedAt,groups,rawCount:rows.length};
  }
  return {load,assignments,lastBefore,checkAssignments,assignmentCounts,logos:()=>schoolLogos(db,now),lookup:(uid,names)=>directory(db,uid,secret,names),
    teacher:account=>verifyTeacher(db,account)};
}
// No memo, student key, private attendance, contact or token on the calendar.
function calendarEntry({name,schoolGrade,start,end,subject,type}){
  return {name,schoolGrade,start,end,subject,type};
}
const countCaches=new WeakMap();
const iconCaches=new WeakMap();
async function schoolLogos(db,now){
  // Reuse the intranet's latest active SCHOOL entry. No employee icons or
  // upload metadata leave the server. Missing icons must never block entry.
  const cached=iconCaches.get(db);
  if(cached?.until>now())return cached.value;
  const value=(async()=>{
    const snap=await db.collection('sharedIconAssets').where('lookupKey','>=','school:')
      .where('lookupKey','<','school;').select('lookupKey','aliases','category','imageUrl','downloadURL','status','updatedAt').get();
    const latest=new Map();
    const time=x=>x?.updatedAt?.toMillis?.()||Date.parse(x?.updatedAt)||0;
    for(const doc of snap.docs){
      const data=doc.data();
      if(data?.lookupKey?.startsWith('school:')&&time(data)>=time(latest.get(data.lookupKey)))latest.set(data.lookupKey,data);
    }
    const images=[];
    for(const x of latest.values()){
      if(x.category!=='SCHOOL'||String(x.status||'ACTIVE').toUpperCase()!=='ACTIVE')continue;
      try{
        const url=new URL(x.imageUrl||x.downloadURL);
        if(url.protocol!=='https:'||url.host!=='firebasestorage.googleapis.com'||url.username||url.password||
           !/^\/v0\/b\/fir-lms-prod\.firebasestorage\.app\/o\/shared-icons\/schools\//.test(decodeURIComponent(url.pathname)))continue;
        const names=[x.lookupKey.slice(7),...(Array.isArray(x.aliases)?x.aliases:[])];
        images.push({names:[...new Set(names.filter(s=>typeof s==='string'&&s.trim()&&s.length<=60))],url:url.href});
      }catch{/* Invalid icon: use the school's initial instead. */}
    }
    return images;
  })().catch(()=>{iconCaches.delete(db);return [];});
  iconCaches.set(db,{until:now()+300000,value});
  return value;
}
module.exports={makeSource,verifyTeacher,directory,rowsForOwner,archived,calendarEntry};
