'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{parseSnapshot,createMappedDay}=require('../snapshot-functions/alimtalk-grid'),{hash}=require('../snapshot-functions/alimtalk-service');
global.fetch=()=>{throw Error('OUTBOUND_FORBIDDEN');};
const now=Date.parse('2026-11-07T03:00:00Z');
function fixture(){const grid={},owners={};for(let h=8;h<=23;h++){grid[h]=[[]];owners[h]=[[]];}grid[16]=[['1:1 수학 가상T','가학생 가상중2 정규']];return {schema:1,date:'2026-11-07',sheet:'11/7(토)',capturedAt:now,data:{headers:['2관 3강의실'],version:'v1',grid},owners,rooms:{rooms:['2관 3강의실'],rows:[]}};}
function importRows(s,rows){
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const gas={SpreadsheetApp:{getActiveSpreadsheet:()=>({getSheetByName:()=>({getDataRange:()=>({getDisplayValues:()=>rows})})})},
  CacheService:{getScriptCache:()=>({put(){}})}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../Code.gs'),'utf8'),gas);
 gas.scheduleContentRevision_=()=>'fixture';
 s.data=JSON.parse(JSON.stringify(gas.getFixedGridData(s.sheet,true)));
}
test('dated half-hour notes survive raw sheet import and appear in the message',()=>{
 const rows=[['','1강의실','','','']];
 for(const hour of [15,16]){
  rows.push([hour+':00','개별 사탐 검증T','','',''],['','가학생','가상고3','오늘만','11/7(토) 하루만 15:30-17:30']);
 }
 const s=fixture();importRows(s,rows);
 const lessons=parseSnapshot(s,now).entries.map(e=>({...e.lesson,studentId:'s'}));
 const body=require('../snapshot-functions/alimtalk-contract').compose({id:'s',name:'가학생',mappingVerified:true},s.date,lessons);
 assert.deepEqual(body.reasons,[]);assert.match(body.text,/사탐 오늘만 15:30–17:30/);
});
test('actual string grid produces explicit source references and exact room metadata',()=>{const s=parseSnapshot(fixture(),now);assert(s.complete);assert.equal(s.entries[0].lesson.building,'2관');assert.equal(s.entries[0].lesson.room,'3강의실');assert.equal(s.entries[0].lesson.type,'1:1');assert.equal(s.entries[0].lesson.teacher,'가상');});
test('unsupported room/student strings held; missing headers not guessed',()=>{const x=fixture();x.data.headers=['unknown'];assert(parseSnapshot(x,now).complete);assert.deepEqual(parseSnapshot(x,now).entries[0].lesson.reviewReasons,['강의실 표기 확인 필요']);const y=fixture();y.data.grid[16][0]=['공지사항'];assert.ok(parseSnapshot(y,now).sourceProblem);const z=fixture();z.data.grid[16][0]=['가학생 가상중2 정규'];assert.equal(parseSnapshot(z,now).entries[0].lesson.teacher,'');});
test('cancelled source remains mapped with exclusion status; generated gaps not invented',()=>{const x=fixture();x.data.grid[16][0][1]='가학생 가상중2 당일취소';const s=parseSnapshot(x,now);assert.equal(s.entries.length,1);assert.equal(s.entries[0].lesson.status,'당일취소');});
test('mapped day needs complete source coverage and matching revisions',async()=>{const s=parseSnapshot(fixture(),now),e=s.entries[0],a={[hash(e.id)]:{studentId:'s1',fingerprint:e.fingerprint,revision:'m1'}},m={academyId:'banpo',date:s.date,studentId:'s1',sourceRevision:s.revision,revision:'m1',verifiedBy:'admin',entries:[{id:e.id,fingerprint:e.fingerprint}]};const load=createMappedDay({loadSource:async()=>s,readDayAssignments:async()=>a,readMapping:async()=>m});const day=await load({academyId:'banpo'},s.date,['s1']);assert.equal(day.students[0].lessons[0].studentId,'s1');a[hash(e.id)].fingerprint='changed';await assert.rejects(load({academyId:'banpo'},s.date,['s1']),{code:'SOURCE_MAPPING_INCOMPLETE'});});
test('note-based partial-hour schedule is held rather than silently sent as full-hour',()=>{const s=fixture();s.data.grid[16][0][1]='가학생 가상중2 정규 16:30 등원';const parsed=parseSnapshot(s,now);assert.equal(parsed.complete,true);assert.equal(parsed.entries.length,1);assert.deepEqual(parsed.entries[0].lesson.reviewReasons,['시간 메모 확인 필요']);});

test('cancelled entries keep identity coverage but time/room notes do not prevent exclusion',()=>{const s=fixture();s.data.headers=['휴강 명단'];s.data.grid[16][0][1]='가학생 가상중2 정규 16:30 등원';const p=parseSnapshot(s,now);assert(p.complete);assert.equal(p.entries.length,1);assert.equal(p.entries[0].lesson.status,'휴강');assert.deepEqual(p.entries[0].lesson.reviewReasons,[]);const R=require('../snapshot-functions/alimtalk-contract');const result=R.normalize([{...p.entries[0].lesson,studentId:'s1'}],'s1',s.date);assert.equal(result.excluded[0].reason,'휴강');assert.equal(result.lessons.length,0);});
test('mapped held occurrence is retained and blocks its student without poisoning other students',async()=>{const s=fixture();s.data.grid[17]=[['1:1 수학 가상T','나학생 가상중2 정규 17:30 등원']];const p=parseSnapshot(s,now),assignments={},mappings={};p.entries.forEach((e,i)=>{const id='s'+i,revision='m'+i;assignments[hash(e.id)]={studentId:id,fingerprint:e.fingerprint,revision};mappings[id]={academyId:'banpo',date:s.date,studentId:id,sourceRevision:p.revision,revision,verifiedBy:'admin',entries:[{id:e.id,fingerprint:e.fingerprint}]};});const load=createMappedDay({loadSource:async()=>p,readDayAssignments:async()=>assignments,readMapping:async(a,d,id)=>mappings[id]});const day=await load({academyId:'banpo'},s.date,['s0','s1']);const R=require('../snapshot-functions/alimtalk-contract');assert.equal(R.normalize(day.students[0].lessons,'s0',s.date).reasons.length,0);assert(R.normalize(day.students[1].lessons,'s1',s.date).reasons.includes('시간 메모 확인 필요'));delete assignments[hash(p.entries[1].id)];await assert.rejects(load({academyId:'banpo'},s.date,['s0']),{code:'SOURCE_MAPPING_INCOMPLETE'});});
test('regular hours and supplemental half hour stay separate in the actual message variables',()=>{
 const s=fixture(),rules=require('../snapshot-functions/alimtalk-contract');
 s.data.grid[16]=[[]];
 for(const h of [13,14,15])s.data.grid[h]=[['개별 사탐 검증T','가학생 가상고3 '+(h===15?'보충 11/7(토) 확정, 3:00-3:30, 5일 미진행 된 개별 30분에 대한 보충':'정규 11/7(토) 확정')]];
 const compose=()=>rules.compose({id:'s',name:'가학생',mappingVerified:true},s.date,parseSnapshot(s,now).entries.map(e=>({...e.lesson,studentId:'s'})));
 const result=compose();assert.deepEqual(result.reasons,[]);assert.deepEqual(result.lessons.map(l=>[l.start,l.end,l.status]),[[780,900,'정규'],[900,930,'보충']]);
 assert.match(result.variables['#{수업목록}'],/① 사탐 정규 13:00–15:00\n검증T · 개별 2시간[\s\S]*② 사탐 보충 15:00–15:30\n검증T · 개별 30분/);
 for(const note of ['3:00-3:30, 3:30-4:00','9:00-9:30','3:00-3:30, 16:00 등원','3:15-3:45']){
  s.data.grid[15][0][1]='가학생 가상고3 보충 '+note;assert(compose().reasons.includes('시간 메모 확인 필요'),note);
 }
});
test('study cafe accepts the makeup cutoff and preserves the preceding regular lessons',()=>{
 const s=fixture(),R=require('../assets/alimtalk-contract');
 s.data.headers=['스터디카페'];
 for(const h of [12,13,14,15,16]){
   const status=h===16?'결석보강 11/7(토), 16:30까지 보강':'정규';
   s.data.grid[h]=[['1:1 '+(h<14?'수학':'과학')+' 검증T','가학생 가상초5 '+status]];
 }
 const c=R.compose({id:'s',name:'가학생',mappingVerified:true},s.date,parseSnapshot(s,now).entries.map(e=>({...e.lesson,studentId:'s'})));
 assert.deepEqual(c.reasons,[]);
 assert.deepEqual(c.lessons.map(l=>[l.subject,l.status,l.start,l.end,l.building,l.room]),[
   ['수학','정규',720,840,'본관','스터디카페'],['과학','정규',840,960,'본관','스터디카페'],['과학','결석보강',960,990,'본관','스터디카페']
 ]);
 assert.match(c.text,/과학 결석보강 16:00–16:30/);
});
test('source subtypes and day-specific shorthand survive both message formatting and card time resolution',()=>{
 const R=require('../assets/alimtalk-contract');
 for(const [from,to,raw,label] of [
   [13,15,'당취보충 11/7(토) 수업은 11/6(금) 2시간 당취에 대한 당취보충','당취보충'],
   [18,21,'신규생 11/7(토)부터 합류, 오늘만 18-21시. 이후로 시간 수정.','신규생 · 오늘만'],
   [19,22,'첫수업 11/7(토) 첫수업. 오늘만 19-22시, 다음주부터 조정','첫수업 · 오늘만']
 ]){
   const s=fixture();s.data.grid[16]=[[]];
   for(let h=from;h<to;h++)s.data.grid[h]=[['개별 과학 검증T','가학생 가상중3 '+raw]];
   const c=R.compose({id:'s',name:'가학생',mappingVerified:true},s.date,parseSnapshot(s,now).entries.map(e=>({...e.lesson,studentId:'s'})));
   assert.deepEqual(c.reasons,[]);assert.equal(c.lessons.length,1);
   assert(c.text.includes('과학 '+label+' '+from+':00–'+to+':00'));
   const card=R.cardTimeRange(from,to,raw);assert.equal(card.start,from);assert.equal(card.end,to);assert.equal(card.todayOnly,label.includes('오늘만'));
 }
});

test('arrival records preserve a contiguous regular schedule; uncertain lesson starts remain held',()=>{
 const R=require('../assets/alimtalk-contract');
 for(const status of ['정규','지각']){
  const s=fixture();s.data.grid[16]=[[]];
  s.data.grid[10]=[['개별 국어 검증T','가학생 가상중3 '+status+' 지각, 10:11 도착']];
  s.data.grid[11]=[['개별 국어 검증T','가학생 가상중3 정규']];
  const c=R.compose({id:'s',name:'가학생',mappingVerified:true},s.date,parseSnapshot(s,now).entries.map(e=>({...e.lesson,studentId:'s'})));
  assert.deepEqual(c.reasons,[]);assert.equal(c.lessons.length,1);assert.match(c.text,/국어 정규 10:00–12:00/);
 }
 assert.equal(R.readTimeNote('지각, 10시 또는 11시 시작','정규').held,true);
 assert.equal(R.readTimeNote('지각, 10:20 도착예정','정규').held,false);
});

test('held arrival/start note keeps the full grid lesson visible without permitting send',()=>{
 const R=require('../snapshot-functions/alimtalk-contract'),s=fixture();s.data.grid[16]=[[]];
 for(let h=10;h<13;h++)s.data.grid[h]=[['개별 수학 검증T','가학생 가상고2 정규'+(h===10?' 지각, 10시 또는 11시 시작':'')]];
 const c=R.compose({id:'s',name:'가학생',mappingVerified:true},s.date,parseSnapshot(s,now).entries.map(e=>({...e.lesson,studentId:'s'})));
 assert.deepEqual(c.reasons,['시간 메모 확인 필요']);assert.equal(c.lessons.length,1);assert.match(c.text,/수학 정규 10:00–13:00/);
});

test('only timing instructions for the lesson date affect a server preview',()=>{
 const R=require('../snapshot-functions/alimtalk-contract'),s=fixture();
 s.data.grid[16]=[[]];
 for(let h=10;h<13;h++)s.data.grid[h]=[['개별 수학 검증T','가학생 가상고2 정규 10/31(토), 지각, 10시 또는 11시 시작']];
 const compose=()=>R.compose({id:'s',name:'가학생',mappingVerified:true},s.date,parseSnapshot(s,now).entries.map(e=>({...e.lesson,studentId:'s'})));
 assert.deepEqual(compose().reasons,[]);assert.match(compose().text,/수학 정규 10:00–13:00/);
 s.data.grid[10][0][1]+='\n11/7(토) 10:30–13:00';
 assert.deepEqual(compose().reasons,[]);assert.match(compose().text,/정규 10:30–13:00/);
 s.data.grid[10][0][1]='가학생 가상고2 정규 11/7(토), 10시 또는 11시 시작';
 assert.deepEqual(compose().reasons,['시간 메모 확인 필요']);
});
test('retaker aliases are academic fields, not a match on words in a note',()=>{
 const R=require('../snapshot-functions/alimtalk-contract'),s=fixture();
 for(const label of ['고3@','재수','재수1','재수2','재수생','교육청','교육청3']){
  s.data.grid[16][0][1]='가학생 '+label+' 정규';
  const e=parseSnapshot(s,now).entries[0];assert.equal(e.sourceSchool,'재수생');assert.deepEqual(e.lesson.reviewReasons,[]);
 }
 s.data.grid[16][0][1]='가학생 교육청2007 오늘만';
 const entry=parseSnapshot(s,now).entries[0];
 assert.equal(entry.sourceSchool,'교육청2007');assert.deepEqual(entry.lesson.reviewReasons,[]);
 assert.equal(R.directorySchoolKey('교육청','2007'),entry.sourceSchool);
 assert.notEqual(R.directorySchoolKey('교육청','2006'),entry.sourceSchool);
 for(const [school,grade] of [['재수','1'],['고','3@'],['교육청','3']])assert.equal(R.directorySchoolKey(school,grade),'재수생');
 s.data.grid[16][0][1]='가학생 가상고3 정규 교육청 모의고사';assert.equal(parseSnapshot(s,now).entries[0].sourceSchool,'가상고3');
 s.data.grid[16][0][1]='가학생 정규 교육청 모의고사';assert.equal(parseSnapshot(s,now).entries[0].sourceSchool,'');
 assert.equal(R.directorySchoolKey('가상고','3'),'가상고3');
});

test('standalone self study heading is not a student and does not block the date',()=>{
 for(const label of ['자습','자기주도','자기주도학습','자기주도 학습']){
  const s=fixture();s.data.grid[15]=[[label]];const p=parseSnapshot(s,now);
  assert(p.complete);assert.equal(p.entries.length,1);assert.equal(p.entries[0].sourceName,'가학생');
 }
 const s=fixture();s.data.grid[15]=[['자기주도 확인필요']];assert.ok(parseSnapshot(s,now).sourceProblem);
});

test('Saturday choice uses the verified student policy and clears only the matching first lesson note',()=>{
 const R=require('../snapshot-functions/alimtalk-contract'),s=fixture(),student={id:'s',name:'가학생',mappingVerified:true,timetableSaturdayArrivalChoice:true};
 for(let h=10;h<13;h++)s.data.grid[h]=[['개별 수학 가상T','가학생 가상중2 정규 11/7(토) 확정, 오전 10시 또는 11시 시작']];
 const compose=(st=student)=>R.compose(st,s.date,parseSnapshot(s,now).entries.map(e=>({...e.lesson,studentId:'s'})));
 let c=compose();assert.deepEqual(c.reasons,[]);assert.equal(c.variables['#{등원시각}'],'오전 10시 또는 11시 시작(학생 선택)');
 assert.match(c.text,/10:00 또는 11:00 시작 · 13:00 종료/);assert(!c.text.includes('개별 3시간'));assert.match(c.text,/16:00–17:00/);
 c=compose({...student,timetableSaturdayArrivalChoice:false});assert.deepEqual(c.reasons,['시간 메모 확인 필요']);assert.match(c.text,/개별 3시간/);
 s.data.grid[10][0][1]+=' 12:30 조퇴';assert(compose().reasons.includes('시간 메모 확인 필요'));
 s.data.grid[10][0][1]='가학생 가상중2 정규';s.data.grid[16][0][1]+=' 16:30 등원';assert(compose().reasons.includes('시간 메모 확인 필요'));
 const rows=[{studentId:'s',date:'2026-11-06',sourceId:'fri',subject:'수학',teacher:'가상',building:'본관',room:'1강의실',type:'개별',status:'정규',start:'10:00',end:'13:00',reviewReasons:['시간 메모 확인 필요']}];
 c=R.compose(student,rows[0].date,rows);assert.deepEqual(c.reasons,['시간 메모 확인 필요']);assert.equal(c.variables['#{등원시각}'],'10:00');
});

test('orphan attendance cells do not block the date or change the confirmed makeup hours',()=>{
 const s=fixture();s.date='2026-11-14';s.sheet='11/14(토)';
 const rows=[['','1강의실','','','']];
 for(const hour of [11,12,13]){
  rows.push([hour+':00','수학','개별','검증T',''],
   ['','가학생','가상중2','결석보강','11/14(토) 확정 11/17 결예에 대한, 11:30-13:30 (1시간은 추후 보강 예정)']);
 }
 rows.push(['','정규','가상중2','정규',''],['','','','정규',''],['',' ',' ','보강','11/14 확정']);
 importRows(s,rows);
 const parsed=parseSnapshot(s,now);
 assert.deepEqual(parsed.issues,[]);assert(parsed.complete);
 assert.deepEqual(parsed.entries.map(e=>e.sourceName),['가학생','가학생','가학생','정규']);
 const body=require('../snapshot-functions/alimtalk-contract').compose({id:'s',name:'가학생',mappingVerified:true},s.date,
  parsed.entries.filter(e=>e.sourceName==='가학생').map(e=>({...e.lesson,studentId:'s'})));
 assert.deepEqual(body.reasons,[]);assert.equal(body.lessons.length,1);
 assert.match(body.text,/결석보강 11:30–13:30/);assert.match(body.text,/개별 2시간/);
});

test('attendance updates preserve the delivered lesson list, while actual schedule changes still surface',()=>{
 const R=require('../snapshot-functions/alimtalk-contract'),s=fixture(),student={id:'s',name:'가학생',mappingVerified:true};
 function message(status,note){
  s.data.grid[10]=[['개별 사회 검증T','가학생 가상중2 '+status+' '+note]];
  return R.compose(student,s.date,parseSnapshot(s,now).entries.map(e=>({...e.lesson,studentId:'s'})));
 }
 for(const [status,note] of [
  ['정규','확정, 10:10 도착'],['정규','확정, 지각, 10:13 등원'],
  ['정규','확정, 지각, 10:15 등원'],['정규','확정, 지각, 10:21 등원'],
  ['지각','10:10 도착 예정'],['당취보충','10/31(토) 당취 건에 대한 보충, 10:19 등원']
 ]){
  const baseline=message(status==='지각'?'정규':status,'');
  const actual=message(status,'11/7(토) '+note);
  assert.deepEqual(actual.reasons,[],note);assert.equal(actual.text,baseline.text,note);
 }
 const normal=message('정규','');
 for(const [status,note] of [['당일취소','10:10 도착'],['오늘만','10:10 도착'],['정규','10:30-11:00, 지각, 10:31 등원']]){
  const changed=message(status,note);assert.deepEqual(changed.reasons,[]);assert.notEqual(changed.text,normal.text);
 }
 for(const note of ['10:10 도착, 11시 시작 여부 미정','지각, 10:30 등원 후 11시 수업','16:30 등원']){
  assert(message('정규',note).reasons.includes('시간 메모 확인 필요'),note);
 }
});

test('teacher header with trailing availability note isolates affected students and never becomes a student',()=>{
 const R=require('../assets/alimtalk-contract'),s=fixture();
 s.data.grid[13]=[['수학 개별 검증T , 7일만 18시까지 수업 가능','나학생 가상중2 정규','다학생 가상중2 결석예고']];
 const p=parseSnapshot(s,now);assert(p.complete);assert.deepEqual(p.issues,[]);
 assert.deepEqual(p.entries.map(e=>e.sourceName),['나학생','다학생','가학생']);
 const e=p.entries[0];assert.equal(e.lesson.teacher,'검증');assert.equal(e.lesson.subject,'수학');assert.equal(e.lesson.type,'개별');
 assert.equal(e.lesson.headerNote,'7일만 18시까지 수업 가능');assert.deepEqual(e.lesson.reviewReasons,['강사 메모 확인 필요']);
 const body=name=>R.compose({id:'s',name,mappingVerified:true},s.date,p.entries.filter(e=>e.sourceName===name).map(e=>({...e.lesson,studentId:'s'})));
 assert.deepEqual(body('가학생').reasons,[]);
 assert.deepEqual(body('나학생').reasons,['강사 메모 확인 필요']);assert.match(body('나학생').text,/수학 정규 13:00–14:00/);
 assert.deepEqual(p.entries[1].lesson.reviewReasons,[]);assert.equal(body('다학생').excluded.length,1);
 for(const note of ['자료 확인','상담 완료']){
  s.data.grid[13][0][0]='수학 개별 검증T , '+note;
  assert.deepEqual(parseSnapshot(s,now).entries[0].lesson.reviewReasons,[]);
 }
});
test('header parser does not consume student memos and unknown identity still prevents omission',()=>{
 const R=require('../assets/alimtalk-contract');
 for(const raw of ['가학생 가상중2 정규 검증T , 18시까지','가학생 정규 검증T','수학 두과목 검증T','수학 영어 개별 검증T'])assert.equal(R.parseLessonHeader(raw),null,raw);
 for(const raw of ['수학 개별 검증T , 18시까지','개별 수학 검증 T\n18시까지','수학 개별 검증T: 18시까지'])assert.equal(R.parseLessonHeader(raw).teacher,'검증',raw);
 const s=fixture();s.data.grid[13]=[['수학 개별 검증T , 18시까지','누군지 알 수 없음']];
 assert.ok(parseSnapshot(s,now).sourceProblem);
});

test('row permutations and removals retain the verified same-hour lesson and its daily clearance revision',async()=>{
 const s=fixture(),header=s.data.grid[16][0][0];
 const names=['가학생','나학생','다학생'],roster=names.map(n=>n+' 가상중2 정규');
 s.data.grid[16][0]=[header,...roster];
 const original=parseSnapshot(s,now),assignments={},maps={};
 for(const e of original.entries){
  maps[e.sourceName]={studentId:e.sourceName,academyId:'banpo',date:s.date,sourceRevision:original.revision,
   verifiedBy:'staff',identityRevision:'identity',revision:'map-'+e.sourceName,entries:[{id:e.id,fingerprint:e.fingerprint}]};
  assignments[hash(e.id)]={studentId:e.sourceName,fingerprint:e.fingerprint,revision:maps[e.sourceName].revision};
 }
 for(const order of [[2,0,1],[2,0],[1],[0,1,2]]){
  s.data.grid[16][0]=[header,...order.map(i=>roster[i])];
  s.data.version='reordered';
  const src=parseSnapshot(s,now,assignments);
  for(const e of src.entries){
   assert.equal(e.lesson.sourceId,e.id);
   const day=await require('../snapshot-functions/alimtalk-verified-day').verifiedStudentDay({
    actor:{academyId:'banpo'},date:s.date,id:e.sourceName,loadSource:async()=>src,allowUnchangedCells:true,
    resolveStudent:async id=>({id,name:id,school:'가상중',grade:'2',identityRevision:'identity'}),
    reviewStore:{mapping:async(a,d,id)=>maps[id],dayAssignments:async()=>assignments}
   });
   assert.equal(day.mappingRevision,maps[e.sourceName].revision);
  }
 }
 // An edited attendance status remains visible. An identical row in another
 // hour cannot acquire the previous hour's verified assignment.
 s.data.grid[16][0]=[header,roster[2],roster[0].replace('정규','결석예고'),roster[1]];
 s.data.grid[17][0]=[header,roster[0]];
 const changed=parseSnapshot(s,now,assignments);
 assert.equal(new Set(changed.entries.map(e=>e.id)).size,4);
 assert.equal(changed.entries[0].id,original.entries[2].id);
 assert.equal(changed.entries[1].lesson.status,'결석예고');
 assert.notEqual(changed.entries[1].fingerprint,original.entries[0].fingerprint);
 assert(!assignments[hash(changed.entries[3].id)]);
});

test('subject consulting lesson is a header and produces a complete notice for the actual student',()=>{
 const rules=require('../snapshot-functions/alimtalk-contract'),s=fixture();
 s.data.grid[16]=[['수학 컨설팅 가상T','가학생 가상중2 오늘만 11/7(토) 확정 고교입시 컨설팅']];
 const source=parseSnapshot(s,now);
 assert.equal(source.complete,true);
 assert.deepEqual(source.entries.map(e=>e.sourceName),['가학생']);
 const notice=rules.compose({id:'s',name:'가학생',mappingVerified:true},s.date,source.entries.map(e=>({...e.lesson,studentId:'s'})));
 assert.deepEqual(notice.reasons,[]);
 assert.match(notice.text,/수학 오늘만 16:00–17:00\n가상T · 컨설팅 1시간/);
 assert.deepEqual(rules.parseLessonHeader('개별 컨설팅 가상T'),{subject:'컨설팅',type:'개별',teacher:'가상',note:''});
 assert.equal(rules.parseLessonHeader('수학 영어 가상T'),null);
});

test('unrecognized source text reports cell locations without memo contents and clears after repair',()=>{
 const s=fixture();s.data.grid[16]=[['수학 영어 가상T','가학생 가상중2 정규','? 비공개메모']];
 const broken=parseSnapshot(s,now);
 assert.equal(broken.complete,true);
 assert.deepEqual(broken.sourceProblem,{sheet:s.sheet,count:2,locations:[
  {hour:16,room:'2관 3강의실',position:1,kind:'header',first:'수학'},
  {hour:16,room:'2관 3강의실',position:3,kind:'row',first:''}
 ]});
 s.data.grid[16]=[['개별 수학 가상T','가학생 가상중2 정규']];
 const fixed=parseSnapshot(s,now);
 assert.equal(fixed.complete,true);assert.equal(fixed.sourceProblem,undefined);
});

test('only the trailing student discriminator folds, with stable verified legacy cell identities',()=>{
 const r=require('../snapshot-functions/alimtalk-contract');
 assert.equal(r.studentNameKey('가학생B'),'가학생b');
 assert.equal(r.studentNameKey('Alex'),'Alex');
 const s=fixture(),header='개별 수학 검증T',upper='가학생B 가상중2 정규',lower='가학생b 가상중2 정규';
 s.data.grid[16]=[[header,upper,'가학생 가상중2 정규','가학생C 가상중2 정규','가학생T 가상중2 정규']];
 const old=parseSnapshot(s,now).entries;
 assert.deepEqual(old.map(e=>e.sourceName),['가학생b','가학생','가학생c','가학생t']);
 const legacy=hash(['source-parser-v2',upper,[header],s.data.headers[0]]);
 const saved={[hash(old[0].id)]:{fingerprint:legacy}};
 s.data.grid[16][0].splice(1,1);s.data.grid[16][0].push(lower);
 const row=parseSnapshot(s,now,saved).entries.find(e=>e.sourceName==='가학생b');
 assert.equal(row.id,old[0].id);assert.equal(row.fingerprint,legacy);
});

test('a broken room or student row holds only affected schedules',()=>{
 const s=fixture(),rules=require('../snapshot-functions/alimtalk-contract');
 s.data.grid[14]=[['수학 영어 가상T','나학생 신규생']];
 s.data.grid[17]=[['개별 영어 검증T','다학생 가상중2 정규','다학생? 오류']];
 const parsed=parseSnapshot(s,now);
 assert.ok(parsed.complete);assert.ok(parsed.sourceProblem);
 const reasons=name=>rules.compose({id:'s',name,mappingVerified:true},s.date,parsed.entries.filter(e=>e.sourceName===name).map(e=>({...e.lesson,studentId:'s'}))).reasons;
 assert.deepEqual(reasons('가학생'),[]);
 assert.ok(reasons('나학생').length);assert.ok(reasons('다학생').includes('원본 수업 확인 필요'));
 assert.ok(!parsed.entries.some(e=>e.sourceName==='수학'));
});

test('two geography hours form one sendable private lesson',()=>{
 const s=fixture(),rules=require('../snapshot-functions/alimtalk-contract');
 for(const hour of [19,20])s.data.grid[hour]=[['지리 1:1 현재T','나학생 가상고2 오늘만']];
 const lessons=parseSnapshot(s,now).entries.filter(e=>e.sourceName==='나학생').map(e=>({...e.lesson,studentId:'s'}));
 const notice=rules.compose({id:'s',name:'나학생',mappingVerified:true},s.date,lessons);
 assert.deepEqual(notice.reasons,[]);
 assert.match(notice.text,/지리 오늘만 19:00–21:00\n현재T · 1:1 2시간/);
});

test('sheet fields preserve custom subjects, including spaces and attendance-like lesson types',()=>{
 const r=require('../snapshot-functions/alimtalk-contract');
 for(const [subject,type] of [['독서와 문법','정규'],['IB History','개별'],['IT','보강'],['윤리학','컨설팅']]){
  const raw=[subject,type,'검증T','메모'].join('\t');
  assert.deepEqual(r.parseLessonHeader(raw),{subject,type,teacher:'검증',note:'메모'});
 }
 assert.equal(r.parseLessonHeader('경제학 1:1 검증T').subject,'경제학');
 assert.equal(r.parseLessonHeader('가학생 정규 검증T'),null);
});

test('separate subject, type and teacher cells survive sheet import and compose',()=>{
 const s=fixture(),rows=[['','1강의실','','','']];
 for(const hour of [19,20])rows.push([hour+':00','독서와 문법','정규','검증T',''],['','나학생','가상고2','오늘만','']);
 importRows(s,rows);
 const entries=parseSnapshot(s,now).entries;
 assert.deepEqual(entries.map(e=>e.sourceName),['나학생','나학생']);
 const body=require('../snapshot-functions/alimtalk-contract').compose({id:'s',name:'나학생',mappingVerified:true},s.date,entries.map(e=>({...e.lesson,studentId:'s'})));
 assert.deepEqual(body.reasons,[]);assert.match(body.text,/독서와 문법 오늘만 19:00–21:00\n검증T · 정규 2시간/);
});

test('new room headers and English Zoom classes survive raw sheet import through notice composition',()=>{
 const rules=require('../snapshot-functions/alimtalk-contract');
 for(const [room,type] of [['1관-9강의실','zoom'],['2관 - 5강의실','줌'],['3관-1강의실','Zoom'],['1관-9강의실','비대면'],['2관-5강의실','1:1 비대면'],['1관-9강의실','개별(온라인)'],['1관-9강의실','개별']]){
  const s=fixture();
  importRows(s,[['',room,'','',''],['19:00','영어',type,'가상T',''],['','가학생','KIS제주2012','오늘만','']]);
  const parsed=parseSnapshot(s,now);assert.equal(parsed.entries.length,1);
  const e=parsed.entries[0];assert.equal(e.sourceSchool,'KIS제주2012');
  const body=rules.compose({id:'s',name:'가학생',mappingVerified:true},s.date,[{...e.lesson,studentId:'s'}]);
  assert.deepEqual(body.reasons,[]);
  const label=/^zoom$/i.test(type)?'줌':type;
  const location=room.split('-').map(t=>t.trim());
  assert.equal(body.variables['#{수업목록}'], '① 영어 오늘만 19:00–20:00\n가상T · '+label+' 1시간\n'+(type==='개별'?location.join(' '):location[0]));
 }
});

test('confirmed move and substitution memos are checked against the final lessons for the selected day',()=>{
 const rules=require('../snapshot-functions/alimtalk-contract');
 const move='12/7(월) 확정 , 오늘만 시험기간으로 인해 화요일 5-7시 수학을 월요일 6-8로 진행, 담당자: 부원장';
 const swap='12/7(월) 확정 , 1회성 추가 수업, 내신기간이라 5-7시 사탐[가상쌤] 수업대신 수학 2시간 추가, 기존수학시간은 7-9시 2시간만 진행 담당자: 부원장';
 function preview(note,slots){
  const s=fixture();
  s.date='2026-12-07';s.sheet='12/07(월)_직보';s.data.grid[16]=[[]];
  for(const [hour,status,includeNote] of slots){
   s.data.grid[hour][0]=['개별 수학 가상T','가학생 가상중2 '+status+(includeNote?' '+note:'')];
  }
  const parsed=parseSnapshot(s,now);
  const lessons=parsed.entries.map(e=>({...e.lesson,studentId:'s'}));
  return rules.compose({id:'s',name:'가학생',mappingVerified:true},s.date,lessons);
 }
 const moved=[[18,'오늘만',true],[19,'오늘만',true]];
 const substitution=[[17,'오늘만',true],[18,'오늘만'],[19,'정규'],[20,'정규']];
 for(const [note,slots] of [[move,moved],[swap,substitution]]){
  const result=preview(note,slots);
  assert.deepEqual(result.reasons,[]);
  assert.equal(result.text,preview('',slots).text);
 }
 for(const [note,slots] of [
  [move,moved.slice(1)],[move.replace('월요일 6','수요일 6'),moved],
  [move.replace('수학','영어'),moved],[move.replace('확정','미확정'),moved],
  [move.replace(', 담당자',' 단 18:30 등원, 담당자'),moved],
  [swap,substitution.slice(0,-1)],[swap.replace('수학 2시간 추가','수학 3시간 추가'),substitution],
  [swap.replace('7-9시','8-10시'),substitution]
 ]){
  const result=preview(note,slots);
  assert.ok(result.reasons.includes('시간 메모 확인 필요'),note);
  assert.match(result.timeReviewDetails.join(' '),/수학.*–/);
 }
});

test('a lesson range and possible arrival remain distinct; staff timing prose is advisory',()=>{
 const rules=require('../snapshot-functions/alimtalk-contract');
 function preview(note){
  const s=fixture();
  for(const hour of [16,17])s.data.grid[hour]=[['개별 영어 검증T','가학생 가상중2 정규 '+note]];
  const rows=parseSnapshot(s,now).entries.map(e=>({...e.lesson,studentId:'s'}));
  return rules.compose({id:'s',name:'가학생',mappingVerified:true},s.date,rows);
 }
 for(const note of ['4:30-6:30, 5시 도착','16:30–18:30, 오후 5시 도착할 수도 있음']){
  const c=preview(note);
  assert.deepEqual(c.reasons,[]);assert.equal(c.variables['#{등원시각}'],'16:30');
  assert.match(c.text,/영어 정규 16:30–18:30/);assert.match(c.text,/17:00 도착 가능/);
 }
 const freeform=preview('4시쯤 학부모님과 통화한 내용 기록');
 assert.deepEqual(freeform.reasons,[]);assert.match(freeform.memoWarnings[0],/메모 참고/);
 assert.match(freeform.text,/영어 정규 16:00–18:00/);assert.doesNotMatch(freeform.text,/통화/);
 assert.ok(preview('4:30-6:30, 7:00-8:00').reasons.includes('시간 메모 확인 필요'));
});

test('named self-study survives sheet import and separate time slots in the notice',()=>{
 const s=fixture();
 const rows=[['','1관-5강의실','','','']];
 for(const hour of [13,14,21]){
  const study=hour!==14;
  rows.push([hour+':00',study?'자기주도학습':'과학',study?'자습':'개별',study?'자기주도학습':'검증T',''],
   ['','가학생','가상고1',study?'자습':'정규','']);
 }
 importRows(s,rows);
 const parsed=parseSnapshot(s,now);
 assert.deepEqual(parsed.issues,[]);
 assert.deepEqual(parsed.entries.map(e=>e.sourceName),Array(3).fill('가학생'));
 const body=require('../snapshot-functions/alimtalk-contract').compose({id:'s',name:'가학생',mappingVerified:true},s.date,
  parsed.entries.map(e=>({...e.lesson,studentId:'s'})));
 assert.deepEqual(body.reasons,[]);
 assert.equal(body.variables['#{등원시각}'],'13:00');
 for(const time of ['13:00–14:00','21:00–22:00'])assert(body.text.includes('자기주도학습(자습) '+time));
 assert(body.text.includes('과학 정규 14:00–15:00'));
});

test('G1–G12 only count in the school field and keep the original status and memo boundaries',()=>{
 const R=require('../snapshot-functions/alimtalk-contract'),s=fixture();
 for(const [school,raw,grade] of [['가상국제','가상국제G7','G7'],['Test.School','Test.Schoolg1','g1'],['국제학교','국제학교G12','G12']]){
  s.data.grid[16][0][1]='가학생T\t'+raw+'\t정규\t11/7(토)확정';
  const src=parseSnapshot(s,now);
  assert.equal(src.sourceProblem,undefined);
  assert.equal(src.entries.length,1);
  const e=src.entries[0];
  assert.equal(e.sourceName,'가학생t');
  assert.equal(e.sourceSchool,school+grade.toUpperCase());
  assert.equal(e.sourceSchool,R.directorySchoolKey(school,grade));
  assert.equal(e.lesson.status,'정규');
  assert.deepEqual(e.lesson.reviewReasons,[]);
  s.data.grid[16][0][1]='가학생 '+raw+' 결석예고';
  assert.equal(R.exclusion(parseSnapshot(s,now).entries[0].lesson),'결석예고');
 }
 for(const token of ['가상국제G13','가상국제G0','가상국제G7반','G7']){
  s.data.grid[16][0][1]='가학생 '+token+' 정규';
  assert.equal(parseSnapshot(s,now).sourceProblem.count,1);
 }
 s.data.grid[16][0][1]='가학생 정규 가상국제G7';
 assert.equal(parseSnapshot(s,now).entries[0].sourceSchool,'');
 s.data.grid[16][0][1]='가학생 가상중2 정규 가상국제G7';
 assert.equal(parseSnapshot(s,now).entries[0].sourceSchool,'가상중2');
 assert.equal(R.directorySchoolKey('가상국제','G13'),'');
 assert.equal(R.directorySchoolKey('','G7'),'');
 assert.notEqual(R.directorySchoolKey('가상국제G','1'),R.directorySchoolKey('가상국제','G1'));
});

test('recover named lessons for review without guessing schools from a memo or selecting unlabelled notes',()=>{
 const s=fixture(),R=require('../assets/alimtalk-contract');
 s.data.grid[15]=[['자기주도학습','가학생','공지사항','결석예고','원본','교재연구','정체 불명','ㅈ 정규','1']];
 s.data.grid[16][0].push('나학생 저 정규 참고 다른중1','다학생 다학생 오늘만','라학생 가상중 결석예고','마학생 정규 비고 다른고1');
 s.data.grid[17]=[['영어 가상중2 검증T','바학생 가상중2 정규']];
 const parsed=parseSnapshot(s,now);
 assert.deepEqual(parsed.entries.map(e=>e.sourceName),['가학생','가학생','나학생','다학생','라학생','마학생','바학생']);
 const review=parsed.entries.filter(e=>e.reviewOnly);
 assert.deepEqual(review.map(e=>e.lesson.status),['','정규','오늘만','결석예고']);
 assert.equal(R.exclusion(review.at(-1).lesson),'결석예고');
 assert(review.every(e=>!e.sourceSchool&&e.lesson.reviewReasons.includes('원본 학생 행 확인 필요')));
 assert.equal(parsed.entries.find(e=>e.sourceName==='마학생').sourceSchool,'');
 assert(parsed.sourceProblem.locations.some(loc=>loc.hour===17&&loc.kind==='header'));
 assert(!JSON.stringify(parsed.sourceProblem).includes('참고'));
});

test('separated name suffix is scoped to the school field and cannot inherit an unsuffixed assignment',()=>{
 const s=fixture(),R=require('../assets/alimtalk-contract'),header=s.data.grid[16][0][0];
 const raw='가학생 B 가상여고2 보충';
 s.data.grid[16]=[[header,raw,'가학생 b 가상여고 보충','가학생 정규 b 가상여고2','가학생 가상중2 정규']];
 const entries=parseSnapshot(s,now).entries;
 assert.deepEqual(entries.map(e=>e.sourceName),['가학생b','가학생b','가학생','가학생']);
 assert.equal(entries[0].sourceSchool,'가상여고2');
 assert.equal(entries[1].reviewOnly,true);
 assert.equal(entries[2].sourceSchool,'');
 assert.equal(R.noticeStudentText('가학생 정규 b 가상여고2'),'가학생 정규 b 가상여고2');
 assert.equal(R.noticeStudentText('가학생 B 가상국제G7 정규'),'가학생B 가상국제G7 정규');
 const old=hash(['source-parser-v2',raw,[header],s.data.headers[0]]);
 assert.notEqual(parseSnapshot(s,now,{[hash(entries[0].id)]:{fingerprint:old}}).entries[0].fingerprint,old);
});

test('merged meal and clinic headings coexist with real classes and cancelled overlaps',()=>{
 const s=fixture(),rules=require('../snapshot-functions/alimtalk-contract');
 s.date='2027-01-02';s.sheet='1/2(토)';s.capturedAt=Date.parse(s.date+'T03:00Z');
 const rows=[['','1관-1강의실','','','','1관-2강의실','','','','1관-3강의실','','','']];
 const student=status=>['가학생','가상고1',status,status==='자습'?'1/2(토) 자습':''];
 for(let h=10;h<22;h++){
  const header=Array(13).fill(''),row=Array(13).fill('');header[0]=h+':00';
  function block(col,subject,status,teacher){
   header[col]=subject;
   if(teacher){header[col+1]='개별';header[col+2]=teacher;}
   row.splice(col,4,...student(status));
  }
  if(h<13||h===14||h===15)block(1,'수학',h<13?'정규':'오늘만','검증T');
  if(h===13)block(5,'식사','자습');
  if(h>=16&&h<19){
   block(5,'수학','결석예고','별도T');
   block(9,h===18?'식사':'클리닉','자습');
  }
  if(h===19)block(5,'클리닉','자습');
  if(h>=20)block(5,'국어','첫수업','국어강사T');
  rows.push(header,row);
 }
 const untouched=JSON.stringify(rows);
 importRows(s,rows);
 assert.equal(JSON.stringify(rows),untouched);
 for(const h of Object.keys(s.owners))s.owners[h]=s.data.headers.map(()=>[]);
 s.rooms.rooms=s.data.headers;
 const parsed=parseSnapshot(s,s.capturedAt);
 assert.deepEqual(parsed.issues,[]);
 assert.equal(parsed.entries.length,15);
 assert(parsed.entries.every(e=>e.sourceName==='가학생'));
 const lessons=parsed.entries.map(e=>({...e.lesson,studentId:'s'}));
 const body=rules.compose({id:'s',name:'가학생',mappingVerified:true},s.date,lessons);
 assert.deepEqual(body.reasons,[]);
 assert.deepEqual(body.excluded.map(x=>x.reason),Array(3).fill('결석예고'));
 assert.equal(body.variables['#{등원시각}'],'10:00');
 const list=body.variables['#{수업목록}'];
 assert.deepEqual(list.split('\n\n').map(b=>b.split('\n')[0]),[
  '① 수학 정규 10:00–13:00','② 식사 13:00–14:00','③ 수학 오늘만 14:00–16:00',
  '④ 클리닉 16:00–18:00','⑤ 식사 18:00–19:00','⑥ 클리닉 19:00–20:00','⑦ 국어 첫수업 20:00–22:00'
 ]);
 assert.match(list,/클리닉 16:00–18:00\n1관\(덕성빌딩\) 3강의실/);
 assert.match(list,/클리닉 19:00–20:00\n1관\(덕성빌딩\) 2강의실/);
 assert.doesNotMatch(body.text,/강사 확인|별도T|식사T|클리닉T|결석예고/);
 const fallback=require('../snapshot-functions/alimtalk-fallback').fallbackText(body.variables);
 assert.match(fallback,/4\. 클리닉 16:00 ~ 18:00/);assert.match(fallback,/5\. 식사 18:00 ~ 19:00/);
 const {sentLessons}=require('../snapshot-functions/teacher-changes');
 assert.deepEqual(sentLessons(list,'검증').map(x=>x.time),['10:00–13:00','14:00–16:00']);
 assert.equal(sentLessons(list,'별도').length,0);
 assert.equal(sentLessons('① 클리닉 16:00–18:00\n불명','검증'),null);
 const {buildScheduleHoursRows}=require('../snapshot-functions/hours-grid');
 const hours=buildScheduleHoursRows(s.data,s.sheet,true,s.date);
 assert(hours.length>=2 && hours.every(r=>['검증','별도','국어강사'].includes(r.TR)));
 assert.equal(hours.filter(r=>r.TR==='검증').reduce((a,r)=>a+r['시간'],0),5);
});

test('only explicitly named activities can omit a teacher, with normal source checks intact',()=>{
 const rules=require('../snapshot-functions/alimtalk-contract');
 const compose=(heading,extra={})=>{
  const s=fixture();s.data.grid[16][0]=[heading,'가학생 가상중2 자습'];
  const row={...parseSnapshot(s,now).entries.at(-1).lesson,studentId:'s',...extra};
  return rules.compose({id:'s',name:'가학생',mappingVerified:true},s.date,[row]);
 };
 for(const label of ['자습','자기주도 학습','자율학습','자기주도학습 자습 자기주도학습','클리닉 자습','식사']){
  const b=compose(label);
  assert.deepEqual(b.reasons,[],label);
  assert.match(b.text,/자기주도학습\(자습\)|식사|클리닉/);
  assert.deepEqual(require('../snapshot-functions/hours-grid').buildScheduleHoursRows(
   {headers:['1관-2강의실'],grid:{16:[[label,'가학생 가상중2']]}},'11/7(토)',true,'2026-11-07'),[]);
 }
 for(const label of ['수학 개별','식사 확인','클리닉 개별','과학','자습 가능','정규 클리닉']){
  assert(compose(label).reasons.includes('필수 수업 정보 누락'),label);
 }
 for(const extra of [{room:''},{building:''},{sourceId:''},{subject:'수학'},{type:'개별'}]){
  assert(compose('클리닉',extra).reasons.includes('필수 수업 정보 누락'));
 }
 assert(compose('식사',{end:'16:00'}).reasons.includes('수업 시각 확인 필요'));
 assert.equal(compose('식사',{status:'당일취소'}).lessons.length,0);
 assert.equal(compose('자습',{generated:true}).lessons.length,0);
 const s=fixture();
 importRows(s,[['','1관-1강의실','','',''],['16:00','클리닉','개별','검증T',''],['','가학생','가상중2','정규','식사 후 클리닉'],['','','식사','','']]);
 const parsed=parseSnapshot(s,now);
 assert.equal(parsed.entries.length,1);
 const lesson=parsed.entries[0].lesson;
 assert.deepEqual([lesson.subject,lesson.type,lesson.teacher],['클리닉','개별','검증']);
 const b=rules.compose({id:'s',name:'가학생',mappingVerified:true},s.date,[{...lesson,studentId:'s'}]);
 assert.match(b.text,/클리닉 정규 16:00–17:00\n검증T · 개별/);
 assert.equal(require('../snapshot-functions/teacher-changes').sentLessons(b.variables['#{수업목록}'],'검증').length,1);
 assert.equal(require('../snapshot-functions/hours-grid').buildScheduleHoursRows(s.data,s.sheet,true,s.date)[0].TR,'검증');
});
