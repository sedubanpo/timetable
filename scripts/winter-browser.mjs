// Render actual static assets with local-only role and date fixtures. No credentials or live API.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const {default:pw}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=fileURLToPath(new URL('../docs/',import.meta.url));
const out=process.env.WINTER_SCREENSHOTS;
if(out)fs.mkdirSync(out,{recursive:true});
const base='https://timetable.test/';
const mime={html:'text/html',js:'text/javascript',mjs:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp',png:'image/png',woff2:'font/woff2'};
const winter='2026-12-24T13:20:00+09:00';
async function setup(browser,width,height,mobile=false,timezoneId='Asia/Seoul') {
  const ctx=await browser.newContext({viewport:{width,height},serviceWorkers:'block',hasTouch:mobile,isMobile:mobile,
    deviceScaleFactor:process.env.HD==='1'?2:1,timezoneId,locale:'ko-KR'});
  const errors=[],assets=new Set();
  await ctx.route('**/*',async route=>{
    const req=route.request();
    // Represent the external visitor logo with the bundled school logo while offline.
    const url=req.url().endsWith('/sedu_logo.png')?base+'assets/card-logo.png':req.url();
    if(req.method()!=='GET'||!url.startsWith(base))return route.abort();
    const name=new URL(url).pathname.substring(1);
    const file=path.resolve(root,name);
    if(!file.startsWith(root)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:''});
    if(name.startsWith('assets/winter-'))assets.add(name);
    return route.fulfill({path:file,contentType:mime[path.extname(file).slice(1)]});
  });
  const p=await ctx.newPage();
  p.on('pageerror',err=>errors.push(err.message));
  p.setDefaultTimeout(4000);
  const shot=async name=>{
    if(out)await p.screenshot({path:path.join(out,browser.browserType().name()+'-'+width+'-'+name+'.png')});
  };
  return {ctx,p,errors,assets,shot};
}
async function loginFixture(p,role,embedded) {
  await p.evaluate(({role,embedded})=>{
    const teacher=role==='teacher',visitor=role==='lookup';
    authState={loggedIn:true,isMaster:role==='staff',isLookup:visitor,teacherName:teacher?'김하늘':'',
      loginId:visitor?'2371':'fixture',role:teacher?'TEACHER':visitor?'LOOKUP':'ADMIN'};
    accessMode=teacher?'teacher':'all'; currentSheetName='12/24(목)';availableSheets=[currentSheetName];
    document.querySelector('#loginGate').style.display='none';
    document.querySelector('#introPage').style.display='none';
    document.querySelector('#mainPage').style.display='flex';
    loadSharedSubjectIcons=loadVisitorPortraits=loadNotice=calendarSync=refreshOptionalTeacherRoster=()=>Promise.resolve();
    applyRoleUi();
    document.body.classList.toggle('staff-toolbar-embedded',embedded&&!visitor);
    document.querySelector('#calendarTrigger').textContent=currentSheetName+' ▾';
    if(!visitor) {
      attendanceRealtimeState.firebaseAdmin=!teacher;
      attendanceRealtimeState.loading=false;
      attendanceRealtimeState.reports=[];
      renderAttendanceWindow(true);
      setSnapshotNotice(null,'원본 조회 기준 · 자동 갱신');
      document.getElementById('snapshotHistoryBtn').hidden=teacher;
      document.getElementById('snapshotQuickSaveBtn').hidden=teacher;
    }
    const teachers=['김하늘','정다온','임서준','박선우','고지우','이재민','문소라','신유진','서우진','최은수','공해린','윤태민'];
    const pupils=['예시원','나보라','정아라','가예림','소지안','지나율','신우찬','한가람','황예슬','금채원','이유나','오서하'];
    const headers=teachers.slice(0,teacher?1:12).map((_,i)=>i<9?'1관 '+(i+1)+'강의실':'3관 '+(i-8)+'강의실');
    const grid={};
    for(let h=14;h<=21;h++)grid[h]=headers.map((room,i)=>{
      if(i>0&&(h+i)%5===0||h<16&&i>5)return [];
      const subject=['수학','영어','국어','과학'][i%4];
      const head=(i%3===1?'1:1':'개별')+' '+subject+' '+teachers[i]+'T';
      const index=(i+Math.floor((h-14)/2)*3)%pupils.length;
      const list=[head,pupils[index]+' 가상중2 '+(index%5===2?'보강':'정규')];
      if(!visitor&&i%3!==1)list.push(pupils[(index+5)%12]+' 예시고1 '+(i%5===0?'결석예고':'정규'));
      if(!visitor&&i%3===0)list.push(pupils[(index+2)%12]+' 예시중3 정규');
      return list;
    });
    lastData={headers,grid,version:'winter-fixture'};
    teacherMobileSimpleView=true;
    resetVisitorLookupIndexCache();
    renderTable(lastData,true);
    if(visitor) {
      document.querySelector('#searchInput').value='예시원';
      searchTable();
      renderVisitorLookupResults();
    }
    return document.fonts.ready.then(()=>true);
  },{role,embedded});
}
async function geometry(p,role) {
  const result=await p.evaluate(role=>{
    const rect=n=>n.getBoundingClientRect();
    const qs=s=>document.querySelector(s);
    const scene=rect(qs('#winterScene')),top=rect(qs('.top-bar')),table=rect(qs('#tableContainer'));
    const controls=[...document.querySelectorAll('.top-bar button,.top-bar input,.top-bar summary')].filter(n=>!n.closest('details:not([open]) .staff-menu-panel')&&rect(n).width&&rect(n).height>4);
    const collision=controls.filter(n=>rect(n).top<scene.bottom-1).map(n=>n.id||n.className);
    const greeting=rect(qs('.winter-greeting')),pauseBox=rect(qs('#winterScene button'));
    const blocked=controls.filter(n=>n.matches('#roomOverviewBtn,#searchInput,#calendarTrigger,.mobile-toolbar-toggle,.toolbar-home')).filter(n=>{
      const b=rect(n);return !n.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2));
    }).map(n=>n.id||n.className);
    const target=role==='lookup'?'#visitorLookupPane .visitor-lookup-card':innerWidth<=768?'#teacherMobileList':'#scheduleTable';
    const search=rect(qs('#searchInput'));
    if(role==='lookup'){
      for(const sel of ['.toolbar-home','#roomOverviewBtn','#digitalClock']){
        const box=rect(qs(sel));
        if(box.width&&box.left<search.right&&box.right>search.left&&box.top<search.bottom&&box.bottom>search.top)blocked.push(sel);
      }
      if(innerWidth<=1000&&rect(qs('.kakao-float')).top<table.bottom-1)blocked.push('contact');
    }
    return {scene:scene.height,w:innerWidth,board:table.height,stacked:scene.bottom<=top.top+1&&top.bottom<=table.top+1,
      titleFits:greeting.left>=0&&rect(qs('.winter-tree')).right<=pauseBox.left+1,collision,blocked,
      search:Math.round(search.width),overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),
      hasResults:!!qs(target)?.getClientRects().length};
  },role);
  const tag=JSON.stringify(result);
  assert(result.scene>=32&&result.scene<=70&&result.board>=55&&result.stacked&&result.titleFits&&result.hasResults,tag);
  assert(!result.collision.length&&!result.blocked.length&&!result.overflow&&result.search>=60,tag);
}
async function check(browser,width,height,role,embedded) {
  const {p,ctx,errors,assets,shot}=await setup(browser,width,height,width<=844);
  try {
    await p.clock.setFixedTime(new Date(winter));
    await p.goto(base+'index.html');
    if(role==='staff'&&[1440,390,320].includes(width)){
      await p.evaluate(()=>document.fonts.ready.then(()=>true));
      await shot('login');
      await p.evaluate(()=>{
        document.getElementById('loginGate').style.display='none';
        document.getElementById('introPage').style.display='flex';
        document.getElementById('introLoading').style.display='none';
        availableSheets=Array.from({length:26},(_,i)=>i+1).filter(d=>new Date(2026,11,d).getDay()!==0)
          .map(d=>'12/'+d+'('+'일월화수목금토'[new Date(2026,11,d).getDay()]+')');
        renderCalendar();
      });
      assert(await p.getByRole('button',{name:'12월 24일 시간표'}).isVisible());
      assert(await p.locator('#winterScene').isHidden());
      await shot('calendar');
    }
    await loginFixture(p,role,embedded);
    const id=role+(embedded?'':'-direct');
    const scene=p.locator('#winterScene');
    assert.equal(await scene.count(),1);
    const snow=scene.locator('.winter-snow i').first();
    assert.equal(await scene.locator('.winter-message').innerText(),'Merry Christmas');
    const before=await snow.evaluate(el=>getComputedStyle(el).transform);
    await shot(id);
    await geometry(p,role);
    const pause=scene.getByRole('button',{name:'눈 내리기 멈추기'});
    if(width===1440){
      await pause.focus();
      await p.keyboard.press('Space');
    }else await pause.click();
    assert.equal(await snow.evaluate(el=>getComputedStyle(el).animationPlayState),'paused');
    assert.notEqual(await snow.evaluate(el=>getComputedStyle(el).transform),before);
    await scene.getByRole('button',{name:'눈 내리기 시작'}).click();
    assert.equal(await snow.evaluate(el=>getComputedStyle(el).animationPlayState),'running');
    await p.emulateMedia({reducedMotion:'reduce'});
    await scene.getByRole('button',{name:'눈 내리기 시작'}).waitFor();
    assert.equal(await snow.evaluate(el=>getComputedStyle(el).animationPlayState),'paused');
    if(role==='lookup') {
      await p.locator('#searchInput').fill('나보라');
      await p.locator('.visitor-lookup-student').filter({hasText:'나보라'}).waitFor();
      assert.equal(await p.locator('#teacherConfirmationBtn').isVisible(),false);
    } else if(width<=768) {
      await p.locator('.mobile-toolbar-toggle').click();
      assert(await p.locator('.staff-toolbar summary').filter({hasText:'보기 설정'}).isVisible());
      await p.locator('.mobile-toolbar-toggle').click();
      if(role==='teacher') {
        await p.evaluate(()=>{teacherMobileSimpleView=false;renderTable(lastData,true);});
        await geometry(p,role);
        await shot('teacher-detail');
      }
    }
    if(width===390){
      await p.setViewportSize({width,height:290});
      assert(await scene.isHidden());
      assert(await p.locator('#searchInput').isVisible());
      await p.setViewportSize({width,height});
      assert(await scene.isVisible());
    }
    await p.emulateMedia({media:'print'});
    assert(await scene.isHidden());
    assert.equal(assets.size,5);
    assert.deepEqual(errors,[]);
    console.log('PASS',browser.browserType().name(),width,height,id);
  } finally {await ctx.close();}
}
async function times(browser) {
  const {ctx,p,assets,errors}=await setup(browser,390,844,true,'America/New_York');
  try {
    await p.clock.install({time:new Date('2026-11-30T14:59:55Z')});
    await p.goto(base+'index.html');
    const scene=p.locator('#winterScene');
    assert.equal(await scene.count(),0);
    assert.equal(assets.size,0);
    await p.clock.fastForward(6000);
    assert.equal(await scene.count(),1);
    await loginFixture(p,'teacher',false);
    await scene.getByRole('button').click();
    await p.reload();
    await loginFixture(p,'lookup',false);
    await scene.getByRole('button',{name:'눈 내리기 시작'}).waitFor();
    await p.clock.setSystemTime(new Date('2026-12-25T15:00:01Z'));
    await p.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
    assert.equal(await scene.locator('.winter-message').innerText(),'Happy Holidays');
    await p.clock.setSystemTime(new Date('2026-12-31T14:59:55Z'));
    await p.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
    await p.clock.fastForward(6000);
    assert.equal(await scene.count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS Korean December boundaries, cross-role pause, year-end greeting, automatic removal');
  }finally{await ctx.close();}
}
let failures=0;
for(const engine of [pw.chromium,pw.webkit]){
  const b=await engine.launch({headless:true,...(engine===pw.chromium?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
  try {
    const sizes=engine===pw.chromium?[[1440,900],[390,844],[320,568],[768,1024],[844,390],[601,800],[568,320],[1024,700],[1280,800],[1920,1080]]:[[390,844],[320,568],[667,375]];
    for(const [w,h] of sizes)for(const role of ['staff','teacher','lookup']){
      try{await check(b,w,h,role,w!==1280);}
      catch(err){failures++;console.error('FAIL',engine.name(),w,role,err.message.slice(0,370));}
    }
    await times(b);
  }finally{await b.close();}
}
assert.equal(failures,0);
