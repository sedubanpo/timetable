// The real staff modal, local files and fictional rosters. The browser has no remote API access.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const {default:pw}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const base='https://timetable.test/',root=fileURLToPath(new URL('../docs/',import.meta.url));
const out=process.env.UX_SCREENSHOT_DIR;
if(out)fs.mkdirSync(out,{recursive:true});
const mime={html:'text/html',js:'text/javascript',mjs:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp',png:'image/png',woff2:'font/woff2'};
async function open(browser,width,height){
 const ctx=await browser.newContext({viewport:{width,height},hasTouch:width<800,isMobile:width<800,serviceWorkers:'block',locale:'ko-KR',timezoneId:'Asia/Seoul'});
 await ctx.route('**/*',route=>{
  const url=route.request().url();
  if(!url.startsWith(base)||route.request().method()!=='GET')return route.abort();
  const file=path.resolve(root,new URL(url).pathname.slice(1));
  if(!file.startsWith(root)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.abort();
  return route.fulfill({path:file,contentType:mime[path.extname(file).slice(1)]});
 });
 const p=await ctx.newPage(),errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 p.setDefaultTimeout(4500);
 await p.clock.setFixedTime(new Date('2026-12-26T10:15:00+09:00'));
 await p.goto(base+'index.html');
 await p.evaluate(async()=>{
  authState={loggedIn:true,isMaster:true,isLookup:false,loginId:'fixture',role:'ADMIN'};
  currentSheetName='12/26(토)';availableSheets=['12/25(금)',currentSheetName,'12/27(일)'];accessMode='all';
  document.getElementById('loginGate').style.display='none';
  document.getElementById('introPage').style.display='none';
  document.getElementById('mainPage').style.display='flex';
  loadSharedSubjectIcons=loadVisitorPortraits=loadNotice=calendarSync=refreshOptionalTeacherRoster=()=>Promise.resolve();
  applyRoleUi();
  const names=['고예시','남하늘','도윤슬','라예림','문초롱','모태양','백누리','서가람','송겨울','신봄빛','안단비','오수풀','유바다','이새롬','임햇살','장다온','전아람','정여름','조나래','주별빛','차산들','최새봄','한샛별','홍아침','가예원','강시안','권은결','김가온','남수빈','박이든','한서우'];
  const headers=['1관 1강의실','1관 2강의실','1관 3강의실','1관 4강의실','2관 5강의실','3관 1강의실'];
  const grid={};
  for(let h=9;h<=21;h++)grid[h]=headers.map((_,i)=>['개별 수학 예시진T',names[(i*4+h)%28]+' 가상중2 정규']);
  lastData={headers,grid,version:'fixture'};renderTable(lastData,true);
  window.requested=[];
  const date='2026-12-26';
  function compose(name,time,room,subject='수학'){
   const id='fixture';
   const [start,end]=time.split('–');
   const lesson={date,studentId:id,sourceId:'test',type:'개별',subject,teacher:'예시진',building:'1관',room,start,end,status:'정규'};
   return TimetableAlimtalk.compose({id,name,mappingVerified:true},date,[lesson]).text;
  }
  const rows=names.map((name,i)=>{
   const policyPreview=compose(name,'11:00–13:00',i===25?'5강의실':'2강의실');
   const r={studentId:'s'+i,name,policyPreview,state:'sent',building:i<18?'1관':i<20?'2관':i<22?'3관':'혼합',issue:''};
   if(i===24)return {...r,state:'unsent',building:'1관',waitReason:'이 수업일의 발송 기록 없음'};
   if(i<25)return r;
   const previous=compose(name,i===26?'10:00–13:00':'11:00–13:00',i===25?'1강의실':'2강의실');
   const changed={...r,state:'changed',current:policyPreview,comparisons:[{previous,relation:'모',receivedAt:Date.now()-5400000}]};
   if(i<=26)return changed;
   return {...changed,policyPreview:undefined,current:'',issue:i===27?'안내 대상 수업 없음 · 결석예고':'현재 시간표에 수업 없음 · 직접 확인'};
  });
  window.fixtureRows=rows;
  cardAlimtalkApi=async(action,input)=>{
   window.requested.push(action);
   const recipient=input.audience==='student'?'학생':'모';
   const selectedRows=structuredClone(rows);
   for(const row of selectedRows)for(const c of row.comparisons||[])c.relation=recipient;
   if(action==='batchRoster')return {rows:selectedRows,...(cardNoticeSource==='snapshot'?{snapshotAt:Date.now()-900000,snapshotDiffers:!!window.fixtureStale}:{})};
   if(action==='batchHistory')return {results:[{id:'r1',name:names[0],relation:recipient,masked:'010-****-0000',state:'DELIVERED',createdAt:Date.now(),text:rows[0].policyPreview}]};
   if(action==='batchPreview')return {date,audience:input.audience,mode:input.mode,rows:selectedRows,previewId:'mock',batchSize:40,changes:selectedRows.filter(r=>r.state==='changed'),items:rows.filter(r=>r.state===input.mode&&!r.issue).map(r=>({ticket:r.studentId,studentId:r.studentId,name:r.name,relation:recipient,masked:'010-****-0000',text:r.policyPreview,previous:r.comparisons?.[0].previous||''}))};
   throw Error('Unexpected API '+action);
  };
  openStudentImageModal();
  await document.fonts.ready;
 });
 const shot=async label=>{
  if(out)await p.screenshot({animations:'disabled',path:path.join(out,browser.browserType().name()+'-'+width+'-'+label+'.png')});
 };
 return {ctx,p,errors,shot};
}
async function geometry(p,stage){
 const issues=await p.evaluate(()=>{
  const modal=document.querySelector('#studentImageModal'),problems=[];
  for(const node of modal.querySelectorAll('.student-img-box,.card-modal-head,.dispatch-shell,.batch-bar,#studentImageList,.student-list-panel,.roster-filters,.roster-group,.student-preview-panel,.student-preview-panel-head,.card-workarea,#cardEditorSidebar,#cardMessageReference,.notice-scene,.notice-message,#rosterComparison,.change-lesson,.roster-versions,#cardBatchPicker,#cardAlimtalkPanel,.card-actions,#noticeSendBar')){
   const box=node.getBoundingClientRect();
   if(!box.height||!box.width)continue;
   if(node.scrollWidth>node.clientWidth+2||box.left< -1||box.right>innerWidth+1)problems.push([node.id||node.className,Math.round(box.x),node.clientWidth,node.scrollWidth]);
   if((node.matches('#studentImageList,.card-workarea')&&box.height<55)
     ||(node.matches('.card-actions')&&box.bottom>innerHeight+2&&innerHeight>560))problems.push([node.id||node.className,'height',box.height,box.bottom]);
  }
  for(const n of modal.querySelectorAll('.batch-bar button,.card-modal-head button,.roster-filters button,#rosterDetail button,#noticeRosterReturn,#noticeStudentPager button,.close-card')){
   const r=n.getBoundingClientRect();
   if(!r.width||!r.height||r.top<0||r.bottom>innerHeight)continue;
   if(!n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))problems.push([n.id||n.textContent,'covered']);
  }
  return problems;
 });
 assert.deepEqual(issues,[],stage+' '+JSON.stringify(issues));
}
async function check(browser,width,height){
 const {ctx,p,errors,shot}=await open(browser,width,height);
 const stage=async label=>{await shot(label);await geometry(p,width+' '+label);};
 try{
  await p.locator('.roster-changed button').first().waitFor();
  const back=async()=>{if(await p.locator('#noticeRosterReturn').isVisible())await p.locator('#noticeRosterReturn').click();};
  const pick=async name=>{await back();await p.locator('#studentImageList').getByRole('button',{name,exact:true}).click();};
  assert.equal(await p.locator('.recipient-student').count(),31);
  assert.deepEqual(await p.locator('.roster-filters button:visible strong').allTextContents(),['31','6','1','24']);
  await stage('list');
  await pick('강시안');
  assert.match(await p.locator('#rosterComparison .change-field del').textContent(),/1강의실/);
  assert.match(await p.locator('#rosterComparison .change-field strong').textContent(),/5강의실/);
  const message=p.locator('#cardMessageReference .notice-message');
  assert.equal(await message.textContent(),await p.evaluate(()=>window.fixtureRows[25].policyPreview));
  assert(await p.locator('#cardMessageReference .notice-strip').isVisible());
  assert.equal(await p.locator('#cardMessageReference .notice-inquiry').textContent(),'수업 문의');
  await stage('room');
  await p.locator('#rosterComparison summary').click();
  assert.equal(await p.locator('.roster-versions pre:visible').count(),2);
  await stage('expand');
  await pick('권은결');
  assert.equal(await p.locator('#rosterComparison .change-field strong').textContent(),'11:00–13:00');
  await stage('time');
  await back();await p.locator('[data-roster-filter=changed]').click();
  assert.equal(await p.locator('.recipient-student').count(),6);
  await pick('권은결');
  assert(await p.locator('[data-notice-step="-1"]').isDisabled());
  assert.equal(await p.locator('#noticeStudentPager output').textContent(),'1 / 6');
  await p.locator('[data-notice-step="1"]').click();
  assert.equal(await p.locator('#noticeStudentPager output').textContent(),'2 / 6');
  assert.match(await p.locator('.student-preview-panel-title').textContent(),/강시안/);
  await p.locator('[data-notice-step="1"]').click();
  assert.match(await p.locator('#rosterComparison').innerText(),/결석예고/);
  assert.equal(await p.locator('#rosterDetail [data-intent=send]').count(),0);
  await stage('absence');
  await pick('남수빈');await stage('removed');
  assert.equal(await p.locator('#rosterDetail [data-intent=send]').count(),0);
  await back();await p.locator('[data-roster-filter=all]').click();
  await pick('고예시');await stage('sent');
  assert.equal(await p.locator('#rosterDetail [data-intent=send]').count(),0);
  await back();const search=p.locator('#studentImageSearch');
  await search.fill('예원');await pick('가예원');await stage('unsent');
  assert.equal(await p.locator('#rosterDetail [data-intent=send]').count(),1);
  if(!await p.locator('#rosterTools').evaluate(el=>el.open))await p.locator('#rosterTools summary').click();
  assert.equal(await p.locator('#rosterTools button:visible').count(),4);
  await back();assert.equal(await search.inputValue(),'예원');await search.fill('');
  const list=p.locator('#studentImageList');
  await list.evaluate(el=>el.scrollTop=el.scrollHeight);
  const top=await list.evaluate(el=>el.scrollTop);
  await pick('홍아침');await back();
  assert(Math.abs(await list.evaluate(el=>el.scrollTop)-top)<8,'return did not preserve scroll');
  await pick('권은결');
  await p.evaluate(async()=>{window.fixtureStale=true;await reloadCardRoster();});
  await stage('stale');
  assert.equal(await p.locator('#rosterDetail [data-intent=send]').count(),0);
  await p.locator('#rosterDetail .roster-live-action').click();
  await p.getByRole('button',{name:'권은결 학부모 변경 발송',exact:true}).waitFor();
  await p.locator('[data-card-audience=student]').click();
  await p.getByRole('button',{name:'권은결 학생 본인 변경 발송',exact:true}).waitFor();
  await stage('student');
  await p.locator('#batchInitial').click();
  await p.locator('#cardBatchPicker .batch-person-count').waitFor();
  await stage('bulk');
  await p.locator('#batchChanges').click();
  await p.locator('#cardAlimtalkPanel .change-overview,#cardBatchPicker .batch-person-count').first().waitFor();
  await stage('changes');
  const previewSelect=p.locator('#cardAlimtalkPanel [aria-label="미리볼 학생"]');
  await previewSelect.selectOption('s26');
  assert.match(await p.locator('.batch-selected-change').innerText(),/11:00–13:00/);
  assert.equal(await p.locator('#cardAlimtalkPanel .notice-message').textContent(),await p.evaluate(()=>fixtureRows[26].policyPreview));
  assert.equal(await p.locator('#cardBatchPicker .batch-person-count').textContent(),'0 / 2명 선택');
  assert(await p.locator('#noticeSendBar .send-action').isDisabled());
  if(width<=720){
   const fold=p.locator('#cardBatchPicker .batch-fold'),work=p.locator('.student-preview-panel .card-workarea');
   const before=await work.boundingBox();
   await fold.click();
   assert.equal(await fold.getAttribute('aria-expanded'),'false');
   assert(await p.locator('#cardBatchPicker .batch-person-count').isHidden());
   assert((await work.boundingBox()).height>before.height);
   assert.equal(await previewSelect.inputValue(),'s26');
   await stage('fold');
   await fold.click();
   assert.equal(await fold.getAttribute('aria-expanded'),'true');
   assert.equal(await p.locator('#cardBatchPicker .batch-person-count').textContent(),'0 / 2명 선택');
  }
  await p.locator('.batch-comparisons>summary').click();
  await p.locator('.batch-comparisons .change-student').first().waitFor();
  assert.equal(await p.locator('.batch-comparisons .change-student').count(),6);
  await stage('excluded');
  await p.locator('#noticeHistoryNav').click();
  await p.locator('#cardAlimtalkPanel .history-chain').first().waitFor();
  await stage('history');
  await p.locator('#noticeRosterNav').click();
  assert(await search.isVisible());
  assert.deepEqual(errors,[]);
  assert(!(await p.evaluate(()=>window.requested.some(k=>!['batchRoster','batchPreview','batchHistory'].includes(k)))));
  console.log(browser.browserType().name(),width,height,'roster, changes, preview, filters, history, no delivery');
 }finally{await ctx.close();}
}
const dimensions=process.env.VIEWPORTS||'1440x940,390x844';
for(const engine of (process.env.ENGINES||'chromium,webkit').split(',')){
 const browser=await pw[engine].launch({headless:true,...(engine==='chromium'?{channel:process.env.PLAYWRIGHT_CHANNEL||'chrome'}:{})});
 try{for(const pair of dimensions.split(','))await check(browser,...pair.split('x').map(Number));}
 finally{await browser.close();}
}
