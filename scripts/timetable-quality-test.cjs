'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const path=require('node:path');
const {qualityService,projectStudents}=require('../snapshot-functions/timetable-quality');
const day='2026-12-31',title='12/31(목)',now=Date.parse(day+'T00:00:00Z');
function setup(){
 const u={DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'},computeDigest:(alg,s)=>crypto.createHash(alg).update(s).digest(),
  computeHmacSha256Signature:(s,k)=>crypto.createHmac('sha256',k).update(s).digest(),base64EncodeWebSafe:b=>Buffer.from(b).toString('base64url')};
 const gas=vm.createContext({Utilities:u});
 for(const filename of ['assets/alimtalk-contract.js','Code.gs','AttendanceRoster.gs','TimetableQuality.gs']){
  const file=process.env.GAS_TEST_DIR?path.join(process.env.GAS_TEST_DIR,filename.replace(/\.gs$/,'.js')):path.join(__dirname,'..',filename);
  vm.runInContext(fs.readFileSync(file,'utf8'),gas);
 }
 const rows=[[title,'등원','메모생','','','결석','','','','특이사항'],['시간','1관-1강의실','','','','1강의실','','','','2강의실'],
 ['오전 10:00','수학','개별','교사T','','수학','개별','다른T','','수학','개별','교사T'],
 ['~11:00','예시생','가상고1','정규','12/24(목)확정','예시생','가상고1','정규','','테스트생','가상중1','정규','10:30']].map(row=>Array.from({length:23},(_,i)=>row[i]||''));
 rows[0][21]='발송 상태';rows[0][22]='미확정';
 return {gas,rows};
}
test('active Banpo lookup excludes ambiguous, inactive, merged, out-of-scope and incomplete identities',()=>{
 const docs=['가상생','모호생','모호생','제외생','휴원생','다른생','미정생','국제생B'].map((name,i)=>({id:'id'+i,data:()=>({name,school:i===7?'브랭섬':'서울고',grade:i===7?'G7':i===6?'':'2',status:i===4?'PAUSED':'ACTIVE',isAlias:i===3,campusId:i===5?'elsewhere':'banpo',phone:'private'})}));
 const out=projectStudents(docs);
 assert.deepEqual(out,{directory:[['가상생','서울고2'],['국제생b','브랭섬G7']],ambiguous:['모호생']});
});
test('audit links correct source columns, pre-header notes excluded, works with both template styles',()=>{
 const {gas,rows}=setup();
 const f=rows.map(r=>r.map(()=>'')),dv=rows.map(r=>r.map(()=>true));
 f[3][2]='=IFERROR(VLOOKUP(B4, \'업무\'!$F$3:$G$704, 2, FALSE), " ")';
 f[3][6]='=IF(F4="","",IFERROR(TT_SCHOOL(F4,$X$1),""))';
 dv[3][11]=null;
 const before=JSON.stringify(rows),out=gas.tqAudit_(day,rows,f,dv,{}, {},{},rows);
 assert.equal(out.slots.length,3);assert.equal(out.blocked,true);
 for(const cell of ['F2','F4','L4','E4','M4','W1','L3'])assert.ok(out.issues.some(v=>v.cell===cell),cell);
 assert(!out.issues.some(v=>/수식/.test(v.title)&&['C4','G4'].includes(v.cell)));
 assert(!JSON.stringify(out).includes('메모생'));assert.equal(JSON.stringify(rows),before);
 assert.equal(gas.tqStatus_([[]],day),'미확정');assert.equal(gas.tqStatus_([[]],'2026-12-30'),'기존 양식');
});
test('explicit time is a read projection only. Header, name, grade, status, move and note changes invalidate it',()=>{
 const {gas,rows}=setup(),o={B4:{r:3,c:1,h:2,key:gas.tqPosition_(rows,2,3,1),state:'확정',start:'10:30',end:'11:00'}};
 const out=gas.tqApply_(rows,o);
 assert.match(out.values[3][4],/10:30-11:00/);
 assert.equal(rows[3][4],'12/24(목)확정');assert.equal(out.stale.length,0);
 assert.equal(gas.TimetableAlimtalk.readTimeNote(out.values[3][4],'정규',day).ranges.length,1);
 for(const [r,c] of [[1,1],[2,0],[2,3],[3,1],[3,2],[3,3],[3,4]]){
   const copy=structuredClone(rows);copy[r][c]+='수정';assert.equal(gas.tqApply_(copy,o).stale[0],'B4');
 }
 assert(!gas.tqTime_('10:15','11:00',10));assert(!gas.tqTime_('12:00','13:00',10));
 assert(gas.tqTime_('23:00','24:00',23));assert(!gas.tqTime_('10:30','10:30',10));
});
test('signed gate fails closed on stale snapshot, pending lesson, unconfirmed day and invalid signatures',async()=>{
 const {gas}=setup(),key='synthetic-test-credential-only-not-a-production-key';
 let out={ok:true,state:'미확정',blocked:true,version:'new'};
 const api=qualityService({now:()=>now,sourceSecret:key,request:async(_,o)=>{
  const env=JSON.parse(o.body);
  assert.equal(env.signature,crypto.createHmac('sha256',key).update('quality-v1\n'+env.body).digest('base64url'));
  assert.throws(()=>gas.tqRequest_({...env,signature:'invalid'},key),/UNAUTHORIZED/);
  return {ok:true,json:async()=>out};
 }});
 const snap={sheet:title,data:{version:'saved'}};
 await assert.rejects(api.gate(snap,day),/DAY_NOT_CONFIRMED/);
 out.state='확정';await assert.rejects(api.gate(snap,day),/DAY_NOT_CONFIRMED/);
 out.blocked=false;await assert.rejects(api.gate(snap,day),/SNAPSHOT_OUTDATED/);
 snap.data.version='new';await api.gate(snap,day);
});
test('no anonymous, teacher, or arbitrary projection writes',async()=>{
 const no=qualityService({authorize:async()=>({active:true,academyId:'banpo',role:'INSTRUCTOR'})});
 await assert.rejects(no.review({},{op:'sync',date:day,sheet:title}),/FORBIDDEN/);
 const desk=qualityService({authorize:async()=>({active:true,academyId:'banpo',role:'STAFF',canSendTimetable:true})});
 await assert.rejects(desk.review({},{op:'new',date:day}),/FORBIDDEN/);
 await assert.rejects(desk.review({},{op:'gate',date:day}),/INVALID_REQUEST/);
});
test('school endpoint accepts only a fresh signed single lookup, queries only typed spelling, emits only grade',async()=>{
 const db={collection:c=>({where:(field,op,terms)=>{
  assert.equal(c,'students');assert.equal(field,'name');assert.equal(op,'in');assert.deepEqual(terms,['가상생b','가상생B']);
  return {select:(...fields)=>{assert(!fields.some(k=>/phone|contact/i.test(k)));return {limit:()=>({get:async()=>({size:1,docs:[{id:'id',data:()=>({name:'가상생B',status:'ACTIVE',school:'가상중',grade:'3'})}]})})};}};
 }})};
 const key='credential-only-for-local-fixtures-000',fn=require('../snapshot-functions/timetable-quality').sheetSchool({db,sourceSecret:key,now:()=>now});
 const body=JSON.stringify({name:'가상생b',at:now,nonce:crypto.randomUUID()});
 const signature=crypto.createHmac('sha256',key).update('school-v1\n'+body).digest('base64url');
 async function call(body,sig=signature,origin){let code,answer;await fn({method:'POST',headers:{origin},body:{body,signature:sig}},{set(){},status(n){code=n;return this;},json(v){answer=v;}});return [code,answer];}
 assert.deepEqual(await call(body),[200,{grade:'가상중3'}]);
 assert.equal((await call(body,'abc'))[0],403);assert.equal((await call(body,signature,'https://example.com'))[0],403);
 assert.equal((await call(body+' '))[0],403);
});
test('custom formula verifies the active row and never looks up an empty or different name',()=>{
 const {gas}=setup();
 let hits=0;
 const range={getNumRows:()=>1,getNumColumns:()=>1,getRow:()=>4,getColumn:()=>3,getFormula:()=>'=IF(TRIM(B4)="","",IFERROR(TT_SCHOOL(B4,$X$1),""))',
  getSheet:()=>({getSheetId:()=>1,getName:()=>title,getRange:(r,c)=>({getDisplayValue:()=>r===2?'1관-1강의실':c===1?'~11:00':'예시생'})})};
 gas.SpreadsheetApp={getActiveRange:()=>range};gas.CacheService={getScriptCache:()=>({get:()=>null,put(){}})};
 gas.PropertiesService={getScriptProperties:()=>({getProperty:()=>'local-synthetic-credential-0000000000'})};
 gas.Utilities.getUuid=crypto.randomUUID;
 gas.UrlFetchApp={fetch:(url,o)=>{hits++;assert.equal(JSON.parse(JSON.parse(o.payload).body).name,'예시생');return {getResponseCode:()=>200,getContentText:()=>'{"grade":"가상중2"}'};}};
 assert.equal(gas.TT_SCHOOL(''),'');assert.equal(gas.TT_SCHOOL('다른생'),'');assert.equal(hits,0);
 assert.equal(gas.TT_SCHOOL('예시생'),'가상중2');assert.equal(hits,1);
});
test('staff sheet review uses the full lesson read deadline, other actions retain their short timeout',async()=>{
 const {createHandler}=require('../snapshot-functions/alimtalk-http');
 const slow=async()=>{await new Promise(ok=>setTimeout(ok,25));return {ok:true};};
 const handle=createHandler({allowedOrigins:['https://example.com'],review:{inspect:slow},delivery:{},batch:{timetableQuality:slow},deadline:4,lessonRequestDeadline:1800});
 const run=async action=>{
  const reply={code:200,set(){},status(n){this.code=n;return this;},json(v){this.v=v;}};
  await handle({method:'POST',headers:{'content-type':'application/json'},body:{action,input:{op:'review'}}},reply);
  return [reply.code,reply.v];
 };
 assert.deepEqual(await run('timetableQuality'),[200,{ok:true}]);
 assert.equal((await run('inspect'))[0],504);
});
test('reused legacy slots switch only the adjacent legacy lookup after a staff edit to one student cell',()=>{
 const {gas}=setup();
 let formula='=IFERROR(VLOOKUP(B92, \'업무\'!$F$3:$G$704, 2, FALSE), " ")', name='새학생', writes=[];
 const grade={getFormula:()=>formula,setFormula:v=>writes.push(v),isPartOfMerge:()=>false};
 let room='3관  1강의실',time='',tab=title;
 const sheet={getName:()=>tab,getRange:(r,c)=>r===2?{getDisplayValue:()=>room}:c===1?{getDisplayValue:()=>time}:grade};
 const range={getNumRows:()=>1,getNumColumns:()=>1,getRow:()=>92,getColumn:()=>2,getDisplayValue:()=>name,getSheet:()=>sheet};
 const edit=()=>gas.onEdit({range,oldValue:'기존생',value:name});
 edit();assert.deepEqual(writes,['=IF(TRIM(B92)="","",IFERROR(TT_SCHOOL(B92,$X$1),""))']);
 name='';formula='=IF(B92="","",IFERROR(VLOOKUP(B92,\'업무\'!$F$3:$G$704,2,FALSE),""))';edit();assert.equal(writes.length,2);
 time='오전 10:00';edit();time='';room='';edit();room='자습실';tab='업무';edit();tab=title;
 formula='';edit();formula='=IFERROR(VLOOKUP(N92,\'업무\'!$F$3:$G$704,2,FALSE),"")';edit();
 assert.equal(writes.length,2);
});
test('two cancellation lists are not duplicate classrooms and do not create roster targets',()=>{
 const {gas,rows}=setup();rows[1][5]='휴강 명단';rows[1][9]='휴강 명단';
 const audit=gas.tqAudit_(day,rows,rows.map(r=>r.map(()=>'')),rows.map(r=>r.map(()=>true)),{}, {},{},null);
 assert(!audit.issues.some(i=>i.title.includes('같은 강의실')));
 assert.equal(audit.slots.filter(s=>!s.excluded).length,1);
});
