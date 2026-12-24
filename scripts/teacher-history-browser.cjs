// End-to-end check with the Firebase Auth and Firestore emulators. No production
// credentials or network endpoints. Run against a disposable demo project only.
// Run emulators on the two localhost ports below. Set TIMETABLE_FIREBASE_SDK
// to a local Firebase 10.12.5 compat JS directory. NODE_PATH must include
// firebase-admin, firebase-functions and express. PLAYWRIGHT_MODULE can be
// set to an installed Playwright module. BOARD_SCREENSHOTS is optional.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const project='demo-timetable-history', authHost='127.0.0.1:19628', dbHost='127.0.0.1:19629';
Object.assign(process.env,{GCLOUD_PROJECT:project,FIREBASE_CONFIG:JSON.stringify({projectId:project}),
  FIREBASE_AUTH_EMULATOR_HOST:authHost,FIRESTORE_EMULATOR_HOST:dbHost,
  TIMETABLE_SNAPSHOT_SECRET:randomUUID()+randomUUID()});
const root=path.resolve(__dirname,'..'), api=process.env.TIMETABLE_API_DIR||path.join(root,'snapshot-functions');
const express=require('express'),{getAuth}=require('firebase-admin/auth'),{getFirestore}=require('firebase-admin/firestore');
const core=require(api+'/core'),rules=require(api+'/alimtalk-contract');
const {parseSnapshot}=require(api+'/alimtalk-grid'),{attendance}=require(api+'/teacher-changes');
const {timetableSnapshotApi}=require(api+'/index');
const db=getFirestore(),auth=getAuth();
const local=ms=>new Date(ms+9*3600000);
const date=local(Date.now()).toISOString().slice(0,10);
const day=Date.parse(date+'T00:00:00+09:00');
const dates=[local(day),local(day+86400000)];
const sheets=dates.map(d=>(d.getUTCMonth()+1)+'/'+d.getUTCDate()+'('+'일월화수목금토'[d.getUTCDay()]+')');
const sheet=sheets[0], calendarLabel=(dates[0].getUTCMonth()+1)+'월 '+dates[0].getUTCDate()+'일 시간표';
const teacher='김하늘',subject='사탐';
const sent=day-271*60000, detected=Math.min(day+623*60000,Date.now()-60000);
const stamp=ms=>local(ms).toISOString().slice(5,16).replace('-','/').replace('T',' ');
const shots=process.env.BOARD_SCREENSHOTS, sdk=process.env.TIMETABLE_FIREBASE_SDK;
const account=[{name:teacher,login:'01000000001'},{name:'나선생',login:'01000000002'}];
account.push({name:'운영담당',login:'01000000003',admin:true});
const freshPassword=randomUUID();
const apps=[],grids=[],bad=[],errors=[];
let activeScenario='initial';
function sample(phase='initial',title=sheet) {
  const snap={schema:1,date:title===sheet?date:dates[1].toISOString().slice(0,10),sheet:title,capturedAt:Date.now(),rooms:{},owners:{},
    data:{version:'grid-'+phase,headers:['1관 6강의실','2관 1강의실'],grid:{}}};
  const baseline=phase==='sent';
  for(let h=8;h<24;h++){
    const rows=[],other=[];
    if(h>=18&&h<(baseline?20:21))rows.push('김도윤 가상초6 정규');
    if(h>=19&&h<21&&phase!=='omitted')rows.push('이서윤 가상중2 '+(baseline?'정규':phase==='late'?'지각':'결석예고'));
    if(h===18||h===19)rows.push('한지우 가상고1 정규'+(phase==='arrival'?' 등원 완료, 비공개메모':''));
    if(h>=17&&h<19)rows.push('이예은 가상중1 보강');
    if(h===20)other.push('타학생 가상중1 정규');
    snap.data.grid[h]=[rows.length?['개별 '+subject+' '+teacher+'T',...rows]:[],other.length?['개별 영어 나선생T',...other]:[]];
    snap.owners[h]=[rows.length?[teacher]:[],other.length?['나선생']:[]];
  }
  return snap;
}
function message(phase,name) {
  const source=sample(phase);
  const entries=parseSnapshot(source,Date.now(),{},attendance).entries.filter(e=>e.sourceName===name);
  const row=rules.compose({id:'fixture',name,mappingVerified:true},date,entries.map(e=>({...e.lesson,studentId:'fixture'})));
  return {text:row.text,variables:row.variables};
}
async function fixtures() {
  assert.equal(db.projectId,project);
  for(const [i,a] of account.entries()){
    const email=a.login+'@sedu-auth.local';
    const existing=await auth.getUserByEmail(email).catch(e=>{if(e.code!=='auth/user-not-found')throw e;});
    const user=existing?await auth.updateUser(existing.uid,{password:freshPassword}):await auth.createUser({email,password:freshPassword});
    a.uid=user.uid;
    await db.collection('users').doc(a.uid).set({name:a.name,loginId:a.login,role:a.admin?'ADMIN':i?'INSTRUCTOR':'TEACHER',status:'ACTIVE'});
  }
  await db.collection('liveTimetableSnapshotJobs').doc('catalog').set({sheets,capturedAt:Date.now()});
  for(const [i,name] of ['김도윤','이서윤','한지우'].entries()){
    const base=message('sent',name), current=message(i?'omitted':'initial',name);
    const record=db.collection('timetableAlimtalkDeliveries').doc('fixture'+i);
    const delivered={date,academyId:'banpo',studentId:'fixture'+i,kind:'daily-lessons',createdAt:sent,...base,state:'DELIVERED',phone:'must-not-be-returned'};
    await record.set({...delivered,...(i!==2?{scheduleObservedAt:detected}: {})});
    if(i!==2)await db.collection('timetableAlimtalkDeliveries').doc('student'+i).set({
      ...delivered,kind:'student-daily-lessons',createdAt:sent-60000});
    if(i!==2)await record.collection('scheduleChanges').doc('event').set({capturedAt:detected,previous:base.text,current:current.text});
  }
}
function demoAccounts() {
  assert.equal(db.projectId,'demo-timetable-history');
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:19629');
  return db.collection('liveTimetableTeacherConfirmations').doc(date).collection('accounts');
}
async function clearDemoConfirmations() {
  for(const ref of await demoAccounts().listDocuments()) {
    for(const child of await ref.collection('details').listDocuments())await child.delete();
    await ref.delete();
  }
}
const defaultFetch=global.fetch;
global.fetch=async(url,options)=>{
  const endpoint=new URL(url);
  if(endpoint.hostname==='127.0.0.1')return defaultFetch(url,options);
  if(endpoint.hostname!=='script.google.com')throw Error('External URL blocked');
  const request=JSON.parse(JSON.parse(options.body).body);
  assert.equal(request.action,'snapshot_export');
  const snap=sample(activeScenario,request.sheet);
  return {ok:true,status:200,json:async()=>({ok:true,sheets,snapshots:[snap]})};
};
const server=express();
server.use(express.json());
server.post('/snapshot',(req,res)=>{
  const {action,teacher:target}=req.body;
  apps.push(action);
  if(!['teacher_changes','teacher_confirmation_read','teacher_confirmation_mark','teacher_confirmation_status','teacher_confirmation_detail','bootstrap','read','visitor_media'].includes(action)) {
    bad.push(action);return res.status(403).json({ok:false});
  }
  if(action==='teacher_changes'){
    if((target&&target!==teacher)||!req.body.includeHistory||!req.body.includeConfirmation)bad.push('bad projection');
    const json=res.json.bind(res);
    res.json=out=>{
      const s=JSON.stringify(out);
      if(/must-not-be-returned|다른강사|가상중|비공개메모|수업 안내드립니다|studentId/.test(s))bad.push('data exposure');
      if(!out.ok)errors.push('projection '+out.error);
      return json(out);
    };
  }
  return timetableSnapshotApi(req,res);
});
server.get('/grid',async(req,res)=>{
  const {action,callback,idToken,teacher:target,sheet:title}=req.query;
  if(!/^__seduApi_\w+$/.test(callback))return res.sendStatus(400);
  let out={ok:true,sheets,version:'grid-'+activeScenario};
  if(action==='grid'||action==='teacher_sheets'){
    const user=await auth.verifyIdToken(idToken,true);
    const profile=(await db.collection('users').doc(user.uid).get()).data();
    if(profile.role!=='ADMIN')assert.equal(profile.name,target);
    if(action==='grid'){
      grids.push(user.uid);
      out.data=core.project(sample(activeScenario,title),core.identity(profile),target).data;
      out.viewLogged=true;
    }
  } else if(!['version','sheets','ping'].includes(action)){bad.push(action);out={ok:false};}
  res.type('application/javascript').send(callback+'('+JSON.stringify(out)+')');
});
server.use(express.static(path.join(root,'docs')));
async function device(browser,base,width,height) {
  const mobile=width<=768||height<500;
  const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:process.env.HD==='1'?2:1,isMobile:mobile,hasTouch:mobile,timezoneId:'Asia/Seoul',serviceWorkers:'block'});
  const page=await ctx.newPage();
  page.setDefaultTimeout(6500);
  page.on('pageerror',e=>errors.push(e.message.slice(0,100)));
  await ctx.route('**/*',route=>{
    const target=new URL(route.request().url());
    if([base,'http://'+authHost].includes(target.origin))return route.continue();
    if(target.origin==='https://www.gstatic.com'&&/^\/firebasejs\/10\.12\.5\/firebase-(app|auth)-compat\.js$/.test(target.pathname))
      return route.fulfill({path:path.join(sdk,path.basename(target.pathname)),contentType:'application/javascript'});
    return route.abort();
  });
  const snap=async(label)=>{if(shots)await page.screenshot({path:path.join(shots,width+'-'+label+'.png')});};
  if(process.env.CONFIRMATIONS_ONLY!=='1')await page.clock.setFixedTime(new Date());
  await page.goto(base+'/index.html');
  await page.evaluate(async({base,authHost,project})=>{
    Object.assign(LIVE_FIREBASE_CONFIG,{apiKey:'fake-api-key',authDomain:project+'.firebaseapp.com',projectId:project});
    SNAPSHOT_API_URL=base+'/snapshot';
    window.SEDU_API_BASE_URL=base+'/grid';
    // Keep the normal sign-in, identity check, schedule request, role, UI
    // and comparison path. Unrelated external systems stay disconnected.
    startAttendanceRealtime=stopAttendanceRealtime=()=>{};
    loadOperationMemosForCurrentSheet=loadSharedSubjectIcons=loadNotice=refreshOptionalTeacherRoster=loadVisitorPortraits=()=>Promise.resolve();
    loadStudentEnrollmentStatusWarnings=()=>Promise.resolve(false);
    const auth=await getLiveFirebaseAuth();
    auth.useEmulator('http://'+authHost,{disableWarnings:true});
  },{base,authHost,project});
  const login=async a=>{
    const gate=page.locator('#loginGate');
    await gate.locator('#gateIdInput').fill(a.login);
    await gate.locator('#gatePwInput').fill(freshPassword);
    await gate.locator('#gateLoginBtn').click();
    if(a.admin)await gate.locator('#gateAllModeBtn').click();
    await page.getByRole('button',{name:calendarLabel}).click();
    await page.waitForFunction(v=>lastData?.version===v&&!snapshotView,'grid-'+activeScenario);
    assert.equal(await page.evaluate(()=>authState.loggedIn&&!authState.isLookup),true);
    assert.equal(await page.evaluate(()=>authState.isMaster),!!a.admin);
    assert.equal(await page.evaluate(()=>accessMode),a.admin?'all':'teacher');
    assert.equal(await page.evaluate(()=>authState.teacherName),a.name);
  };
  return {ctx,page,snap,login};
}
async function exercise() {
  const {default:pw}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
  const engine=process.env.TIMETABLE_ENGINE||'chromium';
  const browser=await pw[engine].launch({...(engine==='chromium'?{channel:process.env.PLAYWRIGHT_CHANNEL||'chrome'}:{}),headless:true});
  const listener=server.listen(0,'127.0.0.1');
  await new Promise(r=>listener.once('listening',r));
  const base='http://127.0.0.1:'+listener.address().port;
  if(shots)fs.mkdirSync(shots,{recursive:true});
  try {
    if(process.env.CONFIRMATIONS_ONLY==='1') {
      await clearDemoConfirmations();
      const run=require('./teacher-confirmations-browser.cjs');
      await run({pw,browser,device,base,account,db,date,sheet,teacher,message,sent,stamp,demoAccounts,apps,
        switchGrid:phase=>{activeScenario=phase;}});
      assert.deepEqual(errors,[]); assert.deepEqual(bad,[]);
      console.log('PASS no deliveries, hours, snapshot writes or unapproved calls');
      return;
    }
    const widths=(process.env.HISTORY_WIDTHS||'1440,390,320,768,1024').split(',').map(Number);
    for(const width of widths){
      const height=Number(process.env.VIEW_HEIGHT)||(width===320?568:width<500?844:900);
      await clearDemoConfirmations();
      const {ctx,page,snap,login}=await device(browser,base,width,height);
      try{
        await login(account[0]);
        const banner=page.locator('#teacherChanges'), dialog=page.locator('#teacherChangeHistory');
        await banner.getByText('내 수업 변경 2건').waitFor();
        assert.equal(await page.getByText('시간표 발송',{exact:true}).filter({visible:true}).count(),0);
        assert.equal(await page.getByText('시수 전송',{exact:true}).filter({visible:true}).count(),0);
        assert.match(await banner.innerText(),/종료 20:00 → 21:00/);
        assert.match(await banner.innerText(),/정규 → 결석예고/);
        assert.equal(await page.locator('[data-tc-mark]').count(),5);
        assert.equal(await page.locator('[data-tc-mark="attendance"]').count(),2);
        const fit=async locator=>{
          const overflow=await locator.evaluate(el=>[el,...el.querySelectorAll('.tc-line,.tc-lesson,.tc-summary,.tc-scroll,.tc-title,.tc-step,.tc-section,li,button')].filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+1).map(e=>[e.className,e.clientWidth,e.scrollWidth]));
          assert.deepEqual(overflow,[]);
        };
        await fit(banner);
        await snap('summary');
        await banner.locator('.tc-toggle').click();
        assert.equal(await banner.locator('li').count(),2);
        assert.equal(await banner.locator('mark').count(),2);
        assert.equal(await banner.locator('.tc-more').count(),2);
        await fit(banner);await snap('compare');
        assert(await page.locator('#tableContainer').evaluate(element=>element.clientHeight>=88));
        await banner.getByRole('button',{name:'상세 이력'}).click();
        await dialog.waitFor();
        assert.equal(await dialog.locator('.tc-section').count(),2);
        assert.equal(await dialog.locator('.tc-observed').count(),2);
        assert.equal(await dialog.locator('.tc-partial').count(),0);
        assert.equal(await banner.getByText(stamp(sent)+' 발송 기준',{exact:true}).count(),2);
        assert.equal(await dialog.getByText('최초 '+stamp(sent-60000),{exact:true}).count(),2);
        assert.equal(await dialog.getByText('최종 '+stamp(sent),{exact:true}).count(),2);
        assert.match(await dialog.innerText(),/안내 목록에서 제외/);
        assert((await dialog.innerText()).includes(stamp(detected)));
        assert.equal(await dialog.locator('button.tc-close').evaluate(e=>e===document.activeElement),true);
        await fit(dialog);await snap('history');
        assert(await dialog.locator('.tc-scroll').evaluate(element=>element.clientHeight>=90));
        await page.evaluate(()=>document.body.classList.add('privacy-active'));
        assert(await dialog.locator('.tc-student').evaluateAll(nodes=>nodes.length>=4&&nodes.every(n=>getComputedStyle(n).filter.startsWith('blur('))));
        await page.evaluate(()=>document.body.classList.remove('privacy-active'));
        await dialog.getByRole('button',{name:'김도윤'}).click();
        assert.equal(await dialog.locator('.tc-section').count(),1);
        assert.doesNotMatch(await dialog.locator('.tc-scroll').innerText(),/이서윤/);
        assert.equal(await dialog.locator('.tc-scroll').evaluate(e=>e.scrollTop),0);
        await snap('history-time');
        await page.keyboard.press('Escape');
        assert(await dialog.isHidden());
        await page.waitForFunction(()=>document.activeElement===document.querySelector('#teacherChanges .tc-history'));
        await banner.locator('li').filter({hasText:'이서윤'}).locator('.tc-more').click();
        assert.equal(await dialog.locator('.tc-section').count(),1);
        assert((await dialog.locator('.tc-scroll').innerText()).includes('결석예고'));
        assert.equal(await dialog.locator('.tc-scroll').getByText('변경 감지').count(),1);
        await snap('history-absent');
        await dialog.locator('.tc-close').click();
        await page.waitForFunction(()=>document.activeElement?.classList.contains('tc-more')&&document.activeElement.closest('li').textContent.includes('이서윤'));
        if(width<=768){
          await page.locator('.teacher-mobile-view-switch').click();
          assert.equal(await page.locator('.teacher-student-item[data-tc-mark]').count(),5);
          await page.locator('.teacher-mobile-view-switch').click();
        }
        await banner.getByRole('button',{name:'확인 완료'}).click();
        await page.locator('#teacherChanges[data-state=read]').waitFor();
        assert.equal((await demoAccounts().get()).size,1);
        assert.match(await banner.locator('time').innerText(),/\d\d\/\d\d \d\d:\d\d 확인/);
        assert.equal(await page.locator('[data-tc-mark]').count(),0);
        assert.equal(await page.evaluate(()=>localStorage.getItem('sedu.teacher-change.seen.v1')),null);
        await banner.locator('.tc-history').click();
        assert.equal(await dialog.locator('.tc-section').count(),2);
        await dialog.locator('.tc-close').click();
        await snap('read');
        await page.evaluate(async()=>{teacherScheduleChanges.reset();await teacherScheduleChanges.sync();});
        assert.equal(await banner.getAttribute('data-state'),'read');
        if(width===widths[0]||width===390){
          activeScenario='late';
          await page.evaluate(()=>refreshData(false));
          await banner.getByText('내 수업 변경 2건').waitFor();
          assert((await banner.innerText()).includes('지각'));
          await banner.locator('.tc-history').click();
          const subjectHistory=dialog.locator('.tc-section').filter({hasText:'이서윤'});
          assert.match(await subjectHistory.locator('.tc-live').innerText(),/정규 → 지각/);
          const prior=subjectHistory.locator('li').filter({hasText:'이 화면에서 확인'});
          assert.equal(await prior.count(),1);
          assert.match(await prior.innerText(),/결석예고/);
          await dialog.locator('.tc-close').click();
          activeScenario='sent';
          await page.evaluate(()=>refreshData(false));
          await banner.getByText('이전 수업 변경 이력').waitFor();
          assert(await banner.locator('.tc-toggle').isHidden());
          await banner.locator('.tc-history').click();
          assert.equal(await dialog.locator('.tc-section').count(),2);
          assert.match(await dialog.innerText(),/현재 차이 없음/);
          assert.match(await dialog.innerText(),/지각/);
          await snap('reverted');
          await dialog.locator('.tc-close').click();
          activeScenario='arrival';
          await page.evaluate(()=>refreshData(false));
          await banner.getByText('내 수업 변경 3건').waitFor();
          await banner.locator('.tc-history').click();
          await dialog.getByRole('button',{name:'한지우'}).click();
          assert.match(await dialog.innerText(),/등원 완료/);
          assert.doesNotMatch(await dialog.innerText(),/비공개메모/);
          await snap('history-arrived');
          activeScenario='initial';
          await page.evaluate(()=>logoutTeacher());
          assert(await dialog.isHidden());
          assert.equal(await dialog.locator('.tc-student').count(),0);
          const secondLoad=page.waitForResponse(r=>r.url()===base+'/snapshot'&&
            r.request().method()==='POST'&&r.request().postDataJSON()?.action==='teacher_changes');
          await login(account[1]);
          const second=await (await secondLoad).json();
          assert.equal(second.ok,true);
          assert.deepEqual(second.changes,[]);
          assert.deepEqual(second.history,[]);
          await page.waitForFunction(()=>!!document.querySelector('#teacherChanges')&&document.querySelector('#teacherChanges').hidden&&lastData?.version==='grid-initial'&&authState.teacherName==='나선생');
          assert(await banner.isHidden());
          assert.equal(await banner.locator('li').count(),0);
        }
        console.log(engine,width+'x'+height,'PASS authenticated teacher, schedule, change summary, detailed history, privacy, acknowledge and scope');
      } catch(e) {
        console.log('failure at width',width,'calls',apps.slice(-10),'grids',grids.length,'errors',errors,'blocked',bad);
        console.log('visible',await page.locator('body').innerText().then(t=>t.slice(0,250)));
        if(!await page.locator('#loginGate').isVisible())await snap('failure');
        throw e;
      } finally {await ctx.close();}
    }
    assert(grids.includes(account[0].uid)&&grids.includes(account[1].uid));
    assert.deepEqual(errors,[]); assert.deepEqual(bad,[]);
    console.log('PASS no outbound traffic, class messages, snapshot saves or hour actions');
  } finally {listener.close();await browser.close();}
}
(async()=>{try {await fixtures();await exercise();} finally {await db.terminate();}})().catch(e=>{console.error(e.stack);process.exitCode=1;});
