'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openTimetablePage } = require('./timetable-page-fixture.cjs');

for (const file of ['Index.html', 'docs/index.html']) {
  test(file + ' dispatch tabs preserve the draft and only read the roster', async t => {
    const { window, document, evaluate } = openTimetablePage(file, t);
    const modal = document.getElementById('studentImageModal');
    const search = document.getElementById('studentImageSearch');
    const reference = document.getElementById('cardMessageReferenceBody');
    const panel = document.getElementById('cardAlimtalkPanel');
    const calls = [];
    const serverText = '가상학생 수업 안내\n① 수학 정규 16:00–17:00\n<수업 문의>';
    evaluate(require('node:fs').readFileSync(require.resolve('../assets/alimtalk-ui.js'),'utf8'));
    window.cardAlimtalkApi = async (action, input) => {
      calls.push([action, input.date, input.audience]);
      return { rows: [{ name: '가상학생', policyPreview: serverText }] };
    };
    window.TimetableAlimtalk = require('../assets/alimtalk-contract');
    window.buildStudentCardViewModel = () => ({ timelineRows: [
      { start: 16, end: 17, title: '수학(가상T)', room: '6강의실', classType: '1:1', status: '정규' },
      { start: 17, end: 18, title: '자기주도', isBreak: true }
    ] });
    window.filterStudentImageList = window.renderCardMessageReference;
    evaluate("currentSheetName = '10/29(목)'; selectedStudentForImage = '가상학생'; previewNoteDrafts.test = '비고 초안';");
    window.attendanceDateKey = () => '2026-10-29';
    modal.style.display = 'flex';
    search.value = '가상';

    let pendingRoster;
    const imageReads = [];
    window.loadStudentCardStatuses = async () => { imageReads.push('status'); };
    window.loadSharedSubjectIcons = async () => {};
    window.loadCardTeacherAssets = async () => { imageReads.push('teachers'); };
    const reload = window.reloadCardRoster;
    window.reloadCardRoster = () => (pendingRoster = reload());
    window.setStudentCardMode('message');
    assert.equal(document.getElementById('cardMessageTab').getAttribute('aria-selected'), 'true');
    assert.match(reference.textContent, /발송 문구를 확인하고 있습니다/);
    await pendingRoster;
    assert.deepEqual(imageReads, []);
    assert.match(reference.textContent, /① 수학 정규 16:00–17:00/);
    assert.equal(reference.querySelector('.notice-message').textContent,serverText);
    assert.equal(reference.querySelector('.notice-time').textContent,'16:00–17:00');
    assert.equal(reference.querySelectorAll('a,button').length,0);
    assert.doesNotMatch(reference.textContent, /자기주도/);

    panel.hidden = false;
    window.setStudentCardMode('image');
    assert.deepEqual(imageReads, ['status','teachers']);
    assert.equal(panel.hidden, true);
    assert.equal(document.getElementById('cardMessageReference').hidden, true);
    assert.equal(search.value, '가상');
    assert.equal(evaluate('previewNoteDrafts.test'), '비고 초안');

    evaluate("selectedStudentForImage = '';");
    window.setStudentCardMode('message');
    await pendingRoster;
    assert.match(reference.textContent, /학생을 선택/);
    assert.deepEqual(calls, Array(2).fill(['batchRoster', '2026-10-29', 'guardian']));
  });
}

for(const file of ['Index.html','docs/index.html']){
 test(file+' clears the prior message while loading the new grid and starts its roster concurrently',async t=>{
  const {window,document,evaluate}=openTimetablePage(file,t);
  const next='12/9(수)_직보',reference=document.getElementById('cardMessageReferenceBody');
  reference.textContent='이전 날짜 본문';window.TimetableAlimtalk=require('../assets/alimtalk-contract');
  window.getNavigableSheetNames=()=>[next];window.resetCardAlimtalk=()=>{};
  evaluate("studentCardMode='message';selectedStudentForImage='이전 학생';studentImageScheduleMap={'이전 학생':[]}");
  let finish,reads=0;window.loadData=sheet=>{window.currentSheetName=sheet;return new Promise(r=>finish=r);};
  window.reloadCardRoster=()=>{reads++;};window.syncCardSheet=()=>{};
  const task=window.changeCardSheet(next);
  assert.doesNotMatch(reference.textContent,/이전 날짜 본문/);assert.equal(reads,1);
  assert.equal(evaluate('Object.keys(studentImageScheduleMap).length'),0);
  const progress=document.getElementById('noticeSheetProgress'),workspace=document.getElementById('cardDeliveryWorkspace');
  assert(!progress.hidden);assert.match(progress.textContent,/12\/9.*스냅샷/);assert(workspace.inert);
  await new Promise(r=>setImmediate(r));assert(progress.hidden);assert.equal(workspace.inert,false);
  finish();await task;assert.equal(evaluate('cardSheetLoading'),'');
 });
}

