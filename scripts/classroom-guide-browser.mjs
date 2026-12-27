import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {default as path} from 'node:path';
import {fileURLToPath} from 'node:url';

const {default: playwright} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const docs = fileURLToPath(new URL('../docs/', import.meta.url));
const hallLocations = {
  '1관': '덕성빌딩 5층', '2관': '덕성빌딩 4층', '3관': '반포쇼핑타운 2동 5층'
};
const hallThreeDirections = 'https://app.notion.com/p/3-3b3d8b6280e780c78fadda35b0a11b00?source=copy_link';
const browser = await playwright.chromium.launch({channel:'chrome'});
try {
  const page = await browser.newPage({viewport:{width:1280,height:800}, timezoneId:'Asia/Seoul',reducedMotion:'no-preference'});
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://localhost') return route.abort();
    const file = url.pathname.slice(1) || 'index.html';
    const mime = {'.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.webp':'image/webp'}[path.extname(file)];
    if (file === 'index.html' || /^(visitor-kiosk\.(css|js)|classroom-guide\.(css|js)|classroom-itinerary\.js|assets\/banpo-[\w-]+\.webp)$/.test(file)) {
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
    assert.equal(await dialog.getByRole('heading',{level:3}).innerText(),hallLocations[hall]);
    assert.equal(await dialog.locator('.room-map-address').innerText(),hall === '3관' ? '서울 서초구 신반포로 165' : '서울 서초구 반포대로 300');
    const guideText = dialog.locator('h2, h3, h4, .room-map-address, .room-map-step, li');
    assert(await guideText.evaluateAll(elements => elements.every(el => {
      const style = getComputedStyle(el);
      return style.fontFamily.split(',')[0].includes('Apple SD Gothic Neo') && Number(style.fontWeight) >= 700;
    })));
    const directions = dialog.getByRole('link',{name:'3관 가시는 길 (새 탭)',exact:true});
    assert.equal(await directions.count(),hall === '3관' ? 1 : 0);
    if (hall === '3관') {
      assert.equal(await directions.getAttribute('href'),hallThreeDirections);
      assert.equal(await directions.getAttribute('target'),'_blank');
      assert.match(await directions.getAttribute('rel'),/\bnoopener\b/);
      assert.match(await dialog.locator('.room-map-step').innerText(),/5층/);
    }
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
      const shades = dialog.locator('.room-guide-lights [data-room]');
      assert.deepEqual(await shades.evaluateAll(nodes=>nodes.map(el=>Number(el.dataset.room))),[1,2,3,4,5,6,7,8,9].filter(n=>n!==room));
      if (room===5) {
        const phases = await dialog.locator('.room-map-art').evaluate(art=>{
          const lights=art.querySelector('.room-guide-lights'), path=art.querySelector('.room-guide-route');
          const animations=art.getAnimations({subtree:true});
          const walk=path.getAnimations()[0].effect.getTiming().duration;
          return [0,walk/2,walk,walk+500].map(ms=>{
            animations.forEach(a=>{a.pause();a.currentTime=ms;});
            return [parseFloat(getComputedStyle(path).strokeDashoffset),Number(getComputedStyle(lights).opacity)];
          });
        });
        assert.deepEqual(phases[0],[1,0]);
        assert(phases[1][0]>0 && phases[1][0]<1 && phases[1][1]===0);
        assert.deepEqual(phases[2],[0,0]);
        assert.deepEqual(phases[3],[0,.69]);
      }
    } else {
      assert.equal(await dialog.locator('svg text').textContent(),hall + ' · ' + hallLocations[hall]);
      assert(await dialog.locator('svg text').evaluate(label => {
        const text = label.getBBox(), box = label.previousElementSibling.getBBox();
        return text.x >= box.x && text.x + text.width <= box.x + box.width;
      }));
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
    lastData = {headers:['1관-4강의실','2관-6강의실','3관-1강의실'],grid:{
      16:[['수학\t개별\t검증강사T','가학생 가상중1 정규'],[],[]],
      17:[[],['영어\t개별\t검증강사T','가학생 가상중1 정규'],[]],
      18:[[],[],['국어\t개별\t검증강사T','가학생 가상중1 정규']]
    }};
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
  await page.locator('.visitor-lookup-card').nth(2).click();
  assert.equal(await inline.getByRole('heading',{level:3}).innerText(),hallLocations['3관']);
  assert.equal(await inline.getByRole('link',{name:'3관 가시는 길 (새 탭)'}).getAttribute('href'),hallThreeDirections);
  await inline.getByRole('button',{name:'3관 1강의실 안내'}).click();
  assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  const directions = dialog.getByRole('link',{name:'3관 가시는 길 (새 탭)'});
  const linkBox = await directions.boundingBox();
  assert(linkBox && linkBox.x >= 0 && linkBox.x + linkBox.width <= 360 && linkBox.height >= 44);
  // Exercise the new tab without a network dependency on Notion.
  await page.context().route(hallThreeDirections,route => route.fulfill({body:'Directions',contentType:'text/plain'}));
  const [directionsPage] = await Promise.all([page.waitForEvent('popup'),directions.click()]);
  await directionsPage.waitForLoadState();
  assert.equal(directionsPage.url(),hallThreeDirections);
  assert(await dialog.isVisible());
  assert.equal(await dialog.locator('.room-guide-itinerary').count(),0);
  await directionsPage.close();
  await verifyTeacherRoutes(page,dialog);
  assert.deepEqual(errors,[]);
  console.log('Passed arrival lighting, teacher itineraries, campus transfers, nine classroom doors, mobile and visitor guides.');
} finally {
  await browser.close();
}

async function verifyTeacherRoutes(page,dialog) {
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:1280,height:800});
  await page.evaluate(() => {
    authState={loggedIn:true,isMaster:false,isLookup:false,teacherName:'검증강사',loginId:'fixture'};
    accessMode='teacher';
    document.getElementById('searchInput').value='';
    const headers=['1관-4강의실','2관-5강의실','2관-6강의실','3관-1강의실','본관 2강의실','3관 2강의실','1관 8강의실','2관 5강의실'];
    const grid={};
    function put(h,col,teacher='검증강사',status='정규',type='개별') {
      grid[h] ||= headers.map(()=>[]);
      grid[h][col].push('영어\t'+type+'\t'+teacher+'T','가학생 가상중1 '+status);
    }
    put(12,1,'다른강사'); put(13,0,'다른강사'); put(13,6,'검증강사','휴강');
    put(14,0); put(15,0); put(16,1); put(17,2,'검증강사','오늘만 17:20–18:00');
    put(18,3); put(19,5); put(20,7); put(21,0); put(22,4);
    put(16,6,'검증강사','정규','Zoom'); put(16,6,'공동강사'); put(18,6,'검증강사','결석예고'); put(19,6,'검증강사','당일취소');
    lastData={headers,grid,version:'route-test'};
    renderTable(lastData,false);
  });
  const main = page.locator('#scheduleTable');
  assert.deepEqual(await page.evaluate(()=>teacherMobileLessons(lastData,'2026-12-02').get(16).filter(lesson=>lesson.room==='1관 8강의실').map(lesson=>lesson.teacher)),['검증강사','공동강사']);
  const nav = dialog.locator('.room-guide-stops');
  const heading = dialog.locator('.room-map-directions h4');
  const way = dialog.locator('.room-guide-route');
  const endpoints = () => way.evaluate(path => [0,path.getTotalLength()].map(length=>{
    const p=path.getPointAtLength(length); return [Math.round(p.x),Math.round(p.y)];
  }));
  await main.getByRole('button',{name:'2관 6강의실 안내'}).click();
  assert.equal(await nav.locator('button').count(),8);
  assert.equal(await nav.locator('time').first().innerText(),'14:00–16:00');
  assert.equal(await nav.locator('button[aria-current] time').innerText(),'17:20–18:00');
  assert.equal(await heading.innerText(),'2관 5강의실 → 2관 6강의실');
  assert.deepEqual(await endpoints(),[[380,482],[610,320]]);
  assert(!(await way.getAttribute('d')).includes('506 1378'));
  assert.equal(await nav.getByText('1관 8강의실',{exact:true}).count(),0);
  assert.equal(await dialog.getByRole('combobox').count(),0);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.waitForFunction(()=>matchMedia('(prefers-reduced-motion: reduce)').matches && getComputedStyle(document.querySelector('#classroomGuideBody .room-guide-lights')).opacity === '0.69');
  const motion = await dialog.locator('.room-map-art').evaluate(art=>({
    animations:art.getAnimations({subtree:true}).length,
    opacity:Number(getComputedStyle(art.querySelector('.room-guide-lights')).opacity),
    trace:parseFloat(getComputedStyle(art.querySelector('.room-guide-route')).strokeDashoffset)
  }));
  assert.deepEqual(motion,{animations:0,opacity:.69,trace:0});
  if (process.env.GUIDE_CAPTURE) await dialog.screenshot({path:path.join(process.env.GUIDE_CAPTURE,'teacher-floor.png')});

  await nav.getByRole('button',{name:/18:00–19:00/}).click();
  assert.equal(await heading.innerText(),'2관 6강의실 → 3관 1강의실');
  assert.match(await dialog.locator('.room-map-directions ol').innerText(),/덕성빌딩 4층 6강의실.*반포쇼핑타운 2동.*신반포로 165/s);
  assert.equal(await dialog.getByRole('button',{name:'출발 강의실',exact:true}).getAttribute('aria-pressed'),'true');
  assert.deepEqual(await endpoints(),[[610,320],[506,1378]]);
  assert.equal(await dialog.locator('.room-guide-lights').count(),0);
  await dialog.getByRole('button',{name:'건물 간 이동'}).click();
  assert.deepEqual(await dialog.locator('.room-map-art svg text').allTextContents(),['출발 · 2관 덕성빌딩 4층','도착 · 3관 반포쇼핑타운 2동 5층']);
  await nav.getByRole('button',{name:/19:00–20:00/}).click();
  assert.equal(await heading.innerText(),'3관 1강의실 → 3관 2강의실');
  assert.match(await dialog.locator('.room-map-step').innerText(),/5층에서 1강의실 문을 나와 2강의실/);
  await nav.getByRole('button',{name:/20:00–21:00/}).click();
  assert.equal(await heading.innerText(),'3관 2강의실 → 2관 5강의실');
  assert.equal(await dialog.getByRole('button',{name:'건물 간 이동'}).getAttribute('aria-pressed'),'true');
  assert.match(await dialog.locator('.room-map-art').getAttribute('aria-label'),/반포쇼핑타운 2동에서 덕성빌딩/);
  if (process.env.GUIDE_CAPTURE) await dialog.screenshot({path:path.join(process.env.GUIDE_CAPTURE,'teacher-campus.png')});
  await dialog.getByRole('button',{name:'도착 강의실'}).click();
  assert.deepEqual(await endpoints(),[[506,1378],[380,482]]);
  await nav.getByRole('button',{name:/21:00–22:00/}).click();
  assert.match(await dialog.locator('.room-map-directions ol').innerText(),/덕성빌딩 4층에서 5층으로 올라가세요/);
  await dialog.getByRole('button',{name:'도착 강의실'}).click();
  assert.deepEqual(await endpoints(),[[298,430],[850,200]]);
  await nav.getByRole('button',{name:/22:00–23:00/}).click();
  assert.deepEqual(await endpoints(),[[850,200],[610,200]]);
  await nav.getByRole('button',{name:/16:00–17:00/}).click();
  assert.match(await dialog.locator('.room-map-directions ol').innerText(),/덕성빌딩 5층에서 4층으로 내려가세요/);
  assert.deepEqual(await endpoints(),[[850,200],[298,430]]);
  await dialog.getByRole('button',{name:'닫기'}).click();

  await page.evaluate(()=>{
    authState.isMaster=true; accessMode='admin';
    renderTable(lastData,false);
  });
  await main.getByRole('button',{name:'1관 4강의실 안내'}).click();
  const teachers=dialog.getByRole('combobox',{name:'이동 경로를 확인할 강사'});
  assert.equal(await teachers.inputValue(),'');
  await teachers.selectOption('다른강사');
  assert.equal(await nav.locator('button').count(),2);
  assert.equal(await heading.innerText(),'2관 5강의실 → 1관 4강의실');
  await dialog.getByRole('button',{name:'닫기'}).click();

  await page.setViewportSize({width:360,height:720});
  await page.evaluate(()=>{
    authState.isMaster=false; accessMode='teacher'; teacherMobileSimpleView=true;
    renderTable(lastData,false);
  });
  const mobile=page.locator('#teacherMobileList');
  for (const simple of [true,false]) {
    if (!simple) await mobile.locator('.teacher-mobile-view-toggle').click();
    const card=mobile.locator(simple?'.teacher-simple-hour-card':'.teacher-hour-card').filter({hasText:/20:00 [~-] 21:00/});
    await card.getByRole('button',{name:'2관 5강의실 안내'}).click();
    assert.equal(await nav.locator('button[aria-current] time').innerText(),'20:00–21:00');
    assert.equal(await heading.innerText(),'3관 2강의실 → 2관 5강의실');
    assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert(await nav.locator('button[aria-current]').evaluate(button=>{
      const item=button.getBoundingClientRect(), list=button.closest('ol').getBoundingClientRect();
      return item.left>=list.left && item.right<=list.right;
    }));
    if (simple && process.env.GUIDE_CAPTURE) await dialog.screenshot({path:path.join(process.env.GUIDE_CAPTURE,'teacher-mobile.png')});
    await page.evaluate(()=>renderTeacherMobileView(lastData));
    await dialog.getByRole('button',{name:'닫기'}).click();
    await page.waitForFunction(()=>document.activeElement?.dataset.guideMinute === '1200');
  }

  await page.setViewportSize({width:1280,height:800});
  await page.evaluate(()=>{
    const lesson=['영어\t개별\t검증강사T','가학생 가상중1 정규'];
    lastData={headers:['1관 1강의실','2관 5강의실','2관 6강의실','3관 1강의실'],version:'conflict',grid:{
      13:[lesson,[],[],[]],14:[[],lesson,lesson,[]],15:[[],[],[],lesson]
    }};
    renderTable(lastData,false);
  });
  await main.getByRole('button',{name:'3관 1강의실 안내'}).click();
  assert.match(await dialog.getByRole('status').innerText(),/겹치는 수업/);
  assert.equal(await dialog.locator('sedu-room-map').getAttribute('from-room'),null);
  await page.evaluate(()=>{
    lastData={...lastData,version:'fixed',grid:{...lastData.grid,14:[[],lastData.grid[14][1],[],[]]}};
    updateTeacherRoomGuide(document.getElementById('classroomGuideDialog'),true);
  });
  assert.equal(await heading.innerText(),'2관 5강의실 → 3관 1강의실');
  assert.equal(await nav.locator('button[aria-current] time').innerText(),'15:00–16:00');
  await page.evaluate(()=>{
    currentSheetName='12/3(목)';
    updateTeacherRoomGuide(document.getElementById('classroomGuideDialog'),true);
  });
  assert(!await dialog.isVisible());
  const campuses=await page.evaluate(()=>{
    const host=document.createElement('div');
    document.body.append(host);
    const stages=(from,to)=>{
      host.innerHTML=classroomGuideMap({hall:to,room:'1강의실'},{hall:from,room:'2강의실'});
      return [...host.querySelectorAll('.room-map-segments button')].map(button=>button.textContent);
    };
    const pairs=[stages('1관','3관'),stages('3관','1관')];
    host.remove();
    return pairs;
  });
  assert.deepEqual(campuses,[['출발 강의실','건물 간 이동'],['건물 간 이동','도착 강의실']]);
}
