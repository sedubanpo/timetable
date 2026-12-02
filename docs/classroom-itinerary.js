// Teacher routes use only the selected day's timetable already visible to this account.
(() => {
  const roomKey = stop => stop.hall + ' ' + stop.room;
  const timeText = minute => formatCardHour(minute / 60);

  function movingTeachers(data, date, allowedName) {
    const teachers = new Map(), seenBlocks = new Set();
    for (const lessons of teacherMobileLessons(data,date).values()) {
      for (const lesson of lessons) {
        const name = normalizeTeacherLogName(lesson.teacher);
        const target = classroomGuideTarget(lesson.room,date,lesson.lessonType);
        if (!target || !name || (allowedName && allowedName !== name)) continue;
        for (const student of lesson.students) {
          const block = student.block;
          if (seenBlocks.has(block) || TimetableAlimtalk.exclusion(student) || student.status === '병결') continue;
          seenBlocks.add(block);
          if (!teachers.has(name)) teachers.set(name, new Map());
          const rooms = teachers.get(name), key = roomKey(target);
          if (!rooms.has(key)) rooms.set(key,[]);
          rooms.get(key).push({...target,start:block.start,end:block.end,held:block.held});
        }
      }
    }

    const result = new Map();
    for (const [name,rooms] of teachers) {
      if (rooms.size < 2) continue;
      const stops = [];
      for (const intervals of rooms.values()) {
        intervals.sort((a,b) => a.start - b.start);
        let last;
        for (const interval of intervals) {
          if (last && interval.start <= last.end) {
            last.end = Math.max(last.end,interval.end);
            last.held ||= interval.held;
          } else {
            last = interval;
            stops.push(last);
          }
        }
      }
      stops.sort((a,b) => a.start-b.start || a.end-b.end || roomKey(a).localeCompare(roomKey(b),'ko'));
      for (const stop of stops) {
        stop.overlap = stops.some(other => other !== stop && roomKey(other) !== roomKey(stop) && other.start < stop.end && stop.start < other.end);
      }
      // Simultaneous room assignments alone do not establish a sequence of moves.
      if (stops.some((s,i) => i && stops[i-1].end <= s.start && roomKey(stops[i-1]) !== roomKey(s))) result.set(name,stops);
    }
    return result;
  }

  function stopAt(stops, target, minute) {
    const matches = stops.filter(s => roomKey(s) === roomKey(target));
    return matches.find(s => s.end > minute) || matches.at(-1);
  }

  function setup(dialog, refresh = false) {
    if (!dialog.open || !dialog.guideOpener) return;
    const opener = dialog.guideOpener, date = opener.dataset.guideDate;
    const session = getScheduleSessionKey(), old = refresh ? dialog.guideJourney : null;
    if (old && (old.session !== session || date !== attendanceDateKey(currentSheetName))) {
      dialog.close();
      return;
    }
    if (old && (old.data === lastData || (lastData?.version && old.data?.version === lastData.version))) return;
    const state = dialog.guideJourney = {session,data:lastData};
    const requested = {hall:opener.dataset.guideHall,room:opener.dataset.guideRoom};
    const title = document.getElementById('classroomGuideTitle'), body = document.getElementById('classroomGuideBody');
    const wasNavigating = old && body.contains(document.activeElement);
    if (refresh) {
      title.textContent = roomKey(requested) + ' 안내';
      body.innerHTML = classroomGuideMap(requested);
    }
    if (!authState.loggedIn || isLookupViewActive() || date !== attendanceDateKey(currentSheetName) || !lastData?.grid || !lastData.headers) return;
    const explicit = getActiveTeacherName() || opener.dataset.guideTeacher;
    const focused = selectedScheduleTeacher?.sheet === currentSheetName && selectedScheduleTeacher.session === session ? selectedScheduleTeacher.name : '';
    const preferred = normalizeTeacherLogName(explicit || focused || searchedScheduleTeacher());
    const available = movingTeachers(lastData,date,normalizeTeacherLogName(getActiveTeacherName()));
    const names = [...available.keys()].filter(name => available.get(name).some(s => roomKey(s) === roomKey(requested)));
    if (!names.length || (preferred && !names.includes(preferred))) return;
    names.sort((a,b) => a.localeCompare(b,'ko'));
    const panel = document.createElement('section');
    panel.className = 'room-guide-itinerary';
    panel.setAttribute('aria-label','강사 이동 안내');
    panel.innerHTML = '<div class="room-guide-itinerary-head"><h3>강사 이동 안내</h3></div><ol class="room-guide-stops" aria-label="수업 시간순 강의실"></ol><p class="room-guide-conflict" role="status" hidden></p>';
    const head = panel.firstElementChild, nav = panel.querySelector('ol'), notice = panel.querySelector('p');
    const mapHost = document.createElement('div');
    mapHost.append(body.querySelector('sedu-room-map'));
    body.replaceChildren(panel,mapHost);
    const currentMinute = Math.floor((Date.now()-Date.parse(date+'T00:00:00+09:00'))/60000);
    const minute = opener.hasAttribute('data-guide-minute') ? Number(opener.dataset.guideMinute) : currentMinute >= 0 && currentMinute < 1440 ? currentMinute : 0;
    const initial = (names.includes(old?.teacher) && old.teacher) || preferred || (names.length === 1 ? names[0] : '');

    function selectTeacher(name, restore) {
      state.teacher = name;
      state.selected = null;
      nav.replaceChildren();
      notice.hidden = true;
      const stops = available.get(name);
      if (!stops) {
        title.textContent = roomKey(requested) + ' 안내';
        mapHost.innerHTML = classroomGuideMap(requested);
        return;
      }
      const selectStop = index => {
        const stop = stops[index], previous = stops[index-1];
        state.selected = stop;
        let warning = '';
        if (stop.overlap || previous?.overlap) warning = '겹치는 수업이 있어 이동 순서를 정할 수 없습니다. 강의실 배정을 확인해 주세요.';
        else if (stop.held || previous?.held) warning = '수업 시각이 확정되면 이동 순서를 확인할 수 있습니다.';
        notice.textContent = warning;
        notice.hidden = !warning;
        [...nav.querySelectorAll('button')].forEach((button,i) => {
          if (i === index) button.setAttribute('aria-current','step');
          else button.removeAttribute('aria-current');
        });
        const selected = nav.children[index].getBoundingClientRect(), visible = nav.getBoundingClientRect();
        if (selected.left < visible.left || selected.right > visible.right) {
          nav.scrollLeft += selected.left - visible.left - (visible.width - selected.width) / 2;
        }
        title.textContent = roomKey(stop) + ' 안내';
        mapHost.innerHTML = classroomGuideMap(stop, warning ? null : previous);
      };
      stops.forEach((stop,index) => {
        const li = document.createElement('li'), button = document.createElement('button'), time = document.createElement('time');
        button.type = 'button';
        time.textContent = timeText(stop.start) + '–' + timeText(stop.end);
        button.append(time,document.createTextNode(roomKey(stop)));
        button.addEventListener('click',() => selectStop(index));
        li.append(button);
        nav.append(li);
      });
      const selected = restore && stopAt(stops,restore,restore.start) || stopAt(stops,requested,minute);
      selectStop(stops.indexOf(selected));
    }

    if (!explicit && names.length > 1) {
      const select = document.createElement('select');
      select.setAttribute('aria-label','이동 경로를 확인할 강사');
      select.add(new Option('강사 선택',''));
      names.forEach(name => select.add(new Option(name+'T',name)));
      head.append(select);
      select.value = initial;
      select.addEventListener('change',() => selectTeacher(select.value));
    } else {
      const person = document.createElement('span');
      person.className = 'room-guide-person';
      person.textContent = initial+'T';
      head.append(person);
    }
    selectTeacher(initial,old?.teacher === initial ? old.selected : null);
    if (wasNavigating) (nav.querySelector('[aria-current]') || head.querySelector('select'))?.focus({preventScroll:true});
  }

  window.updateTeacherRoomGuide = setup;
})();
