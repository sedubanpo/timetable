/* Optional, read-only companion to the timetable. No work here gates the grid. */
(() => {
  'use strict';
  const POLL=20000, DAY_INTERVAL=180000;
  const imageUrl=new URL('manager-intro.webp?v=20270102-1',document.currentScript?.src||location.href).href;
  const icons={
    close:'M6 6l12 12M6 18L18 6',
    plane:'M21 3 3 10l7 3 3 8 8-18ZM10 13 21 3',
    done:'M22 11v1a10 10 0 1 1-6-9M22 4 12 14l-3-3',
    clock:'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0M12 6v6l4 2',
    calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M3 10h18M8 3v4m8-4v4M8 14h3m2 3h3',
    next:'M9 5l7 7-7 7', retry:'M20 10a8.5 8.5 0 1 0 0 5M20 4v6h-6'
  };
  const icon=key=>'<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[key]+'"/></svg>';
  const remembered=new Set();
  let current=null;
  const dayLabel=d=>Number(d.slice(5,7))+'월 '+Number(d.slice(8))+'일';
  const valid=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d);
  const account=()=>[timetableLoginSequence,authState.loginId,authState.teacherName,authState.isMaster].join(':');
  const eligible=()=>authState.loggedIn&&!authState.isLookup;
  const active=s=>!!s&&current===s&&eligible()&&s.account===account()&&(!s.auth||s.auth.currentUser===s.user);
  const privateView=()=>document.body.classList.contains('teacher-privacy-active')||
    (authState.isMaster&&isTeacherViewActive());
  const desk=s=>active(s)&&s.role?.canReview&&!privateView();
  const isOpen=()=>!!handoffDialog?.open;
  function node(tag,cls,label){
    const el=document.createElement(tag);el.className=cls;
    if(label!==undefined)el.textContent=label;
    if(tag==='button')el.type='button';
    return el;
  }
  function closeButton(label,onClick){
    const b=node('button','tm-x');
    b.innerHTML=icon('close');b.setAttribute('aria-label',label);b.onclick=onClick;
    return b;
  }
  async function read(s,action,params={}){
    if(!active(s))throw Error('scope');
    const token=await s.user.getIdToken();
    if(!active(s))throw Error('scope');
    const controller=new AbortController();
    s.pending.add(controller);
    const stop=setTimeout(()=>controller.abort(),action==='hoursDeskDay'?30000:16000);
    try{
      const response=await fetch(teacherHoursUrl,{method:'POST',cache:'no-store',redirect:'error',
        signal:controller.signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
        body:JSON.stringify({action,...params})});
      if(response.status===401||response.status===403){if(current===s)reset();throw Error('role');}
      if(!response.ok)throw Error('offline');
      const data=await response.json();
      if(!active(s)||!data.ok)throw Error('unavailable');
      return data;
    }finally{clearTimeout(stop);s.pending.delete(controller);}
  }

  // The introduction is once per account in this browser. Due notices have a
  // shorter lifetime and remain optional, even when storage is unavailable.
  function dismiss(s,remember=false){
    if(remember&&s.key){
      remembered.add(s.key);
      try{localStorage.setItem(s.key,'yes');}catch{/* Memory only on a shared or restricted device. */}
    }
    s.skipped=true;
    const focused=s.panel?.contains(document.activeElement);
    s.panel?.remove();s.panel=null;
    if(focused)document.querySelector('#hoursTeacherShortcut:not([hidden]),#hoursEntryButton:not([hidden])')?.focus({preventScroll:true});
  }
  function introduce(s){
    if(!active(s)||!s.role.canSubmit||!s.role.guideKey||s.skipped||isOpen()||hoursReminderDialog||s.panel)return;
    s.key='sedu:manager:intro:20270102:'+s.role.guideKey;
    if(remembered.has(s.key))return;
    try{if(localStorage.getItem(s.key)==='yes')return;}catch{}
    const panel=node('aside','tm-panel tm-intro');
    panel.setAttribute('aria-labelledby','tmIntroTitle');
    const art=node('img','tm-art');art.src=imageUrl;art.alt='';art.width=870;art.height=378;
    art.onerror=()=>art.remove();
    const content=node('div','tm-copy');
    content.innerHTML='<h2 id="tmIntroTitle">시간표 매니저</h2>'+
      '<p>수업이 끝나면 출결을 기록하고,<br>일정이 바뀌면 데스크에 알려 주세요.</p>'+
      '<dl><dt>'+icon('clock')+'출결·시수</dt><dd>배정된 수업을 불러와 출결과 비고를 확인한 뒤 시수를 제출하세요.</dd>'+
      '<dt>'+icon('calendar')+'수업 시간표</dt><dd>날짜를 선택하고 변경된 수업 일정을 제출하세요.</dd></dl>'+
      '<div class="tm-due" hidden></div>'+
      '<p class="tm-hint">나중에 상단 <b class="tm-pc">시수·시간표</b><b class="tm-mobile">시수</b>에서 열 수 있어요.</p>';
    if(!document.getElementById('hoursTeacherShortcut')){
      content.querySelector('.tm-hint').innerHTML='나중에 상단 <b>시간표 매니저</b>에서 열 수 있어요.';
    }
    const controls=node('div','tm-buttons');
    const ok=node('button','tm-ok','확인'),open=node('button','tm-primary','매니저 열기');
    const close=()=>dismiss(s,true);
    ok.onclick=close;open.onclick=()=>{if(active(s)){close();openTimetableHandoff();}};
    controls.append(ok,open);
    const scroll=node('div','tm-scroll');scroll.append(art,content);
    panel.append(scroll,controls,closeButton('시간표 매니저 안내 닫기',close));
    s.panel=panel;document.body.append(panel);
  }
  function remind(items,choose){
    const s=current;
    if(!active(s)||!s.role?.canSubmit)return false;
    if(s.skipped||isOpen())return true;
    if(!s.panel)return false;
    const due=s.panel.querySelector('.tm-due');
    due.replaceChildren();due.hidden=false;
    due.append(node('strong','','제출할 시수'));
    for(const item of items){
      const entry=node('button','tm-link',dayLabel(item.date)+' · '+item.assigned+'건');
      entry.insertAdjacentHTML('beforeend',icon('next'));
      entry.onclick=()=>{if(active(s)){dismiss(s,true);choose(item.date);}};
      due.append(entry);
    }
    return true;
  }
  const categories=[
    ['delivered','전달','done'],['missing','미전달','clock'],['returned','수정 요청','retry'],
    ['planned','배정','calendar'],['separate','배정 외 접수','plane'],['unknown','확인 필요','clock']
  ];
  function renderDay(s){
    if(!desk(s)||!s.strip?.isConnected)return;
    const strip=s.strip,day=s.day;
    strip.replaceChildren();
    strip.hidden=!s.date;
    if(!s.date)return;
    const inspect=s.role.canInspect&&s.date<=s.role.today;
    const future=s.date>s.role.today;
    const title=node(future?'b':'button','tm-day-title',dayLabel(s.date)+(future?' 수업':' 시수'));
    if(!future){
      title.insertAdjacentHTML('beforeend',icon('next'));
      title.title=inspect?'제출 현황 열기':'시수 검토 열기';
      title.onclick=()=>{if(desk(s))openTimetableHandoff(s.date,inspect?'board':'desk');};
    }
    strip.append(title);
    if(s.failed){
      const button=node('button','tm-retry','조회 실패 · 다시 시도');
      button.onclick=()=>sync(true);
      strip.append(button);
    }
    if(!day){
      if(!s.failed)strip.append(node('span','tm-note','확인 중…'));
      return;
    }
    if(day.issue)strip.append(node('span','tm-note',day.issue==='missing'?'배정 스냅샷 없음':'배정 확인 필요'));
    else if(day.before)strip.append(node('span','tm-note','도입 전 수업'));
    const names=Object.values(day.groups).some(g=>g.length);
    if(!names&&!day.issue&&!day.before)strip.append(node('span','tm-note','배정 강사 없음'));
    for(const [key,label,glyph] of categories){
      const group=day.groups[key];
      if(!group.length&&(!['delivered','missing'].includes(key)||day.issue||day.before||day.date>day.today||!names))continue;
      const part=node('span','tm-group tm-'+key),count=node('b','',label+' '+group.length);
      count.insertAdjacentHTML('afterbegin',icon(glyph));
      part.append(count);
      for(const name of group)part.append(node('span','tm-name',name));
      strip.append(part);
    }
    if(day.unlinked)strip.append(node('span','tm-note','계정 확인 필요 '+day.unlinked+'건'));
  }
  async function loadDay(s,date){
    const seq=++s.seq;
    s.loading=true;
    try{
      const data=await read(s,'hoursDeskDay',{date});
      if(!desk(s)||s.seq!==seq)return;
      if(data.date!==date||!data.groups||categories.some(([k])=>!Array.isArray(data.groups[k])))throw Error('invalid');
      s.failed=false;s.day=data;s.fetched=Date.now();
    }catch{
      if(s.seq!==seq||!desk(s))return;
      // Stale names must not be interpreted as missing reports.
      s.day=null;s.failed=true;s.fetched=Date.now();
    }finally{
      if(s.seq===seq){s.loading=false;renderDay(s);}
    }
  }
  function dismissToast(s,advance=true){
    clearTimeout(s.hide);clearTimeout(s.next);
    s.toast?.remove();s.toast=null;s.event=null;
    if(advance&&s.queue.length)s.next=setTimeout(()=>notify(s),250);
  }
  function notify(s){
    if(!desk(s)||s.toast||!s.queue.length||document.hidden||isOpen()||document.querySelector('dialog[open]'))return;
    const event=s.queue.shift(),hours=event.kind==='hours';
    const toast=node('aside','tm-toast'+(hours?'':' tm-schedule'));
    s.toast=toast;s.event=event;
    const link=node('button','tm-receipt'),stamp=node('span','tm-stamp');
    stamp.innerHTML=icon(hours?'plane':'calendar');
    const copy=node('span','tm-detail');
    const kind=hours?(event.number>1?'시수 재접수':'시수 접수'):'수업 시간표 변경 접수';
    copy.append(node('b','',kind),node('span','',event.teacher+' 선생님 · '+dayLabel(event.date)+' 수업'));
    link.append(stamp,copy);
    link.insertAdjacentHTML('beforeend',icon('next'));
    link.onclick=()=>{
      if(!desk(s))return;
      dismissToast(s,false);
      openTimetableHandoff(event.date,hours?'desk':'scheduleInbox',event.teacher);
    };
    toast.append(link,closeButton('접수 알림 닫기',()=>dismissToast(s)));
    const hold=()=>clearTimeout(s.hide);
    const expire=()=>{hold();s.hide=setTimeout(()=>dismissToast(s),9000);};
    toast.addEventListener('mouseenter',hold);toast.addEventListener('focusin',hold);
    toast.addEventListener('mouseleave',()=>{if(!toast.contains(document.activeElement))expire();});
    toast.addEventListener('focusout',e=>{if(!toast.contains(e.relatedTarget))expire();});
    if(!s.live){
      s.live=node('div','tm-live');s.live.setAttribute('aria-live','polite');s.live.setAttribute('aria-relevant','additions');
      document.body.append(s.live);
    }
    s.live.append(toast);expire();
  }
  function conceal(s){
    s.seq++;s.date='';s.day=null;s.failed=false;s.loading=false;
    s.strip?.remove();s.strip=null;
    s.queue.length=0;dismissToast(s,false);
    s.live?.remove();s.live=null;
  }
  function sync(force=false){
    const s=current;
    if(!s)return;
    if(!active(s)){reset();return;}
    if(!s.role?.canReview)return;
    if(privateView()){conceal(s);return;}
    const date=attendanceDateKey(currentSheetName),bar=document.querySelector('.staff-status');
    const changed=s.date!==date;
    if(changed){
      s.seq++;s.date=date;s.day=null;s.failed=false;s.loading=false;s.fetched=0;
      s.strip?.replaceChildren();
    }
    if(bar&&(!s.strip||s.strip.parentElement!==bar)){
      s.strip?.remove();
      s.strip=node('section','tm-strip');s.strip.setAttribute('aria-label','강사별 시수 전달 현황');
      bar.append(s.strip);renderDay(s);
    }else if(changed)renderDay(s);
    if(!document.hidden&&valid(date)&&(force||(!s.loading&&(changed||Date.now()-s.fetched>=(s.failed?POLL:DAY_INTERVAL))))){
      void loadDay(s,date);
    }
    notify(s);
  }
  function processEvents(s,result){
    if(!active(s)||!result.canReview){if(current===s)reset();return;}
    let refresh=result.today!==s.role.today;
    s.role.today=result.today;
    s.clock=Math.max(s.clock,result.clock);
    for(const [id,time] of s.seen)if(time<s.clock-3600000)s.seen.delete(id);
    for(const event of result.events){
      if(!event?.id||s.seen.has(event.id)||event.submittedAt<=s.baseline||!valid(event.date)||
        !['schedule','hours'].includes(event.kind)||!event.teacher||
        (event.kind==='schedule'&&event.date<result.today))continue;
      s.seen.set(event.id,event.submittedAt);
      if(event.kind==='hours'&&event.date===s.date)refresh=true;
      if(desk(s))s.queue.push(event);
    }
    sync(refresh);
  }
  async function poll(s){
    if(!active(s)){if(current===s)reset();return;}
    if(document.hidden||s.polling||!s.role?.canReview)return;
    s.polling=true;clearTimeout(s.timer);
    try{
      if(privateView())return;
      const result=await read(s,'hoursActivity',{since:s.clock});
      processEvents(s,result);
    }catch{
      if(active(s))sync();
    }finally{
      s.polling=false;
      if(active(s)&&!document.hidden)s.timer=setTimeout(()=>poll(s),POLL);
    }
  }
  function reset(){
    const s=current;current=null;
    if(!s)return;
    clearTimeout(s.timer);s.off?.();
    for(const request of s.pending)request.abort();
    s.panel?.remove();conceal(s);
  }
  async function identify(s){
    try{
      const auth=await getLiveFirebaseAuth();
      if(!active(s)||!auth.currentUser)return;
      s.auth=auth;s.user=auth.currentUser;
      s.off=auth.onAuthStateChanged?.(user=>{if(current===s&&user!==s.user)reset();});
      const role=await read(s,'hoursActivity');
      if(!active(s))return;
      s.role=role;s.baseline=s.clock=role.clock;
      if(role.canReview){
        sync();
        if(!document.hidden)s.timer=setTimeout(()=>poll(s),POLL);
      }else if(role.canSubmit)introduce(s);
      return role;
    }catch{
      if(active(s)&&!s.role&&!document.hidden)s.timer=setTimeout(()=>identify(s),POLL);
    }
  }
  function start(){
    if(active(current))return current.identification;
    reset();if(!eligible())return;
    const s=current={account:account(),pending:new Set(),seq:0,seen:new Map(),queue:[],skipped:isOpen()};
    s.identification=identify(s);
    return s.identification;
  }
  function opening(){
    const s=current;if(!s)return;
    dismiss(s,!!s.panel);
    if(s.toast)dismissToast(s,false);
  }
  function onVisible(){
    const s=current;if(!s)return;
    if(!active(s)){reset();return;}
    clearTimeout(s.timer);
    if(document.hidden){
      if(s.toast){s.queue.unshift(s.event);dismissToast(s,false);}
      return;
    }
    if(s.role?.canReview){sync();void poll(s);}
    else if(!s.role&&!s.pending.size)void identify(s);
  }
  document.addEventListener('visibilitychange',onVisible);
  window.addEventListener('online',onVisible);
  document.addEventListener('keydown',e=>{
    const s=current;
    if(e.key!=='Escape'||e.defaultPrevented||!s||isOpen()||document.querySelector('dialog[open]'))return;
    if(s.panel)dismiss(s,true);
    else if(s.toast)dismissToast(s);
  });
  // The grid may be usable before these optional assets finish downloading.
  window.timetableManagerEntry={start,sync,remind,reset,opening,closed:()=>sync(true)};
  if(typeof hoursEntryStarted!=='undefined'&&hoursEntryStarted)start();
})();