test('an outdated bulk snapshot clears both the pending roster and its loading status',async t=>{
 const {window:w,document,evaluate}=openTimetablePage('docs/index.html',t);
 evaluate(require('node:fs').readFileSync('assets/alimtalk-batch-ui.js','utf8'));
 w.TimetableAlimtalk=require('../assets/alimtalk-contract');
 w.getScheduleSessionKey=()=> 'fixture';w.attendanceDateKey=()=> '2026-12-09';
 w.HTMLElement.prototype.scrollIntoView=()=>{};
 evaluate("currentSheetName='12/9(수)_직보';studentCardMode='message';cardAudience='student'");
 document.getElementById('studentImageModal').style.display='flex';
 w.cardAlimtalkApi=async()=>{throw Object.assign(Error(),{code:'SNAPSHOT_OUTDATED'});};
 w.openCardBulk('unsent');
 await new Promise(r=>setImmediate(r));
 assert.equal(document.getElementById('studentImageList').getAttribute('aria-busy'),'false');
 assert.match(document.getElementById('cardAlimtalkPanel').textContent,/최신 명단과 본문/);
 assert.equal(document.querySelector('#batchRosterStatus .batch-orbit'),null);
});

for(const file of ['Index.html','docs/index.html']){
 test(file+' calendar inspects only generated dates, keeps the current roster intact and rejects stale replies',async t=>{
  const {window:w,document:d,evaluate}=openTimetablePage(file,t);
  w.TimetableAlimtalk=require('../assets/alimtalk-contract');
  const names=['12/7(월)','12/8(화)','12/9(수)_직보','12/9(수)_직보 백업'];
  w.getNavigableSheetNames=()=>names;
  w.noticeToday=()=> '2026-12-08';w.attendanceDateKey=name=>'2026-12-'+name.match(/\/(\d+)/)[1].padStart(2,'0');
  evaluate("currentSheetName='12/8(화)';cardAudience='guardian';studentCardMode='message';");
  const dialog=d.getElementById('noticeCalendar');
  dialog.showModal=()=>dialog.setAttribute('open','');dialog.close=()=>dialog.removeAttribute('open');
  w.syncCardSheet();assert.match(d.querySelector('[data-offset="0"]').textContent,/오늘.*12월 8일/);
  const requests=[],moves=[];w.cardAlimtalkApi=(action,input,scope)=>new Promise(resolve=>requests.push({action,input,scope,resolve}));
  w.changeCardSheet=sheet=>moves.push(sheet);
  w.quickNoticeDay(0);await new Promise(r=>setImmediate(r));
  assert(dialog.open);assert(d.querySelector('[data-date="2026-12-06"]').disabled);
  assert.equal(requests[0].input.sheetHint,names[1]);assert.equal(requests[0].action,'batchRoster');
  d.querySelector('[data-date="2026-12-09"]').click();await new Promise(r=>setImmediate(r));
  assert.equal(requests[1].input.sheetHint,names[2]);assert.equal(requests[1].scope,'calendar');
  requests[1].resolve({rows:[{studentId:'a',state:'sent'},{studentId:'a',state:'sent'},{studentId:'b',state:'unsent'}]});
  await new Promise(r=>setImmediate(r));
  requests[0].resolve({rows:[]});await new Promise(r=>setImmediate(r));
  const stats=d.getElementById('noticeDayStats');assert.match(stats.textContent,/발송 완료1명미발송1명/);
  assert.deepEqual(moves,[]);w.applyNoticeDay();assert.deepEqual(moves,[names[2]]);assert(!dialog.open);
  w.cardAudience='student';w.openNoticeCalendar('2026-12-09');await new Promise(r=>setImmediate(r));
  assert.equal(requests[2].input.audience,'student');
  requests[2].resolve({rows:[]});await new Promise(r=>setImmediate(r));assert.match(stats.textContent,/발송 완료0명미발송0명/);
  w.moveNoticeMonth(1);assert.equal(d.getElementById('noticeMonthLabel').textContent,'2027년 1월');
  w.quickNoticeDay(-1);assert.equal(moves.at(-1),names[0]);
 });
}

