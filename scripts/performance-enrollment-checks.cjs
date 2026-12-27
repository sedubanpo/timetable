const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
async function check(file) {
  const html = fs.readFileSync(path.join(root, file), 'utf8');
  const app = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m => m[1]).find(s => s.includes("function loadData("));
  const scope = {TimetableAlimtalk: require("../assets/alimtalk-contract.js"), console, AbortController, window: {addEventListener() {}}, document: {addEventListener() {}, getElementById(id) {if (id === 'firstLessonNotice') return null; return {style: {}, classList: {add() {}, remove() {}}};}, querySelectorAll: () => []}, localStorage: {getItem: () => null}, setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {}, URLSearchParams, Date, Promise, Set, Map};
  vm.createContext(scope);
  vm.runInContext(app, scope);
  const run = code => vm.runInContext(code, scope);
  run(`authState={loggedIn:true,loginId:'a'}; globalThis.auth={currentUser:{uid:'a',getIdToken:()=>Promise.resolve('a')}};
    getLiveFirebaseAuth=()=>Promise.resolve(auth);globalThis.requests=[];
    globalThis.originalFetchEnrollment=fetchEnrollmentStatusStudents;
    fetchEnrollmentStatusStudents=()=>new Promise((resolve,reject)=>requests.push({resolve,reject}));`);
  const rows = [{id:'1',name:'Alice',school:'School 1',active:true},{id:'old',name:'Alice',status:'WITHDRAWN'},{id:'2',name:'Bob',status:'ON_HOLD'}];
  async function refresh(data, expected, force = true) {
    const p = run(`loadStudentEnrollmentStatusWarnings(${force})`);
    await flush(); scope.rows = data; run('requests.at(-1).resolve(rows)');
    assert.equal(await p, expected);
  }
  const first = run('loadStudentEnrollmentStatusWarnings()');
  const shared = run('loadStudentEnrollmentStatusWarnings(true)');
  await flush(); assert.equal(run('requests.length'), 1, 'same-context inflight shared');
  scope.rows = rows; run('requests[0].resolve(rows)');
  assert.equal(await first, true); assert.equal(await shared, true);
  assert.equal(run(`getEnrollmentWarningForStudent('Alice')`), '', 'historical withdrawal cannot override active record');
  assert.equal(run(`getEnrollmentIdentityForStudent('Alice','School 1').studentId`), '1');
  assert.equal(await run('loadStudentEnrollmentStatusWarnings()'), false);
  assert.equal(run('requests.length'), 1, 'five-minute freshness skips network');
  await refresh([...rows].reverse().map(r => ({...r, irrelevant: 'metadata'})), false);
  assert.equal(run('requests.length'), 2, 'force bypasses fresh cache');
  run('studentEnrollmentStatusState.loadedAt=Date.now()-300001');
  await refresh(rows, false, false);
  const changedStatus = rows.map(r => r.name === 'Bob' ? {...r,status:'WITHDRAWN'} : r);
  await refresh(changedStatus, true);
  const changedSchool = changedStatus.map(r => r.id === '1' ? {...r,school:'School 2'} : r);
  await refresh(changedSchool, true);
  const changedId = changedSchool.map(r => r.id === '1' ? {...r,id:'new'} : r);
  await refresh(changedId, true);
  assert.equal(run(`getEnrollmentIdentityForStudent('Alice','School 2').studentId`), 'new');
  await refresh(changedId.map(r => r.id === 'new' ? {...r,active:false} : r), true);
  assert.equal(run(`getEnrollmentIdentityForStudent('Alice','School 2')`), null);
  scope.identityRows = [
    { id: 'third', name: '합성학생B', school: '가상중학교', grade: '중3' },
    { id: 'second', name: '합성학생b', school: '가상중', grade: 2 },
    { id: 'archived', name: '합성학생b', school: '가상중', grade: 2, isAlias: true },
    { id: 'other', name: '다른학생', school: '나고3' },
    { id: 'special', name: '연도학생', school: '교육청', grade: '2007' }
  ];
  run('globalThis.previousEnrollment=studentEnrollmentStatusState; studentEnrollmentStatusState=buildEnrollmentStatusIndex(identityRows)');
  assert.equal(run("getEnrollmentIdentityForStudent('합성학생b','가상중3').studentId"), 'third');
  assert.equal(run("getEnrollmentIdentityForStudent('합성학생B','가상중2').studentId"), 'second');
  assert.equal(run("getEnrollmentIdentityForStudent('연도학생','교육청2007').studentId"), 'special');
  assert.equal(run("getEnrollmentIdentityForStudent('연도학생','교육청2006')"), null);
  for (const school of ['다른고3','나고2','나고','']) {
    scope.lookupSchool = school;
    assert.equal(run("getEnrollmentIdentityForStudent('다른학생',lookupSchool)"), null);
  }
  for (const flags of [{disabled:true},{deletedAt:'2026-01-01'},{isDeleted:true},{mergedInto:'other'},{status:'MERGED'},
                       {identityStatus:'ALIAS'},{campusId:'another-campus'},{canonicalStudentId:'other'}]) {
    scope.flags = flags;
    run("studentEnrollmentStatusState=buildEnrollmentStatusIndex([{id:'stale',name:'검증',school:'가상중2',...flags}])");
    assert.equal(run("getEnrollmentIdentityForStudent('검증','가상중2')"), null);
  }
  run("studentEnrollmentStatusState=buildEnrollmentStatusIndex(identityRows.concat({id:'ambiguous',name:'합성학생B',school:'가상중2'}))");
  assert.equal(run("getEnrollmentIdentityForStudent('합성학생b','가상중2')"), null);
  // International-school rows share the intranet directory, but the raw key must
  // remain stable before the directory loads and during a redraw.
  scope.enrolled = { id: 'active', name: '검증학생', school: '가상 School', grade: '7', status: 'ACTIVE' };
  scope.gridRow = '검증학생 가상schoolg7 정규 12/28(월)확정';
  const parsed = run('parseStudentRawText(gridRow)');
  assert.equal(parsed.school, '가상schoolG7');
  assert.equal(parsed.status, '정규');
  assert.equal(parsed.note, '');
  assert.equal(parsed.sourceNote, '12/28(월)확정');
  assert.equal(run("scheduleSchoolLabel('검증학생','가상schoolG7')"), '가상school7학년');
  run("studentEnrollmentStatusState=buildEnrollmentStatusIndex([enrolled,{...enrolled,id:'old',grade:'G7',status:'MERGED',isAlias:true}])");
  assert.equal(run("scheduleSchoolLabel('검증학생',parseStudentRawText(gridRow).school)"), '가상 School7학년');
  assert.equal(run("getEnrollmentIdentityForStudent('검증학생','가상schoolG7').studentId"), 'active');
  assert.equal(run("parseStudentRawText(gridRow).school"), parsed.school);
  for (const [patch,display] of [
    [{grade:8},'가상 School8학년'], [{school:'다른학교'},'다른학교7학년'],
    ...[{grade:''},{isAlias:true},{status:'INACTIVE'},{campusId:'other'}].map(p=>[p,'가상school7학년'])
  ]) {
    scope.patch = patch;
    run("studentEnrollmentStatusState=buildEnrollmentStatusIndex([{...enrolled,...patch}])");
    assert.equal(run("getEnrollmentIdentityForStudent('검증학생','가상schoolG7')"), null);
    assert.equal(run("scheduleSchoolLabel('검증학생','가상schoolG7')"), display);
  }
  run("studentEnrollmentStatusState=buildEnrollmentStatusIndex([enrolled,{...enrolled,id:'duplicate'}])");
  assert.equal(run("getEnrollmentIdentityForStudent('검증학생','가상schoolG7')"), null);
  assert.equal(run("scheduleSchoolLabel('검증학생','가상schoolG7')"), '가상school7학년');
  for (let grade=1; grade<=12; grade++) {
    scope.grade = grade;
    run("studentEnrollmentStatusState=buildEnrollmentStatusIndex([{...enrolled,school:'',schoolName:'브랭섬',grade:grade%3===0?'G'+grade:grade%3===1?grade:grade+'학년'}])");
    assert.equal(run("getEnrollmentIdentityForStudent('검증학생','브랭섬G'+grade).studentId"), 'active');
    assert.equal(run("scheduleSchoolLabel('검증학생',parseStudentRawText('검증학생 브랭섬G'+grade+' 정규').school)"), '브랭섬'+grade+'학년');
    assert.equal(run("attendanceSchoolGrade({school:'브랭섬G'+grade}).grade"), grade+'학년');
  }
  for (const label of ['브랭섬G0','브랭섬G13','브랭섬G7반','G7']) {
    scope.label=label;
    assert.equal(run("parseStudentRawText('검증학생 '+label+' 정규').school"), '');
  }
  assert.equal(run("parseStudentRawText('검증학생 정규 브랭섬G7').note"), '브랭섬G7');
  assert.equal(run("parseStudentRawText('검증학생 가상중3 정규 브랭섬G7').school"), '가상중3');
  assert.equal(run("scheduleSchoolLabel('미등록학생','KIS제주2012')"), 'KIS제주2012');
  assert.equal(run("scheduleSchoolLabel('미등록학생','가상중3')"), '가상중3');
  scope.grid = {headers:['3관 1강의실'], grid:{17:[['개별 영어 검증T',scope.gridRow]],18:[['개별 영어 검증T',scope.gridRow]]}};
  for (const [mode,school] of [[true,'가상schoolG7'],[false,'가상school']]) {
    const hours = run("buildScheduleHoursRows(grid,'12/28(월)',"+mode+")");
    assert.equal(hours.length,1);
    assert.equal(hours[0]['학교'],school);
    assert.equal(hours[0]['시간'],2);
    assert.equal(hours[0]['참고'],'');
  }
  for (const [school,grade,expectedSchool,expectedGrade] of [
    ['KIS제주2012','','KIS제주','2012'], ['교육청','2007','교육청','2007'],
    ['교육청2011','2011','교육청','2011'], ['검증고2','','검증고','2학년'],
    ['검증학교10학년','','검증학교','10학년']
  ]) {
    const result = scope.attendanceSchoolGrade({school,grade});
    assert.deepEqual([result.school,result.grade],[expectedSchool,expectedGrade]);
  }
  // Fix missing and incorrect display labels without relaxing the attendance match.
  scope.pupil = {id:'active', name:'합성학생b', school:'가상여고', grade:'2', status:'ACTIVE'};
  run("studentEnrollmentStatusState=buildEnrollmentStatusIndex([pupil,{...pupil,id:'merged',status:'MERGED',grade:'1'}])");
  for (const raw of ['합성학생B 가상여고1 결석예고','합성학생b 교육청1 정규','합성학생b 정규','합성학생b N수3 보강','합성학생b 이전중3 오늘만']) {
    scope.raw = raw;
    const row = run('parseStudentRawText(raw)');
    assert.equal(scope.scheduleSchoolLabel(row.name,row.school,raw),'가상여고2');
    assert.equal(scope.getEnrollmentIdentityForStudent(row.name,row.school),null);
    assert.deepEqual(run('parseStudentRawText(raw)'),row);
  }
  assert.equal(scope.scheduleSchoolLabel('합성학생','가상여고','합성학생 B 가상여고 보충'),'가상여고2');
  assert.equal(scope.scheduleSchoolLabel('합성학생','가상여고','합성학생 가상여고 정규 b 가상여고'),'가상여고');
  assert.equal(scope.scheduleSchoolLabel('합성학생',''),'');
  assert.equal(scope.scheduleSchoolLabel('합성학생c',''),'');
  run("studentEnrollmentStatusState=buildEnrollmentStatusIndex([pupil,{...pupil,id:'other',school:'다른고',status:'INACTIVE'}])");
  assert.equal(scope.scheduleSchoolLabel('합성학생b','가상여고1'),'가상여고1');
  assert.equal(scope.scheduleSchoolLabel('합성학생b',''),'');
  for (const [patch,display] of [
    [{school:'가상초등학교',grade:'초6'},'가상초6'], [{school:'가상중학교',grade:'3학년'},'가상중3'],
    [{school:'교육청',grade:'2012'},'교육청2012'], [{school:'KIS제주',grade:'2012'},'KIS제주2012'],
    [{school:'가상학교',grade:'G10'},'가상학교10학년'], [{status:'PAUSED',active:false},'가상여고2'],
    ...[{school:''},{grade:''},{grade:'미정'},{isAlias:true},{disabled:true},{deletedAt:'2026-01-01'},
      {canonicalStudentId:'another'},{status:'MERGED'},{status:'INACTIVE'},{campusId:'another-campus'}].map(p=>[p,'기존고1'])
  ]) {
    scope.patch = patch;
    run('studentEnrollmentStatusState=buildEnrollmentStatusIndex([{...pupil,...patch}])');
    assert.equal(scope.scheduleSchoolLabel('합성학생b','기존고1'),display);
  }
  run('studentEnrollmentStatusState=previousEnrollment');
  const failed = run('loadStudentEnrollmentStatusWarnings(true)');
  await flush(); run(`requests.at(-1).reject(new Error('offline'))`);
  await assert.rejects(failed, /offline/);
  assert.equal(run('studentEnrollmentStatusState.warningCount'), 3, 'same-context failure preserves known data');
  assert.equal(run('studentEnrollmentStatusState.loading'), null);
  const old = run('loadStudentEnrollmentStatusWarnings(true)');
  await flush(); run('globalThis.oldRequest=requests.at(-1)');
  // Exercise the real logout reset prefix without unrelated UI teardown dependencies.
  const logoutPrefix = app.slice(app.indexOf('function logoutTeacher() {'), app.indexOf('        studentCardStatusSequence++;', app.indexOf('function logoutTeacher() {')));
  vm.runInContext(logoutPrefix.replace('function logoutTeacher() {', '') , scope);
  run(`authState={loggedIn:true,loginId:'b'};auth.currentUser={uid:'b',getIdToken:()=>Promise.resolve('b')}`);
  const newer = run('loadStudentEnrollmentStatusWarnings(true)');
  await flush(); run('globalThis.newRequest=requests.at(-1);oldRequest.resolve([{id:"stale",name:"Stale"}])');
  assert.equal(await old, false);
  assert(run('studentEnrollmentStatusState.loading !== null'), 'old cleanup cannot clear new inflight');
  assert.equal(run('Object.keys(studentEnrollmentStatusState.identitiesByName).length'), 0);
  run('newRequest.resolve([{id:"b",name:"B"}])');assert.equal(await newer,true);
  const accountOld = run('loadStudentEnrollmentStatusWarnings(true)');
  await flush();run('globalThis.accountOldRequest=requests.at(-1);auth.currentUser={uid:"c",getIdToken:()=>Promise.resolve("c")}');
  const accountNew = run('loadStudentEnrollmentStatusWarnings(true)');
  await flush();run('accountOldRequest.reject(new Error("stale failure"))');
  assert.equal(await accountOld,false);
  assert.equal(run('studentEnrollmentStatusState.error'), '');
  run('requests.at(-1).reject(new Error("new failure"))');
  await assert.rejects(accountNew,/new failure/);
  assert.equal(run('Object.keys(studentEnrollmentStatusState.identitiesByName).length'),0,'failed new identity cannot retain old identity data');
  const loginOld = run('loadStudentEnrollmentStatusWarnings(true)');
  await flush(); run('globalThis.loginOldRequest=requests.at(-1);authState.loginId="different-login"');
  const loginNew = run('loadStudentEnrollmentStatusWarnings(true)');
  await flush(); run('loginOldRequest.resolve([{id:"wrong",name:"Wrong"}])');
  assert.equal(await loginOld,false,'application account change invalidates even with same Firebase user');
  run('requests.at(-1).resolve([{id:"right",name:"Right"}])'); assert.equal(await loginNew,true);
  const logoutPending = run('loadStudentEnrollmentStatusWarnings(true)');
  await flush(); run('resetStudentEnrollmentStatus();requests.at(-1).resolve([{id:"late",name:"Late"}])');
  assert.equal(await logoutPending,false);
  assert.equal(run('Object.keys(studentEnrollmentStatusState.identitiesByName).length'),0,'logout alone cannot be refilled');
  // Logout while Firebase initialization is unresolved must not start a fetch.
  run('getLiveFirebaseAuth=()=>new Promise(resolve=>globalThis.authResolve=resolve)');
  const before = run('requests.length');
  const pendingAuth = run('loadStudentEnrollmentStatusWarnings(true)');
  run('resetStudentEnrollmentStatus();authResolve(auth)');
  assert.equal(await pendingAuth,false); assert.equal(run('requests.length'),before);
  // Exercise production pagination beyond old historical limits.
  run(`globalThis.page=0;globalThis.readUrls=[];fetch=url=>(readUrls.push(url),Promise.resolve({ok:true,json:()=>Promise.resolve({documents:Array.from({length:300},(_,i)=>({name:'students/'+(page*300+i),fields:{name:{stringValue:'Name'+(page*300+i)}}})),nextPageToken:++page<6?'next':''})}));`);
  assert.equal((await run('originalFetchEnrollment("token")')).length,1800);
  for(const url of run('readUrls')){
    const fields = new URL(url).searchParams.getAll('mask.fieldPaths');
    assert(fields.includes('name') && fields.includes('grade') && fields.includes('status'));
    assert(!fields.some(field=>/phone|contact|address/i.test(field)));
  }
  console.log(file + ': enrollment semantics, freshness/force, identities, session races, failure isolation and 1800-row pagination passed');
}
(async()=>{await check('Index.html');await check('docs/index.html');})().catch(error=>{console.error(error);process.exitCode=1;});
