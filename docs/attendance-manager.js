'use strict';

function createAttendanceManager({rpc, clockLabel}) {
  const get = id => document.getElementById(id);
  const statuses = ['출석', '지각', '당일취소', '결석예고', '시간 변경', '당취보충', '결석보강', '무료보충'];
  const relatedStatus = {'당취보충': '당일취소', '결석보강': '결석예고'};
  const tone = {'출석':'present','지각':'late','시간 변경':'late','당일취소':'absence','결석예고':'absence','당취보충':'makeup','결석보강':'makeup','무료보충':'makeup'};
  const escape = text => String(text ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const linkKey = link => link ? link.date + '#' + link.id : '';
  const person = row => globalThis.managerVisuals?.person(row.name,row.schoolGrade)||escape(row.name);
  const typeLabel = row => globalThis.managerVisuals?.type(row.type)||escape(row.type||'');
  const lessonTime = row => row.start||row.end ? '<span class="mgr-times">'+escape([row.start,row.end].filter(Boolean).join('–'))+'</span>' : '';
  const linkLabel = link => [link.date, [link.start, link.end].filter(Boolean).join('–'), link.subject, link.status].filter(Boolean).join(' · ');
  const blank = () => ({status:'',note:'',link:null});
  const fields = row => ({status:row.record?.status || '',note:row.record?.note || '',link:row.record?.link || null});
  const fieldKey = value => JSON.stringify([value.status, value.note, linkKey(value.link)]);
  const mobile = () => matchMedia('(max-width:740px)').matches;
  const sourceText = {
    UNAUTHORIZED:'로그인이 만료되었습니다. 시간표 매니저를 다시 열어 주세요.',
    SESSION_CHANGED:'계정이 변경되었습니다. 시간표 매니저를 다시 열어 주세요.',
    FORBIDDEN:'강사 계정에 연결된 본인 수업만 조회할 수 있습니다.',
    INVALID_DATE:'날짜를 확인해 주세요.'
  };
  let active = false, day = '', epoch = 0, readId = 0, reading = false, hasRoster = false;
  let dayData = null, sourceError = '', timer = 0, selected = null, base = blank(), draft = blank(), baseRevision = 0;
  let pending = null, saving = false, conflict = false, removed = false;
  let linkEpoch = 0, candidates = [], cursor = null, loadingLinks = false, linkFailed = false;
  let navigation = null, pendingOnly = false, feedback = '', failed = false;

  function hasChanges() { return !!pending || saving || fieldKey(base) !== fieldKey(draft); }
  function setFeedback(message, error = false) { feedback = message; failed = error; }
  function savedMessage(row) {
    return row?.record?.updatedAt ? '저장됨 · ' + clockLabel(row.record.updatedAt) : '';
  }
  function updateInputs() {
    get('attSave').disabled = !selected || !hasChanges() || saving || conflict || removed;
    get('attSave').textContent = saving ? '저장 중…' : pending ? '저장 재시도' : '출결 저장';
    get('attFields').disabled = saving || !!pending || removed;
    get('attFold').disabled = get('attRestore').disabled = saving;
    get('attRestore').hidden = !conflict && !removed;
    get('attRestore').textContent = removed ? '최신 명단으로 돌아가기' : '최신 기록 다시 불러오기';
    get('attFeedback').classList.toggle('att-error', failed);
    get('attFeedback').textContent = feedback || (hasChanges() ? '저장 전' : savedMessage(selected));
    get('attForm').setAttribute('aria-busy', String(saving));
    get('attClear').disabled = !draft.status;
    for (const radio of get('attOptions').querySelectorAll('input')) radio.checked = radio.value === draft.status;
  }
  function refreshLinkControls() {
    const target = relatedStatus[draft.status];
    get('attLinks').hidden = !target;
    if (!target) return;
    get('attLinkLabel').textContent = '연결할 ' + target + ' 기록 · 선택';
    const options = candidates.slice();
    if (draft.link && !options.some(link => linkKey(link) === linkKey(draft.link))) options.unshift(draft.link);
    get('attLink').innerHTML = '<option value="">연결하지 않음</option>' + options.map(link =>
      '<option value="'+escape(linkKey(link))+'">'+escape(linkLabel(link))+'</option>').join('');
    get('attLink').value = linkKey(draft.link);
    get('attMore').hidden = loadingLinks || (!cursor && !linkFailed);
    get('attMore').textContent = linkFailed ? '다시 조회' : '이전 기록 더 보기';
    get('attLinkInfo').textContent = loadingLinks ? '기록을 불러오는 중…' : linkFailed ? '연결할 기록을 불러오지 못했습니다. 연결 없이 저장할 수 있습니다.' :
      !options.length ? '이 학생의 '+target+' 기록이 없습니다. 연결 없이 저장할 수 있습니다.' : '';
  }
  async function fetchLinks(reset = false) {
    if (reset) { ++linkEpoch; candidates = []; cursor = null; loadingLinks = linkFailed = false; }
    if (!selected || !relatedStatus[draft.status] || loadingLinks) { refreshLinkControls(); return; }
    const ticket = linkEpoch;
    loadingLinks = true; linkFailed = false; refreshLinkControls();
    try {
      const result = await rpc({action:'attendanceCandidates', date:day, id:selected.id, status:draft.status, ...(cursor ? {cursor} : {})});
      if (ticket !== linkEpoch) return;
      const known = new Set(candidates.map(linkKey));
      for (const item of result.items) if (!known.has(linkKey(item))) { candidates.push(item); known.add(linkKey(item)); }
      cursor = result.cursor || null;
    } catch { if (ticket === linkEpoch) linkFailed = true; }
    finally { if (ticket === linkEpoch) { loadingLinks = false; refreshLinkControls(); } }
  }
  function edited() {
    if (!conflict && !removed) setFeedback('');
    updateInputs();
  }
  function updateSource() {
    const count = dayData?.rows.length || 0;
    const recorded = dayData?.rows.filter(row => row.record?.status).length || 0;
    get('attCount').textContent = hasRoster && dayData.sheetAvailable ? recorded+' / '+count+'건 기록' : '';
    get('attSource').classList.toggle('att-error', !!sourceError);
    get('attSource').textContent = sourceError || (reading ? '최신 명단을 확인하는 중…' : dayData?.capturedAt ? '원본 조회 · '+clockLabel(dayData.capturedAt) : '');
    get('attMobileError').hidden = !sourceError; get('attMobileError').textContent = sourceError;
    get('attRefresh').disabled = reading || saving;
  }
  function displayList() {
    const list = get('attList'), search = get('attSearch').value.trim().toLocaleLowerCase('ko');
    const focused = list.contains(document.activeElement) ? document.activeElement.closest('[data-att-id]')?.dataset.attId : null;
    const detached = dayData?.detachedRows || [];
    get('attDetached').hidden = !detached.length;
    get('attDetachedTitle').textContent = '시간표에서 빠진 기록 · '+detached.length+'건';
    get('attDetachedList').innerHTML = detached.map(row => '<li><strong>'+person(row)+'</strong> '+typeLabel(row)+' '+
      escape([row.schoolGrade, row.record?.status].filter(Boolean).join(' · '))+'<small>'+
      [lessonTime(row),escape(row.subject),escape(row.room),escape(row.record?.note)].filter(Boolean).join(' · ')+
      (row.record?.link ? ' · '+escape(linkLabel(row.record.link)) : '')+'</small></li>').join('');
    get('attFilters').hidden = !hasRoster || !dayData.rows.length;
    get('attUnmarked').setAttribute('aria-pressed', String(pendingOnly));
    const rows = (dayData?.rows || []).filter(row => (!pendingOnly || !row.record?.status) &&
      (!search || [row.name, row.schoolGrade].some(x => (x||'').toLocaleLowerCase('ko').includes(search))));
    if (!rows.length) {
      const text = !hasRoster ? (sourceError ? '명단 새로고침을 눌러 다시 확인해 주세요.' : '수업 명단을 불러오는 중입니다.') :
        !dayData.sheetAvailable ? '이 날짜의 라이브 시간표가 없습니다.' : !dayData.rows.length ? '이 날짜에 배정된 내 수업이 없습니다.' :
        search ? '검색 조건에 맞는 학생이 없습니다.' : '모든 수업의 출결을 기록했습니다.';
      list.innerHTML = '<p class="att-empty">'+escape(text)+'</p>';
      return;
    }
    const groups = new Map();
    for (const row of rows) { if (!groups.has(row.start)) groups.set(row.start, []); groups.get(row.start).push(row); }
    list.innerHTML = [...groups].sort(([a],[b]) => a.localeCompare(b)).map(([time, lessons]) =>
      '<section class="att-hour"><h3><time>'+escape(time)+'</time><small>'+lessons.length+'건</small></h3><div>'+
      lessons.map(row => {
        const status = row.record?.status;
        const description = [escape(row.subject),escape(row.room),lessonTime(row)].filter(Boolean).join(' · ');
        return '<button class="att-row" type="button" data-att-id="'+escape(row.id)+'" aria-pressed="'+(selected?.id === row.id)+'">'+
          '<span class="att-ident"><span><strong>'+person(row)+'</strong> <small>'+escape(row.schoolGrade)+'</small></span><span class="att-row-info">'+typeLabel(row)+' '+description+'</span></span>'+
          '<span class="att-badge" data-tone="'+(tone[status]||'blank')+'">'+escape(status || (row.record?.note ? '비고만' : '미기록'))+'</span></button>';
      }).join('')+'</div></section>').join('');
    if (focused) Array.from(list.querySelectorAll('[data-att-id]')).find(button => button.dataset.attId === focused)?.focus({preventScroll:true});
  }
  function showDetail() {
    const visible = !!selected;
    get('attendancePanel').classList.toggle('has-editor', visible);
    get('attForm').hidden = !visible;
    get('attPlaceholder').hidden = visible;
    if (!visible) return;
    get('attName').innerHTML = person(selected); get('attSchool').textContent = selected.schoolGrade || '';
    get('attLesson').innerHTML = typeLabel(selected)+' '+[lessonTime(selected),escape(selected.subject),escape(selected.room)].filter(Boolean).join(' · ');
    get('attSourceStatus').hidden = !selected.sourceStatus;
    get('attSourceStatus').textContent = selected.sourceStatus ? '원본 표기 · '+selected.sourceStatus : '';
    updateInputs();
  }
  function select(row) {
    selected = row || null;
    base = row ? fields(row) : blank(); draft = {...base}; baseRevision = row?.record?.revision || 0;
    pending = null; conflict = removed = false; setFeedback('');
    get('attNote').value = draft.note;
    showDetail(); displayList(); fetchLinks(true);
  }
  async function refresh() {
    if (!active || reading || saving) return;
    const session = epoch, ticket = ++readId;
    reading = true; updateSource();
    try {
      const result = await rpc({action:'attendanceDay',date:day});
      if (epoch !== session || ticket !== readId) return;
      if (result.date !== day || !Array.isArray(result.rows)) throw Error('UNAVAILABLE');
      sourceError = ''; dayData = result; hasRoster = true;
      let row = selected && result.rows.find(item => item.id === selected.id);
      if (selected && hasChanges()) {
        if (!row) {
          removed = true; setFeedback('최신 명단에서 이 수업이 빠졌습니다. 입력한 비고는 이 창에서 확인할 수 있습니다.',true);
        } else {
          removed = false; selected = row;
          if ((row.record?.revision || 0) !== baseRevision && !pending) {
            conflict = true; setFeedback('다른 창에서 수정했습니다. 입력 내용을 확인한 뒤 최신 기록을 불러오세요.',true);
          }
        }
        showDetail(); displayList();
      } else {
        if (!row && !mobile()) row = result.rows[0];
        if (!row || selected?.id !== row.id || (row.record?.revision || 0) !== baseRevision || fieldKey(fields(row)) !== fieldKey(base)) select(row);
        else { selected = row; showDetail(); displayList(); }
      }
    } catch (error) {
      if (epoch !== session || ticket !== readId) return;
      sourceError = sourceText[error.message] || (hasRoster ? '갱신에 실패해 마지막으로 확인한 명단을 표시합니다.' : '최신 시간표를 불러오지 못했습니다.');
      displayList();
    } finally {
      if (epoch === session && ticket === readId) { reading = false; updateSource(); }
    }
  }
  async function save() {
    if (!selected || !hasChanges() || saving || conflict || removed) return false;
    const row = selected, session = epoch;
    const link = draft.link ? {date:draft.link.date,id:draft.link.id} : null;
    pending ||= {action:'attendanceSave',date:day,id:row.id,status:draft.status,note:draft.note,link,revision:baseRevision,operationId:crypto.randomUUID()};
    ++readId; reading = false; saving = true; setFeedback('저장 중…'); updateInputs(); updateSource();
    try {
      const result = await rpc(pending);
      if (epoch !== session) return false;
      const current = dayData.rows.find(item => item.id === row.id);
      if (current) current.record = result.record;
      row.record = result.record;
      base = fields(row); draft = {...base}; baseRevision = row.record?.revision || 0;
      get('attNote').value = draft.note;
      pending = null; setFeedback('저장됨'+(row.record?.updatedAt ? ' · '+clockLabel(row.record.updatedAt) : ''));
      refreshLinkControls(); displayList(); return true;
    } catch (error) {
      if (epoch !== session) return false;
      if (error.message === 'CONFLICT') { pending = null; conflict = true; setFeedback('다른 창에서 수정했습니다. 입력 내용을 확인한 뒤 최신 기록을 불러오세요.',true); }
      else if (error.message === 'NOT_ON_ROSTER') { pending = null; removed = true; setFeedback('이 수업이 변경되었습니다. 최신 명단을 확인해 주세요.',true); }
      else if (error.message === 'LINK_CHANGED') {
        pending = null; draft.link = null;
        setFeedback('연결하려던 기록이 변경되었습니다. 다른 기록을 선택하거나 연결 없이 다시 저장하세요.',true); fetchLinks(true);
      } else if (sourceText[error.message] || /^INVALID_/.test(error.message)) {
        pending = null; setFeedback(sourceText[error.message] || '입력한 출결과 비고를 확인해 주세요.',true);
      } else { setFeedback('저장 결과를 확인하지 못했습니다. 같은 입력으로 다시 시도해 주세요.',true); }
      return false;
    } finally { if (epoch === session) { saving = false; updateInputs(); updateSource(); } }
  }
  function leave(action) {
    if (saving) return;
    if (!hasChanges()) return action();
    if (get('attLeave').open) return;
    navigation = action;
    get('attLeaveText').textContent = pending ? '이전 저장 요청의 결과를 확인하지 못했습니다. 저장을 다시 시도하거나 명단을 나중에 확인할 수 있습니다.' : '선택한 출결 상태와 비고가 아직 저장되지 않았습니다.';
    get('attKeep').textContent = pending ? '저장 확인 후 이동' : '저장 후 이동';
    get('attDiscard').textContent = pending ? '확인하지 않고 이동' : '저장하지 않고 이동';
    get('attKeep').disabled = conflict || removed;
    get('attLeave').showModal(); get('attStay').focus();
  }
  function stop() {
    ++epoch; ++readId; ++linkEpoch; active = false; clearInterval(timer); reading = saving = false;
    selected = navigation = pending = dayData = null; hasRoster = false; sourceError = ''; base = blank(); draft = blank();
    candidates = []; get('attNote').value = ''; get('attList').replaceChildren(); get('attLink').replaceChildren();
  }
  function open(date) {
    stop(); active = true; day = date; pendingOnly = false; get('attSearch').value = '';
    showDetail(); displayList(); updateSource();
    timer = setInterval(() => { if (!document.hidden) refresh(); }, 60000);
    return refresh();
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && active) refresh(); });
  get('attOptions').innerHTML = statuses.map(status =>
    '<label class="att-option" data-tone="'+tone[status]+'"><input type="radio" name="attendanceStatus" value="'+escape(status)+'"><span>'+escape(status)+'</span></label>').join('')+
    '<button type="button" id="attClear">선택 해제</button>';
  get('attOptions').onchange = e => {
    const next = e.target.value;
    if (!statuses.includes(next)) return;
    draft.status = next; draft.link = next === base.status ? base.link : null;
    edited(); fetchLinks(true);
  };
  get('attClear').onclick = () => { draft.status = ''; draft.link = null; edited(); fetchLinks(true); };
  get('attLink').onchange = () => {
    const key = get('attLink').value;
    draft.link = [base.link, ...candidates].find(item => item && linkKey(item) === key) || null;
    edited();
  };
  get('attMore').onclick = () => fetchLinks();
  get('attNote').oninput = e => { draft.note = e.target.value; edited(); };
  get('attForm').onsubmit = e => { e.preventDefault(); save(); };
  get('attSearch').oninput = displayList;
  get('attUnmarked').onclick = () => { pendingOnly = !pendingOnly; displayList(); };
  get('attRefresh').onclick = () => refresh();
  get('attFold').onclick = () => leave(() => { const id = selected?.id; select(null); Array.from(get('attList').querySelectorAll('[data-att-id]')).find(el => el.dataset.attId === id)?.focus({preventScroll:true}); });
  get('attList').onclick = e => {
    const btn = e.target.closest('[data-att-id]');
    if (!btn || !dayData || btn.dataset.attId === selected?.id) return;
    leave(() => { const row = dayData.rows.find(item => item.id === btn.dataset.attId); if (row) { select(row); if (mobile()) get('attFold').focus(); } });
  };
  get('attStay').onclick = () => { navigation = null; get('attLeave').close(); };
  get('attLeave').oncancel = () => { navigation = null; };
  get('attKeep').onclick = async () => {
    const action = navigation; navigation = null; get('attLeave').close();
    if (await save()) action?.();
  };
  get('attDiscard').onclick = () => {
    const action = navigation; navigation = null; get('attLeave').close();
    select(dayData?.rows.find(row => row.id === selected?.id)); action?.();
  };
  get('attRestore').onclick = () => {
    const previous = selected?.id;
    leave(async () => {
      select(null); await refresh();
      if (active && !sourceError) select(dayData.rows.find(row => row.id === previous) || null);
    });
  };
  return {open, stop, leave, hasChanges};
}