test('the live bulk sidebar selects across halls for both audiences and clears the fixed confirmation bar on exit',async t=>{
 const {window:w,document:d,evaluate}=openTimetablePage('docs/index.html',t);
 evaluate(require('node:fs').readFileSync('assets/alimtalk-batch-ui.js','utf8'));
 w.TimetableAlimtalk=require('../assets/alimtalk-contract');
 w.HTMLElement.prototype.scrollIntoView=()=>{};
 evaluate("currentSheetName='12/9(수)';studentCardMode='message'");
 const rows=['1관','3관','혼합'].map((building,i)=>({building,name:'학생'+i,studentId:'id'+i,state:'unsent'}));
 w.cardAlimtalkApi=async(action,{audience})=>{
  assert.equal(action,'batchPreview');
  return {rows,items:rows.flatMap((r,i)=>(audience==='guardian'&&i===0?['모','부']:['본인']).map(relation=>({...r,relation,masked:'테스트 번호',text:'테스트 본문',ticket:r.studentId+relation})))};
 };
 d.getElementById('studentImageModal').style.display='flex';
 const picker=d.getElementById('cardBatchPicker'),footer=d.getElementById('noticeSendBar');
 for(const audience of ['guardian','student']){
  if(audience==='guardian')await w.openCardBulk('unsent');
  else{w.setCardAudience('student');await new Promise(r=>setImmediate(r));}
  picker.querySelector('[aria-label="1관 표시 학생 전체 선택"]').click();
  [...picker.querySelectorAll('button')].find(b=>b.textContent==='전체 선택').click();
  assert.equal(picker.querySelector('.batch-person-count').textContent,'3 / 3명 선택');
  const send=footer.querySelector('.send-action');
  assert.match(send.textContent,new RegExp(audience==='guardian'?'학부모 4건':'학생 본인 3건'));assert(send.disabled);
 }
 w.resetCardAlimtalk();assert.equal(footer.childElementCount,0);assert.equal(picker.childElementCount,0);
});

for(const file of ['Index.html','docs/index.html']){
 test(file+' received roster groups by hall and keeps snapshot and recipient actions in their headers',async t=>{
  const {window:w,document:d,evaluate}=openTimetablePage(file,t);
  w.TimetableAlimtalk=require('../assets/alimtalk-contract');
  evaluate("currentSheetName='12/8(화)';studentCardMode='message';selectedStudentForImage='가학생'");
  d.getElementById('studentImageModal').style.display='flex';
  const rows=['혼합','3관','1관',null,'1관'].map((building,i)=>({name:'가학생'+i,state:'sent',studentId:'id'+i,building}));
  w.studentImageScheduleMap=Object.fromEntries(rows.map(r=>[r.name,[]]));
  w.renderStudentImagePreview=()=>{};w.cardRosterRows=rows;w.cardRosterScope=w.rosterKey();
  const entry={rows,snapshotAt:Date.parse('2026-12-08T16:22:22+09:00'),snapshotDiffers:true};
  w.cardRosterCache.set(w.rosterKey(),entry);
  w.filterStudentImageList();
  const list=d.getElementById('studentImageList');
  assert.deepEqual([...list.querySelectorAll('.roster-sent .roster-hall h4')].map(h=>h.textContent),['1관','3관','혼합','관 미확인']);
  assert.equal(list.querySelectorAll('.roster-sent [data-student-name]').length,5);
  w.drawAlimtalkRoster(list,'가학생0');assert.equal(list.querySelector('.roster-hall h4').textContent,'혼합');
  const banner=d.getElementById('noticeSnapshotInfo'),save=banner.querySelector('button');
  assert(banner.previousElementSibling.contains(d.getElementById('cardImageTab')));assert(banner.nextElementSibling.matches('.notice-source'));
  assert(!banner.hidden&&!save.hidden);assert.match(banner.textContent,/원본 변경/);assert.equal(d.getElementById('batchRosterStatus').textContent,'');
  const tools=d.querySelector('.notice-student-actions');
  assert(tools.previousElementSibling.querySelector('.roster-contact-action'));
  assert.equal(tools.querySelectorAll('button').length,3);
  assert(d.querySelector('.batch-bar').firstElementChild.matches('.recipient-switch'));
  let calls=0,finish;
  w.saveCurrentNoticeSnapshot=()=>{calls++;return new Promise(resolve=>{finish=resolve;});};
  const saving=w.refreshNoticeSnapshotFromHeader();w.refreshNoticeSnapshotFromHeader();
  assert(save.disabled);assert.equal(calls,1);finish(false);await saving;
  assert.match(banner.textContent,/저장 실패/);assert(!save.disabled);
  w.saveCurrentNoticeSnapshot=async()=>{entry.snapshotDiffers=false;return true;};await w.refreshNoticeSnapshotFromHeader();
  assert(save.hidden);assert.match(banner.textContent,/16:22 저장/);
  w.cardNoticeSource='live';w.filterStudentImageList();assert(banner.hidden);
 });
}

