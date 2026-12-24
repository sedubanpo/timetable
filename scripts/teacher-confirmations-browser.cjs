'use strict';
// Run via CONFIRMATIONS_ONLY=1 node scripts/teacher-history-browser.cjs.
// All profiles, deliveries and schedules used here are isolated fixtures.
const assert=require('node:assert/strict');
module.exports=async function run({pw,browser,device,base,account,db,date,sheet,teacher,message,sent,stamp,demoAccounts,apps,switchGrid}) {
  assert.equal(db.projectId,'demo-timetable-history');
  const mobile=await pw.webkit.launch({headless:true});
  const sessions=[];
  const create=async(engine,width,height,a)=>{
    const view=await device(engine,base,width,height);
    sessions.push(view);
    await view.login(a);
    return view;
  };
  function reply(page,action) {
    return page.waitForResponse(response=>response.url()===base+'/snapshot'&&
      response.request().method()==='POST'&&response.request().postDataJSON()?.action===action,
      {timeout:24000}).then(response=>response.json());
  }
  const markButton=page=>page.locator('#teacherChanges').getByRole('button',{name:'확인 완료',exact:true});
  const change=page=>page.locator('#teacherChanges');
  const waiting=page=>page.locator('#teacherChanges[data-state="new"]').waitFor();
  const marked=page=>page.locator('#teacherChanges[data-state="read"]').waitFor({timeout:23000});
  const toggle=page=>change(page).locator('.tc-toggle').click();
  const dialog=page=>page.locator('#teacherConfirmationStatus');
  const row=(page,name)=>dialog(page).locator('tbody tr').filter({hasText:name});
  const openStatus=async page=>{
    const menu=page.locator('.mobile-toolbar-toggle');
    if(await menu.isVisible()&&!(await page.locator('.staff-toolbar summary').filter({hasText:'업무 도구'}).isVisible()))await menu.click();
    await page.locator('.staff-toolbar summary').filter({hasText:'업무 도구'}).click();
    const ready=reply(page,'teacher_confirmation_status');
    await page.locator('#teacherConfirmationBtn').click();
    await row(page,teacher).waitFor();
    return ready;
  };
  const refresh=async page=>{
    const ready=reply(page,'teacher_confirmation_status');
    await dialog(page).getByRole('button',{name:'새로고침'}).click();
    const data=await ready;
    await dialog(page).locator('.tcr-refresh:enabled').waitFor();
    return data;
  };
  async function fit(page) {
    const result=await dialog(page).evaluate(el=>{
      const overflow=[el,...el.querySelectorAll('header,table,button,td,th,.tcr-body,.tcr-tools,.tcr-list,.tcr-filters,footer')].filter(node=>
        node.clientWidth&&node.scrollWidth>node.clientWidth+2).map(n=>[n.className,n.clientWidth,n.scrollWidth]);
      const rect=el.getBoundingClientRect();
      return {overflow,onscreen:rect.bottom<=innerHeight+1&&rect.top>=-1&&rect.right<=innerWidth+1&&rect.left>=-1&&
        el.querySelector('.tcr-list').clientHeight>=72};
    });
    assert.deepEqual(result,{overflow:[],onscreen:true});
  }
  try {
    const extraTeachers=['윤서진','이채원','최수현',account[2].name,'임시강사'];
    for(const [i,name] of extraTeachers.entries()){
      if(i<3)await db.collection('users').doc('demo-extra-'+i).set({name,role:'TEACHER',status:'ACTIVE'});
      const source=message('sent','김도윤').variables;
      await db.collection('timetableAlimtalkDeliveries').doc('demo-extra-'+i).set({
        date,academyId:'banpo',studentId:'extra-'+i,kind:'daily-lessons',createdAt:sent,
        state:'DELIVERED',variables:{...source,'#{학생명}':['합성가','합성나','합성다','합성라','합성마'][i],
          '#{수업목록}':source['#{수업목록}'].replaceAll(teacher+'T',name+'T')}});
    }
    const pc=await create(browser,1440,900,account[0]);
    const phone=await create(mobile,390,844,account[0]);
    const manager=await create(browser,1280,850,account[2]);
    const [a,b,m]=[pc.page,phone.page,manager.page];
    await Promise.all([waiting(a),waiting(b)]);
    assert(await a.locator('#teacherConfirmationBtn').isHidden());
    assert(await b.locator('#teacherConfirmationBtn').isHidden());
    const before=await openStatus(m);
    assert.deepEqual(before.rows.filter(r=>r.teacher===teacher),[{teacher,changeCount:2,confirmedAt:null,previous:[]}]);
    assert.equal(before.rows.find(r=>r.teacher===account[1].name).changeCount,0);
    assert.deepEqual(before.excludedManagers,[account[2].name]);
    assert.deepEqual(before.unlinked,['임시강사']);
    assert.equal(before.rows.length,5);
    assert.doesNotMatch(JSON.stringify(before),/김도윤|이서윤|합성가|loginId|userId|studentId|uid|revision|signature|phone|variables/);
    assert.equal((await demoAccounts().get()).size,0);
    await fit(m);
    await manager.snap('admin-before');
    const search=dialog(m).getByRole('searchbox');
    await search.fill(account[2].name);
    assert(await dialog(m).locator('table').isHidden());
    assert(await dialog(m).locator('.tcr-empty').isHidden());
    assert(await dialog(m).locator('.tcr-excluded[open]').isVisible());
    assert(await dialog(m).locator('.tcr-missing:not(.tcr-excluded)').isHidden());
    await search.fill('임시강사');
    assert(await dialog(m).locator('.tcr-missing:not(.tcr-excluded)[open]').isVisible());
    assert(await dialog(m).locator('.tcr-excluded').isHidden());
    await dialog(m).locator('[data-filter=pending]').click();
    assert(await dialog(m).locator('.tcr-empty').isVisible());
    await dialog(m).locator('[data-filter=all]').click();
    await search.fill('');
    assert.equal(await dialog(m).locator('.tcr-missing[open]').count(),0);
    console.log('PASS assigned administrators and unmatched instructors have separate searchable sections, excluded from pending');
    console.log('PASS admin list includes previously unseen instructors, removed classes and unchanged accounts, no writes');
    await toggle(a);
    await pc.snap('teacher-pc-pending');
    const start=Date.now(),fromPc=reply(a,'teacher_confirmation_mark');
    await markButton(a).click();
    const first=await fromPc;
    assert(first.confirmedAt>=start&&first.confirmedAt<=Date.now());
    await marked(a);
    await pc.snap('teacher-pc-checked');
    const saved=await demoAccounts().get();
    assert.equal(saved.size,1);
    assert.equal(saved.docs[0].data().confirmedAt,first.confirmedAt);
    assert.doesNotMatch(JSON.stringify(saved.docs[0].data()),/김도윤|김하늘|정규|이서윤|teacherName|phone|uid|studentId/);
    assert.equal(await a.evaluate(()=>localStorage.getItem('sedu.teacher-change.seen.v1')),null);
    const data=await refresh(m);
    assert.equal(data.rows.find(r=>r.teacher===teacher).confirmedAt,first.confirmedAt);
    assert.match(await row(m,teacher).innerText(),/확인 완료/);
    assert.equal(await row(m,teacher).locator('time').getAttribute('datetime'),new Date(first.confirmedAt).toISOString());
    await fit(m);await manager.snap('admin-confirmed');
    await dialog(m).locator('[data-filter=pending]').click();
    assert.equal(await row(m,teacher).count(),0);
    assert.equal(await dialog(m).locator('tbody tr').count(),3);
    await manager.snap('admin-pending');
    await dialog(m).locator('[data-filter=all]').click();
    await dialog(m).getByRole('searchbox').fill('김하');
    assert.equal(await dialog(m).locator('tbody tr').count(),1);
    await dialog(m).getByRole('searchbox').fill('');
    await marked(b);
    assert.equal(await change(b).locator('time').getAttribute('datetime'),new Date(first.confirmedAt).toISOString());
    assert.equal(await b.locator('[data-tc-mark]').count(),0);
    assert.equal(apps.filter(s=>s==='teacher_confirmation_mark').length,1);
    await phone.snap('teacher-mobile-synced');
    console.log('PASS Chrome PC → WebKit phone, no reload, first server timestamp matches on both devices and admin in',Date.now()-start,'ms');
    await b.evaluate(()=>teacherScheduleChanges.sync(true));
    await marked(b);
    // A second device submits the same revision. Its retry must not alter the time.
    const repeat=await b.evaluate(({sheet,revision})=>snapshotRequest('teacher_confirmation_mark',sheet,'',null,{version:lastData.version,revision}),{sheet,revision:first.revision});
    assert.equal(repeat.confirmedAt,first.confirmedAt);
    for(const [page,action,teacherArg,extras] of [
      [a,'teacher_confirmation_status','',{}],
      [m,'teacher_confirmation_mark','',{}],
      [m,'teacher_confirmation_mark',teacher,{}],
      [a,'teacher_confirmation_mark',account[1].name,{}],
      [a,'teacher_confirmation_mark','',{confirmedAt:1}],
      [a,'teacher_confirmation_read','',{uid:account[1].uid}]
    ]) {
      const code=await page.evaluate(({action,sheet,teacherArg,revision,extras})=>snapshotRequest(action,sheet,teacherArg,null,
        {revision,version:lastData.version,...extras}).then(()=>'unexpected',e=>e.message),{action,sheet,teacherArg,revision:first.revision,extras});
      assert.equal(code,'FORBIDDEN');
    }
    console.log('PASS confirmed timestamp immutable on retry, teacher and preview permissions enforced');
    switchGrid('late');
    const stale=await b.evaluate(({sheet,revision})=>snapshotRequest('teacher_confirmation_mark',sheet,'',null,{version:lastData.version,revision}),{sheet,revision:first.revision});
    assert.equal(stale.stale,true);
    assert.equal((await demoAccounts().get()).docs[0].data().confirmedAt,first.confirmedAt);
    await Promise.all([a,b].map(page=>page.evaluate(()=>refreshData(false))));
    await Promise.all([waiting(a),waiting(b)]);
    assert.match(await change(b).innerText(),/지각/);
    await refresh(m);
    assert.match(await row(m,teacher).innerText(),/재확인 필요/);
    await row(m,teacher).locator('summary').click();
    assert.equal(await row(m,teacher).locator('details time').getAttribute('datetime'),new Date(first.confirmedAt).toISOString());
    await manager.snap('admin-reconfirm');
    await toggle(b);
    await phone.snap('teacher-mobile-pending');
    await b.route(base+'/snapshot',route=>route.request().postDataJSON().action==='teacher_confirmation_mark'?
      route.fulfill({status:503,json:{ok:false,error:'UNAVAILABLE'}}):route.fallback());
    await markButton(b).click();
    await change(b).locator('.tc-failed').waitFor();
    assert.equal(await change(b).getAttribute('data-state'),'new');
    assert(await markButton(b).isEnabled());
    await phone.snap('teacher-mobile-retry');
    await b.unroute(base+'/snapshot');
    const fromPhone=reply(b,'teacher_confirmation_mark');
    await markButton(b).click();
    const next=await fromPhone;
    assert(next.confirmedAt>first.confirmedAt);
    await marked(b);
    await a.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await marked(a);
    assert.equal(await change(a).locator('time').getAttribute('datetime'),new Date(next.confirmedAt).toISOString());
    await phone.snap('teacher-mobile-checked');
    await pc.snap('teacher-pc-synced');
    await refresh(m);
    const current=row(m,teacher);
    assert.equal(await current.locator('td>time').getAttribute('datetime'),new Date(next.confirmedAt).toISOString());
    assert.equal(await current.locator('details time').getAttribute('datetime'),new Date(first.confirmedAt).toISOString());
    assert.equal(await current.locator('details[open]').count(),1);
    await manager.snap('admin-history');
    console.log('PASS stale notice rejected, changed attendance resets, network failure and retry, phone → PC on focus, admin prior receipt history');
    for(const [w,h] of [[320,568],[390,844],[768,1024],[568,320],[844,390],[1280,850]]){
      await m.setViewportSize({width:w,height:h});
      await fit(m);
    }
    await dialog(m).getByRole('button',{name:'확인 현황 닫기'}).click();
    await m.evaluate(t=>{availableTeacherNames=[t];populateTeacherSelector();},teacher);
    await m.locator('#teacherPickerTrigger').click();
    await m.getByRole('button',{name:'강사: '+teacher,exact:true}).click();
    await waiting(m);
    await toggle(m);
    assert(await markButton(m).isHidden());
    assert.match(await change(m).innerText(),/관리자 미리보기/);
    await manager.snap('admin-preview');
    await change(m).getByRole('button',{name:'변경 확인 현황'}).click();
    await row(m,teacher).waitFor();
    assert.equal(await dialog(m).getByRole('searchbox').inputValue(),teacher);
    assert.equal(await dialog(m).locator('tbody tr').count(),1);
    assert.equal(await row(m,teacher).locator('td>time').getAttribute('datetime'),new Date(next.confirmedAt).toISOString());
    await manager.snap('admin-filtered');
    await m.evaluate(()=>document.body.classList.add('teacher-privacy-active'));
    assert.match(await row(m,teacher).locator('.tcr-name').evaluate(e=>getComputedStyle(e).filter),/blur/);
    assert.equal((await demoAccounts().get()).docs[0].data().confirmedAt,next.confirmedAt);
    await m.evaluate(()=>logoutTeacher());
    assert.equal(await dialog(m).locator('tbody tr').count(),0);
    console.log('PASS admin preview opens the correct filtered account with no confirmation action or write');
    const phoneManager=await create(mobile,390,844,account[2]);
    await openStatus(phoneManager.page);
    await fit(phoneManager.page);
    await phoneManager.snap('admin-mobile');
    await row(phoneManager.page,teacher).locator('summary').click();
    await fit(phoneManager.page);
    await phoneManager.snap('admin-mobile-history');
    await phoneManager.page.setViewportSize({width:320,height:568});
    await fit(phoneManager.page);
    await phoneManager.snap('admin-narrow');
    await phoneManager.page.evaluate(()=>logoutTeacher());
    assert(await dialog(phoneManager.page).isHidden());
    assert.equal(await dialog(phoneManager.page).locator('tbody tr').count(),0);
    console.log('PASS desktop and mobile admin control, narrow, landscape, logged-out cleanup');
  } catch(e) {
    for(const device of sessions) {
      const {page,snap}=device;
      if(await page.locator('#loginGate').isHidden())await snap('error');
      console.log('visible',await page.locator('body').innerText().then(t=>t.slice(0,115)));
    }
    console.log('actions',apps.slice(-12));
    throw e;
  } finally {
    await Promise.all(sessions.map(s=>s.ctx.close()));
    await mobile.close();
  }
};
