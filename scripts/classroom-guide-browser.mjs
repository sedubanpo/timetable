import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {default as path} from 'node:path';
import {fileURLToPath} from 'node:url';

const {default: playwright} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const docs = fileURLToPath(new URL('../docs/', import.meta.url));
const browser = await playwright.chromium.launch({channel:'chrome'});
try {
  const page = await browser.newPage({viewport:{width:1280,height:800}, timezoneId:'Asia/Seoul'});
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://localhost') return route.abort();
    const file = url.pathname.slice(1) || 'index.html';
    const mime = {'.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.webp':'image/webp'}[path.extname(file)];
    if (file === 'index.html' || /^(classroom-guide\.(css|js)|assets\/banpo-[\w-]+\.webp)$/.test(file)) {
      return route.fulfill({contentType:mime,body:await readFile(path.join(docs,file))});
    }
    return route.abort();
  });
  await page.clock.install({time:new Date('2026-12-02T16:00:00+09:00')});
  await page.goto('http://localhost/');
  await page.evaluate(() => {
    authState = {loggedIn:true,isMaster:false,isLookup:false,teacherName:'검증강사',loginId:'fixture'};
    accessMode = 'teacher';
    currentSheetName = '12/2(수)';
    document.getElementById('loginGate').style.display = 'none';
    document.getElementById('introPage').style.display = 'none';
    document.getElementById('mainPage').style.display = 'flex';
    const headers = ['1관-4강의실', ...Array.from({length:9}, (_,i) => '2관' + (i % 2 ? ' ' : '-') + (i + 1) + '강의실'), '3관 1강의실','교무실'];
    lastData = {headers,grid:{16:headers.map(() => ['영어\t개별\t검증강사T','가학생 가상중1 정규'])}};
    renderTable(lastData, false);
  });
  const dialog = page.locator('#classroomGuideDialog');
  const grid = page.locator('#scheduleTable');
  assert.equal(await grid.locator('.room-guide-button').count(), 11);
  for (const [hall,room] of [['1관',4],['3관',1],...Array.from({length:9},(_,i)=>['2관',i+1])]) {
    const title = hall + ' ' + room + '강의실 안내';
    const opener = grid.getByRole('button',{name:title,exact:true});
    await opener.click();
    assert.equal(await dialog.getByRole('heading',{level:2}).innerText(),title);
    const image = dialog.locator('img');
    await image.evaluate(img => img.decode());
    assert.equal(await image.getAttribute('src'), 'http://localhost/assets/' + (hall === '2관' ? 'banpo-hall-2-floor.webp' : 'banpo-campus-map.webp'));
    if (hall === '2관') {
      assert.equal(await dialog.locator('svg text').first().textContent(),room+'강의실');
      const end = await dialog.locator('.room-guide-route').evaluate(p => {
        const end = p.getPointAtLength(p.getTotalLength());
        return [Math.round(end.x),Math.round(end.y)];
      });
      const doors = [[617,1184],[617,1069],[385,773],[382,612],[380,482],[610,320],[727,380],[763,538],[748,613]];
      assert.deepEqual(end, doors[room-1]);
    } else {
      assert((await dialog.locator('svg text').textContent()).includes(hall));
    }
    if (hall!=='2관' || room===5) {
      if (process.env.GUIDE_CAPTURE) await dialog.screenshot({path:path.join(process.env.GUIDE_CAPTURE,hall+'.png')});
      await dialog.getByRole('button',{name:'지도 확대'}).click();
      assert.equal(await dialog.locator('.room-map-zoom').getAttribute('aria-pressed'),'true');
      await dialog.getByRole('button',{name:'지도 축소'}).click();
    }
    await page.keyboard.press('Escape');
    assert(!(await dialog.isVisible()));
    assert(await opener.evaluate(el => el === document.activeElement));
  }
  // The occupancy page uses its own selected date and room projection.
  await page.evaluate(() => {
    roomOverviewSheet = currentSheetName;
    roomOverviewData = {rooms:['2관-7강의실'],rows:[{hour:16,cells:[{
      occupied:true,lessons:[{own:true,teacher:'검증강사',subject:'영어'}]
    }]}]};
    document.getElementById('roomOverviewPage').hidden = false;
    renderRoomOverview();
  });
  await page.locator('#roomOverviewTable').getByRole('button',{name:'2관 7강의실 안내'}).click();
  assert.equal(await dialog.locator('sedu-room-map').getAttribute('room'),'7강의실');
  await dialog.getByRole('button',{name:'닫기'}).click();
  await page.evaluate(()=>closeRoomOverview(false));
  await page.setViewportSize({width:360,height:720});
  await page.evaluate(() => {
    lastData = {headers:['2관-5강의실','1관-9강의실'],grid:{16:[['영어\t개별\t검증강사T','가학생 가상중1 정규'],['영어\tZoom\t검증강사T','나학생 가상중1 오늘만']]}};
    teacherMobileSimpleView = true;
    renderTable(lastData,false);
  });
  for (const simple of [true,false]) {
    const mobile = page.locator('#teacherMobileList');
    if (!simple) await mobile.locator('.teacher-mobile-view-toggle').click();
    const opener = mobile.getByRole('button',{name:'2관 5강의실 안내'});
    assert.equal(await mobile.locator('.room-guide-button').count(),1);
    await opener.click();
    const rect = await dialog.boundingBox();
    assert(rect.x>=0 && rect.x+rect.width<=360 && rect.y>=0 && rect.y+rect.height<=721);
    assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if (simple && process.env.GUIDE_CAPTURE) await dialog.screenshot({path:path.join(process.env.GUIDE_CAPTURE,'mobile.png')});
    await page.evaluate(()=>renderTeacherMobileView(lastData));
    await dialog.getByRole('button',{name:'닫기'}).click();
    await page.waitForFunction(()=>document.activeElement?.matches('#teacherMobileList [data-guide-hall="2관"][data-guide-room="5강의실"]'));
  }
  const lookups = await page.evaluate(() => {
    const item = {room:'2관 5강의실',classType:'개별'};
    const current = renderVisitorLookupRoomMap(item,[]);
    const remote = renderVisitorLookupRoomMap({...item,classType:'비대면 1:1'},[]);
    const first = renderVisitorLookupRoomMap({...item,room:'1관-4강의실'},[]);
    currentSheetName = '12/1(화)';
    return {current,remote,first,old:renderVisitorLookupRoomMap(item,[])};
  });
  assert.match(lookups.current, /<sedu-room-map hall="2관" room="5강의실">/);
  assert.match(lookups.first, /data-guide-hall="1관"/);
  assert.match(lookups.remote, /비대면 수업/);
  assert.doesNotMatch(lookups.remote, /sedu-room-map|directions.png/);
  assert.match(lookups.old, /annex-2-directions.png/);
  await page.evaluate(() => {
    authState.isLookup = true;
    currentSheetName = '12/2(수)';
    lastData = {headers:['1관-4강의실','2관-6강의실'],grid:{16:[['수학\t개별\t검증강사T','가학생 가상중1 정규'],[]],17:[[],['영어\t개별\t검증강사T','가학생 가상중1 정규']]}};
    resetVisitorLookupIndexCache();
    document.getElementById('searchInput').value = '가학생';
    renderTable(lastData,false);
  });
  await page.locator('.visitor-lookup-card').nth(1).click();
  const inline = page.locator('#visitorLookupMapHost');
  await inline.locator('sedu-room-map img').evaluate(img=>img.decode());
  await inline.getByRole('button',{name:'2관 6강의실 안내'}).click();
  assert.equal(await dialog.locator('.room-guide-route').getAttribute('d'),await inline.locator('.room-guide-route').getAttribute('d'));
  assert.notEqual(await dialog.locator('marker').getAttribute('id'),await inline.locator('marker').getAttribute('id'));
  await page.keyboard.press('Escape');
  assert.deepEqual(errors,[]);
  console.log('Passed campus highlights, nine classroom doors, keyboard focus, mobile lesson views, remote classes and dated visitor maps.');
} finally {
  await browser.close();
}
