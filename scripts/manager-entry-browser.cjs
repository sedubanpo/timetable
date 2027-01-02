'use strict';
// Offline integration test. Chrome can only read the local assets in the allowlist.
// All server reads hit synthetic in-memory data, and any write action fails this test.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {demo,teacher,desk}=require('./teacher-hours-fixture.cjs');
const root=path.resolve(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8');
const base='https://manager.invalid',shots=process.env.HOURS_REVIEW_SHOTS;
const failures=[];
const allowed=new Set(['identity','hoursActivity','hoursProfile','hoursDue','hoursDeskDay','hoursOverview',
  'hoursInbox','hoursReview','hoursInspect','hoursDay','list','versions']);
const available=new Set(['manager-entry.css','manager-entry.js','manager-intro.webp','handoff.html',
  'timetable-manager.css','attendance-manager.css','teacher-hours.css','manager-visuals.css','teacher-hours.js',
  'manager-visuals.js','attendance-manager.js','assets/card-logo.png']);
const fragment=read('scripts/handoff-bridge.fragment.js');
function fixtureHtml(file){
  const src=path.isAbsolute(file)?fs.readFileSync(file,'utf8'):read(file);
  const legacy=src.includes('staff-status tm-legacy');
  assert.ok(src.includes(fragment.trim())&&src.includes('manager-entry.js?v=')&&src.includes('manager-entry.css?v='));
  const styles=src.match(/<style[^>]*>[\s\S]*?<\/style>/g).join('\n');
  const main=src.slice(src.indexOf('<div id="mainPage">'),src.indexOf('<script>',src.indexOf('<div id="mainPage">')));
  const toolbar=legacy?'function syncStaffToolbar(){}':src.slice(src.indexOf('var staffToolbarMoves=[]'),src.indexOf('function applyRoleUi()'));
  const sample=Array.from({length:9},(_,j)=>'<tr><td>'+(10+j)+':00</td>'+Array.from({length:6},(_,k)=>'<td><div class="sample">'+((k+j)%3?'개별 수업':'')+'</div></td>').join('')+'</tr>').join('');
  return '<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">'+styles+
    '<link rel="stylesheet" href="manager-entry.css"><style>#mainPage{display:flex}#loading,.kakao-wrapper{display:none!important} .sample{height:76px;color:#253e5e}</style></head><body>'+
    main+'<script>'+
    'var authState={isLookup:false,loggedIn:true,isMaster:false,teacherName:"가상",loginId:"계정"},currentSheetName="2027-01-18",timetableLoginSequence=1;'+
    'var auth={currentUser:{uid:"test",getIdToken:async()=>"offline"}};'+
    'var getLiveFirebaseAuth=async()=>auth,getScheduleSessionKey=()=>authState.loginId,attendanceDateKey=d=>d,isTeacherViewActive=()=>false,getAdminSelectedTeacher=()=>"";'+
    'window.fetch=async (url,opt)=>{const result=await window.fixtureRead(JSON.parse(opt.body));return {status:result.ok?200:503,ok:result.ok,json:async()=>result}};'+
    toolbar+fragment.replace('https://sedubanpo.github.io',base)+
    'syncStaffToolbar();document.body.classList.add("staff-toolbar-embedded");'+
    (legacy?'':'document.querySelector("#hoursTeacherShortcut").hidden=false;')+
    'document.querySelector(".staff-status").insertAdjacentHTML("beforeend",\'<button class="tq-open">원본 검수 3</button>\');'+
    'document.querySelector("#scheduleTable").innerHTML='+JSON.stringify('<thead><tr><th>시간</th>'+Array.from({length:6},(_,i)=>'<th>1관 '+(i+1)+'강의실</th>').join('')+'</tr></thead><tbody>'+sample+'</tbody>')+';'+
    'window.asDesk=()=>{authState.isMaster=true;authState.loginId="데스크";if(document.querySelector("#hoursTeacherShortcut")){document.querySelector("#hoursTeacherShortcut").hidden=true;document.querySelector("#hoursTransferQuickBtn").hidden=false;}};'+
    '</script><script src="manager-entry.js"></script></body></html>';
}
async function launch(browser,width,height,file='docs/index.html'){
  const p=await browser.newPage({viewport:{width,height},timezoneId:'Asia/Seoul',locale:'ko-KR',offline:true,reducedMotion:width<400?'reduce':'no-preference'});
  p.setDefaultTimeout(5000);
  const html=fixtureHtml(file),f=demo(),state={role:teacher,events:[],reads:[],history:[],profile:'ok'};
  await p.route('**/*',async route=>{
    const u=new URL(route.request().url()),asset=u.pathname.replace(/^\/timetable\//,'');
    if(u.origin===base&&!asset)return route.fulfill({status:200,contentType:'text/html',body:html});
    if(u.origin===base&&asset==='handoff.html'&&state.holdFrame)return route.abort();
    if(u.origin===base&&available.has(asset))return route.fulfill({path:path.join(root,'docs',asset)});
    if(u.origin===base&&asset.endsWith('.js'))failures.push('Unrecognized asset '+asset);
    return route.abort();
  });
  p.on('pageerror',e=>failures.push(width+' '+e.message+' '+e.stack?.slice(0,115)));
  await p.exposeFunction('fixtureRead',async b=>{
    state.reads.push(b.action);state.history.push(b);
    if(!allowed.has(b.action)){failures.push('unexpected '+b.action);return {ok:false};}
    if(b.action==='hoursProfile'&&state.profile!=='ok'){
      if(state.profile==='stall')await new Promise(r=>{state.resume=r;});
      else return {ok:false,error:'UNAVAILABLE'};
    }
    if(b.action==='hoursDeskDay'&&state.stall===b.date)await new Promise(r=>{state.resumeDay=r;});
    if(b.action===state.offline)return {ok:false,error:'UNAVAILABLE'};
    const result=await f.call(state.role,b);
    if(b.action==='hoursActivity'&&b.since!==undefined)result.events=state.events;
    if(b.action==='hoursDeskDay'&&state.long)result.groups.missing.push(...'가나다라마바사아자차'.split('').map(s=>'강'+s+'람'));
    return {ok:true,...result};
  });
  await p.goto(base+'/timetable/');
  const run=async()=>p.evaluate(()=>checkHoursOnEntry());
  const pulse=async()=>{
    const count=state.reads.length;
    await p.evaluate(()=>window.dispatchEvent(new Event('online')));
    for(let i=0;i<40&&!state.reads.slice(count).includes('hoursActivity');i++)await p.waitForTimeout(10);
    assert.ok(state.reads.slice(count).includes('hoursActivity'));
    await p.waitForTimeout(60);
  };
  const shot=async key=>{
    if(shots){fs.mkdirSync(shots,{recursive:true});await p.screenshot({path:path.join(shots,width+'-'+key+'.png'),animations:'disabled',fullPage:true});}
  };
  const frame=p.frameLocator('iframe[title="시간표 매니저"]');
  const close=async()=>{await frame.locator('#close').click();await p.locator('iframe[title="시간표 매니저"]').waitFor({state:'detached'});};
  return {p,f,state,run,pulse,shot,frame,close};
}
async function main(browser){
  for(const file of (process.env.MANAGER_GAS_PATHS||'').split(path.delimiter).filter(Boolean)){
    const {p,state,run}=await launch(browser,1440,900,file);
    await run();await p.locator('.tm-intro').waitFor();
    assert.match(await p.locator('.tm-hint').innerText(),/시간표 매니저/);
    await p.locator('.tm-ok').click();
    await p.evaluate(()=>{timetableManagerEntry.reset();asDesk();});
    state.role=desk;await run();
    await p.locator('.tm-legacy .tm-name').first().waitFor();
    await p.close();console.log('PASS alternate timetable',path.basename(path.dirname(file)));
  }
  for(const [w,h] of [[1440,905],[390,795],[320,570],[844,370],[768,920]]){
    const {p,f,state,run,shot,frame,close,pulse}=await launch(browser,w,h,w===768?'Index.html':'docs/index.html');
    await run();
    const intro=p.locator('.tm-intro');
    await intro.waitFor();
    assert.equal(await p.locator('dialog[open]').count(),0);
    assert.equal(await p.locator('.tm-due button').count(),2);
    assert.ok(await p.locator('.tm-art').evaluate(i=>i.decode().then(()=>i.naturalWidth>500)));
    const visible=async sel=>{
      const b=await p.locator(sel).boundingBox();
      assert.ok(b&&b.x>=-1&&b.y>=-1&&b.x+b.width<=w+1&&b.y+b.height<=h+1,sel+' '+JSON.stringify(b));
    };
    await p.locator('.tm-intro').evaluate(el=>el.getAnimations().forEach(a=>a.finish()));
    await visible('.tm-x');await visible('.tm-intro');await visible('.tm-primary');await visible('.tm-ok');
    await shot('intro');
    assert.ok(await p.evaluate(()=>document.activeElement===document.body));
    if(w===1440){
      state.profile='stall';
      await p.locator('.tm-primary').click();
      await frame.locator('#managerOpening').waitFor();
      await frame.locator('#openingStatus').getByText('계정에 맞는',{exact:false}).waitFor();
      assert.equal(await frame.locator('#shell').isVisible(),false);
      assert.equal(await frame.locator('.manager-menu').isVisible(),false);
      await shot('opening');
      await close();state.resume();
      assert.equal(state.reads.includes('loadDay'),false);
      state.profile='error';
      await p.evaluate(()=>openTimetableHandoff());
      await frame.locator('#hoursRetry').waitFor();
      assert.equal(await frame.locator('#shell').isVisible(),false);
      assert.equal(await frame.locator('#accountName').innerText(),'연결 실패');
      await shot('error');
      state.profile='ok';await frame.locator('#hoursRetry').click();
      await frame.getByText('내 수업 현황').first().waitFor();await close();
      state.holdFrame=true;await p.evaluate(()=>openTimetableHandoff());
      await p.getByRole('button',{name:'시간표로 돌아가기'}).click();
      await p.locator('dialog[open]').waitFor({state:'detached'});state.holdFrame=false;
    }else if(w===390){
      await p.locator('.tm-due button').first().click();await frame.locator('#hoursShell[data-view="day"]').waitFor();
      await frame.locator('#hoursDayNav').waitFor();await close();
      assert.ok(state.history.some(b=>b.action==='hoursDay'&&b.date==='2027-01-17'));
    }else if(w===320)await p.locator('.tm-ok').click();
    else if(w===844)await p.keyboard.press('Escape');
    else await p.locator('.tm-x').click();
    assert.equal(await intro.count(),0);
    await p.reload();await run();
    assert.equal(await intro.count(),0);
    assert.equal(await p.locator('.teacher-hours-reminder[open]').count(),1);
    assert.equal(await p.evaluate(()=>document.querySelector('dialog[open]').matches(':modal')),false);
    await p.locator('.reminder-later').click();
    assert.equal(await p.locator('dialog[open]').count(),0);
    await p.evaluate(()=>{timetableManagerEntry.reset();asDesk();});
    state.role=desk;await run();
    const strip=p.locator('.tm-strip');
    await strip.locator('.tm-name').first().waitFor();
    assert.equal(await strip.locator('.tm-name').count(),2);
    assert.equal(await intro.count(),0);
    state.long=true;
    await p.evaluate(()=>timetableManagerEntry.sync(true));
    await strip.locator('.tm-name').nth(11).waitFor();
    assert.equal(await strip.locator('.tm-name').count(),12);
    assert.ok(await strip.evaluate(s=>s.scrollWidth<=s.clientWidth+1));
    await shot('strip');state.long=false;
    if(w===1440||w===390){
      await p.evaluate(()=>{currentSheetName='2027-01-14';timetableManagerEntry.sync();});
      await strip.locator('.tm-delivered .tm-name').waitFor();
      const hour={kind:'hours',date:'2027-01-14',teacher:teacher.name,number:1,submittedAt:f.now()+1,id:'synthetic-a'};
      const schedule={...hour,date:'2027-01-20',kind:'schedule',id:'synthetic-b'};
      state.events=[{...hour,id:'old',submittedAt:f.now()-1},{...schedule,id:'past',date:'2027-01-16'},hour,hour,schedule];
      await pulse();
      const toast=p.locator('.tm-toast');
      await toast.waitFor();
      assert.match(await toast.innerText(),/시수 접수/);
      if(w<400)assert.equal(await toast.evaluate(t=>t.getAnimations({subtree:true}).length),0);
      else assert.ok(await toast.evaluate(t=>t.getAnimations({subtree:true}).length)>0);
      await toast.evaluate(t=>t.getAnimations({subtree:true}).forEach(a=>a.finish()));
      await visible('.tm-toast');await shot('receipt');
      await toast.locator('.tm-receipt').click();
      await frame.locator('#hrSearch').waitFor();
      assert.equal(await frame.locator('#hrSearch').inputValue(),teacher.name+' 2027-01-14');
      await close();await toast.getByText('수업 시간표 변경 접수').waitFor();
      await toast.locator('.tm-receipt').click();
      await frame.locator('#inbox').waitFor();
      assert.equal(await frame.locator('#date').inputValue(),schedule.date);
      assert.equal(await frame.locator('#teacherSearch').inputValue(),teacher.name);
      await close();await pulse();assert.equal(await toast.count(),0);
      await p.evaluate(()=>{document.body.classList.add('teacher-privacy-active');timetableManagerEntry.sync();});
      assert.equal(await strip.count(),0);assert.equal(await toast.count(),0);
      await p.evaluate(()=>{document.body.classList.remove('teacher-privacy-active');timetableManagerEntry.sync();});
      await strip.locator('.tm-name').first().waitFor();
      state.stall='2027-01-16';
      await p.evaluate(()=>{currentSheetName='2027-01-16';timetableManagerEntry.sync();});
      for(let n=0;n<40&&!state.resumeDay;n++)await p.waitForTimeout(10);
      await p.evaluate(()=>{currentSheetName='2027-01-17';timetableManagerEntry.sync();});
      await strip.locator('.tm-missing .tm-name').first().waitFor();state.resumeDay();await p.waitForTimeout(40);
      assert.match(await strip.innerText(),/1월 17일/);
      assert.doesNotMatch(await strip.innerText(),/수정 요청/);
      state.offline='hoursDeskDay';
      await p.evaluate(()=>{currentSheetName='2027-01-15';timetableManagerEntry.sync();});
      await strip.locator('.tm-retry').waitFor();
      assert.equal(await strip.locator('.tm-name').count(),0);
      state.offline='';await strip.locator('.tm-retry').click();
      await strip.getByText('배정 스냅샷 없음').waitFor();
      await p.evaluate(()=>{authState.isLookup=true;timetableManagerEntry.sync();});
      assert.equal(await strip.count(),0);
    }
    await p.close();console.log('PASS',w,h,'intro, dismiss, persistence, non-modal reminder, scoped desk');
  }
}
(async()=>{
  const browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHROMIUM_CHANNEL||undefined});
  try{await main(browser);}finally{await browser.close();if(failures.length)console.error(failures.slice(0,6));}
  assert.deepEqual(failures,[]);
})().catch(e=>{console.error(e);process.exitCode=1;});
