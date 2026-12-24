// These notices only describe the selected teacher's timetable. They never send a message.
(() => {
  'use strict';
  const root = document.createElement('section');
  root.id = 'teacherChanges';
  root.hidden = true;
  root.setAttribute('aria-label', '내 수업 변경 내역');
  root.innerHTML = `
    <div class="tc-summary">
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8">
        <path d="M18 9a6 6 0 0 0-12 0c0 6-2.5 6-2.5 8h17C20.5 15 18 15 18 9ZM10 20a2.5 2.5 0 0 0 4 0"/>
      </svg>
      <strong role="status" aria-live="polite" aria-atomic="true"></strong>
      <span class="tc-hint"></span>
      <button type="button" aria-controls="teacherChangeList" aria-expanded="false">변경 보기</button>
    </div>
    <div id="teacherChangeList" hidden>
      <p>마지막으로 수신한 안내와 현재 시간표를 비교합니다. 등원 완료와 미등원은 시간표에 적힌 경우만 표시합니다.</p>
      <ul></ul>
      <footer><button type="button">확인 완료</button></footer>
    </div>`;
  const heading=root.querySelector('strong'), hint=root.querySelector('.tc-hint');
  const toggle=root.querySelector('button'), detail=root.querySelector('#teacherChangeList');
  const list=detail.querySelector('ul'), done=detail.querySelector('button');
  const memory = new Set(), historyKey='sedu.teacher-change.seen.v1';
  let context='', version='', generation=0, pending=false, updated=0, result=null, action='';
  function scope() {
    if (!authState.loggedIn || authState.isLookup || !currentSheetName || !getActiveTeacherName()) return '';
    if (TimetableAlimtalk.isBackupSheet(currentSheetName) || /가안|초안|사본/.test(currentSheetName)) return '';
    return JSON.stringify([getScheduleSessionKey(),timetableLoginSequence,currentSheetName]);
  }
  function reset() {
    generation++;
    context=version=action='';
    pending=false;
    result=null;
    updated=0;
    root.hidden=true;
    list.replaceChildren();
    heading.textContent=hint.textContent='';
    toggle.disabled=false;
    setExpanded(false);
  }
  function hasRead(id) {
    if(memory.has(id)) return true;
    try { return JSON.parse(localStorage.getItem(historyKey)||'[]').includes(id); }
    catch { return false; }
  }
  function setExpanded(open) {
    detail.hidden=!open;
    if(open) detail.scrollTop=0;
    toggle.setAttribute('aria-expanded',String(open));
    toggle.textContent=open?'접기':'변경 보기';
  }
  function add(parent, tag, value, cls) {
    const node=document.createElement(tag);
    node.textContent=value;
    if(cls) node.className=cls;
    parent.append(node);
    return node;
  }
  function line(row, label, lessons, fallback) {
    const wrap=add(row,'div','','tc-line');
    add(wrap,'span',label);
    const content=add(wrap,'div','');
    if (!lessons.length) content.textContent=fallback;
    for (const lesson of lessons) {
      add(content,'div',[lesson.time, lesson.subject, lesson.type, lesson.status, lesson.room, lesson.arrival, lesson.attendance].filter(Boolean).join(' · '));
    }
  }
  function show(data) {
    if(!data.changes.length) {
      root.hidden=true;
      list.replaceChildren();
      result=null;
      action='';
      setExpanded(false);
      return;
    }
    if(result?.revision===data.revision && !action) return;
    const read=hasRead(data.revision);
    const keepOpen=!!result && !detail.hidden;
    result=data;
    action='';
    root.dataset.state=read?'read':'new';
    heading.textContent=(read?'확인한 변경 ':'내 수업 변경 ')+data.changes.length+'건';
    hint.textContent=[...new Set(data.changes.map(c=>c.title))].slice(0,2).join(' · ');
    list.replaceChildren();
    for (const change of data.changes) {
      const row=add(list,'li','');
      const title=add(row,'div','','tc-title');
      add(title,'strong',change.name,'tc-student');
      add(title,'span',change.title);
      if(Number.isFinite(change.sentAt)) {
        const sent = new Date(change.sentAt+9*3600000);
        if(Number.isFinite(sent.getTime())) {
          const iso=sent.toISOString();
          add(title,'small',iso.slice(5,10).replace('-','/')+' '+iso.slice(11,16)+' 발송');
        }
      }
      if(change.review) add(row,'p','학생 또는 수업을 정확히 대조하기 어렵습니다. 데스크에 확인해 주세요.');
      else {
        line(row,'안내',change.before,'내 수업 없음');
        line(row,'현재',change.after,'내 시간표에서 제외됨');
      }
    }
    done.hidden=read;
    setExpanded(keepOpen);
    root.hidden=false;
  }
  function problem(stale) {
    result=null;
    action=stale?'reload':'retry';
    root.dataset.state='error';
    list.replaceChildren();
    setExpanded(false);
    toggle.textContent=stale?'시간표 갱신':'다시 확인';
    heading.textContent=stale?'더 최신 시간표가 있습니다':'변경 내역을 불러오지 못했습니다';
    hint.textContent='';
    root.hidden=false;
  }
  toggle.onclick=()=>{
    if(action==='reload') { refreshData(false); return; }
    if(action==='retry') { sync(true); return; }
    setExpanded(detail.hidden);
  };
  done.onclick=()=>{
    if(!result || context!==scope()) return;
    const id=result.revision;
    memory.add(id);
    try {
      const old=JSON.parse(localStorage.getItem(historyKey)||'[]');
      localStorage.setItem(historyKey,JSON.stringify([id,...old.filter(x=>typeof x==='string' && x!==id)].slice(0,64)));
    } catch { /* A private window may only retain the current visit. */ }
    root.dataset.state='read';
    heading.textContent='확인한 변경 '+result.changes.length+'건';
    done.hidden=true;
    setExpanded(false);
    toggle.focus({preventScroll:true});
  };
  root.addEventListener('keydown',event=>{
    if(event.key==='Escape' && !detail.hidden) { setExpanded(false);toggle.focus({preventScroll:true}); }
  });
  function prepare() {
    if(context!==scope()) reset();
  }
  async function sync(force=false) {
    const next=scope();
    if(!next || snapshotView || !lastData?.version || lastData.version==='ERROR' || lastData.error) { reset();return; }
    if(next!==context || lastData.version!==version) reset();
    if(pending || (!force && Date.now()-updated < (action?60000:180000))) return;
    if(!root.isConnected) document.querySelector('#mainPage .top-bar').after(root);
    context=next;
    version=lastData.version;
    const seq=++generation;
    pending=true;
    if(action) { toggle.disabled=true;toggle.textContent='확인 중…'; }
    const current=()=>seq===generation && context===scope() && !snapshotView && version===lastData?.version;
    try {
      const response=await snapshotRequest('teacher_changes',currentSheetName,authState.isMaster?getActiveTeacherName():'',null,{version});
      if(!current()) return;
      if(response.stale) problem(true);
      else if(response.date===attendanceDateKey(currentSheetName) && Array.isArray(response.changes)) show(response);
      else problem(false);
    } catch {
      if(current()) problem(false);
    } finally {
      if(seq===generation) { pending=false; updated=Date.now(); toggle.disabled=false; }
    }
  }
  window.teacherScheduleChanges={sync,reset,prepare};
})();