for(const file of ['Index.html','docs/index.html']){
 test(file+' rechecks saved rosters when the grid finishes loading or a live read discovers a later edit',async t=>{
  const {window:w,document:d,evaluate}=openTimetablePage(file,t);
  const calls=[],actor={getIdToken:async()=>'mock'};
  evaluate(require('node:fs').readFileSync(require.resolve('../assets/alimtalk-ui.js'),'utf8'));
  w.getLiveFirebaseAuth=async()=>({currentUser:actor});
  w.getScheduleSessionKey=()=>'demo';
  w.attendanceDateKey=()=> '2026-12-26';
  w.TimetableAlimtalk=require('../assets/alimtalk-contract');
  evaluate("currentSheetName='12/26(토)';studentCardMode='message';selectedStudentForImage='가학생';lastSuccessfulSchedule=null");
  d.getElementById('studentImageModal').style.display='flex';
  w.renderStudentImagePreview=()=>{};
  w.fetch=async(_url,init)=>{
   const {action,input}=JSON.parse(init.body);
   calls.push([action,input.sourceMode,input.gridVersion]);
   const rows=[{name:'가학생',state:'unsent',studentId:'id0',policyPreview:'현재 수업 안내'}];
   const body=input.sourceMode==='live'?{rows,liveGridVersion:'v3'}:
    {rows,snapshotAt:Date.now()-10000,snapshotGridVersion:input.gridVersion||'v1',originChecked:true,snapshotDiffers:false};
   return {ok:true,json:async()=>body};
  };
  const reuse=()=>w.reloadCardRoster({reuse:true,background:true});
  await reuse();
  const label=d.querySelector('#noticeSnapshotInfo span');
  assert.doesNotMatch(label.textContent,/원본 변경/);
  evaluate("lastSuccessfulSchedule={session:'demo',sheet:currentSheetName,data:{version:'v2_T_filter'}}");
  await reuse();await reuse();
  assert.doesNotMatch(label.textContent,/원본 변경/);
  assert(!d.querySelector('#rosterDetail .roster-live-action'));
  assert.equal(w.cardRosterCache.get(w.rosterKey()).snapshotGridVersion,'v2');
  evaluate("cardNoticeSource='live'");await reuse();
  evaluate("cardNoticeSource='snapshot'");await reuse();
  assert.doesNotMatch(label.textContent,/원본 변경/);
  assert.equal(w.cardRosterCache.get(w.rosterKey()).snapshotGridVersion,'v3');
  assert.deepEqual(calls,[
   ['batchRoster','snapshot',undefined],['batchRoster','snapshot','v2'],['batchRoster','live',undefined],['batchRoster','snapshot','v3']
  ]);
  evaluate("currentSheetName='12/27(일)'");assert.equal(w.noticeGridVersion(),'');
  evaluate("currentSheetName='12/26(토)';lastSuccessfulSchedule.data.version='v4'");assert.equal(w.noticeGridVersion(),'v4');
  w.getScheduleSessionKey=()=>'other';assert.equal(w.noticeGridVersion(),'');
 });
}

for(const file of ['Index.html','docs/index.html']){
 test(file+' dispatch waits for the chosen day, ignores a late old day and remains available during same-day refresh',async t=>{
  const {window:w,document:d}=openTimetablePage(file,t);
  const button=d.getElementById('studentImageBtn'),requests=[],alerts=[];
  w.requestScheduleGrid=(sheet)=>new Promise(resolve=>requests.push({sheet,resolve}));
  w.withScheduleSnapshot=read=>read;
  w.getScheduleSessionKey=()=>'offline-session';
  w.getActiveTeacherName=()=>'';
  w.loadStudentEnrollmentStatusWarnings=async()=>false;
  w.alert=text=>alerts.push(text);
  for(const name of ['calendarSync','closeSnapshotHistory','loadOperationMemosForCurrentSheet','renderTable','renderOperationCommonMemos','recordTeacherViewAfterSuccessfulLoad','setSnapshotNotice','invalidateReviewReads'])w[name]=()=>{};
  const first=w.loadData('12/25(금)',false);
  assert(button.disabled);assert.equal(button.getAttribute('aria-busy'),'true');
  assert.match(button.querySelector('span').textContent,/조회 중/);
  const second=w.loadData('12/26(토)',false);
  const grid=i=>({version:'v'+i,headers:[],grid:{}});
  requests[0].resolve(grid(1));await first;
  assert(button.disabled);
  requests[1].resolve(grid(2));await second;
  assert(!button.disabled);assert.equal(button.getAttribute('aria-busy'),'false');
  assert.equal(button.querySelector('span').textContent,'시간표 발송');
  const refresh=w.loadData('12/26(토)',true);
  assert(!button.disabled);
  requests[2].resolve(grid(3));await refresh;
  assert(!button.disabled);assert.deepEqual(alerts,[]);
 });
}
