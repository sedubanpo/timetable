// In-app, read-only comparison. Only the opaque acknowledgement is persisted.
(() => {
  'use strict';
  const root=document.createElement('section');
  root.id='teacherChanges';
  root.hidden=true;
  root.setAttribute('aria-label','내 수업 변경 내역');
  const icons={
    clock:'<path d="M3 11a9 9 0 1 1 2.5 7M3 5v6h6M12 7v5l3 2"/>',
    down:'<path d="m6 9 6 6 6-6"/>',
    close:'<path d="m6 6 12 12M18 6 6 18"/>',
    check:'<path d="m5 12 4 4L19 6"/>',
    bell:'<path d="M18 9a6 6 0 0 0-12 0c0 6-2.5 6-2.5 8h17C20.5 15 18 15 18 9ZM10 20a2.5 2.5 0 0 0 4 0"/>'
  };
  const icon=name=>'<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.9">'+icons[name]+'</svg>';
  root.innerHTML=[
    '<div class="tc-summary"><div class="tc-heading">'+icon('bell')+'<strong role="status" aria-live="polite" aria-atomic="true"></strong></div>',
    '<span class="tc-hint" aria-live="polite" aria-atomic="true"></span>',
    '<button type="button" aria-controls="teacherChangeList" aria-expanded="false" class="tc-toggle">변경 보기</button>',
    '<button type="button" class="tc-history" aria-haspopup="dialog" aria-controls="teacherChangeHistory">'+icon('clock')+'상세 이력</button></div>',
    '<div id="teacherChangeList" hidden><div class="tc-inner"><ul></ul>',
    '<footer><p>마지막으로 수신한 안내와 현재 시간표를 비교합니다.</p>',
    '<button type="button">'+icon('check')+'확인 완료</button></footer></div></div>'
  ].join('');
  const dialog=document.createElement('dialog');
  dialog.id='teacherChangeHistory';
  dialog.setAttribute('aria-labelledby','tc-history-title');
  dialog.innerHTML=[
    '<header><div><div class="tc-date"></div><h2 id="tc-history-title">수업 변경 이력</h2></div>',
    '<button type="button" class="tc-close" aria-label="변경 이력 닫기" autofocus>'+icon('close')+'</button></header>',
    '<div class="tc-filters" role="group" aria-label="변경 학생 선택"></div>',
    '<div class="tc-scroll" tabindex="0" aria-label="학생별 변경 기록"></div>',
    '<div class="tc-legend">변경 감지 시각은 시간표를 수정한 시각과 다를 수 있습니다. 기록 사이의 수정은 표시되지 않을 수 있습니다.</div>'
  ].join('');
  const heading=root.querySelector('strong'), hint=root.querySelector('.tc-hint');
  const toggle=root.querySelector('.tc-toggle'), detail=root.querySelector('#teacherChangeList');
  const list=detail.querySelector('ul'), done=detail.querySelector('button'), historyButton=root.querySelector('.tc-history');
  const filters=dialog.querySelector('.tc-filters'), scroll=dialog.querySelector('.tc-scroll');
  const visits=new Map();
  const memory=new Set(), historyKey='sedu.teacher-change.seen.v1';
  let context='', version='', generation=0, pending=false, updated=0, result=null, action='', selected='', back=null;
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  function add(parent,tag,text,cls) {
    const node=document.createElement(tag);
    if(text) node.textContent=text;
    if(cls) node.className=cls;
    parent.append(node);
    return node;
  }
  function stamp(ms) {
    if(!Number.isFinite(ms))return '';
    const d=new Date(ms+9*3600000);
    if(!Number.isFinite(d.getTime()))return '';
    const iso=d.toISOString();
    return iso.slice(5,10).replace('-','/')+' '+iso.slice(11,16);
  }
  function scope() {
    if(!authState.loggedIn || authState.isLookup || !currentSheetName || !getActiveTeacherName()) return '';
    if(TimetableAlimtalk.isBackupSheet(currentSheetName) || /가안|초안|사본/.test(currentSheetName))return '';
    return JSON.stringify([getScheduleSessionKey(),timetableLoginSequence,currentSheetName]);
  }
  function current() {
    return context && context===scope() && !snapshotView && version===lastData?.version;
  }
  function hasRead(id) {
    if(memory.has(id))return true;
    try {return JSON.parse(localStorage.getItem(historyKey)||'[]').includes(id);}
    catch {return false;}
  }
  function setExpanded(open) {
    detail.hidden=!open;
    if(open)detail.scrollTop=0;
    toggle.setAttribute('aria-expanded',String(open));
    toggle.innerHTML=(open?'접기':'변경 보기')+icon('down');
  }
  function clearDialog() {
    selected='';
    if(dialog.open)dialog.close();
    filters.replaceChildren();
    scroll.replaceChildren();
  }
  function reset(sameView=false) {
    if(!sameView)visits.clear();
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
    back=null;
    clearDialog();
    clearHighlights();
  }

  // The compact line gives only the changed fact. Both complete lessons
  // remain available for multi-period, overlapping and split assignments.
  function difference(c) {
    if(c.review)return '데스크 확인 필요';
    const a=c.before||[], b=c.after||[];
    if(a.length!==1 || b.length!==1) {
      const absent=b.find(l=>TimetableAlimtalk.exclusion(l));
      if(absent)return absent.time+' '+absent.status;
      return c.title||'수업 변경';
    }
    const prev=a[0], now=b[0], parts=[];
    if(prev.attendance!==now.attendance)parts.push(now.attendance||'등원 기록 변경');
    if(prev.status!==now.status)parts.push((prev.status||'상태 미표기')+' → '+(now.status||'상태 미표기'));
    if(prev.time!==now.time) {
      const [p,q]=prev.time.split('–'),[r,s]=now.time.split('–');
      if(q&&s&&p===r)parts.push('종료 '+q+' → '+s);
      else if(q&&s&&q===s)parts.push('시작 '+p+' → '+r);
      else parts.push(prev.time+' → '+now.time);
    }
    if(prev.arrival!==now.arrival)parts.push(now.arrival||'도착 예정 시각 삭제');
    if(prev.room!==now.room)parts.push(prev.room+' → '+now.room);
    for(const field of ['subject','type'])if(prev[field]!==now[field])parts.push(prev[field]+' → '+now[field]);
    return parts.join(' · ')||c.title||'수업 변경';
  }
  const attention=c=>c.review || !c.after.length ||
    c.after.some(l=>TimetableAlimtalk.exclusion(l) || ['미등원','확인 필요'].includes(l.attendance) || ['지각','병결'].includes(l.status));
  const fields=['time','subject','type','status','room','arrival','attendance'];
  function line(row,label,lessons,empty,compare) {
    const wrap=add(row,'div','','tc-line');
    add(wrap,'span',label,'tc-label');
    const content=add(wrap,'div','','tc-lesson');
    if(!lessons.length)content.textContent=empty;
    for(const lesson of lessons) {
      const slots=add(content,'div','','tc-slots');
      for(const field of fields) {
        const value=lesson[field];
        if(!value)continue;
        const changed=compare?.length && !compare.some(old=>old[field]===value);
        add(slots,changed?'mark':'span',value,'tc-'+field);
      }
    }
  }
  function comparison(row,c,previous='안내',next='현재',missing='내 시간표에서 제외됨') {
    if(c.review) {
      add(row,'p','학생 또는 수업을 정확히 대조하기 어렵습니다. 데스크에 확인해 주세요.','tc-review');
      return;
    }
    line(row,previous,c.before,'내 수업 없음');
    line(row,next,c.after,missing,c.before);
  }
  function changeRow(change) {
    const row=add(list,'li');
    if(attention(change))row.classList.add('tc-warning');
    const name=add(row,'div','','tc-title');
    add(name,'strong',change.name,'tc-student');
    add(name,'span',change.title,'tc-kind');
    if(stamp(change.sentAt))add(name,'small',stamp(change.sentAt)+' 발송 기준');
    comparison(row,change);
    if(!change.review) {
      const more=add(row,'button','이력 보기','tc-more');
      more.type='button';
      more.setAttribute('aria-haspopup','dialog');
      more.onclick=()=>openHistory(change.name,more);
    }
  }

  function historyRows(data) {
    const groups=new Map((data.history||[]).map(g=>[g.name,g]));
    const ordered=[];
    for(const change of [...data.changes].sort((a,b)=>Number(attention(b))-Number(attention(a)))) {
      if(change.review) {
        ordered.push({name:change.name,review:true,events:[],change});
        continue;
      }
      const stored=groups.get(change.name), events=[...(stored?.events||[])];
      // Older servers or late additions may have no recorded event for this teacher.
      if(!events.length && change.before.length && stamp(change.sentAt))
        events.push({kind:'sent',at:change.sentAt,after:change.before});
      ordered.push({name:change.name,current:change.after,events,change});
      groups.delete(change.name);
    }
    return ordered.concat([...groups.values()].filter(g=>!data.changes.some(c=>c.name===g.name)));
  }
  // A send log can record omission of a lesson but cannot tell us the
  // original attendance status. Keep confirmed live states only in RAM,
  // while looking at this same teacher/day, and only for students that
  // the server still includes in the authenticated history response.
  function includeRecentViews(data) {
    if(!Array.isArray(data.history)||!Number.isFinite(data.checkedAt)) {
      visits.clear();
      return;
    }
    const available=new Set();
    for(const g of data.history) {
      const baseline=g.events.findLast(e=>e.kind==='sent'||e.kind==='resent');
      if(!baseline||!Array.isArray(g.current))continue;
      available.add(g.name);
      const prior=visits.get(g.name);
      let previous=[];
      if(prior && same(prior.baseline,baseline) && data.checkedAt>=prior.at) {
        previous=prior.previous;
        if(data.checkedAt>prior.at && !same(prior.current,g.current) && !same(prior.current,baseline.after)) {
          previous=previous.concat({kind:'view',at:prior.at,after:prior.current});
        }
        previous=previous.filter(e=>!g.events.some(saved=>saved.kind==='observed' &&
          same(saved.after,e.after) && saved.at>=baseline.at)).slice(-12);
      }
      visits.set(g.name,{baseline,at:data.checkedAt,current:g.current,previous});
      if(previous.length)g.events=[...g.events,...previous].sort((a,b)=>a.at-b.at);
    }
    for(const name of visits.keys())if(!available.has(name))visits.delete(name);
  }
  function eventStep(parent,event) {
    const item=add(parent,'li','','tc-step');
    const header=add(item,'div','','tc-step-head');
    const observed=event.kind==='observed';
    const type=observed?'변경 감지':event.kind==='view'?'이 화면에서 확인':
      event.kind==='repeat'?'같은 내용으로 다시 발송':event.kind==='resent'?'다시 발송':'안내 발송';
    add(header,'strong',type);
    if(stamp(event.latestAt)&&stamp(event.latestAt)!==stamp(event.at)) {
      const times=add(header,'span','','tc-receipts');
      add(times,'time','최초 '+stamp(event.at));
      add(times,'time','최종 '+stamp(event.latestAt));
    } else add(header,'time',stamp(event.at));
    if(observed)item.classList.add('tc-observed');
    if(event.kind==='view') {
      line(item,'당시',event.after,'당시 내 수업 없음');
    } else if(!event.before) {
      line(item,'안내',event.after,'안내한 내 수업 없음');
    } else {
      const change=event.after.length?difference(event):event.title;
      add(item,'div',change,'tc-fact');
      comparison(item,event,observed?'이전':'기존 안내',observed?'변경':'새 안내','내 수업 없음');
      if(observed&&!event.after.length)add(item,'p','당시 안내 목록에는 이 수업의 출결 사유가 남아 있지 않습니다.','tc-note');
    }
  }
  function historySection(g) {
    const section=add(scroll,'section','','tc-section');
    const title=add(section,'h3');
    add(title,'span',g.name,'tc-student');
    add(title,'span',g.review?'확인 필요':g.change?.title||'현재 차이 없음','tc-kind');
    if(g.review) {comparison(section,g.change);return;}
    const track=add(section,'ol','','tc-steps');
    const live=add(track,'li','','tc-step tc-live');
    const header=add(live,'div','','tc-step-head');
    add(header,'strong','현재 시간표');
    if(stamp(result.checkedAt))add(header,'time',stamp(result.checkedAt)+' 확인');
    if(g.change) {
      if(attention(g.change))live.classList.add('tc-warning');
      add(live,'div',difference(g.change),'tc-fact');
      comparison(live,g.change);
    } else if(g.current)line(live,'현재',g.current,'내 시간표에 수업 없음');
    // Keep the chronology if an actual change happened between two
    // deliveries of the same class. Otherwise show the two stamps together.
    const chronological=g.events.flatMap((e,i)=>{
      if(!e.latestAt||!(e.latestAt>g.events[i+1]?.at))return [e];
      return [{...e,latestAt:null},{kind:'repeat',at:e.latestAt,after:e.after}];
    });
    for(const event of chronological.sort((a,b)=>b.at-a.at))eventStep(track,event);
    if(!g.events.length)add(section,'p','이 수업에 대한 이전 안내 기록이 없습니다.','tc-note');
  }
  function paintHistory() {
    if(!current()||!result)return;
    const rows=historyRows(result);
    if(!rows.some(g=>g.name===selected))selected='';
    dialog.querySelector('.tc-date').textContent=result.date.slice(5).replace('-','/')+' 수업 · 최신순';
    filters.replaceChildren();
    filters.hidden=rows.length<2;
    if(!filters.hidden) {
      for(const name of ['',...rows.map(g=>g.name)]) {
        const filter=add(filters,'button');
        filter.type='button';
        if(name)add(filter,'span',name,'tc-student');
        else filter.textContent='전체 '+rows.length+'명';
        filter.setAttribute('aria-pressed',String(selected===name));
        filter.onclick=()=>{
          selected=name;
          for(const b of filters.children)b.setAttribute('aria-pressed',String(b===filter));
          fill();
        };
      }
    }
    function fill() {
      scroll.replaceChildren();
      if(result.historyPartial)add(scroll,'p','일부 이전 기록을 불러오지 못했습니다. 확인된 내역만 표시합니다.','tc-partial');
      for(const g of rows)if(!selected||selected===g.name)historySection(g);
      scroll.scrollTop=0;
    }
    fill();
  }
  function openHistory(name='',opener=historyButton) {
    if(!current()||!result)return;
    selected=name;
    // A tapped button does not necessarily become active on mobile WebKit.
    back=opener;
    if(!dialog.isConnected)document.body.append(dialog);
    paintHistory();
    dialog.showModal();
    filters.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  historyButton.onclick=()=>openHistory();
  dialog.querySelector('.tc-close').onclick=()=>dialog.close();
  dialog.addEventListener('click',e=>{
    if(e.target!==dialog)return;
    const r=dialog.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
  });
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    clearDialog();
    if(back?.isConnected&&current())back.focus({preventScroll:true});
    back=null;
    if(typeof resumeDeferredScheduleCheck==='function')resumeDeferredScheduleCheck();
  });

  // Mark the exact assignment, never another lesson by the same student.
  let paintQueued=false;
  function clearHighlights() {
    document.querySelectorAll('[data-tc-mark]').forEach(n=>n.removeAttribute('data-tc-mark'));
  }
  function queueHighlights() {
    if(paintQueued)return;
    paintQueued=true;
    queueMicrotask(()=>{
      paintQueued=false;
      clearHighlights();
      if(!result||!current()||root.dataset.state!=='new')return;
      const index=new Map();
      for(const c of result.changes) {
        if(c.review||!c.after.length)continue;
        index.set(TimetableAlimtalk.studentNameKey(c.name),c.after.filter(l=>!c.before.some(b=>same(l,b))));
      }
      if(!index.size)return;
      const rows=document.querySelectorAll('#scheduleTable .is-student,#teacherMobileList .teacher-simple-student,#teacherMobileList .teacher-student-item');
      for(const row of rows) {
        const name=row.querySelector('.student-name-button,.teacher-simple-name-trigger,.mobile-student-name')?.textContent;
        const lessons=index.get(TimetableAlimtalk.studentNameKey(name));
        if(!lessons)continue;
        const hour=Number(row.dataset.scheduleHour);
        const lesson=lessons.find(l=>{
          if(row.dataset.scheduleSubject!==l.subject)return false;
          const times=(l.time.match(/\d\d:\d\d/g)||[]).map(t=>Number(t.slice(0,2))*60+Number(t.slice(3)));
          return times.length>=2&&times[0]<(hour+1)*60&&times.at(-1)>hour*60;
        });
        if(lesson)row.dataset.tcMark=TimetableAlimtalk.exclusion(lesson)||lesson.attendance==='미등원'?'attendance':'changed';
      }
    });
  }
  function show(data) {
    includeRecentViews(data);
    if(!data.changes.length && !data.history?.length) {
      root.hidden=true;
      list.replaceChildren();
      clearDialog();
      clearHighlights();
      result=null;
      action='';
      setExpanded(false);
      return;
    }
    const unchanged=result?.revision===data.revision && !action && same(result?.history,data.history) &&
      !!result?.historyPartial===!!data.historyPartial;
    if(unchanged) {result=data;queueHighlights();return;}
    const active=data.changes.length>0;
    const read=active && hasRead(data.revision);
    const keepOpen=active && !!result && !detail.hidden;
    result=data;
    action='';
    root.dataset.state=active?(read?'read':'new'):'past';
    heading.textContent=active?(read?'확인한 변경 ':'내 수업 변경 ')+data.changes.length+'건':'이전 수업 변경 이력';
    const priority=[...data.changes].sort((a,b)=>Number(attention(b))-Number(attention(a)));
    const facts=[...new Set(priority.map(difference))];
    hint.replaceChildren();
    if(active) {
      for(const fact of facts.slice(0,2))add(hint,'span',fact);
    } else add(hint,'span','현재 안내와 차이 없음');
    historyButton.hidden=false;
    toggle.hidden=!active;
    list.replaceChildren();
    priority.forEach(changeRow);
    done.hidden=read;
    setExpanded(keepOpen);
    root.hidden=false;
    if(dialog.open)paintHistory();
    queueHighlights();
  }
  function problem(stale) {
    visits.clear();
    result=null;
    action=stale?'reload':'retry';
    root.dataset.state='error';
    list.replaceChildren();
    clearDialog();
    clearHighlights();
    setExpanded(false);
    toggle.hidden=false;
    historyButton.hidden=true;
    toggle.textContent=stale?'시간표 갱신':'다시 확인';
    heading.textContent=stale?'더 최신 시간표가 있습니다':'변경 내역을 불러오지 못했습니다';
    hint.textContent='';
    root.hidden=false;
  }
  toggle.onclick=()=>{
    if(action==='reload') {refreshData(false);return;}
    if(action==='retry') {sync(true);return;}
    if(current())setExpanded(detail.hidden);
  };
  done.onclick=()=>{
    if(!result||!current())return;
    const id=result.revision;
    memory.add(id);
    try {
      const old=JSON.parse(localStorage.getItem(historyKey)||'[]');
      localStorage.setItem(historyKey,JSON.stringify([id,...old.filter(x=>typeof x==='string'&&x!==id)].slice(0,64)));
    } catch { /* Private windows may only retain the current visit. */ }
    root.dataset.state='read';
    heading.textContent='확인한 변경 '+result.changes.length+'건';
    done.hidden=true;
    clearHighlights();
    setExpanded(false);
    toggle.focus({preventScroll:true});
  };
  root.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!detail.hidden) {setExpanded(false);toggle.focus({preventScroll:true});}
  });
  function prepare() {
    if(context!==scope())reset();
  }
  async function sync(force=false) {
    const next=scope();
    if(!next||snapshotView||!lastData?.version||lastData.version==='ERROR'||lastData.error){reset();return;}
    if(next!==context||lastData.version!==version)reset(next===context);
    if(pending||(!force&&Date.now()-updated<(action?60000:180000)))return;
    if(!root.isConnected)document.querySelector('#mainPage .top-bar').after(root);
    context=next;
    version=lastData.version;
    const seq=++generation;
    pending=true;
    if(action) {toggle.disabled=true;toggle.textContent='확인 중…';}
    try {
      const response=await snapshotRequest('teacher_changes',currentSheetName,authState.isMaster?getActiveTeacherName():'',null,{version,includeHistory:true});
      if(seq!==generation||!current())return;
      if(response.stale)problem(true);
      else if(response.date===attendanceDateKey(currentSheetName)&&Array.isArray(response.changes))show(response);
      else problem(false);
    } catch {
      if(seq===generation&&current())problem(false);
    } finally {
      if(seq===generation){pending=false;updated=Date.now();toggle.disabled=false;}
    }
  }
  window.teacherScheduleChanges={sync,reset,prepare,queueHighlights};
})();
