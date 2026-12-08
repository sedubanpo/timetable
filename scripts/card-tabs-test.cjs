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
 assert.match(document.getElementById('cardAlimtalkPanel').textContent,/실시간으로 전환/);
 assert.equal(document.querySelector('#batchRosterStatus .batch-orbit'),null);
});
