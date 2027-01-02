'use strict';
// Drive the same file the reviewer opens. No login, network, real identity or production data.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const path=require('node:path'),fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const url=pathToFileURL(path.join(root,'preview/teacher-hours.html')).href;
const shots=process.env.HOURS_REVIEW_SHOTS;
const issues=[];
const allow=(v,msg)=>{if(!v)issues.push(msg);};
async function open(browser,width,height){
  const page=await browser.newPage({viewport:{width,height},locale:'ko-KR',timezoneId:'Asia/Seoul',reducedMotion:'reduce',offline:true});
  page.on('pageerror',e=>issues.push(width+' '+e.message+' '+e.stack?.slice(0,160)));
  page.on('request',req=>allow(req.url()===url,'Unexpected request '+req.url().slice(0,50)));
  page.on('console',m=>{if(m.type()==='error')issues.push(width+': '+m.text().slice(0,300));});
  page.setDefaultTimeout(5500);
  await page.goto(url);
  const frame=page.frameLocator('#app');
  const f=selector=>frame.locator(selector);
  const click=selector=>f(selector).click();
  const btn=task=>f(`[data-act="${task}"]:visible`);
  const firm=()=>click('#hoursDialog[open] [value="ok"]');
  const field=(i,name)=>f(`[data-row="${i}"] [data-field="${name}"]`);
  const wait=(s,text)=>f(s).filter({hasText:text}).first().waitFor();
  const dashboard=()=>wait('#hrTaskFoot',/어제까지/);
  const openDate=async date=>{
    await click(`#hrDates [data-date="${date}"]`);await f('[data-date-picker]').waitFor();
    assert.equal(await f('[data-date-picker]').inputValue(),date);
  };
  const select=async role=>{
    await page.locator('#'+role).click();
    if(role==='teacher')await dashboard();
    else{
      await f('#hrBoardTable').waitFor();
      await click('#hoursDeskNav');await f('#hrReceiptTitle').waitFor();
    }
  };
  const load=async()=>{
    await btn('import').click();
    await f('[data-row="3"]').waitFor();
    assert.equal(await f('.hr-row').count(),4);
  };
  const size=async stage=>{
    const state=await f('body').evaluate(el=>{
      const w=el.ownerDocument.defaultView.innerWidth;
      return [el,el.ownerDocument.documentElement,...el.querySelectorAll('.appbar, .manager-menu, #hrInspect, .hr-inspect-inner, #hoursShell, #hoursScroll, #hoursBody, #hoursFooter, .hr-edit, .hr-row,.hr-read-row,.hr-breakdown,.hr-kind,.hr-chart,.mgr-tip-inner,.mgr-name,.hr-calendar,.hr-mini,.hr-cal-day,.hr-cal-person,.hr-cal-names,.hr-audit,.hr-key button,.hr-read-table,.hr-tasks,.hr-day-title,.hr-statline,.hr-schedule-bridge,.hr-key li,.hr-tools, #hrDetail,.hr-home-grid,#hrBoardGrid,#hrBoardTable,#hrBoardFilters,#hrBoardStrip,.hr-board-picker,#hrBoardTable td,.hr-board button,.hr-delivery,.hr-delivery-cell,#hoursDialog,.hr-recipients,.hr-board-person')]
        .filter(n=>n.clientWidth>0&&(n.scrollWidth-n.clientWidth>2||n.getBoundingClientRect().right>w+2))
        .map(n=>[n.id||n.className||n.tagName,n.clientWidth,n.scrollWidth,w]).slice(0,6);
    });
    allow(!state.length,width+' '+stage+' horizontal overflow '+JSON.stringify(state));
    allow(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),width+' preview overflow');
  };
  const shot=async (name,section)=>{
    if(!shots)return;
    fs.mkdirSync(shots,{recursive:true});
    await f('body').evaluate(async el=>{
      const doc=el.ownerDocument;
      await doc.fonts.ready;
      for(const id of ['hoursScroll','hrReceipts']){
        const node=doc.getElementById(id);if(node)node.scrollTop=node.scrollLeft=0;
      }
      doc.defaultView.scrollTo(0,0);
      doc.activeElement?.blur();
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    });
    await page.mouse.move(1,1);
    if(section)await f(section).first().evaluate(e=>{
      const scroller=e.closest('#hoursScroll');
      scroller.scrollTop+=e.getBoundingClientRect().top-scroller.getBoundingClientRect().top;
    });
    await page.screenshot({path:path.join(shots,name+'.png'),fullPage:true,animations:'disabled'});
  };
  await dashboard();
  return {page,f,click,btn,firm,field,wait,dashboard,openDate,select,load,size,shot};
}
async function exercise(browser){
  const {page,f,click,btn,firm,field,wait,dashboard,openDate,select,load,size}=await open(browser,1440,960);
  assert.equal(await f('#hoursHomeNav').getAttribute('aria-current'),'page');
  assert(await f('#adminTab').isHidden()&&await f('#hoursDeskNav').isHidden());
  assert.equal(await f('.hr-key li').count(),7);
  assert.equal(await f('.hr-chart').getAttribute('aria-label'),'제출한 학생별 출결 36건');
  await wait('#mgrGuideTitle','내 현황 사용법');
  await f('#mgrHide').check();await click('#mgrDone');
  assert(await f('#managerGuide').isHidden());
  await click('#managerHelp');
  assert(await f('#mgrHide').isChecked());
  await click('#mgrDone');
  const svg=await f('.hr-chart svg').boundingBox();
  await page.mouse.move(svg.x+svg.width*.89,svg.y+svg.height*.5);
  await wait('.hr-donut-value','77.8%');await wait('.hr-donut-value','51시간');
  await page.mouse.move(1,1);await wait('.hr-donut-value','출결 기록');
  await f('.hr-key button[data-chart="cancelMakeup"]').hover();
  await wait('.hr-donut-value','1시간 30분');
  await f('.hr-key button[data-chart="cancelMakeup"]').click();
  await page.mouse.move(1,1);await wait('.hr-donut-value','당취보충');
  await page.keyboard.press('Escape');await wait('.hr-donut-value','출결 기록');
  const partial='#hrDates [data-date="2027-01-16"] ';
  assert.equal(await f(partial+'.hr-cal-person').count(),4);
  assert.equal(await f(partial+'.hr-cal-unlisted').count(),2);
  assert.equal(await f('#hrDates [data-date="2027-01-17"] .mgr-school').count(),4);
  assert.equal(await f('#hrDates .mgr-school').count(),await f('#hrDates .hr-cal-person').count());
  assert.equal(await f('#hrTasks [data-date]').count(),3);
  assert.equal(await f('#hrTasks [data-date="2027-01-18"]').count(),0);
  assert.equal(await f('#hrDates [data-date="2027-01-18"]').innerText().then(t=>t.includes('입력 가능')),true);
  await f('#hrFilter').selectOption('empty');
  assert.equal(await f('#hrDates [data-date]').count(),2);
  await f('#hrFilter').selectOption('all');
  await btn('prev').click();await wait('.hr-month','2026년 12월');await dashboard();
  assert.equal(await f('#hrTasks [data-date]').count(),0);
  assert.match(await f('#hrDates [data-date="2026-12-29"]').innerText(),/입력 가능/);
  await btn('next').click();await wait('.hr-month','2027년 1월');await dashboard();
  await page.click('#guide');await page.click('#help button');
  await page.click('#reminder');await page.waitForSelector('.reminder-dates');
  assert.doesNotMatch(await page.locator('.reminder-dates').innerText(),/1월 16일|1월 18일/);
  assert.equal(await page.locator('.reminder-dates button').count(),2);
  assert.doesNotMatch(await page.locator('.reminder-dates').innerText(),/2026년/);
  await page.click('.reminder-later');
  await page.click('#reminder');
  await page.locator('.reminder-dates button').filter({hasText:'1월 17일'}).click();
  await f('[data-date-picker]').waitFor();
  assert.equal(await f('[data-date-picker]').inputValue(),'2027-01-17');
  await click('#attendanceNav');await f('[data-att-id]').first().waitFor();
  await wait('#mgrGuideTitle','출결 메모 사용법');
  assert.equal(await f('[data-att-id] .mgr-school').count(),await f('[data-att-id]').count());
  assert.equal(await f('[data-att-id] .mgr-times').count(),4);
  assert.equal(await f('#date').inputValue(),'2027-01-17');
  await click('#hoursDayNav');await f('[data-date-picker]').waitFor();
  assert.equal(await f('[data-date-picker]').inputValue(),'2027-01-17');
  await load();await size('imported');
  assert.equal(await f('.hr-row .mgr-school').count(),4);
  assert(await f('.hr-row .mgr-type svg').count()>=4);
  assert.doesNotMatch(await f('#hrEntries').innerText(),/유푸름|장하람|식사/);
  assert.deepEqual(await field(0,'kind').locator('option').allTextContents(),['출결 선택','출석','결석예고','당일취소','결석보강','당취보충','특강','무료보충']);
  assert.equal(await field(1,'kind').inputValue(),'regular');
  assert.equal(await field(1,'note').inputValue(),'단원 평가 완료');
  const note='진도 공유 · 2단원 <예제> & 풀이\n보충 30분 확인';
  await field(0,'note').fill(note);
  await click('#hrSave');await wait('#hrStatus','임시저장 ·');
  await click('#hoursHomeNav');await dashboard();await openDate('2027-01-17');
  assert.equal(await field(0,'note').inputValue(),note);
  await wait('[data-row="2"]','결석예고');
  await click('#hrBulk');await wait('#hoursDialogTitle','2건');
  await click('#hoursDialog [value="cancel"]');
  assert.equal(await field(0,'kind').inputValue(),'');
  await click('#hrBulk');await firm();
  await wait('#hrProgress','4건 중 3건');
  assert.equal(await field(2,'kind').inputValue(),'');
  await click('#hrSubmit');await wait('.hr-row-error','출결을 선택');
  await field(2,'kind').selectOption('absence');
  await field(0,'kind').selectOption('absenceMakeup');
  await click('#hrSubmit');await wait('.hr-row-error','원수업일');
  await field(0,'originalDate').fill('2027-01-05');
  await field(1,'kind').selectOption('cancelMakeup');
  await field(1,'originalDate').fill('2027-01-07');
  await btn('import').click();await wait('#hrSource','겹치는 4건');
  assert.equal(await f('.hr-row').count(),4);
  assert.equal(await field(0,'note').inputValue(),note);
  await click('#hrSubmit');await firm();
  await wait('.hr-receipt-time','1차 제출');
  await wait('.hr-read-table','<예제>');
  assert.equal(await f('.hr-read-row').count(),4);
  assert.equal(await f('#hrSubmit').count(),0);
  await select('desk');
  assert(await f('#hoursDayNav').isHidden());
  await wait('#hrReceiptTitle','1월 17일');
  await wait('#mgrGuideTitle','시수 검토 사용법');
  const active=await f('#hrDetail').innerText();
  await click('#hrAudit>summary');await btn('audit').click();
  await wait('#hrAuditResult','등록 일치 5건');
  assert(await f('#hoursFooter').isHidden()&&await f('#hrDetail').isHidden());
  await size('read-only audit');await click('#hrAudit>summary');
  assert.equal(await f('#hrDetail').innerText(),active);
  await btn('compare').click();await wait('.hr-compare','신규 4건');
  assert.equal(await f('.hr-row-result').filter({hasText:'분 연결'}).count(),2);
  await btn('return').click();await f('#hoursDialog textarea').fill('오후 수업을 확인해 주세요.');
  await firm();await wait('#hrDetail .hr-state','수정 요청');
  await select('teacher');
  await wait('#hrTasks [data-date="2027-01-17"]','수정 요청');
  assert(await f('#managerGuide').isHidden());
  await click('#managerHelp');assert(await f('#mgrHide').isChecked());await click('#mgrDone');
  await page.click('#reminder');await page.waitForSelector('.reminder-dates');
  assert.doesNotMatch(await page.locator('.reminder-dates').innerText(),/1월 16일|1월 17일|1월 18일/);
  assert.match(await page.locator('.reminder-dates').innerText(),/1월 2일/);
  await page.click('.reminder-later');await openDate('2027-01-17');
  await wait('.hr-alert','오후 수업을 확인해 주세요.');
  assert.equal(await field(1,'originalDate').inputValue(),'2027-01-07');
  await field(3,'note').fill('오후 수업 확인했습니다.');
  await click('#hrSubmit');await firm();await wait('.hr-receipt-time','2차 제출');
  await select('desk');await wait('#hrDetail','오후 수업 확인했습니다.');
  await btn('compare').click();await wait('.hr-compare','확인 필요 0건');
  await btn('apply').click();await firm();await wait('#hrDetail .hr-state','반영 완료');
  await f('#hrPending').uncheck();await f('#hrSearch').fill('2027-01-17');
  await wait('#hrReceiptCount','1건');
  await wait('#hrDetail .hr-state','반영 완료');
  await select('teacher');await wait('.hr-chart','40건');await wait('#hrDates [data-date="2027-01-17"]','반영 완료');
  assert.equal(await f('#hrTasks [data-date="2027-01-17"]').count(),0);
  await page.click('#reminder');
  assert.doesNotMatch(await page.locator('.reminder-dates').innerText(),/1월 17일|1월 18일/);
  await page.click('.reminder-later');
  await openDate('2027-01-16');await wait('.hr-alert','오후 수업');
  await load();await wait('#hrSource','2건 추가');
  await click('#hoursHomeNav');await dashboard();
  await page.click('#reset');await page.click('#clear [value=ok]');
  await wait('.hr-chart','36건');await dashboard();
  await page.close();
  console.log('PASS dashboard, reminder, import, draft, bulk, originals, teacher submit, desk return, resubmit, compare, simulated apply and reset');
}

