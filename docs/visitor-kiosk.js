// Public monitor only. All reads use the existing timetable client with the current
// lookup account. Names stay in this tab, never in logs, storage or request URLs.
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const idleLimit = 30000;
  const pollEvery = 60000, catalogEvery = 300000;
  const pad = n => String(n).padStart(2,'0');
  function korea(now = Date.now()) {
    const local = new Date(Number(now) + 9*3600000);
    const year = local.getUTCFullYear(), month = local.getUTCMonth()+1, day = local.getUTCDate();
    const weekday = '일월화수목금토'[local.getUTCDay()];
    const hour = local.getUTCHours(), minute = local.getUTCMinutes(), second = local.getUTCSeconds();
    return {date:year+'-'+pad(month)+'-'+pad(day), key:month+'-'+day, weekday, hour, minute,
      label:month+'월 '+day+'일 ('+weekday+')', time:pad(hour)+':'+pad(minute), second:pad(second)};
  }
  function daySheet(names, today) {
    const candidates = [...new Set(names)].filter(name => {
      if (typeof name !== 'string' || isLookupHiddenSheetName(name)) return false;
      // Never publish a uniquely named draft, old weekday, or administrative tab.
      const match = name.trim().match(/^(\d{1,2})\/(\d{1,2})(?:\s*\(([일월화수목금토])(?:요일)?\))?(?:\s*_?\s*직보)?$/);
      return !!match && Number(match[1])+'-'+Number(match[2]) === today.key && (!match[3] || match[3] === today.weekday);
    });
    return {sheet:candidates.length === 1 ? candidates[0] : '', ambiguous:candidates.length > 1};
  }

  let monitor = null;
  let marker = null;
  let idleUntil = 0, composing = false, choice = '', selection = '', selectedStudy = '', manualRoom = '';
  let selectionExplicit = false, pendingQuery = false;
  let lastLessonSignature = '', changedUntil = 0, idleTimer = 0;
  const isCurrent = state => state === monitor && isLookupViewActive() && state.session === getScheduleSessionKey() &&
    state.login === timetableLoginSequence && state.day === korea().date;
  function status() {
    const node = byId('visitorSync'), button = byId('visitorRetry');
    if (!node || !isLookupViewActive()) return;
    const state = monitor;
    const saved = snapshotView?.savedAt;
    const checked = state?.verifiedAt ? korea(state.verifiedAt).time : '';
    const labels = {
      waiting:'오늘 시간표 준비 중', ambiguous:'오늘 시간표 확인 필요',
      pending:'오늘 시간표 확인 중', offline:checked ? checked+' 확인 · 재연결 중' : '시간표 재연결 중',
      denied:'로그인 확인 필요', stale:'시간표 변경 확인 중'
    };
    const text = saved ? korea(saved).time+' 저장본 · 변경 주의' :
      labels[state?.mode] || (checked ? checked+' 시간표 확인' : '시간표 기준');
    if (node.textContent !== text) node.textContent = text;
    node.dataset.state = saved ? 'backup' : state?.mode || 'ready';
    button.hidden = !state || (!saved && ['ready','pending','stale'].includes(state.mode));
    button.disabled = !!state?.pending;
    const overview = byId('roomOverviewBtn');
    if (overview) overview.disabled = !!state && !hasGrid();
  }
  function hasGrid() {
    if (!lastData?.grid || lastData.version === 'ERROR' || !lastData.headers?.length) return false;
    roomData();
    return assigned;
  }
  function reliable() {
    return hasGrid() && !snapshotView && (!monitor || (isCurrent(monitor) && monitor.mode === 'ready' &&
      Date.now()-monitor.verifiedAt < 3*pollEvery));
  }
  function refreshView() {
    if (!isLookupViewActive()) return;
    status();
    if (!visitorLookupShowFullDay) renderVisitorLookupResults();
    if (!byId('roomOverviewPage').hidden && monitor) drawOverview();
  }
  // Retire the previous day's requests, selection, tables and caches together.
  // Even a late grid/snapshot response must not resurrect a previous date.
  function clearGrid() {
    ++scheduleLoadSequence;
    scheduleInFlight = null;
    if (pollingTimer) clearInterval(pollingTimer);
    pollingTimer = null;
    deferredScheduleCheck = null;
    lastData = null;
    analyzed = roomIndex = null;
    lastSuccessfulSchedule = null;
    snapshotView = null;
    currentSheetName = '';
    currentVersion = '';
    clientCache = {};
    resetVisitorLookupIndexCache();
    closeAccess();
    byId('classroomGuideDialog')?.close();
    closeRoomOverview(false);
    clearVisitorLookupReturnTimer();
    visitorLookupShowFullDay = false;
    document.body.classList.remove('visitor-lookup-show-full');
    byId('scheduleTable').replaceChildren();
    byId('teacherMobileList').replaceChildren();
    byId('mobileLoading').style.display = byId('loading').style.display = 'none';
    byId('refreshBtn').classList.remove('spinning');
    setSnapshotNotice(null);
    setScheduleUpdateNotice('');
    byId('searchInput').placeholder = '이름을 입력하세요';
    resetSearch(false);
  }
  function newDay() {
    const state = monitor = {day:korea().date, login:timetableLoginSequence, session:getScheduleSessionKey(),
      mode:'pending', pending:null, verifiedAt:0, lastAttempt:0, nextCatalog:0};
    clearGrid();
    refreshView();
    focusSearch();
    return state;
  }
  function start() {
    byId('introPage').style.display = 'none';
    byId('introLoading').style.display = 'none';
    byId('mainPage').style.display = 'flex';
    newDay();
    lastClockMinute = -1;
    updateClock();
    return check();
  }
  function stop() {
    if (!monitor && !marker) return;
    monitor = null;
    closeAccess();
    resetSearch(false);
    analyzed = roomIndex = null;
    if (marker) {
      const field = byId('searchInput');
      field.value = '';
      field.removeAttribute('autocomplete');
      field.removeAttribute('spellcheck');
      field.setAttribute('aria-label','학생 또는 강사 검색');
      field.removeAttribute('aria-controls');
      marker.replaceWith(field);
      marker = null;
    }
    byId('visitorLookupPane').replaceChildren();
    byId('roomOverviewBtn').disabled = false;
    resetVisitorLookupIndexCache();
    visitorPortraits = Object.create(null);
    visitorPortraitKey = '';
    visitorBanner = null;
  }
  function accepted(data) {
    const state = monitor;
    if (!state || !isCurrent(state)) return;
    if (!data || data.error || !hasGrid()) {
      byId('classroomGuideDialog')?.close();
      closeAccess();
      if (visitorLookupShowFullDay) setVisitorLookupFullDay(false);
      closeRoomOverview(false);
      state.mode = 'waiting';
      state.nextCatalog = 0;
    } else if (!snapshotView) {
      state.verifiedAt = Date.now();
      state.mode = 'ready';
    }
    status();
  }
  function failed(error) {
    if (!monitor || !isCurrent(monitor)) return;
    if (/AUTH|FORBIDDEN|BLOCKED|권한|로그인/i.test(String(error?.message))) {
      clearGrid();
      monitor.mode = 'denied';
    } else {
      monitor.mode = 'offline';
    }
    monitor.nextCatalog = 0;
    refreshView();
  }
  async function readToday(state, force) {
    if (!currentSheetName || force || Date.now() >= state.nextCatalog) {
      const names = await callServer('getSheetNames',[]);
      if (!isCurrent(state)) return;
      if (!Array.isArray(names) || names.some(n => typeof n !== 'string' || /^ERROR/.test(n))) throw Error('NO_CATALOG');
      const {sheet,ambiguous} = daySheet(names,korea());
      state.nextCatalog = Date.now()+catalogEvery;
      availableSheets = names;
      sheetMap = buildSheetMapFromNames(names);
      if (!sheet) {
        if (currentSheetName || lastData) clearGrid();
        state.mode = ambiguous ? 'ambiguous' : 'waiting';
        state.verifiedAt = 0;
        return;
      }
      if (sheet !== currentSheetName) {
        if (currentSheetName) clearGrid();
        state.mode = 'pending';
        state.verifiedAt = 0;
        currentSheetName = sheet;
        refreshView();
      }
    }
    const sheet = currentSheetName;
    if (!force && hasGrid() && !snapshotView) {
      const args = /^content-v1-[0-9a-f]{64}$/.test(currentVersion) ? [sheet,currentVersion] : [sheet];
      const revision = await callServer('checkDataVersion',args);
      if (!isCurrent(state) || sheet !== currentSheetName) return;
      if (!revision || revision === 'ERROR') throw Error('NO_REVISION');
      if (String(revision) === currentVersion) {
        state.mode = 'ready';
        state.verifiedAt = Date.now();
        return;
      }
      state.mode = 'stale';
      refreshView();
    }
    // A changed revision is read through the lookup transport. No staff identity,
    // teacher audit, snapshot write, attendance update or notification is involved.
    await loadData(sheet,true,{preferServerCache:!force, visitorRead:true});
  }
  function check(force = false) {
    if (!monitor || !isLookupViewActive() || document.hidden) return;
    const state = isCurrent(monitor) ? monitor : newDay();
    if (state.pending) return state.pending;
    state.lastAttempt = Date.now();
    state.pending = readToday(state,force).catch(error => {
      if (isCurrent(state)) failed(error);
    }).finally(() => {
      state.pending = null;
      if (isCurrent(state)) refreshView();
    });
    status();
    return state.pending;
  }
  function tick(wake = false) {
    if (!isLookupViewActive() || document.hidden) return;
    if (idleUntil && Date.now() >= idleUntil) resetSearch(true);
    else if (idleUntil) countdown();
    if (changedUntil && Date.now() >= changedUntil) { changedUntil = 0; render(); }
    if (visitorLookupShowFullDay && visitorLookupReturnEndsAt && Date.now() >= visitorLookupReturnEndsAt) setVisitorLookupFullDay(false);
    const state = monitor;
    if (!state) return;
    const elapsed = Date.now()-state.lastAttempt;
    if (!isCurrent(state) || elapsed < 0 || elapsed >= pollEvery || (wake && (elapsed >= 5000 || state.mode === 'offline'))) {
      if (isCurrent(state) && state.mode === 'ready' && state.verifiedAt && Date.now()-state.verifiedAt >= 3*pollEvery) {
        state.mode = 'stale';
        refreshView();
      }
      return check();
    }
  }
  function wake() {
    if (!monitor || !isLookupViewActive() || document.hidden) return;
    tick(true);
    if (!idleUntil && !visitorLookupShowFullDay && document.activeElement === document.body) focusSearch();
  }
  window.addEventListener('online',wake);
  window.addEventListener('pageshow',wake);
  window.addEventListener('focus',wake);
  document.addEventListener('visibilitychange',wake);
  window.addEventListener('offline',() => {
    if (monitor && isCurrent(monitor)) { monitor.mode = 'offline'; refreshView(); }
  });

  // Compare against keyboard spellings of actual full names. Never guess an
  // identity from a prefix or change the field while the Korean IME owns it.
  const leads = 'r R s e E f a q Q t T d w W c z x v g'.split(' ');
  const vowels = 'k o i O j p u P h hk ho hl y n nj np nl b m ml l'.split(' ');
  const finals = ' r R rt s sw sg e f fr fa fq ft fx fv fg a q qt t T d w c z x v g'.split(' ');
  function latinKeys(text) {
    return Array.from(text, char => {
      const code = char.charCodeAt(0)-0xac00;
      return code < 0 || code > 11171 ? char.toLowerCase() :
        leads[Math.floor(code/588)] + vowels[Math.floor(code/28)%21] + finals[code%28];
    }).join('');
  }
  function normalized(value) { return String(value || '').normalize('NFC').replace(/\s+/g,''); }
  function variants(key) {
    return /^[가-힣]{2,}[a-z]$/i.test(key) ? [key,key.slice(0,-1)] : [key];
  }
  function matches(rows, value) {
    const raw = normalized(value);
    if (!raw || /[ㄱ-ㅎㅏ-ㅣ]/.test(raw)) return [];
    const direct = rows.filter(row => variants(row.key).includes(raw.toUpperCase()));
    if (direct.length || !/^[a-z]+$/i.test(raw)) return direct;
    const keys = raw.replace(/[^QWERTOP]/g, c => c.toLowerCase());
    const byKeyboard = spelling => rows.filter(row => /^[가-힣]/.test(row.key) &&
      variants(row.key).some(name => latinKeys(name) === spelling));
    const typed = byKeyboard(keys);
    return !typed.length && raw === raw.toUpperCase() ? byKeyboard(raw.toLowerCase()) : typed;
  }
  function identity(item) { return JSON.stringify([item.studentName,item.school]); }
  function lessonKey(item) {
    return JSON.stringify([item.studentName,item.school,item.start,item.end,item.teacher,item.subject,item.classType]);
  }
  function mergeLessons(rows) {
    const output = [], last = new Map();
    for (const item of rows) {
      const key = JSON.stringify([item.studentName,item.school,item.room,item.teacher,item.subject,item.classType]);
      const prev = last.get(key);
      if (prev && (prev.endHour === item.hour || prev.endHour === item.hour+1)) {
        prev.endHour = item.hour+1;
        if (item.note && !prev.notes.includes(item.note)) prev.notes.push(item.note);
      } else {
        const block = {...item, notes:item.note ? [item.note] : []};
        last.set(key,block);
        output.push(block);
      }
    }
    for (const block of output) {
      const clock = {start:block.hour*60,end:block.endHour*60,timeRanges:[]};
      let unresolved = false;
      for (const note of block.notes) {
        const parsed = TimetableAlimtalk.readTimeNote(note,block.status,attendanceDateKey(currentSheetName));
        if (parsed.held && !parsed.advisory) unresolved = true;
        clock.timeRanges.push(...parsed.ranges);
      }
      block.review = unresolved || !TimetableAlimtalk.applyTimeNotes(clock);
      block.start = block.review ? block.hour*60 : clock.start;
      block.end = block.review ? block.endHour*60 : clock.end;
    }
    return output.sort((a,b) => a.start-b.start || a.room.localeCompare(b.room,'ko'));
  }

  // A native prompt pauses timers and can leave someone else's result on the
  // monitor indefinitely. This dialog uses the existing password check.
  function closeAccess() {
    const dialog = byId('visitorAccess');
    if (!dialog) return;
    dialog.querySelector('input').value = '';
    dialog.close();
    dialog.remove();
  }
  function requestFullDay() {
    if (!canSearch() || !hasGrid()) return;
    resetSearch(true);
    const dialog = document.createElement('dialog');
    dialog.id = 'visitorAccess';
    dialog.setAttribute('aria-labelledby','visitorAccessTitle');
    dialog.innerHTML = '<form method="dialog" autocomplete="off">'+
      '<h2 id="visitorAccessTitle">직원용 전체 시간표</h2>'+
      '<label>비밀번호<input type="password" inputmode="numeric" autocomplete="off" autofocus required aria-describedby="visitorAccessError"></label>'+
      '<p role="status" id="visitorAccessError"></p>'+
      '<div><button type="button">돌아가기</button><button type="submit">확인</button></div></form>';
    const field = dialog.querySelector('input');
    dialog.oncancel = event => { event.preventDefault(); resetSearch(true); };
    dialog.querySelector('button').onclick = () => resetSearch(true);
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault();
      if (!isLookupViewActive() || !hasGrid() || (monitor && !isCurrent(monitor))) return closeAccess();
      const allowed = validVisitorLookupPassword(field.value);
      field.value = '';
      if (!allowed) {
        byId('visitorAccessError').textContent = '비밀번호를 다시 확인해 주세요.';
        field.focus();
        armIdle();
        return;
      }
      closeAccess();
      setVisitorLookupFullDay(true);
    };
    document.body.append(dialog);
    dialog.showModal();
    armIdle();
  }
  function canSearch() {
    return isLookupViewActive() && !visitorLookupShowFullDay && byId('mainPage').style.display !== 'none' &&
      byId('roomOverviewPage').hidden && !document.querySelector('dialog[open]') && !document.hidden;
  }
  function focusSearch() {
    if (canSearch() && visitorLookupTab === 'today') byId('searchInput').focus({preventScroll:true});
  }
  function freshSelection() {
    selection = choice = manualRoom = selectedStudy = lastLessonSignature = '';
    visitorLookupSelectedIndex = 0;
    selectionExplicit = false;
    pendingQuery = false;
    changedUntil = 0;
  }
  function resetSearch(focus) {
    clearTimeout(idleTimer);
    idleUntil = 0;
    composing = false;
    freshSelection();
    visitorLookupLastKeyword = '';
    visitorLookupTab = 'today';
    byId('searchInput').value = '';
    if (!focus) return;
    closeAccess();
    byId('classroomGuideDialog')?.close();
    if (!byId('roomOverviewPage').hidden) closeRoomOverview(false);
    renderVisitorLookupResults();
    byId('tableContainer').scrollTo({top:0,behavior:'instant'});
    focusSearch();
  }
  function armIdle() {
    clearTimeout(idleTimer);
    idleUntil = 0;
    if (!isLookupViewActive() || visitorLookupShowFullDay) return;
    if (!byId('searchInput').value && visitorLookupTab === 'today' && !manualRoom &&
        byId('roomOverviewPage').hidden && !byId('classroomGuideDialog')?.open && !byId('visitorAccess')?.open) return;
    idleUntil = Date.now()+idleLimit;
    idleTimer = setTimeout(() => {
      if (idleUntil && Date.now() >= idleUntil && isLookupViewActive()) resetSearch(true);
    },idleLimit);
  }
  function input() {
    if (!isLookupViewActive() || visitorLookupShowFullDay) return;
    visitorLookupTab = 'today';
    freshSelection();
    armIdle();
    renderVisitorLookupResults();
  }
  function choose(index) {
    const entries = currentMatches();
    if (!entries[index]) return;
    selection = lessonKey(entries[index]);
    selectionExplicit = true;
    visitorLookupSelectedIndex = index;
    manualRoom = '';
    armIdle();
    renderVisitorLookupResults();
  }
  function changeTab(tab) {
    if (!isLookupViewActive()) return;
    resetSearch(false);
    visitorLookupTab = tab === 'study' ? 'study' : 'today';
    renderVisitorLookupResults();
    if (visitorLookupTab === 'today') focusSearch();
    else {
      armIdle();
      if (monitor && Date.now()-monitor.lastAttempt > 15000) check();
    }
  }
  function submit() {
    if (composing || !canSearch()) return;
    const field = byId('searchInput');
    if (!normalized(field.value)) { focusSearch(); return; }
    pendingQuery = true;
    renderVisitorLookupResults();
    const target = document.querySelector('.visitor-choice, .visitor-lookup-card.active');
    if (target) target.focus();
    else { focusSearch(); field.select(); }
    armIdle();
  }
  function pickRoom(room) {
    if (!canSearch()) return;
    if (visitorLookupTab === 'study') selectedStudy = selectedStudy === room ? '' : room;
    else manualRoom = room === '본관' || manualRoom === room ? '' : room;
    armIdle();
    renderVisitorLookupResults();
  }
  function selectPerson(index) {
    const identities = [...new Set(buildVisitorLookupMatches(byId('searchInput').value).map(identity))];
    if (!identities[index]) return;
    freshSelection();
    choice = identities[index];
    renderVisitorLookupResults();
    document.querySelector('.visitor-lookup-card.active')?.focus({preventScroll:true});
    armIdle();
  }
  function currentMatches() {
    if (visitorLookupTab !== 'today' || composing) return [];
    const all = buildVisitorLookupMatches(byId('searchInput').value);
    if (choice) return all.filter(item => identity(item) === choice);
    return new Set(all.map(identity)).size > 1 ? [] : all;
  }
  function onKey(event) {
    if (typeof isLookupViewActive !== 'function' || !isLookupViewActive() || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
      if (!byId('roomOverviewPage').hidden) { event.preventDefault(); closeRoomOverview(); return; }
      if (visitorLookupShowFullDay) { event.preventDefault(); setVisitorLookupFullDay(false); return; }
    }
    if (!canSearch()) return;
    const field = byId('searchInput'), target = event.target;
    if (target !== field && (target.isContentEditable || target.matches?.('input,select,textarea'))) return;
    if (event.isComposing || event.keyCode === 229 || event.key === 'Process' || composing) {
      if (target !== field && !composing) {
        if (visitorLookupTab === 'study') changeTab('today');
        focusSearch();
      }
      return;
    }
    if (event.key === 'Escape') { event.preventDefault(); resetSearch(true); return; }
    const arrows = {ArrowDown:1,ArrowUp:-1};
    if (arrows[event.key] && (target === field || target.closest?.('.visitor-lookup-card,.visitor-choice,.visitor-study-room'))) {
      const options = [...document.querySelectorAll('.visitor-choice,.visitor-lookup-card,.visitor-study-room')];
      if (!options.length) return;
      event.preventDefault();
      const previous = target !== field ? options.indexOf(target) :
        options[0].classList.contains('visitor-choice') ? (arrows[event.key] === 1 ? -1 : 0) : visitorLookupSelectedIndex;
      const next = (previous+arrows[event.key]+options.length)%options.length;
      if (options[next].classList.contains('visitor-lookup-card')) {
        choose(next);
        if (target !== field) document.querySelector('.visitor-lookup-card.active')?.focus();
        else document.querySelector('.visitor-lookup-card.active')?.scrollIntoView({block:'nearest'});
      } else options[next].focus();
      return;
    }
    if (target === field && event.key === 'Enter') { event.preventDefault(); submit(); return; }
    if (target === field || !/^[a-z가-힣ㄱ-ㅎㅏ-ㅣ]$/i.test(event.key)) return;
    // Focus before the browser sends its ordinary text input/IME events.
    if (visitorLookupTab === 'study') changeTab('today');
    focusSearch();
    field.select();
    if (/^[a-z]$/i.test(event.key)) {
      event.preventDefault();
      field.value = event.key;
      input();
    }
  }
  document.addEventListener('keydown',onKey);
  for (const type of ['pointerdown','keydown','wheel']) document.addEventListener(type,() => {
    if (typeof isLookupViewActive === 'function' && isLookupViewActive() && !visitorLookupShowFullDay) armIdle();
  },{capture:true,passive:true});
  document.addEventListener('click',event => {
    if (typeof isLookupViewActive !== 'function' || !isLookupViewActive()) return;
    if (!canSearch()) { armIdle(); return; }
    if (!event.target.closest('a,button,input,select,textarea,[role="button"],[tabindex],summary')) focusSearch();
    armIdle();
  });
  document.addEventListener('compositionstart',event => {
    if (isLookupViewActive() && event.target === byId('searchInput')) { composing = true; armIdle(); }
  });
  document.addEventListener('compositionend',event => {
    if (isLookupViewActive() && event.target === byId('searchInput')) { composing = false; input(); }
  });

  // Columns for the same physical room can be split across the source grid.
  // Never treat missing cells, private headers or a lone student as a vacancy.
  function excluded(status) {
    return shouldHideStatus(status) || isAbsenceNoticeStatus(status) || String(status || '').trim() === '병결';
  }
  function roomLabel(raw) {
    const text = String(raw || '').trim().replace(/(강의실)\s*\(?자습실\)?$/,'$1').trim();
    const match = text.match(/^(?:(?:본관|([123])관)\s*[-·]?\s*)?([1-9]\d?\s*강의실|스터디카페|자습실)$/);
    if (!match) return '';
    const hall = match[1] || '1', name = match[2].replace(/\s+/g,'');
    return (hall === '1' ? '' : hall+'관 ')+name;
  }
  let analyzed = null, roomIndex = null, assigned = false;
  function roomData() {
    if (analyzed === lastData && roomIndex) return roomIndex;
    analyzed = lastData;
    roomIndex = new Map();
    (lastData?.headers || []).forEach((raw,index) => {
      const label = roomLabel(raw);
      if (!label) return;
      if (!roomIndex.has(label)) roomIndex.set(label,{cols:[],states:new Map(), dedicated:false});
      const record = roomIndex.get(label);
      record.cols.push(index);
      if (/자습실|스터디카페/.test(raw)) record.dedicated = true;
    });
    // A blank daily template has columns and hours but no reliable room availability.
    const columns = [...roomIndex.values()].flatMap(record => record.cols);
    assigned = Object.values(lastData?.grid || {}).some(row => Array.isArray(row) &&
      columns.some(i => Array.isArray(row[i]) && row[i].some(raw => String(raw || '').trim())));
    return roomIndex;
  }
  function roomState(room,hour) {
    const label = roomLabel(room), record = roomData().get(label);
    const row = lastData?.grid?.[hour];
    if (!record || !Array.isArray(row) || !record.cols.every(index => Array.isArray(row[index]))) return null;
    if (record.states.has(hour)) return record.states.get(hour);
    const students = new Set(), headers = new Set();
    let reserved = false;
    for (const idx of record.cols) for (const raw of row[idx]) {
      if (!String(raw || '').trim()) continue;
      if (isTeacherHeader(raw)) { headers.add(raw); continue; }
      const p = parseStudentRawText(String(raw));
      if (excluded(p.status)) continue;
      reserved = true;
      if (p.name && (p.school || p.status || /^[가-힣]{2,5}[A-Za-z]?$/.test(p.name) && !/\s/.test(raw))) {
        students.add(normalized(p.name)+'|'+p.school);
      }
    }
    const state = {count:students.size,headers:[...headers],busy:!!headers.size || reserved, dedicated:record.dedicated};
    record.states.set(hour,state);
    return state;
  }
  function studyInfo() {
    const {hour} = korea();
    const ready = reliable() && hour >= SCHEDULE_START_HOUR && hour <= SCHEDULE_END_HOUR && Array.isArray(lastData.grid[hour]);
    const rooms = [];
    if (ready) for (const label of roomData().keys()) {
      const state = roomState(label,hour);
      if (!state || state.busy) continue;
      rooms.push({room:label,building:getVisitorLookupBuilding(label),number:getVisitorLookupRoomNumber(label),
        dedicated:state.dedicated,until:visitorStudyUntil(label,hour)});
    }
    rooms.sort((a,b) => Number(b.dedicated)-Number(a.dedicated) ||
      (a.building === '본관' ? 0 : Number(a.building[0])) - (b.building === '본관' ? 0 : Number(b.building[0])) ||
      Number(a.number || 99)-Number(b.number || 99));
    return {hour,rooms,ready};
  }
  function studyMarkup(info) {
    if (!info.ready) return emptyMessage('자습실을 확인할 수 없어요',reliable() ?
      '현재 시간에 해당하는 시간표가 없어요. 데스크에 문의해 주세요.' :
      '최신 시간표를 확인한 뒤 빈 강의실을 안내할게요.');
    if (!info.rooms.length) return emptyMessage('지금은 빈 강의실이 없어요','자습할 곳은 데스크에 문의해 주세요.');
    return '<div class="visitor-study-meta"><strong>빈 강의실 '+info.rooms.length+'곳</strong><span>'+info.hour+':00–'+(info.hour+1)+':00 시간표 기준</span></div>'+
      '<p class="visitor-study-help">이용 전 데스크에 확인하고, 다음 수업 전에 자리를 비워 주세요.</p>'+
      '<div class="visitor-study-grid">'+info.rooms.map((item,index) => {
        const until = item.until.known ? '다음 수업 '+item.until.hour+':00' :
          item.until.hour <= SCHEDULE_END_HOUR ? item.until.hour+':00 이후 확인 필요' : '이후 예정 수업 없음';
        const label = (item.building === '본관' ? '본관 ' : '')+item.room;
        return '<button type="button" class="visitor-study-room" aria-pressed="'+(selectedStudy === item.room)+'" data-study="'+index+'">'+
          '<span><strong>'+escapeHtml(label)+'</strong>'+(item.dedicated?' <small>자습실</small>':'')+'</span>'+
          '<span class="visitor-study-until">'+until+'</span>'+icon('next')+'</button>';
      }).join('')+'</div>';
  }
  // The monitor can already show the day's lessons. Derive this anonymous
  // overview from that very grid (including live moves), never from search
  // results, private column labels or the current user's personal timetable.
  function drawOverview() {
    if (!monitor || !isCurrent(monitor) || byId('roomOverviewPage').hidden) return;
    const building = label => Number(label.match(/^([23])관/)?.[1] || 1);
    const rooms = [...roomData().keys()].sort((a,b) =>
      building(a)-building(b) || a.localeCompare(b,'ko',{numeric:true}));
    const valid = reliable();
    const rows = [];
    for (let hour=SCHEDULE_START_HOUR;hour<=SCHEDULE_END_HOUR;hour++) {
      const cells = rooms.map(room => {
        const state = valid && roomState(room,hour);
        if (!state) return {occupied:true,lessons:[],unknown:true};
        const lessons = state.headers.map(header => {
          const lesson = TimetableAlimtalk.parseLessonHeader(header);
          return {teacher:lesson.teacher || '',subject:lesson.subject || '수업',own:false};
        });
        return {occupied:state.busy,lessons};
      });
      rows.push({hour,cells});
    }
    const next = {visitor:true,currentHour:korea().hour,rooms,guideRooms:rooms.map(() => true),rows};
    if (JSON.stringify(roomOverviewData) !== JSON.stringify(next)) {
      const previous = document.activeElement;
      const group = previous?.closest('#roomOverviewBuildings') && previous.textContent;
      const initial = !roomOverviewData;
      roomOverviewData = next;
      renderRoomOverview();
      if (initial) {
        const scroller = byId('roomOverviewScroll');
        scroller.scrollTo(0,0);
        scroller.querySelector('tr[aria-current="time"]')?.scrollIntoView({block:'center',inline:'nearest'});
      }
      if (group) [...byId('roomOverviewBuildings').children].find(btn => btn.textContent === group)?.focus({preventScroll:true});
    }
    byId('roomOverviewStatus').textContent = !reliable() ? '최신 시간표 확인 중 · 변경 사항은 데스크에 확인해 주세요.' :
      !rooms.length ? '확인된 강의실이 없습니다.' : korea(monitor.verifiedAt).time+' 시간표 기준 · 빈 칸은 수업이 없는 시간이에요. 강의실을 누르면 위치를 볼 수 있어요.';
    byId('roomOverviewRefresh').disabled = !!monitor.pending;
  }

  const paths = {
    enter:'M20 5v10H4m6-6-6 6 6 6',
    book:'M12 6C9 4 6 3.8 2 4.5v14c4-.7 7-.5 10 1.5 3-2 6-2.2 10-1.5v-14C18 3.8 15 4 12 6Zm0 0v14',
    desk:'M3 11h18v3H3zM5 14v6m14-6v6M7 11V7l3-3h5m-3 3 3-3 3 3z',
    search:'M16.3 16.3 21 21M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0',
    clear:'M6 6l12 12M18 6 6 18',
    next:'m9 5 7 7-7 7',
    pin:'M20 10c0 5-6.5 11-8 12-1.5-1-8-7-8-12a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
    check:'m4 12 5 5L20 6',
    back:'M4 5v6h6M4 11a8 8 0 1 1 1.5 6',
    keyboard:'M2 5h20v14H2zM5 9h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1M19 9h.1M5 12h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1M19 12h.1M8 15.5h8',
    rooms:'M3 3h18v18H3zm9 0v18M3 12h18',
    time:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2'
  };
  function icon(key) {
    return '<svg class="visitor-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[key]+'"/></svg>';
  }
  function emptyMessage(heading,body) {
    return '<div class="visitor-message">'+icon(hasGrid() ? 'search' : 'time')+
      '<strong>'+heading+'</strong><p>'+body+'</p></div>';
  }
  function mount(pane) {
    if (byId('visitorLookupResultsHost')) return;
    const field = byId('searchInput');
    if (!marker) {
      marker = document.createComment('Search field in visitor guide');
      field.before(marker);
    }
    pane.innerHTML = '<div class="visitor-screen">'+
      '<div class="visitor-lookup-main">'+
        '<section class="visitor-lookup-left" aria-label="수업과 자습실 찾기">'+
          '<div class="visitor-lookup-tabs" role="group" aria-label="안내 선택">'+
            '<button type="button" class="visitor-lookup-tab" data-tab="today">'+icon('book')+'오늘 수업</button>'+
            '<button type="button" class="visitor-lookup-tab" data-tab="study">'+icon('desk')+'자습실<span id="visitorStudyCount"></span></button>'+
          '</div>'+
          '<div class="visitor-entry"><div class="visitor-search">'+
            '<button type="button" id="visitorClear" hidden aria-label="이름 지우기">'+icon('clear')+'</button>'+
            '<button type="button" id="visitorGo" aria-label="내 수업 찾기">'+icon('search')+'</button></div>'+
          '</div>'+
          '<div id="visitorLookupResultsHost" aria-live="polite"></div>'+
          '<div class="visitor-controls"><button type="button" id="visitorReset">'+icon('back')+'처음으로 <kbd>Esc</kbd></button>'+
            '<span id="visitorIdle"></span></div>'+
        '</section>'+
        '<section class="visitor-lookup-right" id="visitorLookupMapHost" aria-label="강의실 안내도"></section>'+
      '</div><aside id="visitorBanner" class="visitor-banner" aria-label="학원 소식" hidden></aside></div>';
    const host = pane.querySelector('.visitor-search');
    host.prepend(field);
    field.placeholder = '이름을 입력하세요';
    field.autocomplete = 'off';
    field.spellcheck = false;
    field.setAttribute('aria-label','학생 이름 검색');
    field.setAttribute('aria-controls','visitorLookupResultsHost');
    byId('visitorClear').onclick = () => resetSearch(true);
    byId('visitorGo').onclick = submit;
    byId('visitorReset').onclick = () => resetSearch(true);
    byId('visitorRetry').onclick = () => check(true);
    pane.onclick = event => {
      const el = event.target.closest('[data-tab],[data-study],[data-person],[data-lesson],[data-route],[data-hall-room],[data-other]');
      if (!el || !canSearch()) return;
      const d = el.dataset;
      if (d.tab) return changeTab(d.tab);
      if (d.lesson != null) return selectVisitorLookupMatch(d.lesson);
      if (d.person != null) return selectPerson(Number(d.person));
      if (d.other != null) { choice = ''; selection = ''; selectionExplicit = false; renderVisitorLookupResults(); pane.querySelector('.visitor-choice')?.focus(); return; }
      if (d.route) return pickRoom(d.route);
      if (d.hallRoom) return pickRoom(d.hallRoom);
      if (d.study != null) {
        const match = studyInfo().rooms[Number(d.study)];
        if (match) pickRoom(match.room);
      }
    };
    pane.onkeydown = event => {
      if (event.target.matches('[data-route]') && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault(); event.target.dispatchEvent(new MouseEvent('click',{bubbles:true}));
      }
    };
    renderVisitorBanner();
  }
  function welcome(raw) {
    const letters = Array.from(normalized(raw)).slice(-3);
    const caps = letters.length ? letters : ['이','름'];
    const keys = caps.map((letter, index) =>
      '<span class="visitor-key'+(letters.length ? ' typed' : '')+
      (index === letters.length-1 ? ' newest' : '')+'">'+escapeHtml(letter)+'</span>').join('');
    return '<div class="visitor-welcome">'+
      '<div class="visitor-keyboard" aria-hidden="true">'+keys+
        '<span class="visitor-return">'+icon('enter')+'</span></div>'+
      '<strong>'+(raw ? '이름을 끝까지 입력해 주세요' : '오늘은 어느 강의실일까요?')+'</strong>'+
      '<p>'+(raw ? '이름을 다 썼다면 Enter를 눌러 보세요.' : '클릭 없이 바로 이름을 입력해 보세요.')+'</p>'+
      '<div class="visitor-hint">'+icon('keyboard')+'영문 자판으로 쳐도 한글 이름을 찾아요</div></div>';
  }

  const hhmm = minute => pad(Math.floor(minute/60))+':'+pad(minute%60);
  const school = item => scheduleSchoolLabel(item.studentName,item.school,item.raw);
  function personPicker(persons) {
    return '<div class="visitor-pick-title">내 이름과 학교를 골라 주세요</div>'+
      [...persons.values()].map((person,i) =>
        '<button type="button" class="visitor-choice" data-person="'+i+'"><strong>'+escapeHtml(person.studentName)+
        '</strong><span>'+escapeHtml(school(person) || '학교 확인 필요')+'</span>'+icon('next')+'</button>').join('');
  }
  function lessonMarkup(entries, multiple, minute) {
    const first = entries[0], label = school(first);
    return '<div class="visitor-lookup-summary"><strong class="visitor-lookup-student">'+escapeHtml(first.studentName)+'</strong>'+
      (label ? '<span class="visitor-lookup-school">'+escapeHtml(label)+'</span>' : '')+
      (multiple ? '<button type="button" data-other>다시 선택</button>' : '<span>오늘 수업 '+entries.length+'개</span>')+'</div>'+
      (changedUntil > Date.now() ? '<p class="visitor-change">시간표가 변경됐어요. 수업과 강의실을 다시 확인해 주세요.</p>' : '')+
      '<div class="visitor-lookup-result-list">'+entries.map((item,index) => {
        const current = minute >= item.start && minute < item.end, done = minute >= item.end;
        const selected = index === visitorLookupSelectedIndex;
        const lesson = item.subject+(item.classType ? ' · '+item.classType : '');
        const place = TimetableAlimtalk.isRemoteType(item.classType) ? '비대면 수업' :
          (roomLabel(item.room) || '강의실 확인 필요');
        const badge = item.review ? '시간 확인 필요' : done ? '종료' : current ? '수업 중' :
          item.start-minute <= 60 ? (item.start-minute)+'분 후' : '예정';
        return '<button type="button" class="visitor-lookup-card'+(selected ? ' active' : '')+(done ? ' past' : '')+'" data-lesson="'+index+'" aria-pressed="'+selected+'">'+
          '<span class="visitor-time">'+hhmm(item.start)+' – '+hhmm(item.end)+' <small>'+badge+'</small></span>'+
          '<strong class="visitor-lookup-room">'+escapeHtml(place)+'</strong>'+
          '<span class="visitor-lookup-card-name"><span class="visitor-sr-only">'+escapeHtml(item.studentName)+' </span>'+escapeHtml(lesson)+'</span>'+
          '<span class="visitor-teacher-value">'+visitorPortrait(item.teacher)+escapeHtml(item.teacher ? visitorTeacherKey(item.teacher)+' 선생님' : '담당 확인 필요')+'</span>'+
          '<span class="visitor-select">'+icon(selected ? 'check' : 'next')+'</span></button>';
      }).join('')+'</div>'+
      (entries.length > 1 ? '<p class="visitor-switch-hint"><kbd>↑</kbd> <kbd>↓</kbd> 방향키로 다른 수업을 볼 수 있어요.</p>' : '');
  }
  function chooseLesson(entries,minute) {
    let index = -1;
    if (selectionExplicit) {
      // Preserve the same period even if its room changes. If two lessons have
      // identical metadata and overlap, prefer the explicitly chosen position.
      if (entries[visitorLookupSelectedIndex] && lessonKey(entries[visitorLookupSelectedIndex]) === selection) {
        index = visitorLookupSelectedIndex;
      } else index = entries.findIndex(entry => lessonKey(entry) === selection);
    }
    if (index < 0) {
      selectionExplicit = false;
      index = entries.findIndex(item => item.end > minute);
      if (index < 0) index = entries.length-1;
    }
    visitorLookupSelectedIndex = index;
    return entries[index];
  }

  function updateContent(host,html) {
    if (host.visitorContent === html) return;
    const focused = host.contains(document.activeElement) ? document.activeElement : null;
    const track = ['data-lesson','data-person','data-study','data-route','data-hall-room','data-guide-room'].find(a => focused?.hasAttribute(a));
    const scroll = host.scrollTop;
    host.innerHTML = html;
    host.visitorContent = html;
    host.scrollTop = scroll;
    if (!track) return;
    const replacement = [...host.querySelectorAll('['+track+']')].find(el => el.getAttribute(track) === focused.getAttribute(track));
    if (replacement) replacement.focus({preventScroll:true});
    else focusSearch();
  }
  function countdown() {
    const node = byId('visitorIdle');
    if (!node) return;
    const text = idleUntil ? Math.max(0,Math.ceil((idleUntil-Date.now())/1000))+'초 후 초기화' : '';
    if (node.textContent !== text) node.textContent = text;
  }
  function render() {
    const pane = byId('visitorLookupPane');
    if (!pane || !isLookupViewActive() || visitorLookupShowFullDay) return;
    pane.style.display = 'block';
    mount(pane);
    const field = byId('searchInput'), raw = field.value.trim(), study = visitorLookupTab === 'study';
    if (raw !== visitorLookupLastKeyword) {
      visitorLookupLastKeyword = raw;
      freshSelection();
      byId('visitorLookupResultsHost').scrollTop = 0;
      armIdle();
    }
    const info = studyInfo(), now = korea(), minute = now.hour*60+now.minute;
    const count = byId('visitorStudyCount');
    count.hidden = !info.ready;
    count.textContent = info.ready ? info.rooms.length+'곳' : '';
    pane.querySelector('.visitor-entry').hidden = study;
    pane.querySelectorAll('[data-tab]').forEach(button => button.setAttribute('aria-pressed',String(button.dataset.tab === visitorLookupTab)));
    byId('visitorClear').hidden = !field.value;
    let html, selected, lesson = false;
    if (study) {
      if (selectedStudy && monitor?.mode !== 'stale' && !info.rooms.some(room => room.room === selectedStudy)) {
        selectedStudy = '';
        byId('classroomGuideDialog')?.close();
      }
      selected = info.ready && selectedStudy ? {room:selectedStudy} : null;
      html = studyMarkup(info);
    } else if (!hasGrid()) {
      selected = manualRoom && !raw ? {room:manualRoom} : null;
      const reason = monitor?.mode;
      if (reason === 'waiting') html = emptyMessage('오늘 시간표를 준비하고 있어요','등록되면 자동으로 보여 드릴게요. 급한 경우 데스크에 문의해 주세요.');
      else if (reason === 'ambiguous' || reason === 'denied') html = emptyMessage('오늘 시간표 확인이 필요해요','데스크에 문의해 주세요.');
      else if (reason === 'offline') html = emptyMessage('시간표에 다시 연결하고 있어요','잠시 후 자동으로 다시 확인할게요.');
      else html = emptyMessage('오늘 시간표를 불러오고 있어요','이름을 먼저 입력해도 괜찮아요.');
    } else if (!raw) {
      selected = manualRoom ? {room:manualRoom} : null;
      html = welcome('');
    } else {
      const entries = buildVisitorLookupMatches(raw);
      const persons = new Map(entries.map(item => [identity(item),item]));
      const signature = JSON.stringify(entries.map(item => [lessonKey(item),item.room,item.review]));
      if (lastLessonSignature && signature !== lastLessonSignature) {
        changedUntil = Date.now()+12000;
        byId('classroomGuideDialog')?.close();
      }
      lastLessonSignature = signature;
      if (!entries.length) {
        const incomplete = composing || !pendingQuery && (normalized(raw).length < 3 || /^[a-z]+$/i.test(normalized(raw)) && raw.length < 8);
        html = incomplete ? welcome(raw) : !reliable() ? emptyMessage('최신 시간표를 확인하고 있어요','잠시 후 다시 검색하거나 데스크에 문의해 주세요.') :
          emptyMessage('오늘 수업을 찾지 못했어요','이름을 다시 입력해 보세요. 계속 보이지 않으면 데스크에 문의해 주세요.');
      } else if (persons.size > 1 && !choice || choice && !persons.has(choice)) {
        html = personPicker(persons);
      } else {
        const mine = choice ? entries.filter(item => identity(item) === choice) : entries;
        selected = chooseLesson(mine,minute);
        lesson = true;
        html = lessonMarkup(mine,persons.size > 1,minute);
      }
    }
    pane.querySelector('.visitor-controls').hidden = !study && !raw && !manualRoom;
    const results = byId('visitorLookupResultsHost');
    const previousIndex = results.querySelector('.visitor-lookup-card.active')?.dataset.lesson;
    updateContent(results,html);
    if (lesson && previousIndex !== String(visitorLookupSelectedIndex)) {
      // Scroll this list only. The name field and the route must stay in view.
      const active = results.querySelector('.visitor-lookup-card.active');
      const list = results.getBoundingClientRect(), card = active.getBoundingClientRect();
      if (card.bottom > list.bottom || card.top < list.top) {
        results.scrollTop += card.top-list.top-(list.height-card.height)/2;
      }
    }
    const target = selected && {...selected,room:roomLabel(selected.room) || '강의실 확인 필요'};
    let map = renderVisitorLookupRoomMap(target,info.rooms);
    if (lesson && !TimetableAlimtalk.isRemoteType(target.classType)) {
      map += reliable() ? visitorRoomNotice(target) : '<p class="visitor-entry-notice busy">최신 시간표를 확인 중이에요. 입실 전 데스크에 문의해 주세요.</p>';
    }
    if (!study && !raw) map += hallLinks();
    updateContent(byId('visitorLookupMapHost'),map);
    countdown();
  }
  function hallLinks() {
    const rooms = [...roomData().keys()].filter(room => /^[23]관 /.test(room) && classroomGuideTarget(room,attendanceDateKey(currentSheetName)));
    if (!rooms.length && !manualRoom) return '';
    const halls = manualRoom ? ['본관',...rooms] : rooms;
    return '<div class="visitor-halls" role="group" aria-label="다른 강의실 위치"><span>'+icon('pin')+'강의실 찾기</span>'+
      halls.map(room => '<button type="button" data-hall-room="'+escapeHtml(room)+'" aria-pressed="'+
        (room === manualRoom)+'">'+escapeHtml(room)+'</button>').join('')+'</div>';
  }


  function mainMap(selected,emptyRooms,target,activeRoom) {
    const rooms = firstHallRoomLayout(), now = korea();
    const study = visitorLookupTab === 'study', interactive = study || !byId('searchInput').value.trim();
    const empty = new Set(emptyRooms.map(item => item.room));
    const destination = rooms.find(([num]) => num === activeRoom);
    const valid = reliable();
    const tiles = rooms.map(([num,x,y,width,height]) => {
      const name = num+'강의실';
      const state = valid ? roomState(name,now.hour) : null;
      const active = activeRoom === num, free = empty.has(name);
      const label = active ? '도착' : !state ? '미확인' : free ? '비어 있음' : state.count ? state.count+'명' : '수업 배정';
      const cx = x+width/2, cy = y+height/2;
      const control = interactive && (!study || free);
      return '<g data-room="'+num+'" class="visitor-map-room'+(active ? ' active' : free ? ' empty' : !state ? ' unknown' : ' booked')+
        '" aria-label="'+name+' '+label+'" '+(control ?
          'role="button" tabindex="0" data-route="'+name+'" aria-pressed="'+active+'"' : 'role="img"')+'>'+
        '<rect class="visitor-map-tile" x="'+(x+5)+'" y="'+(y+5)+'" width="'+(width-10)+'" height="'+(height-10)+'" rx="11"/>'+
        '<text class="visitor-map-number" x="'+cx+'" y="'+(cy-13)+'">'+num+'</text>'+
        '<text class="visitor-map-small" x="'+cx+'" y="'+(cy+12)+'">강의실</text>'+
        '<text class="visitor-map-state" x="'+cx+'" y="'+(cy+40)+'">'+label+'</text></g>';
    }).join('');
    const doors = rooms.map(([num,,,,,x,y]) => {
      const vertical = num === '5' || num === '9';
      return '<path class="visitor-map-door" d="M'+(x-(vertical?0:14))+' '+(y-(vertical?14:0))+' l'+(vertical?0:28)+' '+(vertical?28:0)+'"/>';
    }).join('');
    let route = '', direction;
    if (destination) {
      const d = activeRoom === '9' ? 'M330 230 H240 V335 H185' : 'M330 230 H'+destination[5]+' V'+destination[6];
      direction = activeRoom === '9' ? '데스크 앞에서 왼쪽으로 가서 9강의실로 들어가세요.' :
        '데스크 앞에서 오른쪽으로 가세요. '+(Number(activeRoom) <= 4 ? '지도 위쪽' : activeRoom === '5' ? '복도 끝' : '지도 아래쪽')+'에 '+activeRoom+'강의실이 있어요.';
      route = '<path class="visitor-map-route-base" d="'+d+'"/><path class="visitor-map-route" pathLength="1" d="'+d+'" marker-end="url(#visitorMapArrow)"/>';
    } else if (selected) direction = '자세한 위치는 데스크에서 확인해 주세요.';
    else if (study) direction = emptyRooms.length ? '빈 강의실을 선택하면 가는 길을 보여 드려요.' : '자습할 공간이 필요하면 데스크에 문의해 주세요.';
    else direction = interactive ? '강의실을 클릭하면 데스크에서 가는 길을 보여 드려요.' : '이름을 입력하면 가는 길을 보여 드려요.';
    const title = destination ? '본관 '+activeRoom+'강의실 가는 길' : '본관 강의실 안내도';
    return '<div class="visitor-map-head"><div class="visitor-map-title">'+title+'</div>'+
      (target ? classroomGuideButton(target) : '<span class="visitor-location">'+icon('pin')+'덕성빌딩 5층</span>')+'</div>'+
      '<p class="visitor-map-instruction" role="status">'+direction+'</p>'+
      '<div class="visitor-room-map-scroll" role="region" aria-label="본관 강의실 안내도, 좁은 화면에서는 좌우로 스크롤" tabindex="0">'+
      '<svg class="visitor-floorplan" viewBox="20 12 965 460" role="group" aria-labelledby="visitorMapTitle visitorMapDesc">'+
      '<title id="visitorMapTitle">'+title+'</title><desc id="visitorMapDesc">'+direction+' 원장실과 9강의실은 왼쪽, 1~4강의실은 위쪽, 8·7·6강의실은 아래쪽, 5강의실은 오른쪽입니다.</desc>'+
      '<defs><marker id="visitorMapArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="3" markerHeight="3" orient="auto"><path d="M0 0 L10 5 L0 10 Z"/></marker></defs>'+
      '<path class="visitor-map-base" d="M45 40 H960 V430 H185 V370 H45 Z"/>'+
      '<rect class="visitor-map-office" x="50" y="45" width="130" height="150" rx="11"/><text class="visitor-map-label" x="115" y="127">원장실</text>'+
      '<rect class="visitor-map-desk" x="260" y="140" width="135" height="53" rx="10"/><text class="visitor-map-label" x="328" y="173">데스크</text>'+
      tiles+'<path class="visitor-map-walls" d="M45 40 H960 V430 H185 V370 H45 Z M185 40 V370 M45 200 H185 M400 40 V200 H960 M540 40 V200 M680 40 V200 M765 40 V200 M875 200 V430 M445 430 V260 H875 M600 260 V430 M745 260 V430"/>'+
      doors+'<path class="visitor-map-door" d="M185 125 V150 M275 430 H320"/>'+route+
      '<circle class="visitor-map-halo" cx="330" cy="230" r="17"/><circle class="visitor-map-origin" cx="330" cy="230" r="9"/>'+
      '<text class="visitor-map-origin-label" x="330" y="267">현 위치</text>'+
      '<path class="visitor-entrance" d="M298 430v-25m-9 10 9-10 9 10"/><text class="visitor-map-caption" x="298" y="456">출입문</text></svg></div>'+
      '<div class="visitor-legend"><span class="is-class">수업 배정</span><span class="is-free">빈 강의실</span><span class="is-unknown">미확인</span>'+
      '<small>시간표 기준으로 실제 이용 인원과 다를 수 있어요.</small></div>';
  }

  window.VisitorKiosk = {
    start,stop,check,tick,input,accepted,failed,korea,daySheet,render,matches,mergeLessons,roomLabel,
    roomState,studyInfo,mainMap,drawOverview,choose,changeTab,focusSearch,resetSearch,requestFullDay,excluded,activity:armIdle,
    get running() { return !!monitor; },
    get current() { return !!monitor && isCurrent(monitor); }
  };
})();
