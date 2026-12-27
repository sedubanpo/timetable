// No production student or message traffic. Exercise the normal page startup,
// selectors, grid transport boundary, clock, and role changes with invented rows.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const {default: pw} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(process.env.VISITOR_DOCS || fileURLToPath(new URL('../docs/',import.meta.url)));
const out = process.env.VISITOR_SCREENSHOTS;
if (out) fs.mkdirSync(out,{recursive:true});
const mime = {html:'text/html',js:'text/javascript',mjs:'text/javascript',css:'text/css',png:'image/png',webp:'image/webp',svg:'image/svg+xml',woff2:'font/woff2'};
const base = 'https://visitor.test/timetable/';
const errors = [], blocked = [], calls = [];
const browser = await pw.chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless:true});
const context = await browser.newContext({viewport:{width:1784,height:947}, locale:'ko-KR',
  timezoneId:'America/Los_Angeles', reducedMotion:'reduce', serviceWorkers:'block'});
await context.route('**/*',async route => {
  const req = route.request(), url = req.url();
  if (req.method() !== 'GET' || !url.startsWith(base)) {
    if (req.method() !== 'GET' || /김하늘|rlagksmf/.test(decodeURI(url))) blocked.push(req.method());
    return route.abort();
  }
  const file = path.resolve(root,new URL(url).pathname.slice('/timetable/'.length) || 'index.html');
  if (!file.startsWith(root+'/') || !fs.existsSync(file) || !fs.statSync(file).isFile()) return route.fulfill({status:404,body:''});
  return route.fulfill({path:file,contentType:mime[path.extname(file).slice(1)] || 'application/octet-stream'});
});
const page = await context.newPage();
page.setDefaultTimeout(4200);
page.on('pageerror',error => { errors.push(error.message); console.error(error.stack); });
page.on('dialog',async d=>{errors.push(d.type());await d.dismiss();});
page.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource/.test(m.text()))console.error(m.text().slice(0,260));});
const shot = async name => { if (out) await page.screenshot({path:path.join(out,name+'.png')}); };
const active = () => page.evaluate(()=>document.activeElement.id);
const field = page.locator('#searchInput');
const sync = page.locator('#visitorSync');
const room = page.locator('.visitor-lookup-card.active .visitor-lookup-room');
const switchClock = async iso => {
  await page.clock.setSystemTime(new Date(iso));
  await page.evaluate(()=>{ window.dispatchEvent(new Event('pageshow')); updateClock(); });
};
const expectStatus = async value => page.locator('#visitorSync[data-state="'+value+'"]').waitFor();
async function fit(name) {
  await page.clock.runFor(50);
  await page.evaluate(()=>document.fonts.ready);
  const size=await page.evaluate(()=>{
    const q=s=>document.querySelector(s);
    const box=s=>q(s).getBoundingClientRect();
    const deltas=s=>[q(s).scrollWidth-q(s).clientWidth,q(s).scrollHeight-q(s).clientHeight];
    const a=box('.visitor-lookup-left'), b=box('#visitorLookupMapHost');
    return {width:innerWidth, height:innerHeight, outer:document.documentElement.scrollWidth-innerWidth,
      board:deltas('#tableContainer'),left:deltas('.visitor-lookup-left'), right:deltas('#visitorLookupMapHost'),
      results:deltas('#visitorLookupResultsHost'), map:q('.visitor-room-map-scroll')?deltas('.visitor-room-map-scroll'):null,
      overlap:Math.min(a.right,b.right)>Math.max(a.left,b.left)+1&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)+1};
  });
  if (name.startsWith('home-') && size.width>=1280) {
    const visible=await page.evaluate(()=>{
      const list=document.querySelector('#visitorLookupResultsHost').getBoundingClientRect();
      const hint=document.querySelector('.visitor-hint').getBoundingClientRect();
      return {first:list.top,last:list.bottom,hint:hint.bottom};
    });
    assert(visible.hint <= visible.last+1, 'the physical keyboard hint should fit without scrolling: '+JSON.stringify(visible));
  }
  await shot(name);
  console.log(name,JSON.stringify(size));
  assert(!size.overlap && size.outer<=1 && size.board[0]<=1 && size.right[0]<=1 && size.left[0]<=1);
  if (size.width>=1280 && size.height>=720) {
    assert(size.board[1]<=1,'main controls fit the monitor');
    assert(size.map===null || size.map[0]<=1,'map fits horizontally');
  }
}
try {
  await page.clock.install({time:new Date('2026-12-27T17:16:05+09:00')});
  await page.clock.pauseAt(new Date('2026-12-27T17:16:06+09:00'));
  await page.goto(base,{waitUntil:'load'});
  await page.evaluate(()=>{
    const sample = (revision,room=0) => {
      const headers = [...Array.from({length:9},(_,i)=>(i+1)+'강의실'),'3관 1강의실','3관 2강의실 자습실','3관 3강의실','2관-9강의실','본관 4강의실','휴강 명단'];
      const grid = {};
      for (let h=8;h<=23;h++) grid[h]=headers.map(()=>[]);
      const add=(hour,idx,...v)=>grid[hour][idx].push(...v);
      const math='수학\t개별\t이예시T', lang='국어\t1:1\t박예시T', eng='영어\t개별\t김예시T';
      for (const h of [17,18]) {
        add(h,room,math,'김하늘 브랭섬G7 정규 12/27(일)확정 5:30-7:00 개인메모','가바다 예시중2 정규','나예시 예시고3 당일취소');
        add(h,2,lang,'가희망 예시중3 정규','가예린 예시중1 결석예고','나예진 예시중1 병결');
        add(h,5,math,'김보람a 가상고2 정규','김보람 b 가상중2 정규');
        add(h,13,'유별빛 예시중1 정규');
        add(h,14,lang,'표시금지 가상고2 정규');
        add(h,9,eng,'가해솔 예시중3 정규');
        add(h,7,eng,'윤나무 새싹초4 정규',lang,'나단비 가상고1 정규');
      }
      for (let h=8;h<=14;h++) add(h,h-8,math,'가다온 예시고2 정규');
      add(18,4,math,'가다온 예시고2 정규');
      add(16,6,'수학\tzoom\t문예시T','가여름 예시중1 정규');
      add(19,1,eng,'다바다 예시중1 정규');
      add(20,9,eng,'김하늘 브랭섬G7 정규');
      add(21,12,lang,'김하늘 브랭섬G7 정규');
      return {headers,grid,version:revision,capturedAt:Date.now()};
    };
    window.testDay={sample, grid:sample('r1'),names:['12/27(일)','12/27(일)_원본','12/27(일)_테스트','12/28(월)'],reads:[]};
    const mock=window.testDay;
    loadSharedSubjectIcons=loadVisitorPortraits=loadNotice=refreshOptionalTeacherRoster=()=>Promise.resolve();
    callServer=async(method,args)=>{
      mock.reads.push([method,...args]);
      if (mock.offline) throw Error('NETWORK_UNAVAILABLE');
      if (method==='getSheetNames') return mock.names.slice();
      if (method==='checkDataVersion') return mock.grid.version;
      if (method==='getFixedGridData') {
        if (mock.hold) return new Promise(resolve=>mock.release=resolve);
        if (mock.deny) throw Error('FORBIDDEN');
        if (mock.fail) throw Error('OFFLINE');
        return structuredClone(mock.grid);
      }
      throw Error('Unexpected request '+method);
    };
    snapshotRequest=async(action,sheet)=>{
      mock.reads.push(['backup',action,sheet]);
      if (action!=='read'||!mock.backup) throw Error('SNAPSHOT_NOT_FOUND');
      return {sheet,data:mock.backup,savedAt:Date.now()-3*60000};
    };
    authState={loggedIn:true,isMaster:false,isLookup:true,teacherName:'',loginId:'2371'};
    availableSheets=['12/26(토)'];sheetMap={'12-26':['12/26(토)']};
    completeAccessSelection('lookup');
  });
  await expectStatus('ready');
  assert.equal(await active(),'searchInput');
  assert.equal(await page.evaluate(()=>currentSheetName),'12/27(일)');
  assert.equal(await page.evaluate(()=>pollingTimer),null);
  assert.equal(await page.locator('.clock-time').innerText(),'17:16:06');
  assert.equal(await page.locator('.visitor-banner').isVisible(),false);
  assert.equal(await page.locator('.visitor-screen .visitor-lookup-card').count(),0);
  assert.equal(await page.locator('.visitor-welcome img').count(),0);
  assert.deepEqual(await page.locator('.visitor-key').allTextContents(),['이','름']);
  assert(await page.locator('.visitor-return').isVisible());
  assert.equal(await page.locator('.visitor-map-room[data-room="1"] .visitor-map-state').textContent(),'2명');
  assert.equal(await page.locator('.visitor-map-room[data-room="4"].empty').count(),0);
  for (const [width,height] of [[1784,947],[1920,1080],[1366,768],[1280,720],[1024,768],[390,844]]) {
    await page.setViewportSize({width,height});
    await fit('home-'+width);
  }
  await page.setViewportSize({width:1784,height:947});
  await field.evaluate(el=>{
    el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
    el.value='김하늘';
    el.dispatchEvent(new InputEvent('input',{isComposing:true,bubbles:true,inputType:'insertCompositionText',data:'늘'}));
  });
  assert.equal(await room.innerText(),'1강의실','Korean matches while the last syllable is being composed');
  await page.keyboard.press('Enter');
  assert.equal(await active(),'searchInput','IME confirmation does not submit or move focus');
  await field.evaluate(el=>el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'늘'})));
  await page.keyboard.press('Escape');
  await page.keyboard.insertText('김');
  assert.equal(await page.locator('.visitor-lookup-card').count(),0);
  assert.equal(await page.locator('.visitor-key.typed').count(),1);
  assert.equal(await page.locator('.visitor-key.newest').textContent(),'김');
  await page.keyboard.insertText('하');
  assert.deepEqual(await page.locator('.visitor-key.typed').allTextContents(),['김','하']);
  assert.equal(await page.locator('.visitor-key.newest').textContent(),'하');
  await shot('typing');
  await page.keyboard.press('Escape');
  await page.keyboard.type('rlagksmf');
  assert.equal(await page.locator('.visitor-lookup-student').innerText(),'김하늘');
  assert.equal(await page.locator('.visitor-lookup-school').innerText(),'브랭섬7학년');
  assert.equal(await page.locator('.visitor-lookup-card').count(),3);
  assert.equal(await room.innerText(),'1강의실');
  assert.match(await page.locator('.visitor-lookup-card.active').innerText(),/17:30.*19:00/);
  assert(!(await page.locator('#visitorLookupPane').innerText()).includes('개인메모'));
  await fit('lessons');
  await page.keyboard.press('ArrowDown');
  assert.equal(await room.innerText(),'3관 1강의실');
  await page.locator('#visitorLookupMapHost sedu-room-map img').first().evaluate(img=>img.decode());
  await fit('other-hall');
  await page.keyboard.press('ArrowUp');
  assert.equal(await room.innerText(),'1강의실');
  await page.keyboard.press('Enter');
  assert(await page.locator('.visitor-lookup-card.active').evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Escape');
  assert.equal(await field.inputValue(),'');
  assert.equal(await active(),'searchInput');
  await field.fill('김보람');
  assert.equal(await page.locator('.visitor-choice').count(),2);
  await page.keyboard.press('ArrowDown');
  assert(await page.locator('.visitor-choice').first().evaluate(el=>el===document.activeElement));
  assert.equal(await page.locator('.visitor-lookup-card').count(),0);
  await page.locator('.visitor-choice').nth(1).click();
  assert.match(await page.locator('.visitor-lookup-school').innerText(),/가상중2/);
  await page.locator('[data-other]').click();
  assert.equal(await page.locator('.visitor-choice').count(),2);
  await page.keyboard.press('Escape');
  for (const name of ['나예시','가예린','나예진','표시금지']) {
    await field.fill(name);
    assert.equal(await page.locator('.visitor-lookup-card').count(),0);
  }
  await field.fill('가다온');
  assert.equal(await page.locator('.visitor-lookup-card').count(),8);
  assert.equal(await room.innerText(),'5강의실');
  assert(await page.evaluate(()=>{
    const card=document.querySelector('.visitor-lookup-card.active').getBoundingClientRect();
    const list=document.querySelector('#visitorLookupResultsHost').getBoundingClientRect();
    return card.bottom<=list.bottom && card.top>=list.top;
  }),'the next class should be in view even after seven earlier classes');
  await field.fill('나단비');
  assert.match(await page.locator('.visitor-teacher-value').innerText(),/박예시/);
  await field.fill('가여름');
  assert.match(await page.locator('#visitorLookupMapHost').innerText(),/비대면/);
  assert.equal(await page.locator('.visitor-map-route').count(),0);
  await page.locator('#visitorClear').click();
  await page.locator('[data-room="9"]').click();
  assert.equal(await page.locator('[data-room="9"].active').count(),1);
  await page.locator('[data-hall-room="3관 1강의실"]').click();
  await page.locator('#visitorLookupMapHost sedu-room-map[hall="3관"]').waitFor();
  await page.locator('[data-hall-room="본관"]').click();
  assert.equal(await page.locator('.visitor-floorplan').count(),1);
  await page.locator('[data-tab="study"]').click();
  assert.equal(await field.isVisible(),false);
  assert.equal(await page.locator('.visitor-study-room').filter({hasText:'4강의실'}).count(),0);
  const vacant=page.locator('.visitor-study-room').filter({hasText:'본관 2강의실'});
  assert.match(await vacant.innerText(),/다음 수업 19:00/);
  await vacant.click();
  assert.equal(await page.locator('[data-room="2"].active').count(),1);
  await fit('study');
  await page.keyboard.type('rlagksmf');
  assert.equal(await room.innerText(),'1강의실');
  await page.clock.fastForward(31000);
  assert.equal(await field.inputValue(),'');
  assert.equal(await page.locator('.visitor-lookup-card').count(),0);
  assert.equal(await active(),'searchInput');
  console.log('PASS Korean/English input, safe selection, room changes, privacy, self-study and idle timeout');


  const gridReads=()=>page.evaluate(()=>testDay.reads.filter(r=>r[0]==='getFixedGridData').length);
  assert.equal(await gridReads(),1);
  await page.clock.fastForward(30000);
  assert.equal(await gridReads(),1,'unchanged version uses no additional grid');
  assert.equal(await page.evaluate(()=>testDay.reads.filter(r=>r[0]==='checkDataVersion').length),1);
  await page.clock.fastForward(50000);
  await field.fill('김하늘');
  await page.locator('#visitorLookupMapHost .room-guide-button').click();
  assert(await page.locator('#classroomGuideDialog').isVisible());
  await page.evaluate(()=>testDay.grid=testDay.sample('r2',8));
  await page.clock.fastForward(11000);
  await expectStatus('ready');
  assert.equal(await gridReads(),2,'a changed source reloads without interactions');
  assert.equal(await room.innerText(),'9강의실');
  assert.equal(await field.inputValue(),'김하늘');
  assert.match(await page.locator('.visitor-change').innerText(),/변경/);
  assert(!await page.locator('#classroomGuideDialog').isVisible());
  assert(await page.locator('.visitor-map-room[data-room="9"].active').isVisible());
  await fit('room-moved');
  await page.locator('#roomOverviewBtn').click();
  const overview=page.locator('#roomOverviewTable');
  assert(await overview.isVisible());
  const boardText=await overview.innerText();
  assert(!/김하늘|개인메모|브랭섬|유별빛|휴강 명단/.test(boardText));
  assert.match(boardText,/이예시/);
  assert.equal(await overview.locator('tr[aria-current="time"]').count(),1);
  assert.match(await overview.locator('tr[aria-current="time"]').innerText(),/17:00/);
  assert.equal(await overview.locator('.room-anonymous').count(),0);
  await page.locator('#roomOverviewBuildings button').filter({hasText:'3관'}).click();
  assert.equal(await overview.locator('thead th').count(),4);
  await page.locator('#roomOverviewBuildings button').filter({hasText:'전체'}).click();
  await page.evaluate(()=>testDay.grid=testDay.sample('r3',1));
  await page.locator('#roomOverviewRefresh').click();
  await expectStatus('ready');
  assert.notEqual(await overview.innerText(),boardText);
  await shot('overview');
  await page.keyboard.press('Escape');
  assert.equal(await overview.isVisible(),false);
  assert.equal(await room.innerText(),'2강의실');
  await page.locator('[data-tab="study"]').click();
  await page.locator('[data-study]').filter({hasText:'본관 1강의실'}).click();
  await page.evaluate(async()=>{testDay.grid=testDay.sample('r3a',1);await VisitorKiosk.check();});
  assert.equal(await page.locator('.visitor-map-route').count(),1,'unchanged study room retains its route');
  await page.evaluate(async()=>{testDay.grid=testDay.sample('r4');await VisitorKiosk.check();});
  assert.equal(await page.locator('[data-study]').filter({hasText:'본관 1강의실'}).count(),0);
  assert.equal(await page.locator('.visitor-map-route').count(),0,'a booked room loses the previous study route');
  await page.evaluate(()=>{testDay.offline=true;window.dispatchEvent(new Event('offline'));});
  await expectStatus('offline');
  assert.equal(await page.locator('.visitor-study-room').count(),0);
  assert.equal(await page.locator('.visitor-map-room.empty').count(),0);
  await page.evaluate(()=>{testDay.offline=false;window.dispatchEvent(new Event('online'));});
  await expectStatus('ready');
  assert(await page.locator('.visitor-study-room').count()>0);
  await page.locator('[data-tab="today"]').click();
  await field.fill('김하늘');
  await page.evaluate(()=>{testDay.hold=true;testDay.grid=testDay.sample('r5');void VisitorKiosk.check(true);});
  await page.evaluate(()=>{testDay.hold=false;testDay.names=['12/27(일)','12/28(월)_원본','12/28(월)_사본','12/28(화)','12/28(월)_임시'];});
  await switchClock('2026-12-28T00:00:02+09:00');
  await expectStatus('waiting');
  assert.equal(await field.inputValue(),'');
  assert.equal(await page.evaluate(()=>lastData),null);
  assert.equal(await page.locator('.visitor-study-room,.visitor-map-route').count(),0);
  await page.locator('[data-room="5"]').click();
  assert.equal(await page.locator('.visitor-map-route').count(),1,'the building plan works before the schedule exists');
  await page.keyboard.press('Escape');
  await page.evaluate(()=>testDay.release(testDay.sample('late-yesterday')));
  await expectStatus('waiting');
  assert.equal(await page.evaluate(()=>currentSheetName),'');
  assert.equal(await page.evaluate(()=>lastData),null);
  assert.equal(await page.locator('.visitor-message img').count(),0);
  await shot('waiting');
  await page.evaluate(()=>{testDay.names=['12/28(월)','12/28(월)_직보'];});
  await page.clock.fastForward(61000);
  await expectStatus('ambiguous');
  assert.equal(await page.evaluate(()=>currentSheetName),'');
  await page.evaluate(()=>{testDay.names=['12/28(월)_직보','12/28(월)_원본'];testDay.grid=testDay.sample('monday',8);});
  await page.clock.fastForward(61000);
  await expectStatus('ready');
  assert.equal(await page.evaluate(()=>currentSheetName),'12/28(월)_직보');
  assert.equal(await page.evaluate(()=>currentVersion),'monday');
  assert.equal(await page.locator('.visitor-map-room.empty').count(),0,'no study claims after hours');
  console.log('PASS one-minute source checks, live room reassignment, overview, offline recovery, KST midnight waiting and late-response guard');
  await page.evaluate(()=>{testDay.names=['12/28(월)'];testDay.grid=testDay.sample('new-monday',6);});
  await switchClock('2026-12-28T17:45:00+09:00');
  await expectStatus('ready');
  assert.equal(await page.evaluate(()=>currentSheetName),'12/28(월)');
  await field.fill('김하늘');
  assert.equal(await room.innerText(),'7강의실');
  await page.evaluate(async()=>{testDay.offline=true;await VisitorKiosk.check();});
  await expectStatus('offline');
  assert.equal(await room.innerText(),'7강의실','retains marked same-day data while offline');
  assert.equal(await page.locator('.visitor-map-room.empty').count(),0);
  await page.evaluate(()=>{testDay.offline=false;testDay.grid=testDay.sample('recovered');});
  await page.locator('#visitorRetry').click();
  await expectStatus('ready');
  assert.equal(await room.innerText(),'1강의실');
  const staffAccess=page.locator('#visitorAccess');
  await page.locator('.lookup-header-toggle').click();
  await staffAccess.waitFor();
  assert.equal(await field.inputValue(),'');
  assert.equal(await staffAccess.locator('input').getAttribute('type'),'password');
  await staffAccess.locator('input').fill('invalid');
  await page.keyboard.press('Enter');
  assert.match(await staffAccess.innerText(),/비밀번호를 다시/);
  assert.equal(await staffAccess.locator('input').inputValue(),'');
  await page.keyboard.press('Escape');
  assert.equal(await active(),'searchInput');
  await page.locator('.lookup-header-toggle').click();
  await page.evaluate(async()=>{testDay.grid=testDay.sample('during-access');await VisitorKiosk.check();});
  assert.equal(await page.evaluate(()=>currentVersion),'during-access');
  await page.clock.fastForward(31000);
  assert.equal(await staffAccess.count(),0);
  assert.equal(await active(),'searchInput');
  await page.evaluate(()=>{setVisitorLookupFullDay(true);});
  assert(await page.locator('#scheduleTable').isVisible());
  assert.equal(await field.inputValue(),'');
  await page.clock.fastForward(31000);
  assert(!await page.locator('#scheduleTable').isVisible());
  assert.equal(await page.locator('#scheduleTable').textContent(),'');
  assert.equal(await active(),'searchInput');
  await page.evaluate(()=>{testDay.names=['1/1(금)'];testDay.fail=true;testDay.backup=testDay.sample('saved');});
  await switchClock('2027-01-01T16:15:00+09:00');
  await expectStatus('backup');
  assert.equal(await page.evaluate(()=>currentSheetName),'1/1(금)');
  assert.match(await sync.innerText(),/저장본/);
  assert.equal(await page.locator('.visitor-map-room.empty').count(),0);
  await page.evaluate(()=>{testDay.fail=false;testDay.grid=testDay.sample('new-year');});
  await page.clock.fastForward(61000);
  await expectStatus('ready');
  assert.equal(await page.evaluate(()=>currentVersion),'new-year');
  await fit('january');
  await page.evaluate(async()=>{testDay.deny=true;await VisitorKiosk.check(true);});
  await expectStatus('denied');
  assert.equal(await page.evaluate(()=>lastData),null);
  assert.equal(await field.inputValue(),'');
  calls.push(...await page.evaluate(()=>testDay.reads));
  assert(calls.every(r=>['getSheetNames','checkDataVersion','getFixedGridData'].includes(r[0]) || r[0]==='backup' && r[1]==='read'));
  assert(!JSON.stringify(calls).includes('김하늘'));
  await page.evaluate(()=>{authState={loggedIn:true,isLookup:false,isMaster:true,teacherName:'',loginId:'fixture'};accessMode='all';currentSheetName='1/1(금)';applyRoleUi();});
  assert.equal(await page.locator('#searchInput').count(),1);
  assert(await page.locator('.staff-toolbar #searchInput').isVisible());
  assert.equal(await page.evaluate(()=>VisitorKiosk.running),false);

  // Fresh lookup from the hub after the staff view. Firebase and the timetable
  // sign-in service are both fakes; no credential is entered or persisted.
  await page.evaluate(async()=>{
    testDay.deny=false;
    testDay.reads=[];
    testDay.grid=testDay.sample('sso');
    window.firebase={auth:{Auth:{Persistence:{SESSION:'SESSION'}}}};
    getLiveFirebaseAuth=async()=>({
      setPersistence:async()=>{},
      signInWithCustomToken:async()=>({user:{uid:'fixture',getIdToken:async()=>'fixture'}})
    });
    authenticateTimetableFast=async()=>({ok:true,isLookup:true,loginId:'2371',teacherNames:[]});
    assertLiveFirebaseIdentity=async reply=>reply;
    await window.SeduHubAdapter.signIn('fixture','fixture');
  });
  await expectStatus('ready');
  assert.equal(await gridReads(),1,'one hub login, one lookup grid');
  assert.equal(await page.evaluate(()=>currentVersion),'sso');
  assert.equal(await active(),'searchInput');
  await field.fill('김하늘');
  await switchClock('2027-01-01T23:59:38+09:00');
  assert.equal(await field.inputValue(),'');
  await page.evaluate(()=>{testDay.names.push('1/2(토)');testDay.grid=testDay.sample('next-day',6);});
  await page.clock.runFor(23000);
  await expectStatus('ready');
  assert.equal(await page.evaluate(()=>currentSheetName),'1/2(토)','normal clock tick transitions at midnight');
  assert.equal(await page.evaluate(()=>currentVersion),'next-day');
  await page.evaluate(()=>{testDay.reads=[];});
  for(let n=0;n<10;n++) await page.clock.fastForward(60000);
  assert.equal(await gridReads(),0);
  assert.equal(await page.evaluate(()=>testDay.reads.filter(([key])=>key==='checkDataVersion').length),10);
  assert.equal(await page.evaluate(()=>testDay.reads.filter(([key])=>key==='getSheetNames').length),2);
  assert.equal(await page.locator('#searchInput').count(),1);
  console.log('PASS mock hub entry, unattended KST date rollover, ten idle minutes without duplicate polling');
  assert.deepEqual(errors,[]);
  assert.deepEqual(blocked,[]);
  console.log('PASS resumed monitor, full-view timeout, year change, stale backup, live recovery, authorization failure, role isolation, no sends');
} finally { await browser.close(); }
