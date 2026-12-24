// Read-only manager dialog. Fetch student-level detail only for the selected account.
(() => {
  'use strict';
  const dialog=document.createElement('dialog');
  dialog.id='teacherConfirmationStatus';
  dialog.setAttribute('aria-labelledby','tcr-title');
  dialog.innerHTML=[
    '<header><button type="button" hidden class="tcr-back" aria-label="강사 목록으로 돌아가기"><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></button><div><p class="tcr-date"></p><h2 id="tcr-title">변경 확인 현황</h2></div>',
    '<button type="button" class="tcr-refresh" aria-label="새로고침"><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9a9 9 0 0 1 15-4l3 3m0-6v6h-6M21 15a9 9 0 0 1-15 4l-3-3m0 6v-6h6"/></svg><span>새로고침</span></button>',
    '<button type="button" autofocus class="tcr-close" aria-label="확인 현황 닫기"><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header>',
    '<div class="tcr-notice" role="status" aria-live="polite"></div>',
    '<div class="tcr-body" hidden>',
    '<div class="tcr-counter"><div><strong></strong><span></span></div><div class="tcr-track"><i></i></div></div>',
    '<div class="tcr-tools"><div class="tcr-filters" role="group" aria-label="확인 상태"></div>',
    '<label><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/></svg><input type="search" placeholder="강사명 검색" aria-label="확인 현황 강사 검색" autocomplete="off"></label></div>',
    '<div class="tcr-list" aria-label="강사별 확인 기록" tabindex="0"><table><thead><tr>',
    '<th scope="col">강사</th><th scope="col">변경</th><th scope="col">상태</th><th scope="col">확인 시각</th></tr></thead><tbody></tbody></table>',
    '<p class="tcr-empty" hidden></p>',
    '<details class="tcr-missing" hidden><summary></summary><div class="tcr-name"></div></details>',
    '<details class="tcr-missing tcr-excluded" hidden><summary></summary><div class="tcr-name"></div></details></div></div>',
    '<div class="tcr-detail" hidden></div>',
    '<footer><span>강사가 ‘확인 완료’를 눌러야 기록됩니다. 이후 변경이 생기면 다시 미확인으로 표시됩니다.</span><small>한국 시간 기준</small></footer>'
  ].join('');
  const find=selector=>dialog.querySelector(selector);
  const table=find('table'),body=find('tbody'),search=find('input'),filters=find('.tcr-filters');
  const notice=find('.tcr-notice'),empty=find('.tcr-empty'),refresh=find('.tcr-refresh'),panel=find('.tcr-body');
  const missing=find('.tcr-missing'),excluded=find('.tcr-excluded'),list=find('.tcr-list');
  const detailPanel=find('.tcr-detail'),back=find('.tcr-back'),title=find('h2'),foot=find('footer span');
  const defaultFoot=foot.textContent;
  const view=window.createTeacherConfirmationDetail?.(detailPanel,add,stamp);
  let selected=null;
  const targets=new WeakMap();
  let missingNames=[],excludedNames=[];
  const launch=document.getElementById('teacherConfirmationBtn'),dashboard=document.getElementById('teacherDashboardConfirmations');
  let scope='',generation=0,loading=false,rows=[],filter='all',timer=0,opener=null,ready=false;
  const states={all:'전체',pending:'미확인',confirmed:'확인 완료',none:'변경 없음',error:'조회 오류'};
  const rank={pending:0,error:1,confirmed:2,none:3};
  const key=value=>value.replace(/\s+/g,'').replace(/선생님$|T$/,'').toLowerCase();
  function add(parent,tag,text,cls) {
    const node=document.createElement(tag);
    if(cls)node.className=cls;
    node.textContent=text;
    parent.append(node);
    return node;
  }
  function session() {
    return authState.loggedIn&&authState.isMaster&&!authState.isLookup&&currentSheetName ?
      JSON.stringify([getScheduleSessionKey(),timetableLoginSequence,currentSheetName]):'';
  }
  function stamp(at) {
    const iso=new Date(at+9*3600000).toISOString();
    return [iso.slice(5,10).replace('-','/'),iso.slice(11,19)];
  }
  function showNames(section,names,label,query) {
    const matches=names.filter(name=>key(name).includes(query));
    section.hidden=filter!=='all'||!matches.length;
    section.querySelector('summary').textContent=label+' ('+matches.length+'명)';
    section.querySelector('div').textContent=matches.join(' · ');
    if(query&&!section.hidden)section.open=true;
  }
  function changeButton(parent,row,label,at=null) {
    if(!row.detailKey||!view) {
      if(!at)add(parent,'span',label);
      return parent;
    }
    const button=add(parent,'button',at?'':label,at?'tcr-at':'tcr-count');
    button.type='button';
    button.setAttribute('aria-label',at?stamp(at).join(' ')+' 확인한 변경 내역 보기':label+' 변경 상세 이력 보기');
    button.setAttribute('aria-controls','tcr-detail');
    button.onclick=()=>openDetail(row,button,at);
    targets.set(button,{key:row.detailKey,at});
    return button;
  }
  function render() {
    const focus=targets.get(document.activeElement);
    const previous=new Set([...body.querySelectorAll('details[open]')].map(el=>el.dataset.row));
    const query=key(search.value);
    body.replaceChildren();
    for(const [name,label] of Object.entries(states)) {
      const count=rows.filter(row=>name==='all'||name===row.state).length;
      let button=filters.querySelector('[data-filter="'+name+'"]');
      if(!button) {
        button=add(filters,'button','');
        button.type='button';
        button.dataset.filter=name;
        button.onclick=()=>{filter=name;list.scrollTop=0;render();};
      }
      button.hidden=name==='error'&&!count;
      button.setAttribute('aria-pressed',String(name===filter));
      button.textContent=label+' '+count;
    }
    for(const row of rows) {
      if((filter!=='all'&&filter!==row.state)||!key(row.teacher).includes(query))continue;
      const tr=add(body,'tr','');
      tr.dataset.state=row.state;
      const teacher=add(tr,'th','');
      teacher.scope='row';
      add(teacher,'span',row.teacher,'tcr-name');
      if(row.number)add(teacher,'small','계정 '+row.number);
      const countCell=add(tr,'td','','tcr-count-cell');
      const count=changeButton(countCell,row,row.changeCount?row.changeCount+'건':row.detailKey?'이력':'—');
      if(focus&&focus.key===row.detailKey)count.focus({preventScroll:true});
      const flag=add(tr,'td','');
      add(flag,'span',row.state==='pending'&&row.previous.length?'재확인 필요':states[row.state],'tcr-flag');
      const cell=add(tr,'td','');
      if(row.confirmedAt) {
        const [date,time]=stamp(row.confirmedAt);
        const label=add(changeButton(cell,row,'',row.confirmedAt),'time','');
        label.dateTime=new Date(row.confirmedAt).toISOString();
        add(label,'span',date);
        add(label,'span',time);
      } else if(!row.previous.length)add(cell,'span','—','tcr-dash');
      if(row.previous.length) {
        const details=add(cell,'details','');
        details.dataset.row=row.key;
        details.open=previous.has(row.key);
        add(details,'summary','이전 확인 '+row.previous.length+'회');
        for(const old of row.previous) {
          const at=add(changeButton(details,row,'',old.confirmedAt),'time','');
          at.dateTime=new Date(old.confirmedAt).toISOString();
          const [date,time]=stamp(old.confirmedAt);
          add(at,'span',date+' · '+old.changeCount+'건');
          add(at,'span',time);
        }
      }
    }
    if(focus?.at) {
      const target=[...body.querySelectorAll('.tcr-at')].find(el=>{
        const info=targets.get(el);
        return info.key===focus.key&&info.at===focus.at;
      });
      if(target?.getClientRects().length)target.focus({preventScroll:true});
    }
    showNames(missing,missingNames,'강사 계정 연결을 확인해 주세요',query);
    showNames(excluded,excludedNames,'관리자 계정 · 확인 대상 제외',query);
    table.hidden=!body.children.length;
    empty.hidden=!table.hidden||!missing.hidden||!excluded.hidden;
    empty.textContent=query?'일치하는 강사가 없습니다.':'이 상태에 해당하는 강사가 없습니다.';
  }
  function populate(data) {
    ready=true;
    notice.textContent='';
    missingNames=data.unlinked||[];
    excludedNames=data.excludedManagers||[];
    if(data.noDeliveries||(!data.rows.length&&!missingNames.length&&!excludedNames.length)) {
      panel.hidden=true;
      rows=[];
      body.replaceChildren();
      notice.textContent=data.noDeliveries?'이 수업일에 전달 완료된 시간표가 없습니다.':'이 수업일에 비교할 강사가 없습니다.';
      return;
    }
    const total=new Map(),counts=new Map();
    for(const row of data.rows)total.set(row.teacher,(total.get(row.teacher)||0)+1);
    rows=data.rows.map(row=>{
      const number=(counts.get(row.teacher)||0)+1;
      counts.set(row.teacher,number);
      return {...row,key:row.detailKey||row.teacher+'-'+number,number:total.get(row.teacher)>1?number:0,
        state:row.unavailable?'error':!row.changeCount?'none':row.confirmedAt?'confirmed':'pending'};
    }).sort((a,b)=>rank[a.state]-rank[b.state]||a.teacher.localeCompare(b.teacher,'ko'));
    const count=rows.filter(r=>r.changeCount).length,done=rows.filter(r=>r.state==='confirmed').length;
    find('.tcr-counter strong').textContent=count?'변경 대상 '+count+'명 중 '+done+'명 확인':'확인할 변경이 없습니다';
    find('.tcr-counter span').textContent=stamp(data.checkedAt)[1]+' 시간표 기준';
    find('.tcr-track i').style.width=(count?100*done/count:0)+'%';
    find('.tcr-track').hidden=!count;
    if(filter==='error'&&!rows.some(r=>r.state==='error'))filter='all';
    panel.hidden=false;
    render();
  }
  function interrupt() {
    generation++;
    loading=refresh.disabled=false;
    dialog.removeAttribute('aria-busy');
    notice.textContent='';
  }
  function openDetail(row,button,at) {
    checkScope();
    if(!dialog.open||!scope||selected||!view||!row.detailKey)return;
    interrupt();
    selected={row,button,at,offset:list.scrollTop,loaded:false};
    panel.hidden=true;
    back.hidden=false;
    dialog.classList.add('tcr-detail-open');
    title.replaceChildren();
    add(title,'span',row.teacher,'tcr-name');
    title.append((row.number?' 계정 '+row.number:'')+' 변경 이력');
    foot.textContent='강사가 ‘확인 완료’를 누른 당시의 변경 내용만 확인 기록에 남습니다.';
    back.focus({preventScroll:true});
    load();
  }
  function clearDetail() {
    selected=null;
    view?.clear();
    dialog.classList.remove('tcr-detail-open');
    back.hidden=true;
    title.textContent='변경 확인 현황';
    foot.textContent=defaultFoot;
  }
  function showList() {
    checkScope();
    if(!dialog.open||!scope||!selected)return;
    const {button,offset}=selected;
    interrupt();
    clearDetail();
    panel.hidden=false;
    list.scrollTop=offset;
    if(button.isConnected)button.focus({preventScroll:true});
    load();
  }
  function reset() {
    interrupt();
    clearDetail();
    clearInterval(timer);
    timer=0;
    loading=ready=false;
    scope='';
    rows=[];
    filter='all';
    search.value='';
    missingNames=[];
    excludedNames=[];
    for(const section of [missing,excluded]) {
      section.open=false;
      section.hidden=true;
      section.querySelector('div').textContent='';
      section.querySelector('summary').textContent='';
    }
    filters.replaceChildren();
    body.replaceChildren();
    notice.textContent=find('.tcr-date').textContent=find('.tcr-counter strong').textContent=find('.tcr-counter span').textContent='';
    panel.hidden=true;
    refresh.disabled=false;
    if(dialog.open)dialog.close();
  }
  function checkScope() {
    if(dialog.open&&scope!==session())reset();
  }
  async function load(fresh=false) {
    checkScope();
    if(!dialog.open||loading||!scope)return;
    if(TimetableAlimtalk.isBackupSheet(currentSheetName)||/가안|초안|사본/.test(currentSheetName)) {
      notice.textContent='정식 시간표를 선택하면 확인 현황을 볼 수 있습니다.';
      refresh.disabled=true;
      return;
    }
    const seq=++generation;
    loading=refresh.disabled=true;
    dialog.setAttribute('aria-busy','true');
    if(selected&&!selected.loaded)notice.textContent='학생별 변경과 강사 확인 기록을 불러오고 있습니다…';
    else if(!ready)notice.textContent='강사별 변경 내역과 확인 시각을 대조하고 있습니다…';
    try {
      const params={version:lastData?.version||'',refresh:fresh};
      if(selected)params.detailKey=selected.row.detailKey;
      const data=await snapshotRequest(selected?'teacher_confirmation_detail':'teacher_confirmation_status',
        currentSheetName,'',null,params);
      checkScope();
      if(seq!==generation||!dialog.open)return;
      if(data.date!==attendanceDateKey(currentSheetName))throw Error('INVALID_STATUS');
      if(selected) {
        notice.textContent='';
        if(data.missing) {
          view.clear();
          notice.textContent='수업 배정이나 발송 기록이 바뀌었습니다. 목록에서 다시 확인해 주세요.';
          selected.loaded=false;
          return;
        }
        if(data.teacher!==selected.row.teacher||!Array.isArray(data.changes)||!Array.isArray(data.checks)||!Array.isArray(data.history))
          throw Error('INVALID_DETAIL');
        view.show(data,selected.at);
        selected.at=null;
        selected.loaded=true;
        return;
      }
      if(!Array.isArray(data.rows))throw Error('INVALID_STATUS');
      populate(data);
    } catch(error) {
      if(seq!==generation||!dialog.open)return;
      if(['UNAUTHORIZED','FORBIDDEN','SESSION_CHANGED'].includes(error.message)) {
        reset();
        return;
      }
      const retained=selected?selected.loaded:ready;
      notice.textContent=retained?'갱신하지 못했습니다. 마지막 조회 결과를 표시합니다.':
        (selected?'상세 이력을':'현황을')+' 불러오지 못했습니다. 새로고침을 눌러 다시 시도해 주세요.';
    } finally {
      if(seq===generation) {
        loading=refresh.disabled=false;
        dialog.removeAttribute('aria-busy');
      }
    }
  }
  function open(name='') {
    if(!session()||dialog.open)return;
    reset();
    scope=session();
    opener=launch?.closest('details[open]')?.querySelector('summary')||document.activeElement;
    if(!dialog.isConnected)document.body.append(dialog);
    find('.tcr-date').textContent=currentSheetName+' 수업 · 발송 이후';
    search.value=name;
    dialog.showModal();
    list.scrollTop=0;
    load(true);
    timer=setInterval(()=>{if(!document.hidden)load();},45000);
  }
  launch?.addEventListener('click',()=>open());
  dashboard?.addEventListener('click',()=>open());
  search.oninput=()=>{
    list.scrollTop=0;
    if(!key(search.value))missing.open=excluded.open=false;
    render();
  };
  detailPanel.id='tcr-detail';
  back.onclick=showList;
  dialog.addEventListener('cancel',event=>{
    if(selected){event.preventDefault();showList();}
  });
  refresh.onclick=()=>load(true);
  find('.tcr-close').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    const restore=scope&&scope===session();
    reset();
    if(restore&&opener?.isConnected)opener.focus({preventScroll:true});
    opener=null;
    if(typeof resumeDeferredScheduleCheck==='function')resumeDeferredScheduleCheck();
  });
  document.addEventListener('visibilitychange',()=>{if(dialog.open&&!document.hidden)load();});
  window.teacherConfirmationStatus={open,reset,checkScope};
})();
