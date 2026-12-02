'use strict';

// Isolated fixture with real handoff UI and persistence code, using only synthetic lessons.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {createInterface} = require('node:readline');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');

async function run() {
  const fixture = spawn(process.execPath, ['scripts/handoff-ui-fixture.cjs'], {
    cwd:root, env:{...process.env,HANDOFF_FIXTURE_PORT:'0'}, stdio:['ignore','pipe','inherit']
  });
  const lines = createInterface({input:fixture.stdout});
  const closed = once(fixture,'exit');
  let browser;
  try {
    let url;
    for await (const line of lines) {
      url = line.match(/^Handoff synthetic fixture (http:\/\/127\.0\.0\.1:\d+)$/)?.[1];
      if (url) break;
    }
    assert(url, 'fixture failed to start');
    browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHROMIUM_CHANNEL});
    async function open(width,height) {
      const page = await browser.newPage({viewport:{width,height},timezoneId:'Asia/Seoul',locale:'ko-KR'});
      const errors=[];
      page.on('pageerror',error => errors.push(error.message));
      await page.route('**/*', route => route.request().url().startsWith(url+'/') ? route.continue() : route.abort());
      await page.goto(url);
      const frame=page.frameLocator('iframe');
      await frame.locator('#attendanceNav:enabled').click();
      await frame.locator('[data-att-id]').first().waitFor();
      return {page,frame,errors};
    }
    async function choose(frame,name) {
      await frame.locator('[data-att-id]').filter({hasText:name}).click();
      await frame.locator('#attName').filter({hasText:name}).waitFor();
    }
    async function enterDay(frame,day) {
      await frame.locator('#date').fill(day);
      await frame.locator('#date').press('Tab');
      await frame.locator('[data-att-id]').first().waitFor();
    }
    async function selectStatus(frame,status) {
      await frame.locator('.att-option').filter({hasText:status}).click();
      assert(await frame.getByRole('radio',{name:status,exact:true}).isChecked());
    }
    async function save(frame) {
      await frame.locator('#attSave:enabled').click();
      await frame.locator('#attFeedback').filter({hasText:'저장됨'}).waitFor();
    }
    async function shot(page,name) {
      if (!process.env.ATTENDANCE_SCREENSHOTS) return;
      await fs.mkdir(process.env.ATTENDANCE_SCREENSHOTS,{recursive:true});
      await page.locator('iframe').screenshot({path:path.join(process.env.ATTENDANCE_SCREENSHOTS,name+'.png')});
    }
    const {page,frame,errors} = await open(1360,860);
    const original='2026-12-01', makeup='2026-12-02';
    await enterDay(frame,original);
    await choose(frame,'윤하늘');
    for (const label of ['출석','지각','당일취소','결석예고','시간 변경','당취보충','결석보강','무료보충']) {
      assert.equal(await frame.getByRole('radio',{name:label,exact:true}).count(),1);
    }
    await selectStatus(frame,'당일취소');
    await frame.locator('#attNote').fill('연습용 취소 기록');
    await save(frame);
    await choose(frame,'정가람');
    await selectStatus(frame,'결석예고');
    await save(frame);
    await enterDay(frame,makeup);
    await choose(frame,'윤하늘');
    await selectStatus(frame,'당취보충');
    const link=frame.locator('#attLink');
    await link.locator('option').filter({hasText:original}).waitFor({state:'attached'});
    await link.selectOption({index:1});
    await frame.locator('#attNote').fill('지난 수업 90분 보충');
    await save(frame);
    await choose(frame,'정가람');
    await selectStatus(frame,'결석보강');
    await link.locator('option').filter({hasText:original}).waitFor({state:'attached'});
    assert.equal(await link.inputValue(),'','link remains optional even when a match exists');
    await save(frame);
    await choose(frame,'최여름');
    await selectStatus(frame,'지각');
    await frame.locator('#attNote').fill('16시 15분 도착');
    await frame.locator('#scheduleNav').click();
    await frame.locator('#attStay').click();
    assert.equal(await frame.locator('#attNote').inputValue(),'16시 15분 도착');
    await page.locator('#network').click();
    await frame.locator('#attSave').click();
    await frame.locator('#attSave').filter({hasText:'재시도'}).waitFor();
    await page.locator('#network').click();
    await save(frame);
    await frame.locator('#scheduleNav').click();
    await frame.locator('#attendanceNav:enabled').click();
    await choose(frame,'윤하늘');
    assert.equal(await frame.locator('#attNote').inputValue(),'지난 수업 90분 보충');
    assert((await link.inputValue()).includes(original));
    await shot(page,'desktop');
    const mobile=await open(390,844);
    await enterDay(mobile.frame,makeup);
    await shot(mobile.page,'mobile-list');
    await choose(mobile.frame,'윤하늘');
    assert.equal(await mobile.frame.locator('#attNote').inputValue(),'지난 수업 90분 보충');
    assert(await mobile.frame.getByRole('radio',{name:'당취보충',exact:true}).isChecked());
    await shot(mobile.page,'mobile-detail');
    assert.deepEqual([...errors,...mobile.errors],[]);
    console.log('PASS desktop/mobile: two optional link pairs, live roster, persisted note/status, guarded navigation and retry.');
  } finally {
    await browser?.close();
    fixture.kill();
    await closed;
  }
}

run().catch(error => {console.error(error);process.exitCode=1;});
