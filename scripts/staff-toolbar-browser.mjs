import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
const {default:pw}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=process.cwd(),out='/private/tmp/visitor-media-proof';fs.mkdirSync(out,{recursive:true});
const server=http.createServer((req,res)=>{const name=req.url.split('?')[0].slice(1)||'index.html',f=path.join(root,'docs',name);if(!fs.existsSync(f)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',/\.(js|mjs)$/.test(f)?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.png')?'image/png':f.endsWith('.webp')?'image/webp':f.endsWith('.woff2')?'font/woff2':'text/html');res.end(fs.readFileSync(f));});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await pw.chromium.launch({channel:'chrome',headless:true});
const gif=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
let publication=null;const requests=[],errors=[];
try{
 const page=await browser.newPage({viewport:{width:1920,height:1080},timezoneId:'Asia/Seoul'});
 await page.clock.install({time:new Date('2026-10-13T12:30:15+09:00')});await page.clock.pauseAt(new Date('2026-10-13T12:30:16+09:00'));
 page.on('pageerror',e=>errors.push(e.stack||e.message));
 await page.route('**/*',route=>{const url=route.request().url();if(url.includes('timetableSnapshotApi')){const b=route.request().postDataJSON();requests.push(b);if(b.action==='visitor_banner_save')publication={url:'https://fixture.test/banner.gif',title:b.title,enabled:true};if(b.action==='visitor_banner_hide'&&publication)publication.enabled=false;return route.fulfill({json:{ok:true,portraits:[{name:'검증강사',owner:'user:fixture',url:'https://fixture.test/portrait.svg'}],banner:publication}});}
 if(url==='https://fixture.test/portrait.svg')return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#dbeafe"/><circle cx="40" cy="30" r="15" fill="#245bb2"/></svg>'});
 if(url==='https://fixture.test/banner.gif')return route.fulfill({contentType:'image/gif',body:gif});
 return url.startsWith('http://127.0.0.1:')?route.continue():route.abort();});
 await page.goto('http://127.0.0.1:'+server.address().port,{waitUntil:'domcontentloaded'});
 page.setDefaultTimeout(6000);
 const gate=page.locator('#loginGate');
 const id=gate.getByLabel('아이디 (휴대폰 번호)',{exact:true});
 const pwField=gate.getByLabel('비밀번호',{exact:true});
 await gate.locator('.gate-logo').evaluate(img=>img.decode());
 await gate.locator('#gateLoginBtn').click();
 assert(await id.evaluate(el=>el===document.activeElement && el.getAttribute('aria-invalid')==='true'));
 await id.fill('01000000000');
 await id.press('Enter');
 assert(await pwField.evaluate(el=>el===document.activeElement));
 await pwField.fill('test-only');
 await gate.getByRole('button',{name:'비밀번호 표시'}).click();
 assert.equal(await pwField.getAttribute('type'),'text');
 await page.evaluate(()=>{
  window.loginCalls=0;
  getLiveFirebaseAuth=()=>Promise.resolve({signOut:async()=>{},currentUser:null,onAuthStateChanged:()=>()=>{}});
  getLiveFirebaseFirestore=()=>Promise.resolve({collection:()=>({doc:()=>({get:async()=>({exists:false})})})});
  stopAttendanceRealtime=()=>{};
  loadSharedSubjectIcons=loadVisitorPortraits=loadNotice=refreshOptionalTeacherRoster=()=>{};
  resolveLiveFirebaseIdToken=async()=> 'test-token';
  authenticateTimetableFast=()=>{window.loginCalls++;return new Promise(r=>window.replyLogin=r);};
  assertLiveFirebaseIdentity=async res=>res;
  startAttendanceRealtime=()=>{};
  saveLoginCredentials=()=>{};
 });
 await pwField.press('Enter');
 await page.waitForFunction(()=>!!window.replyLogin);
 assert.equal(await pwField.getAttribute('type'),'password');
 assert(await gate.locator('#gateLoginBtn').isDisabled());
 await page.evaluate(()=>{submitTeacherLogin('gate');window.replyLogin({ok:false,message:'다시 입력해 주세요.'});});
 assert.equal(await page.evaluate(()=>window.loginCalls),1);
 await gate.locator('#gateError').waitFor();
 assert.equal(await gate.locator('#gateError').innerText(),'다시 입력해 주세요.');
 await pwField.fill('test-retry');
 assert.equal(await gate.locator('#gateError').innerText(),'');
 await pwField.press('Enter');
 await page.waitForFunction(()=>window.loginCalls===2);
 await page.evaluate(()=>window.replyLogin({ok:true,isMaster:true,loginId:'fixture',teacherNames:[]}));
 await gate.locator('#gateAllModeBtn').waitFor();
 assert.equal(await id.isVisible(),false);
 assert(await gate.locator('#gateAllModeBtn').evaluate(el=>el===document.activeElement));
 await gate.locator('#teacherLogoutBtn').click();
 await id.waitFor();
 assert.equal(await pwField.inputValue(),'');
 assert.equal(await pwField.getAttribute('type'),'password');
 await page.evaluate(()=>{
  authState={loggedIn:true,isMaster:true,isLookup:false,role:'ADMIN',loginId:'admin'};currentSheetName='10/17(토)';
  getLiveFirebaseAuth=()=>Promise.resolve({onAuthStateChanged:()=>()=>{},currentUser:{uid:'fixture',getIdToken:()=>Promise.resolve('fixture-token')}});
  getLiveFirebaseFirestore=()=>Promise.resolve({collection:()=>({doc:()=>({get:async()=>({exists:true,data:()=>({role:'STAFF',status:'ACTIVE'})})})})});
  accessMode='all';applyRoleUi();
  document.getElementById('mainPage').style.display='flex';document.getElementById('introPage').style.display='none';document.getElementById('loginGate').style.display='none';
  document.getElementById('calendarTrigger').textContent='10/17(토) ▾';
  document.getElementById('attendanceInboxBtn').style.display='';document.getElementById('attendanceInboxCount').textContent='38';document.getElementById('attendanceInboxCount').classList.add('is-visible');
  lastData={headers:['1강의실','2강의실'],grid:{10:[['개별 수학 검증강사T','검증학생 검증고3 정규'],[]],11:[[],[]]}};renderTable(lastData,false);setSnapshotNotice(null,'원본 조회 기준 · 자동 갱신');document.getElementById('attendanceWindow').hidden=false;document.getElementById('attendanceWindow').textContent='오늘 접수된 출결 메시지가 없습니다.';
 });
 await page.waitForFunction(()=>!document.getElementById('snapshotSaveBtn').hidden);
 const quickSave=page.locator('#snapshotQuickSaveBtn');
 await quickSave.waitFor();
 await page.evaluate(()=>{
  window.saveCount=0;
  window.originalSnapshotRequest=snapshotRequest;
  snapshotRequest=(action,sheet)=>{if(action!=='save')throw Error('unexpected action');window.saveCount++;return new Promise(resolve=>window.resolveSave=()=>resolve({saved:[{sheet}]}));};
  setLiveNotice('📢 첫 번째 공지   •   두 번째 공지'+' 긴 공지사항'.repeat(80));
 });
 await quickSave.click();
 assert(await page.locator('#snapshotSaveBtn').isDisabled() && await quickSave.isDisabled());
 await page.evaluate(()=>{saveScheduleSnapshot();window.resolveSave();snapshotRequest=window.originalSnapshotRequest;});
 assert.equal(await page.evaluate(()=>window.saveCount),1);
 assert(await quickSave.isEnabled() && await page.locator('#snapshotSaveBtn').isEnabled());
 assert.match(await page.locator('#snapshotNoticeText').innerText(),/저장 완료/);
 await page.evaluate(()=>setSnapshotNotice(null,''));
 await page.locator('.ticker-wrap summary').click();
 assert.equal(await page.locator('#noticeText').innerText().then(t=>t.includes('두 번째 공지')),true);
 await page.keyboard.press('Escape');
 assert(await page.locator('.ticker-wrap summary').evaluate(el=>el===document.activeElement));

 for(const selector of ['#attendanceInboxBtn','#studentImageBtn'])assert(await page.locator('.staff-primary > '+selector).isVisible());
 await page.evaluate(()=>document.body.classList.add('staff-toolbar-embedded'));
 assert.equal(await page.locator('.staff-context').isVisible(),false);
 assert.equal(await page.locator('#attendanceReportBtn').isVisible(),false);
 // Keep dispatch reads local and record any unexpected operation, including a send.
 await page.evaluate(()=>{
  window.dispatchActions=[];
  cardAlimtalkApi=async action=>{
   dispatchActions.push(action);
   if(action!=='batchRoster')throw Error('Unexpected dispatch operation: '+action);
   return {rows:[]};
  };
 });
 const tools=page.locator('.staff-menu').filter({has:page.locator('#absenceNoticeBtn')});
 const summary=tools.locator('summary');
 const dispatch=page.locator('.staff-primary').getByRole('button',{name:'시간표 발송',exact:true});
 const modal=page.locator('#studentImageModal');
 const message=modal.getByRole('tab',{name:'시간표 알림톡'});
 const image=modal.getByRole('tab',{name:'시간표 이미지'});
 async function checkMode(active,inactive){
  const activeId=await active.getAttribute('id');
  assert.equal(await active.getAttribute('aria-selected'),'true');
  assert.equal(await inactive.getAttribute('aria-selected'),'false');
  assert.equal(await modal.getByRole('tabpanel').getAttribute('aria-labelledby'),activeId);
  assert.equal(await active.evaluate(el=>el.tabIndex),0);
  assert.equal(await inactive.evaluate(el=>el.tabIndex),-1);
  assert.equal(await modal.locator('.batch-bar').isVisible(),activeId==='cardMessageTab');
  assert.equal(await modal.getByRole('button',{name:'PNG 저장'}).isVisible(),activeId==='cardImageTab');
 }
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:900});
  await dispatch.waitFor();
  assert(await page.locator('#attendanceInboxBtn').isVisible());
  await page.locator('#attendanceInboxBtn').click();
  const inbox=page.locator('#attendanceInboxModal');
  await inbox.waitFor();
  await page.evaluate(()=>closeAttendanceInbox());
  await inbox.waitFor({state:'hidden'});
  if(width===390)await page.locator('.mobile-toolbar-toggle').click();
  await summary.press('Enter');
  assert(await tools.getByRole('link',{name:'카카오톡 문의하기'}).isVisible());
  assert(await tools.locator('.excel-btn').isVisible());
  assert(await tools.locator('#snapshotSaveBtn').isVisible());
  await page.keyboard.press('Tab');
  assert(await tools.locator('#absenceNoticeBtn').evaluate(el=>el===document.activeElement));
  if(width===1440)await page.screenshot({path:out+'/staff-menu.png'});
  await page.keyboard.press('Escape');
  assert(await dispatch.isVisible());
  assert(await summary.evaluate(el=>el===document.activeElement));

  if(width===390)await page.locator('.mobile-toolbar-toggle').click();
  await page.locator('#attendanceInboxBtn').focus();
  await page.keyboard.press('Tab');
  assert(await dispatch.evaluate(el=>el===document.activeElement));
  await dispatch.press('Enter');
  await modal.waitFor();
  assert.equal(await modal.locator('.modal-title').innerText(),'시간표 발송');
  assert.equal(await tools.evaluate(el=>el.open),false);
  await checkMode(message,image);
  await image.click();
  await checkMode(image,message);
  for(const [key,active,inactive] of [['ArrowLeft',message,image],['End',image,message],['Home',message,image],['ArrowRight',image,message]]){
   await page.keyboard.press(key);
   await checkMode(active,inactive);
   assert(await active.evaluate(el=>el===document.activeElement));
  }
  await modal.getByRole('button',{name:'닫기',exact:true}).click();
  await modal.waitFor({state:'hidden'});
  if(width===390)await page.locator('.mobile-toolbar-toggle').click();
  await page.locator('.staff-menu summary').nth(1).click();
  assert(await page.locator('label:has(#privacyToggle)').isVisible());
  await page.keyboard.press('Escape');
  if(width===390)await page.locator('.mobile-toolbar-toggle').click();
 }
 const dispatchActions=await page.evaluate(()=>dispatchActions);
 assert(dispatchActions.length>0);
 assert(dispatchActions.every(action=>action==='batchRoster'));
 for(const width of [1920,1784,1440,1280,1081,991,769,768,540,390,375,320]){
  await page.setViewportSize({width,height:900});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert(await page.locator('.staff-controls').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  const refresh=await page.locator('#refreshBtn').boundingBox(),quick=await quickSave.boundingBox();
  assert(quick && refresh && quick.x>=refresh.x+refresh.width-1 && quick.x+quick.width<=width+1 && Math.abs(quick.y-refresh.y)<3,'snapshot next to refresh at '+width);
  for(const sel of ['#searchInput','#attendanceInboxBtn','#studentImageBtn','#calendarTrigger']) {
    const box=await page.locator(sel).boundingBox();
    assert(box && box.x>=0 && box.x+box.width<=width+1 && box.height>=40,sel+' at '+width);
  }
  if([1920,1440,390].includes(width))await page.screenshot({path:out+'/staff-'+width+'.png'});
 }
 await page.evaluate(()=>{authState.isMaster=false;authState.role='TEACHER';accessMode='teacher';applyRoleUi();});
 assert.equal(await dispatch.isVisible(),false);
 assert(await page.locator('#attendanceInboxBtn').isVisible());
 await page.evaluate(()=>{authState.isMaster=false;authState.isLookup=true;syncStaffToolbar();});
 assert.equal(await page.locator('.staff-toolbar').count(),0);
 assert.equal(await page.locator('.top-bar > .search-wrapper').count(),1);
 assert.equal(await page.locator('.nav-group button').count(),3);
 assert.equal(await page.locator('.action-group #snapshotSaveBtn').count(),1);
 assert.deepEqual(errors,[]);
 console.log('PASS gate validation, retry, logout, notices, toolbar priority, desktop/mobile dispatch tabs, keyboard menu traversal and focus, read-only roster, responsive layout and visitor restoration');
}finally{await browser.close();server.close();}
