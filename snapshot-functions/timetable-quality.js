'use strict';
const crypto = require('node:crypto');
const rules = require('./alimtalk-contract');
const core = require('./core');
const {selectSourceSheet,validateSourceExport} = require('./alimtalk-source');
const fail = code => {throw Object.assign(new Error(code), {code});};
const fields = ['name','studentName','school','schoolName','grade','status','isDeleted','deletedAt','disabled',
  'isAlias','mergedInto','canonicalStudentId','identityStatus','campusId','active','isActive','graduation.hidden'];

// Use stable document IDs for uniqueness, never export the IDs or family/contact fields.
function projectStudents(docs) {
  const groups = new Map(), directory = [], ambiguous = [];
  for (const doc of docs) {
    const d = doc.data();
    if ((d.campusId && d.campusId !== 'banpo') || d.isDeleted || d.deletedAt || d.disabled ||
        d.isAlias || d.identityStatus === 'ALIAS' || d.mergedInto || d.status === 'MERGED' ||
        (d.canonicalStudentId && d.canonicalStudentId !== doc.id)) continue;
    const name = rules.studentNameKey(d.name || d.studentName);
    if (!/^[가-힣A-Za-z]{2,25}$/.test(name)) continue;
    if (!groups.has(name)) groups.set(name,new Map());
    groups.get(name).set(doc.id,d);
  }
  for (const [name,group] of groups) {
    const active = [...group.values()].filter(d => ['ACTIVE','RETURNED'].includes(d.status) &&
      d.active !== false && d.isActive !== false && !d.graduation?.hidden);
    if (!active.length) continue;
    if (group.size !== 1) {ambiguous.push(name);continue;}
    const d = active[0];
    const grade = rules.directorySchoolKey(d.school || d.schoolName,d.grade);
    if (/^[가-힣A-Za-z0-9·-]{2,42}$/.test(grade)) directory.push([name,grade]);
  }
  return {directory:directory.sort((a,b)=>a[0].localeCompare(b[0],'ko')),ambiguous};
}
// A formula may look up only the exact name already typed on its own row.
// No client-supplied directory, list request, contact fields or response IDs.
async function matchingGrades(db,names) {
  const keys = [...new Set(names.filter(n=>/^[가-힣A-Za-z]{2,25}$/.test(n)))];
  if (keys.length>500) fail('CANDIDATE_LIMIT');
  const terms = [...new Set(keys.flatMap(n=>rules.studentNameSpellings(n)))], docs = new Map();
  for (let i=0;i<terms.length;i+=30) {
    const snap = await db.collection('students').where('name','in',terms.slice(i,i+30)).select(...fields).limit(151).get();
    if (snap.size>150) fail('CANDIDATE_LIMIT');
    for(const doc of snap.docs)docs.set(doc.id,doc);
  }
  const {directory,ambiguous}=projectStudents([...docs.values()]);
  return new Map([...directory,...ambiguous.map(n=>[n,'?'])]);
}
function sheetSchool({db,sourceSecret,now=Date.now}) {
  return async (req,res)=>{
    res.set('Cache-Control','no-store');
    try {
      const {body,signature}=req.body||{};
      if (req.method!=='POST'||req.headers.origin||typeof body!=='string'||body.length>300||
          typeof signature!=='string'||signature.length!==43||typeof sourceSecret!=='string'||sourceSecret.length<32) fail('FORBIDDEN');
      const expected=crypto.createHmac('sha256',sourceSecret).update('school-v1\n'+body).digest('base64url');
      if(!/^[a-zA-Z0-9_-]{43}$/.test(signature)||!crypto.timingSafeEqual(Buffer.from(expected),Buffer.from(signature)))fail('FORBIDDEN');
      const {at,name,nonce}=JSON.parse(body);
      if(!Number.isFinite(at)||Math.abs(at-now())>60000||!/^[a-z0-9-]{36}$/.test(nonce)||
        typeof name!=='string'||!/^[가-힣A-Za-z]{2,25}$/.test(name)) fail('FORBIDDEN');
      const grade=(await matchingGrades(db,[name])).get(name);
      return res.status(200).json({grade:grade&&grade!=='?'?grade:''});
    } catch(error) {return res.status(error.code==='FORBIDDEN'?403:503).json({code:'SCHOOL_UNAVAILABLE'});}
  };
}
function qualityService({db,authorize,store,request,sourceUrl,sourceSecret,now=Date.now}) {
  async function signed(args,signal) {
    if (typeof sourceSecret!=='string' || sourceSecret.length<32) fail('SOURCE_NOT_CONFIGURED');
    const body = JSON.stringify({...args,nonce:crypto.randomUUID(),at:now()});
    const signature = crypto.createHmac('sha256',sourceSecret).update('quality-v1\n'+body).digest('base64url');
    const timeout=AbortSignal.timeout(45000);
    let out;
    try {
      const response = await request(sourceUrl,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'quality_v1',body,signature}),signal:signal?AbortSignal.any([signal,timeout]):timeout});
      if (!response.ok) fail('REVIEW_UNAVAILABLE');
      out = await response.json();
    } catch {
      fail(signal?.aborted?'ABORTED':timeout.aborted?'SOURCE_TIMEOUT':'REVIEW_UNAVAILABLE');
    }
    if (!out?.ok) fail(/^[A-Z_]{1,42}$/.test(out?.error)?out.error:'REVIEW_UNAVAILABLE');
    return out;
  }
  async function review(session,input) {
    const actor = await authorize(session);
    if (actor.academyId !== 'banpo' || !actor.active || !actor.canSendTimetable) fail('FORBIDDEN');
    const {op,date,sheet} = input;
    if (!['review','new','sync','set'].includes(op) || !rules.validDate(date)) fail('INVALID_REQUEST');
    if (op!=='new' && (typeof sheet!=='string'||sheet.length>100||core.dateForSheet(sheet,now())!==date)) fail('INVALID_SHEET');
    if (op==='new' && actor.role!=='ADMIN') fail('FORBIDDEN');
    await store.rate(actor.uid,'timetableQuality:'+op,now(),op==='new'?4:20);
    const args = {op,date,sheet};
    if (op==='sync') {
      args.force = input.force===true;

    }
    if (op==='set') {
      if (date<'2026-12-29') fail('INVALID_DATE');
      const {gid,revision,etag,cell,key,state,start,end}=input;
      if (!Number.isSafeInteger(gid) || !/^content-v1-[a-f0-9]{64}$/.test(revision) ||
          !/^[A-Za-z0-9_-]{24}$/.test(etag)||!/^[A-Z]{1,3}\d{1,4}$/.test(cell) ||
          !['','확정','미확정','확인 필요'].includes(state) || (state && !/^[A-Za-z0-9_-]{24}$/.test(key)) ||
          [start,end].some(t=>typeof t!=='string'||(t&&!/^\d\d:\d\d$/.test(t))) ||
          (start||end) && (!start || !end || state!=='확정')) fail('INVALID_REQUEST');
      Object.assign(args,{gid,revision,etag,cell,key,state,start,end});
    }
    const result=await signed(args);
    if (op!=='new') {
      // Only compare names in this authenticated day's timetable. No master list is materialised.
      const slots=result.slots||[];
      try {
        const grades=await matchingGrades(db,slots.map(row=>row.name));
        const lookup={intranet:0,legacy:0,manual:0,missing:0,matched:0};
        for (const row of slots) {
          const type=['intranet','legacy','manual'].includes(row.schoolSource)?row.schoolSource:'missing';
          lookup[type]++;
          const found=grades.get(row.name);
          const title=!found?'재원생 명부에서 이름·학교 확인 필요':found==='?'?'인트라넷 동명이인 · 자동 선택 안 함':
            found!==row.school?'인트라넷과 학교·학년이 다릅니다.':'';
          if(!title&&type==='intranet')lookup.matched++;
          if(title)result.issues.push({cell:row.schoolCell,level:'check',title,context:row.context,peer:row.cell});
          delete row.school;
        }
        result.students=grades.size;result.synced=now();result.schoolLookup=lookup;
      } catch {
        for (const row of slots) delete row.school;
        result.issues.unshift({cell:'A1',level:'check',title:'인트라넷 조회 지연 · 다시 확인해 주세요.'});
        result.synced=0;
      }
    }
    if (op!=='review') console.info('timetableQuality',{actor:actor.uid,date,op,cell:args.cell||'',gid:result.gid});
    return {...result,canCreate:actor.role==='ADMIN'};
  }
  // A saved preview must still match the current source. Live reads obtain
  // the grid and the pupil-specific checks from a single signed sheet read.
  async function noticeSource({sheet,date,signal},withGrid) {
    const started=now();
    if(!sheet||selectSourceSheet([sheet],date,started)!==sheet)fail('SOURCE_SHEET_UNCONFIRMED');
    for(let attempt=0;attempt<2;attempt++){
      if(signal?.aborted)fail('ABORTED');
      try {
        const check=await signed({op:'gate',scope:'lessons',date,sheet,withGrid},signal);
        if(signal?.aborted)fail('ABORTED');
        if(!check.version||!Array.isArray(check.heldNames)||check.heldNames.some(n=>typeof n!=='string'||!n))fail('SOURCE_INCOMPLETE');
        const held=new Set(check.heldNames.map(rules.studentNameKey));
        const grid=withGrid?validateSourceExport(check,sheet,date,started,now()):undefined;
        if(grid&&grid.data.version!==check.version)fail('LIVE_CHANGED');
        return {sheet,version:check.version,held,grid};
      } catch(error) {
        if(error.code==='AMBIGUOUS_SHEET')fail('SOURCE_SHEET_UNCONFIRMED');
        if(error.code==='INVALID_SHEET')fail(withGrid?'SOURCE_SHEET_REMOVED':'SNAPSHOT_OUTDATED');
        // Retry only a short, unsuccessful source read. Never replay a send or a write.
        if(attempt||now()-started>10000||!['REVIEW_UNAVAILABLE','REVIEW_FAILED'].includes(error.code))throw error;
      }
    }
  }
  return {review,noticeSource};
}
module.exports={qualityService,projectStudents,matchingGrades,sheetSchool};
