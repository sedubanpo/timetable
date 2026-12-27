import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { default: playwright } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const evidence = path.resolve(root, process.env.VISITOR_MAP_EVIDENCE_DIR || '.superloopy/sessions/visitor-map-20260908/evidence');
const baseline = process.argv.includes('--baseline');
fs.mkdirSync(evidence, { recursive: true });
const source = fs.readFileSync(path.join(root, 'docs/index.html'));
const server = http.createServer((req, res) => {
  const moduleName = req.url.split('?')[0].slice(1);
  if (['hub-start.mjs', 'hub-client.mjs'].includes(moduleName)) {
    res.setHeader('Content-Type', 'text/javascript'); res.end(fs.readFileSync(path.join(root, 'docs', moduleName))); return;
  }
  const assetPath=path.join(root,'docs',moduleName);
  if(moduleName && fs.existsSync(assetPath) && fs.statSync(assetPath).isFile()){res.setHeader('Content-Type',moduleName.endsWith('.js')?'text/javascript':moduleName.endsWith('.css')?'text/css':moduleName.endsWith('.webp')?'image/webp':'application/octet-stream');res.end(fs.readFileSync(assetPath));return;}
  res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(source);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await playwright.chromium.launch({ headless: true, channel: "chrome" });
const results = { browser: browser.version(), baseline, cases: {}, errors: [] };
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', reducedMotion: 'reduce' });
  await page.clock.install({time:new Date('2026-09-08T18:30:15+09:00')});
  await page.clock.pauseAt(new Date('2026-09-08T18:30:16+09:00'));
  page.on('pageerror', error => results.errors.push(error.message));
  await page.route('**/*', route => {
    const url = route.request().url();
    const asset = url.match(/^https:\/\/sedubanpo\.github\.io\/timetable\/assets\/(annex-[23]-directions\.png)$/);
    if (asset) return route.fulfill({ contentType:'image/png', body:fs.readFileSync(path.join(root,'docs/assets',asset[1])) });
    return url.startsWith('http://127.0.0.1:') ? route.continue() : route.abort();
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    authState = { loggedIn: true, isMaster: false, isLookup: true, teacherName: '', loginId: '2371' };
    accessMode = 'all'; currentSheetName = '9/8(화)'; availableSheets = [currentSheetName];
    applyRoleUi();
    document.getElementById('mainPage').style.display = 'flex';
    document.getElementById('introPage').style.display = 'none';
    document.getElementById('loginGate').style.display = 'none';
    window.qaLoadRooms = rooms => {
      lastData = { headers: rooms, grid: {18: rooms.map(() => ['개별 수학 검증강사T', '검증학생 검증중2'])}, version: String(Math.random()) };
      resetVisitorLookupIndexCache();
      document.getElementById('searchInput').value = '검증학생';
      visitorLookupLastKeyword = ''; searchTable(); renderVisitorLookupResults();
    };
    qaLoadRooms(['1강의실']);
  });
  results.cases.roomButtonTopRight = await page.locator('#roomOverviewBtn').evaluate(el=>{const r=el.getBoundingClientRect();return r.left>innerWidth/2&&r.right<=innerWidth&&r.width>r.height;});
  const prefix = baseline ? 'baseline' : 'after';
  await page.screenshot({ path: path.join(evidence, `${prefix}-desktop-room1.png`), fullPage: true });
  results.cases.svgPresent = await page.locator('.visitor-floorplan').count() === 1;
  results.cases.nineRooms = await page.locator('.visitor-floorplan [data-room]').count() === 9;
  results.cases.selectedRoute = await page.locator('.visitor-map-route').count() === 1;
  if (!baseline) {
    for (let room = 1; room <= 9; room++) {
      await page.evaluate(room => qaLoadRooms([`${room}강의실`]), room);
      results.cases[`room${room}Active`] = await page.locator(`.visitor-floorplan [data-room='${room}'].active`).count() === 1;
      results.cases[`room${room}Route`] = await page.locator('.visitor-map-route').count() === 1;
      results.cases[`room${room}DoorGeometry`] = await page.locator('.visitor-map-route').evaluate((el, room) => {
        const doors = {1:[465,200],2:[610,200],3:[735,200],4:[850,200],5:[875,230],6:[795,260],7:[655,260],8:[515,260],9:[185,335]};
        const start = el.getPointAtLength(0), end = el.getPointAtLength(el.getTotalLength());
        return Math.abs(start.x-330)<1 && Math.abs(start.y-230)<1 && Math.abs(end.x-doors[room][0])<1 && Math.abs(end.y-doors[room][1])<1;
      }, room);
    }
    for (const [name, keyword] of [['blank', ''], ['noResult', '없는학생']]) {
      await page.evaluate(keyword => { document.getElementById('searchInput').value = keyword; searchTable(); }, keyword);
      results.cases[`${name}NoRoute`] = await page.locator('.visitor-map-route').count() === 0;
    }
    for (const room of ['2관 1강의실', '3관 1강의실', '10강의실', '알수없음']) {
      await page.evaluate(room => qaLoadRooms([room]), room);
      results.cases[`${room}NoRoute`] = await page.locator('.visitor-map-route').count() === 0;
      if (room.includes('관')) results.cases[`${room}NoMainMap`] = await page.locator('.visitor-floorplan').count() === 0;
    }
    await page.evaluate(() => qaLoadRooms(['1강의실', '9강의실']));
    const oldRoute = await page.locator('.visitor-map-route').getAttribute('d');
    await page.locator('.visitor-lookup-card').nth(1).click();
    results.cases.lessonSwitchRetargets = oldRoute !== await page.locator('.visitor-map-route').getAttribute('d');
    await page.locator('.visitor-lookup-card').nth(0).focus();
    await page.keyboard.press('Enter');
    results.cases.keyboardEnterSelects = await page.locator('.visitor-lookup-card').nth(0).getAttribute('aria-pressed') === 'true';
    results.cases.keyboardFocusRetained = await page.locator('.visitor-lookup-card').nth(0).evaluate(el => el === document.activeElement);
    await page.locator('.visitor-lookup-card').nth(1).focus();
    await page.keyboard.press('Space');
    results.cases.keyboardSpaceSelects = await page.locator('.visitor-lookup-card').nth(1).getAttribute('aria-pressed') === 'true';
    results.cases.keyboardSpaceFocusRetained = await page.locator('.visitor-lookup-card').nth(1).evaluate(el => el === document.activeElement);
    results.cases.reducedMotionStatic = await page.locator('.visitor-map-route').evaluate(el => getComputedStyle(el).animationName === 'none');
    results.cases.sameMapPreserved = await page.evaluate(() => {const svg=document.querySelector('.visitor-floorplan');renderVisitorLookupResults();return svg===document.querySelector('.visitor-floorplan');});
    results.cases.liveRefreshKeepsMapAndFocus = await page.evaluate(() => {
      const svg = document.querySelector('.visitor-floorplan'), card = document.activeElement;
      lastData = {...lastData, version: 'new-revision'};
      resetVisitorLookupIndexCache();
      renderTable(lastData,true);
      return card.matches('.visitor-lookup-card') && card === document.activeElement && svg === document.querySelector('.visitor-floorplan');
    });
    results.cases.liveRefreshUpdatesChangedRoom = await page.evaluate(() => {
      const original = lastData;
      lastData = {...original, headers: ['1강의실','8강의실'], version:'room-moved'};
      resetVisitorLookupIndexCache();
      renderTable(lastData,true);
      const updated = !!document.querySelector('.visitor-floorplan [data-room="8"].active') &&
        document.querySelector('.visitor-lookup-card.active').textContent.includes('8강의실');
      lastData = original;
      resetVisitorLookupIndexCache();
      renderTable(lastData,true);
      return updated;
    });
    await page.screenshot({ path: path.join(evidence, 'after-desktop-room9.png'), fullPage: true });
    await page.evaluate(() => {visitorLookupTab='study';renderVisitorLookupResults();});
    results.cases.studyNoRoute = await page.locator('.visitor-map-route').count() === 0;
    await page.evaluate(() => {visitorLookupTab='today';renderVisitorLookupResults();});
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(evidence, `${prefix}-mobile.png`), fullPage: true });
  if (!baseline) {
    results.cases.mobileHeaderNoOverlap = await page.evaluate(() => {
      const home=document.querySelector('.lookup-header-toggle').getBoundingClientRect();
      const search=document.getElementById('searchInput').getBoundingClientRect();
      return home.right<=search.left || search.right<=home.left || home.bottom<=search.top || search.bottom<=home.top;
    });
    await page.locator('.visitor-floorplan').scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(evidence,'after-mobile-map.png')});
    results.cases.mobileMapReachable=await page.locator('.visitor-floorplan').isVisible();
  }
  if (!baseline) results.cases.mobileNoDocumentOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  if (!baseline) {
    for (const width of [1440,390]) {
      await page.setViewportSize({width,height:900});
      for (const annex of [2,3]) {
        await page.evaluate(annex => qaLoadRooms([annex+'관 1강의실']),annex);
        await page.locator('.visitor-annex-image').evaluate(img=>img.decode());
        results.cases[`annex${annex}Image${width}`] = await page.locator('.visitor-annex-image').evaluate((img,annex)=>img.naturalWidth>1000 && img.src.endsWith('annex-'+annex+'-directions.png'),annex);
        results.cases[`annex${annex}Fits${width}`] = await page.locator('.visitor-annex-image').evaluate(img=>img.getBoundingClientRect().width<=img.parentElement.clientWidth);
        results.cases[`annex${annex}Link${width}`] = (await page.locator('.visitor-annex-link').getAttribute('href')) === (await page.locator('.visitor-annex-image').getAttribute('src'));
        await page.locator('.visitor-annex-image').scrollIntoViewIfNeeded();
        await page.screenshot({path:path.join(evidence,`annex-${annex}-${width}.png`),fullPage:true});
      }
    }
    await page.evaluate(()=>{document.getElementById('searchInput').value='';searchTable();});
    results.cases.clearRemovesAnnexImage = await page.locator('.visitor-annex-image').count() === 0;
    await page.evaluate(()=>qaLoadRooms(['1강의실']));
    results.cases.mainRestoresSvg = await page.locator('.visitor-floorplan').count() === 1 && await page.locator('.visitor-annex-image').count() === 0;
  }
  results.cases.noPageErrors = results.errors.length === 0;
  fs.writeFileSync(path.join(evidence, `${prefix}-browser-results.json`), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  if (!baseline) for (const [name, passed] of Object.entries(results.cases)) assert.equal(passed, true, name);
} finally { await browser.close(); server.close(); }
