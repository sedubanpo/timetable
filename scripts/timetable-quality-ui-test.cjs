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
