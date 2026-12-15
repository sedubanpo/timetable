'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openTimetablePage } = require('./timetable-page-fixture.cjs');

for (const file of ['Index.html', 'docs/index.html']) {
  test(file + ' toolbar clock, date navigation, HOME and logout placement', t => {
    const { window, document, evaluate, html } = openTimetablePage(file, t);
    window.TimetableAlimtalk = require('../assets/alimtalk-contract');
    let now = new Date(2026, 8, 17, 14, 5, 9);
    window.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [now.getTime()])); }
    };
    const clock = document.getElementById('digitalClock');
    window.updateClock();
    assert.equal(clock.querySelector('.clock-date').textContent, '9/17(목)');
    assert.equal(clock.querySelector('.clock-time').textContent, '14:05:09');
    now = new Date(2027, 0, 1);
    window.updateClock();
    assert.equal(clock.querySelector('.clock-date').textContent, '1/1(금)');

    now = new Date(2026, 8, 17);
    const select = document.getElementById('mainSheetSelector');
    const loads = [];
    evaluate("availableSheets=['9/18(금)','09/18(금)의 원본','9/17(목)','9/16(수)_직보의 원본','9/16(수)_직보']");
    select.replaceChildren(new window.Option('today','9/17(목)'));
    window.loadData = (...args) => loads.push(args);
    for (const offset of [1, -1, 0]) window.navigateDay(offset);
    assert.deepEqual(loads, ['9/16(수)_직보', '9/18(금)', '9/17(목)'].map(day => [day, false, true]));

    window.goHome();
    assert.equal(document.getElementById('mainPage').style.display, 'none');
    assert.equal(document.getElementById('loginGate').style.display, 'flex');
    let calendarOpens = 0;
    window.startAppAfterAuth = () => calendarOpens++;
    evaluate('authState.loggedIn = true');
    window.goHome();
    assert.equal(calendarOpens, 1);

    assert.equal(document.querySelectorAll('#teacherLogoutBtn').length, 1);
    assert.equal(document.querySelector('#loginGate #teacherLogoutBtn').getAttribute('onclick'), 'logoutTeacher()');
    assert.match(html, /\.toolbar-first-row #roleBadge\s*\{\s*display:none !important/);
    assert.match(html, /\.toolbar-first-row\s*\{[^}]*flex-wrap:wrap[^}]*overflow:visible/);
    for (const label of ['어제', '오늘', '내일']) {
      const button = document.querySelector('.nav-group [aria-label="' + label + '"]');
      assert.equal(button.firstElementChild.textContent, label);
      assert.equal(button.firstElementChild.nextElementSibling.tagName.toLowerCase(), 'svg');
    }
  });
}

for (const file of ['Index.html','docs/index.html']) {
  test(file + ' calendars filter backups only when a visible replacement exists', t => {
    const { window, document, evaluate } = openTimetablePage(file,t);
    window.TimetableAlimtalk = require('../assets/alimtalk-contract');
    evaluate(`authState={loggedIn:true,isMaster:true}; accessMode='all';
      availableSheets=['12/12(토)_원본','12/12(토)_직보','12/13(일)의 원본','12/14(월)','12/14(월)_특강','12/14(월)_직보의 원본','메모'];`);
    const loads=[];
    window.loadData = name => loads.push(name);
    const names = Array.from(window.populateMainSheetSelector());
    assert.deepEqual(names,['12/12(토)_직보','12/13(일)의 원본','12/14(월)','12/14(월)_특강']);
    window.handleDateClick('12-12');
    window.handleDateClick('12-13');
    assert.deepEqual(loads,['12/12(토)_직보','12/13(일)의 원본']);
    window.handleDateClick('12-14');
    assert.deepEqual([...document.querySelectorAll('#versionList .version-btn')].map(el=>el.textContent),['12/14(월)','특강']);
    assert.equal(evaluate('availableSheets.length'),7);
    evaluate(`teacherCalendarReady=true;authState.isMaster=false;
      teacherCalendarSheets=['12/12(토)_원본','12/12(토)_사본','12/14(월)_직보의 원본','12/14(월)_특강'];`);
    assert.deepEqual(Array.from(window.getNavigableSheetNames()),['12/12(토)_원본','12/14(월)_특강']);
    window.handleDateClick('12-12');
    assert.equal(loads.at(-1),'12/12(토)_원본');
    evaluate('authState.isLookup=true');
    assert(!window.getSheetSelectorNames().some(name=>/원본|사본/.test(name)));
  });
}

for (const file of ['Index.html','docs/index.html']) {
  test(file + ' arrows follow distinct lesson dates, excluding administrative tabs', t => {
    const {window,document,evaluate}=openTimetablePage(file,t);
    window.TimetableAlimtalk=require('../assets/alimtalk-contract');
    window.Date=class extends Date { constructor(...args){super(...(args.length?args:[2026,11,15]));} };
    evaluate(`authState={loggedIn:true,isMaster:true};
      availableSheets=['12월 11일 금요일 직보 정리','12/15(화)_직보','12/15(화)_특강',
        '2026 상담현황','12/16 지원 조사','12/16(수) 학교 일정','12/16(수) 직보 정리',
        '12/32(수)','1/2(토)','12/14(월)','12/17(목)'];`);
    const loads=[],alerts=[];
    window.loadData=n=>loads.push(n);
    window.alert=m=>alerts.push(m);
    const names=window.populateMainSheetSelector('12/15(화)_직보');
    assert.deepEqual([...names],['12/15(화)_직보','12/15(화)_특강','1/2(토)','12/14(월)','12/17(목)']);
    window.calendarRender();
    assert.equal(document.getElementById('calendarAux').childElementCount,0);
    for (const offset of [-1,0,-1,1]) window.navigateDay(offset);
    assert.deepEqual(loads,['12/17(목)','12/15(화)_직보','12/17(목)','12/14(월)']);
    document.getElementById('mainSheetSelector').value='12/17(목)';
    window.navigateDay(-1);
    assert.equal(loads.at(-1),'1/2(토)');
    document.getElementById('mainSheetSelector').value='1/2(토)';
    window.navigateDay(-1);
    assert.equal(loads.length,5);
    assert.equal(alerts.length,1);
  });
  test(file + ' empty search recovers on matching input and clear, desktop and mobile',t=>{
    const {window,document,evaluate}=openTimetablePage(file,t);
    evaluate('authState={loggedIn:true,isMaster:true}');
    document.getElementById('scheduleTable').innerHTML='<tr><td data-col-index="1"><div class="cell-inner"><div class="student-item">테스트강사T 가나다</div></div></td></tr>';
    document.getElementById('teacherMobileList').innerHTML='<div class="teacher-hour-card">테스트강사T 가나다</div>';
    const input=document.getElementById('searchInput'),empty=document.getElementById('scheduleSearchEmpty');
    for(const width of [1250,390]){
      window.innerWidth=width;
      for(const query of ['없는학생테스트123','가나다','테스트강사','없는학생테스트123']){
        input.value=query;
        window.searchTable();
        assert.equal(empty.hidden,!query.startsWith('없는'));
      }
      window.clearScheduleSearch();
      assert.equal(input.value,'');
      assert.equal(empty.hidden,true);
      assert.equal(document.activeElement,input);
    }
  });
}