async function schedule(browser){
  const {page,f,btn,click,field,wait,firm,dashboard,select,load,size}=await open(browser,390,844);
  await btn('schedule').click();
  await f('#entryDetails').waitFor();
  await wait('#mgrGuideTitle','수업 시간표 사용법');
  if(!await f('#entryDetails').evaluate(el=>el.open))await click('#entryDetails summary');
  for(const [value,icon] of [['개별','individual'],['1:1','single'],['2:1','pair'],['3:1','group'],['특강','special']]){
    await f('#type').selectOption(value);await f('#mgrEntryType .mt-'+icon+' svg').waitFor();
  }
  await f('#type').selectOption('개별');
  await f('#student:enabled').waitFor();
  await f('#student').fill('강하늘');await f('#student').press('Enter');
  await wait('#summary','학생 1명');
  await wait('#board','가온고1');
  await page.click('#desk');await click('#stay');
  assert.equal(await page.locator('#teacher').getAttribute('aria-pressed'),'true');
  await click('#close');await click('#keep');
  await page.waitForSelector('#empty:visible');await page.click('#reopen');await dashboard();
  await btn('schedule').click();await wait('#summary','학생 1명');
  if(!await f('#entryDetails').evaluate(el=>el.open))await click('#entryDetails summary');
  await f('#board [data-edit]').first().click();
  await f('#student').fill('한여름');await wait('#scheduleMatch','아람중3');
  assert.equal(await f('#schoolGrade').inputValue(),'아람중3');
  await click('#cancelEdit');
  await f('#student').fill('서이든');await f('#student').press('Enter');
  await wait('#scheduleMatch','누리고2');
  await wait('#feedback','동명이인');
  await f('#scheduleMatch button').filter({hasText:'초록중1'}).click();
  await click('#add');await wait('#summary','학생 2명');
  await wait('#board','초록중1');
  await f('#board [data-hour]').first().click();
  await f('#subjectText').fill('수학');await f('#subjectForm .primary').click();
  await wait('#board','수학');await size('schedule');
  await click('#send');await wait('#status','전송 완료');
  await click('#hoursHomeNav');await dashboard();
  await wait('.hr-schedule-bridge','1차 제출');await wait('.hr-chart','36건');
  await select('desk');await click('#adminTab');
  await wait('#mgrGuideTitle','시간표 수신함 사용법');
  await wait('#board','강하늘');await wait('#board','서이든');
  await click('#review');await wait('#versions','확인 중');
  await select('teacher');await wait('.hr-schedule-bridge','확인 중');
  await click('#attendanceNav');await f('[data-att-id]').first().waitFor();
  await f('[data-att-id]').filter({hasText:'강하늘'}).click();
  await f('.att-option').filter({hasText:'당일취소'}).click();
  await f('#attNote').fill('강사 본인 메모');
  await click('#attSave:enabled');await wait('#attFeedback','저장됨');
  await click('#hoursDayNav');await load();
  assert.equal(await field(0,'kind').inputValue(),'cancel');
  assert.equal(await field(0,'note').inputValue(),'강사 본인 메모');
  await click('#hrAdd');
  await field(4,'name').fill('서이든');
  await wait('.hr-options','누리고2');
  await size('mobile student choice');
  await f('.hr-options button').filter({hasText:'누리고2'}).click();
  await field(4,'start').fill('13');await field(4,'start').press('Tab');
  assert.equal(await field(4,'start').inputValue(),'13:00');
  await field(4,'end').fill('1540');await field(4,'end').press('Tab');
  assert.equal(await field(4,'end').inputValue(),'15:40');
  await field(4,'subject').fill('영어');
  await btn('collapse').click();await field(4,'kind').selectOption('free');
  await btn('add').click();await field(5,'name').fill('한여름');
  await wait('.hr-matched','아람중3');
  await field(5,'name').fill('미등록학생');await wait('.hr-match','찾지 못했습니다');
  await btn('collapse').click();await wait('.hr-row-error','학생의 이름');
  await btn('remove').click();await firm();await wait('#hrProgress','5건 중');
  await click('#hrSave');await wait('#hrStatus','임시저장 ·');
  await click('#close');await page.waitForSelector('#empty:visible');await page.click('#reopen');await dashboard();
  assert.equal(await f('#hrTasks [data-date="2027-01-18"]').count(),0);
  await click('#hoursDayNav');await wait('#hrProgress','5건 중');
  await wait('[data-row="4"]','누리고2');
  await f('[data-date-picker]').fill('2027-01-01');
  await f('.hr-form div.hr-empty').waitFor();
  await btn('import').click();await wait('#hrStatus','저장본이 없습니다');
  await btn('add').click();await field(0,'name').fill('한여름');
  await wait('.hr-matched','아람중3');await field(0,'subject').fill('국어');
  await field(0,'kind').selectOption('special');await field(0,'note').fill('독해 특강');
  await btn('collapse').click();await click('#hrSubmit');await firm();
  await wait('.hr-receipt-time','1차 제출');await wait('.hr-read-row','독해 특강');
  await page.close();
  console.log('PASS phone: teacher schedule, desk inbox, existing attendance, same-name matching, manual hours, drafts, missing snapshot and direct submission');
}
async function viewport(browser,width,height,name){
  const {page,f,btn,click,field,wait,firm,openDate,select,load,size,shot}=await open(browser,width,height);
  await size('dashboard');
  if(name)await shot(name);
  if(shots&&['desktop','mobile'].includes(name)){
    await f('.hr-key button[data-chart="regular"]').click();
    await shot(name+'-chart');
    await f('.hr-key button[data-chart="regular"]').click();
    await shot(name+'-calendar','.hr-history');
    await page.click('#reminder');await page.waitForSelector('.reminder-dates');
    assert.equal(await page.locator('.reminder-dates button').count(),2);
    assert.doesNotMatch(await page.locator('.reminder-dates').innerText(),/1월 16일|1월 18일/);
    await shot(name==='desktop'?'login-reminder':'mobile-reminder');await page.click('.reminder-later');
    await click('#attendanceNav');await f('[data-att-id]').first().waitFor();await size('memo');
    const ranges=await f('[data-att-id] .mgr-times').evaluateAll(nodes=>nodes.map(n=>{
      const range=document.createRange();range.selectNodeContents(n);
      return range.getClientRects().length;
    }));
    assert.deepEqual(ranges,[1,1,1,1]);
    await shot(name+'-memo');
    await click('#hoursHomeNav');await wait('#hrTaskFoot',/어제까지/);
    await btn('schedule').click();await f('#entryDetails').waitFor();
    if(!await f('#entryDetails').evaluate(el=>el.open))await click('#entryDetails summary');
    await f('#type').selectOption('2:1');
    await f('#student:enabled').fill('강하늘');await f('#student').press('Enter');
    await wait('#summary','학생 1명');
    await f('#student:enabled').fill('서이든');await wait('#scheduleMatch','초록중1');
    await shot(name+'-schedule');
    await click('#hoursHomeNav');await click('#discard');await wait('#hrTaskFoot',/어제까지/);
  }
  await openDate('2027-01-17');await load();
  await field(0,'kind').selectOption('absenceMakeup');await field(0,'originalDate').fill('2027-01-05');
  await field(0,'note').fill('첫 단원 보강');
  await field(2,'kind').selectOption('absence');await field(3,'kind').selectOption('regular');
  await wait('#hrStatus','임시저장 ·');await wait('.hr-day-title .hr-state','임시저장');
  await size('hours with original date');
  if(['desktop','mobile'].includes(name))await shot(name+'-hours');
  await click('#hrSubmit');await firm();await wait('.hr-receipt-time','1차 제출');
  await size('submitted');
  assert.equal(await f('#hrInspect').isVisible(),false);
  assert.equal(await f('#hoursBoardNav').isVisible(),false);
  await select('desk');
  if(width<=740){
    await click('#hrNextReceipt');await wait('#hrReceiptTitle','장하람');
    await click('#hrNextReceipt');await wait('#hrReceiptTitle','1월 14일');
    await click('#hrPrevReceipt');await wait('#hrReceiptTitle','장하람');
    await click('#hrPrevReceipt');await wait('#hrReceiptTitle','1월 17일');
  }
  await btn('compare').click();await wait('.hr-compare','신규 4건');
  await size('desk');
  if(['desktop','mobile'].includes(name))await shot(name+'-desk');
  if(shots&&['desktop','mobile'].includes(name)){
    await click('#hrAudit>summary');await btn('audit').click();await wait('#hrAuditResult','등록 일치 5건');
    await f('#hrAuditResult details>summary').click();await size('audit');await shot(name+'-audit','#hrAudit');
  }
  const selectTeacher=async label=>{
    await f('#hrTeacher').selectOption({label});await wait('#hrTitle',label);
    await wait('#hrTaskFoot','어제까지');
  };
  await page.evaluate(()=>{
    window.inspectRequests=[];
    window.addEventListener('message',e=>{if(e.data?.body)window.inspectRequests.push(e.data.body.action);});
  });
  await selectTeacher('윤가람');await size('read-only overview');
  if(name)await shot(name+'-inspect');
  const safe=async()=>{
    assert.equal(await f('#hrSubmit:visible,#send:visible,#hrSave:visible,#adminTab:visible,#hoursDeskNav:visible,[data-act="apply"]:visible,[data-act="import"]:visible,[data-act="compare"]:visible,[data-act="return"]:visible,#entry:visible,textarea:visible').count(),0);
    assert.equal(await f('#hrExitInspect').isVisible(),true);
  };
  await safe();await openDate('2027-01-17');await wait('.hr-preview-section','스냅샷 배정');
  await safe();await size('read-only day');
  assert.equal(await f('.hr-preview-section:last-child .hr-read-row').count(),4);
  if(name)await shot(name+'-inspect-day');
  await click('#attendanceNav');await wait('.hr-preview-section','단원 평가 완료');await safe();
  await click('#scheduleNav');await wait('.hr-preview-section','제출한 시간표');await safe();
  await selectTeacher('장하람');await openDate('2027-01-18');await wait('.hr-preview-section','유푸름');
  assert.equal(await f('.hr-read-row').count(),1);
  assert.ok(!(await f('#hoursBody').textContent()).includes('강하늘'));
  await click('#hoursHomeNav');await f('#hrTeacher').selectOption({label:'윤가람'});
  await wait('#hrTaskFoot','어제까지');assert.ok(!(await f('#hoursBody').textContent()).includes('유푸름'));
  assert.deepEqual(await page.evaluate(()=>[...new Set(window.inspectRequests)]),['hoursInspect']);
  await click('#hrExitInspect');await f('#hrReceiptTitle').waitFor();await size('desk restored');
  assert.equal(await f('#hoursHomeNav').isVisible(),false);
  await page.evaluate(()=>{window.inspectRequests=[];});
  await click('#hoursBoardNav');await f('#hrBoardTable').waitFor();await size('submission board');
  assert.equal(await f('#hrInspect').isVisible(),false);
  assert.equal(await f('[data-act="boardName"]:visible').count(),2);
  await click('#hrRequest');await wait('#hrRequestCount','0 / 2명');
  assert.equal(await f('#hrRequestSend').isDisabled(),true);
  await click('#hrRequestAll');await wait('#hrRequestSend','2명에게');await size('request dialog');
  await click('[data-recipient="1"]');await wait('#hrRequestCount','1 / 2명');
  await click('#hrRequestCancel');await f('[data-act="requestOne"]').first().click();
  await wait('#hrRequestCount','1 / 1명');await page.keyboard.press('Escape');
  await f('#hoursDialog').waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>[...new Set(window.inspectRequests)]),['hoursInspect','hoursRequestPreview']);
  await page.evaluate(()=>{window.inspectRequests=[];});
  const choose=async date=>click('[data-act="boardDay"][data-day="'+date+'"]:visible'+(width<=800?':not(th button)':''));
  const filter=s=>f('#hrBoardFilters [data-filter="'+s+'"]');
  const delivery=f('#hrBoardTable tbody .hr-delivery-cell');
  assert.deepEqual(await delivery.allTextContents(),['미발송','미발송']);
  await choose('2027-01-16');
  assert.deepEqual(await delivery.allTextContents(),['1/16 20:04읽음','1/17 10:25안 읽음']);
  await size('request read states');
  assert.equal(await filter('returned').locator('strong').textContent(),'1');
  assert.equal(await filter('empty').locator('strong').textContent(),'1');
  await filter('returned').click();
  assert.equal(await f('#hrRequest').isDisabled(),true);
  assert.equal(await f('[data-act="requestOne"]').count(),0);
  assert.equal(await f('[data-act="boardName"]:visible').count(),1);
  await f('#hrBoardSearch').fill('장하람');await wait('.hr-board-empty','검색 결과');
  await f('#hrBoardSearch').fill('윤');await f('[data-act="boardName"]').click();
  await wait('.hr-preview-section','수정 요청');await safe();await size('selected day');
  assert.equal(await f('[data-date-picker]').inputValue(),'2027-01-16');
  await click('#hrExitInspect');await f('#hrBoardTable').waitFor();
  assert.equal(await filter('returned').getAttribute('aria-pressed'),'true');
  assert.equal(await f('#hrBoardSearch').inputValue(),'윤');
  assert.deepEqual(await delivery.allTextContents(),['1/16 20:04읽음']);
  await f('#hrBoardSearch').fill('');
  await choose('2027-01-12');assert.equal(await filter('applied').locator('strong').textContent(),'1');
  await choose('2027-01-17');assert.equal(await filter('submitted').locator('strong').textContent(),'1');
  await filter('empty').click();
  await f('[data-act="boardCell"][data-day="2027-01-17"]:visible').click();
  await wait('.hr-preview-section','유푸름');await safe();
  assert.equal(await f('[data-date-picker]').inputValue(),'2027-01-17');
  await click('#hrExitInspect');await f('#hrBoardTable').waitFor();
  await btn('weekBack').click();await wait('#hrBoardTitle','1월 11일');
  await btn('boardToday').click();await wait('#hrBoardTitle','오늘');
  await f('#hrBoardDate').fill('2027-01-02');await wait('#hrBoardTitle','1월 2일');
  await choose('2026-12-29');assert.equal(await filter('empty').locator('strong').textContent(),'0');
  await wait('#hrBoardNotes','도입 전');await size('year boundary');
  assert.deepEqual(await page.evaluate(()=>[...new Set(window.inspectRequests)]),['hoursInspect']);
  await btn('boardToday').click();await wait('#hrBoardTitle','오늘');
  await click('#hrRequest');await click('#hrRequestAll');await click('#hrRequestSend');
  await wait('#hoursDialog','2명 발송');await click('#hrRequestDone');
  await wait('#hrBoardTable','안 읽음');
  assert.equal(await f('#hrBoardTable .hr-delivery-unread').count(),2);
  await size('request status after confirmation');
  await click('#hrRequest');await wait('#hoursDialog','오늘 요청 완료');await click('#hrRequestDone');
  await select('teacher');
  await page.evaluate(()=>document.getElementById('app').contentWindow.postMessage({
    channel:'timetable-handoff',type:'openHours',date:'2027-01-17'
  },'*'));
  await f('[data-date-picker]').waitFor();
  assert.equal(await f('[data-date-picker]').inputValue(),'2027-01-17');
  await page.close();
  console.log(`PASS ${width}x${height} dashboard, original date, submit, desk comparison`);
}

async function run(){
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHROMIUM_CHANNEL||'chrome',headless:true});
  try{
    if(!shots){
      await exercise(browser);
      await schedule(browser);
    }
    const sizes=[[1440,960,'desktop'],[390,844,'mobile'],[1784,1068,'user-1784']];
    if(!shots)sizes.push([320,690],[360,800],[375,812],[430,890],[768,1024],[820,930],[946,720],[1121,850],[1280,720]);
    for(const spec of sizes)await viewport(browser,...spec);
  }finally{
    await browser.close();
    if(issues.length)console.log(issues.slice(0,15));
  }
  assert.deepEqual(issues,[]);
  console.log('PASS renderer, offline request check and viewport geometry');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
