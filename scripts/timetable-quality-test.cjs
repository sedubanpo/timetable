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
test('staff calendar collects date tabs only, omitting renamed references and administration',()=>{
 const {gas}=setup();
 const days=['12/31(목)','1/2(토)','01/03(일)_직보'];
 const names=[...days,'1/5(화) 특강','1/5(화)의 원본','1/2(토)_참고용','1/2(토) 지난주','참고용 1/2(토) 지난주복사','1/2(토) 학교 일정','1/2 상담 명단','1/3(일)@업무','1/3-엑세스','학생별 검수 115명','업무'];
 assert.deepEqual([...gas.tqCalendarSheets_(names)],days);
});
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
 assert.equal(out.slots.length,3);assert.equal(out.invalidTable,false);assert.equal(out.heldStudents,0);
 for(const cell of ['F2','F4','L4','E4','M4','L3'])assert.ok(out.issues.some(v=>v.cell===cell),cell);
 assert(!out.issues.some(v=>/수식/.test(v.title)&&['C4','G4'].includes(v.cell)));
 assert(!JSON.stringify(out).includes('메모생'));assert.equal(JSON.stringify(rows),before);
 assert(!out.issues.some(i=>i.cell==='W1'||i.cell==='V1'));
 assert.deepEqual([...out.slots.map(i=>i.schoolSource)],['legacy','intranet','manual']);
 assert.equal(out.state,undefined);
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
test('signed saved and live reads ignore all banner variants, check freshness and never persist review data',async()=>{
 const {gas,rows}=setup(),key='synthetic-test-credential-only-not-a-production-key';
 const {createNoticeReader,readReviewedNotice,applyLessonReview}=require('../snapshot-functions/alimtalk-runtime');
 const {parseSnapshot}=require('../snapshot-functions/alimtalk-grid');
 const {compose}=require('../snapshot-functions/alimtalk-contract');
 gas.Date=class extends Date {static now(){return now;}};
 const revision=gas.scheduleContentRevision_(rows);
 const rules={B4:{r:3,c:1,h:2,key:gas.tqPosition_(rows,2,3,1),state:'확인 필요'}};
 gas.LockService={getScriptLock:()=>({})};
 gas.PropertiesService={getScriptProperties:()=>({getProperty:()=>JSON.stringify(rules)})};
 gas.attendanceSheetForDate_=(date,names)=>names[0];
 let calls=0,reads=0;
 const sheet={getName:()=>title,getSheetId:()=>42,getDataRange:()=>({getDisplayValues:()=>{reads++;return rows;}})};
 gas.SpreadsheetApp={getActiveSpreadsheet:()=>({getSheets:()=>[sheet],getSheetByName:()=>sheet})};
 const quality=qualityService({now:()=>now,sourceSecret:key,request:async(_,o)=>{
  calls++;
  const env=JSON.parse(o.body);
  assert.equal(env.signature,crypto.createHmac('sha256',key).update('quality-v1\n'+env.body).digest('base64url'));
  assert.throws(()=>gas.tqRequest_({...env,signature:'invalid'},key),/UNAUTHORIZED/);
  const out=gas.tqRequest_(env,key);
  assert.equal(out.ok,true,out.error);
  assert(!('state' in out));assert(!('blocked' in out));
  return {ok:true,json:async()=>JSON.parse(JSON.stringify(out))};
 }});
 const read=createNoticeReader('fixture',()=>assert.fail(),()=>now,()=>assert.fail());
 const options={sheetHint:title,preparation:{source:'live',forDelivery:true}};
 for(const state of ['미확정','확인 필요','확정','무관한 메모','']){
  rows[0][22]=state;if(!state)rows[0][21]='';
  const before=calls;
  const {snapshot,held}=await readReviewedNotice(read,quality,day,undefined,options);
  assert.equal(calls-before,1);assert.equal(calls,reads);
  assert.equal(snapshot.data.version,revision);assert.equal(snapshot.noticeLive,true);
  assert(!JSON.stringify(snapshot).includes('heldNames'));assert.deepEqual([...held],['예시생']);
  const parsed=applyLessonReview(parseSnapshot(snapshot,now,{}),held);
  const plan=name=>compose({id:'s1',name,mappingVerified:true},day,parsed.entries.filter(e=>e.sourceName===name).map(e=>({...e.lesson,studentId:'s1'})));
  assert(plan('예시생').reasons.includes('원본 수업 확인 필요'));
  assert(!plan('테스트생').reasons.includes('원본 수업 확인 필요'));
  const saved=await readReviewedNotice(async()=>snapshot,quality,day,null,{expectedSnapshot:{sheet:title,version:revision}});
  assert.deepEqual([...saved.held],['예시생']);
 }
 rows[1][1]='3관 2강의실';
 await assert.rejects(readReviewedNotice(read,quality,day,null,{expectedSnapshot:{sheet:title,source:'live',version:revision}}),/LIVE_CHANGED/);
 await assert.rejects(readReviewedNotice(async()=>({sheet:title,data:{version:revision}}),quality,day,null,{expectedSnapshot:{sheet:title,version:revision}}),/SNAPSHOT_OUTDATED/);
});
test('vacated, reassigned or cancelled cells never put an unrelated pupil on hold',()=>{
 const {gas,rows}=setup(),rules={B4:{r:3,c:1,h:2,key:'changed',pupil:gas.tqDigest_('예시생'),state:'미확정'}};
 const held=()=>[...gas.tqHeldStudents_(rows,rules,gas.tqApply_(rows,rules))];
 assert.deepEqual(held(),['예시생']);
 rows[3][1]='딴학생';assert.deepEqual(held(),[]);
 rows[3][1]='';assert.deepEqual(held(),[]);
 rows[3][1]='예시생';rows[3][3]='결석예고';assert.deepEqual(held(),[]);
 rows[3][3]='정규';rows[1][1]='휴강 명단';assert.deepEqual(held(),[]);
});
test('a transient source read may retry once, never a changed sheet or an aborted request',async()=>{
 let calls=0,failures=1;
 const api=qualityService({now:()=>now,sourceSecret:'mock-credential-for-local-fixture-only',request:async()=>{
  calls++;if(failures-->0)throw Error('transient');return {ok:true,json:async()=>({ok:true,version:'v1',heldNames:[]})};
 }});
 const ok=await api.noticeSource({sheet:title,date:day},false);assert.equal(calls,2);assert.equal(ok.version,'v1');
 failures=3;await assert.rejects(api.noticeSource({sheet:title,date:day},false),/REVIEW_UNAVAILABLE/);assert.equal(calls,4);
 await assert.rejects(api.noticeSource({sheet:title,date:day,signal:AbortSignal.abort()},false),/ABORTED/);assert.equal(calls,4);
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
 const sheet={getName:()=>tab,getMaxRows:()=>110,getMaxColumns:()=>77,getRange:(r,c)=>r===2?{getDisplayValue:()=>room}:c===1?{getDisplayValue:()=>time}:grade};
 const range={isPartOfMerge:()=>false,getNumRows:()=>1,getNumColumns:()=>1,getRow:()=>92,getColumn:()=>2,getDisplayValue:()=>name,getSheet:()=>sheet};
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

test('a new name restores only a blank grade with a matching attendance dropdown on a standard tab',()=>{
 const {gas}=setup();let written=[],blank=true,dropdown={},time='',tab='1/4(월)';
 const grade={getFormula:()=>'',isBlank:()=>blank,isPartOfMerge:()=>false,setFormula:f=>written.push(f)};
 const sheet={getName:()=>tab,getMaxRows:()=>146,getMaxColumns:()=>73,getRange:(r,c)=>r===2?{getDisplayValue:()=>'1관-2강의실'}:c===1?{getDisplayValue:()=>time}:c===8?{getDataValidation:()=>dropdown}:grade};
 const range={getNumRows:()=>1,getNumColumns:()=>1,getRow:()=>76,getColumn:()=>6,isPartOfMerge:()=>false,getDisplayValue:()=>'가상학생',getSheet:()=>sheet};
 const edit=()=>gas.onEdit({range,value:'가상학생'});
 edit();assert.deepEqual(written,['=IF(TRIM(F76)="","",IFERROR(TT_SCHOOL(F76,$X$1),""))']);
 blank=false;edit();blank=true;dropdown=null;edit();dropdown={};time='오후 4:00';edit();time='';tab='업무';edit();
 assert.equal(written.length,1);
});
test('school lookup retries a temporary outage once and does not cache failed responses',()=>{
 const {gas}=setup();let calls=0,writes=[],status=503;
 const range={getNumRows:()=>1,getNumColumns:()=>1,getRow:()=>4,getColumn:()=>3,getFormula:()=>'=IFERROR(TT_SCHOOL(B4,$X$1),"")',
  getSheet:()=>({getSheetId:()=>1,getName:()=>title,getRange:(r,c)=>({getDisplayValue:()=>r===2?'1관-1강의실':c===1?'~11:00':'예시생'})})};
 gas.SpreadsheetApp={getActiveRange:()=>range};gas.CacheService={getScriptCache:()=>({get:()=>null,put:(k,v)=>writes.push(v)})};
 gas.PropertiesService={getScriptProperties:()=>({getProperty:()=>'local-synthetic-credential-0000000000'})};
 gas.Utilities.getUuid=crypto.randomUUID;gas.Utilities.sleep=()=>{};
 gas.UrlFetchApp={fetch:()=>{calls++;return {getResponseCode:()=>calls===2?200:status,getContentText:()=>'{"grade":"가상고2"}'};}};
 assert.equal(gas.TT_SCHOOL('예시생'),'가상고2');assert.equal(calls,2);assert.deepEqual(writes,['가상고2']);
 assert.throws(()=>gas.TT_SCHOOL('예시생'),/SCHOOL_UNAVAILABLE/);assert.equal(calls,4);
 status=403;assert.throws(()=>gas.TT_SCHOOL('예시생'),/SCHOOL_UNAVAILABLE/);assert.equal(calls,5);assert.equal(writes.length,1);
});

test('only complete standalone activity headings skip type and teacher review',()=>{
 for(const label of ['식사','클리닉','자기주도학습','자습','자율 학습','수학','클리닉 개별','식사 후 수업']){
  const {gas,rows}=setup();
  rows[2].splice(1,4,label,'','','');
  rows[3][3]='자습';
  const out=gas.tqAudit_(day,rows,rows.map(r=>r.map(()=>'')),rows.map(r=>r.map(()=>true)),{}, {},{},null);
  const warnings=out.issues.filter(v=>['C3','D3'].includes(v.cell)).map(v=>v.title);
  assert.equal(warnings.length===0,['식사','클리닉','자기주도학습','자습','자율 학습'].includes(label),label);
  assert(out.issues.some(v=>v.title.includes('같은 학생의 시간 중복 확인')));
 }
});
