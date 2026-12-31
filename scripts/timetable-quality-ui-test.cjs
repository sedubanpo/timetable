'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM}=require(process.env.ALIMTALK_JSDOM_PATH||'jsdom');
const code=fs.readFileSync(path.resolve(__dirname,'../docs/timetable-quality.js'),'utf8');
const wait=()=>new Promise(done=>setImmediate(done));
async function page(lookup=false) {
 const dom=new JSDOM('<div class="staff-status"></div><button id="refreshBtn"></button><div id="studentImageModal"><div class="card-modal-head"></div></div>',{runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,calls=[];
 Object.assign(w,{authState:{loggedIn:true,isMaster:true,isLookup:lookup},currentSheetName:'12/31(목)',getScheduleSessionKey:()=>'test',
  attendanceDateKey:()=>'2026-12-31',isTeacherViewActive:()=>false,getLiveFirebaseAuth:async()=>({currentUser:{getIdToken:async()=>'test'}}),
  AbortController,AbortSignal,refreshData:()=>{},setInterval:fn=>{w.tick=fn;return 1;}});
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;};
 w.fetch=async(_,data)=>{
   const args=JSON.parse(data.body);calls.push(args);
   const quality={sheet:w.currentSheetName,date:'2026-12-31',book:'testspreadsheetidentityabc',gid:123456,issues:[{cell:'E4',title:'전주와 같은 비고',context:'수학',peer:'E7',level:'check'}],
    revision:'abc',slots:[{name:'가상생',context:'가상생 · 12시',cell:'B4',clock:true,excluded:false}],state:'미확정',blocked:true,heldStudents:0,schoolLookup:{intranet:4,matched:3,legacy:2,manual:1,missing:0}};
   return {ok:true,json:async()=>args.action==='timetableQuality'?quality:{liveGridVersion:'abc',rows:[]}};
 };
 w.eval(code);await wait();return {dom,w,calls,doc:w.document};
}
test('staff can follow original and peer cells; no issue HTML or dispatch action; logout wipes previous results',async()=>{
 const {dom,w,calls,doc}=await page();
 try {
  const launch=doc.querySelector('.tq-open');assert.doesNotMatch(launch.textContent,/발송 보류|미확정/);launch.click();
  assert(doc.querySelector('dialog').open);
  assert.equal(doc.querySelector('a[title$="E4 원본 셀 열기"]').href,'https://docs.google.com/spreadsheets/d/testspreadsheetidentityabc/edit#gid=123456&range=E4');
  assert(doc.querySelector('a[href$="range=E7"]'));assert(!doc.querySelector('a[href$="range=W1"]'));
  assert(doc.querySelector('a[href$="range=A1"]'));
  assert.match(doc.querySelector('.tq-banner').textContent,/인트라넷 일치 3\/4칸 · 기존 VLOOKUP 2칸 · 직접 입력 1칸/);
  const click=s=>[...doc.querySelectorAll('button')].find(n=>n.textContent.startsWith(s)).click();
  click('개별 수업');click('상태·시각');assert(doc.querySelector('.tq-editor select'));click('취소');
  click('발송 명단 대조');await wait();assert.equal(doc.querySelectorAll('.tq-row').length,2);
  assert.deepEqual(calls.map(a=>a.action),['timetableQuality','batchRoster','batchRoster']);
  w.authState.loggedIn=false;w.tick();assert(launch.hidden);assert(!doc.querySelector('dialog').open);assert(!doc.body.textContent.includes('가상생'));
 } finally {dom.window.close();}
});
test('visitor kiosk never fetches or displays admin data',async()=>{
 const {dom,doc,calls}=await page(true);try{assert.equal(calls.length,0);assert(!doc.querySelector('.tq-open'));}finally{dom.window.close();}
});
test('staff review replaces old date options in both calendars without switching lessons or sending',async()=>{
 const {dom,w,doc,calls}=await page();
 try {
  const current=w.currentSheetName,changes=[],calendar=doc.createElement('dialog');
  calendar.id='noticeCalendar';calendar.open=true;doc.body.append(calendar);
  Object.assign(w,{availableSheets:[current,'1/2(토)','1/2(토) 지난주복사','기타'],timetableStartup:null,timetableStartupSequence:1,
   timetableTabKey:name=>/^\d+\/\d+/.test(name),sheetMap:{},buildSheetMapFromNames:n=>n,
   saveSheetNamesCache:n=>changes.push(['saved',...n]),populateMainSheetSelector:(s,stay)=>changes.push(['selected',s,stay]),
   renderCalendar:()=>changes.push('home'),calendarSync:()=>changes.push('calendar'),syncCardSheet:()=>changes.push('nav'),
   renderNoticeMonth:()=>changes.push('notice'),inspectNoticeDay:()=>changes.push('counts')});
  let names=[current,'1/2(토)','1/3(일)'];
  const fetch=w.fetch;w.fetch=async(...args)=>{
   const res=await fetch(...args),out=await res.json();
   return {ok:true,json:async()=>({...out,calendarSheets:names})};
  };
  doc.querySelector('.tq-open').click();
  const again=async()=>{doc.querySelector('#ttReview header button').click();await wait();};
  await again();
  assert.equal(w.currentSheetName,current);
  assert.deepEqual([...w.availableSheets],[...names,'기타']);
  assert.deepEqual([...w.timetableStartup.sheets],[...names,'기타']);
  assert.deepEqual(changes,[['saved',...names,'기타'],['selected',current,true],'home','calendar','nav','notice','counts']);
  changes.length=0;await again();
  names=['1/1(금)'];await again();
  names=[current,'관리 메모'];await again();
  assert.equal(changes.length,0);
  assert.equal(w.currentSheetName,current);
  assert(calls.every(c=>c.action==='timetableQuality'&&c.input.op==='review'));
 } finally {dom.window.close();}
});
test('actual staff page drops a renamed copy from the timetable, message calendar and next startup',async t=>{
 const {openTimetablePage}=require('./timetable-page-fixture.cjs');
 const {window:w,document:doc,evaluate}=openTimetablePage('docs/index.html',t);
 const active='12/31(목)',next='1/2(토)',old='1/2(토) 지난주복사',calls=[];
 Object.assign(w,{TimetableAlimtalk:require('../assets/alimtalk-contract'),AbortSignal,AbortController,setInterval:()=>1,
  getLiveFirebaseAuth:async()=>({currentUser:{getIdToken:async()=>'test'}}),isTeacherViewActive:()=>false,
  fetch:async(_,data)=>{const req=JSON.parse(data.body);calls.push(req.action);
   return {ok:true,json:async()=>({sheet:active,date:req.input.date,calendarSheets:[next,active],
    schoolLookup:{intranet:0,legacy:0,manual:0,missing:0,matched:0},issues:[],slots:[]})};}});
 evaluate(`authState={loggedIn:true,isMaster:true,isLookup:false,loginId:'qa'};accessMode='all';currentSheetName='${active}';
  availableSheets=['${active}','${next}','${old}'];populateMainSheetSelector(currentSheetName);`);
 assert.deepEqual([...w.getCalendarSheetMap()['1-2']],[next]);
 evaluate(code);await wait();
 assert.deepEqual([...w.getCalendarSheetMap()['1-2']],[next]);
 assert.deepEqual([...w.noticeSheetDays().get(w.attendanceDateKey(next))],[next]);
 assert.equal(doc.getElementById('mainSheetSelector').value,active);
 assert.deepEqual([...evaluate('timetableStartup.sheets')],[next,active]);
 assert.match(doc.querySelector('.tq-banner').textContent,/입력된 학생이 없습니다/);
 assert.deepEqual(calls,['timetableQuality']);
});
