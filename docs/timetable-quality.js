// Staff-only day review. No local storage, no public roster and no dispatch actions.
(() => {
  'use strict';
  const $=s=>document.querySelector(s);
  const create=(tag,cls,text)=>{
    const el=document.createElement(tag);
    if(cls)el.className=cls;
    if(text!==undefined)el.textContent=text;
    return el;
  };
  const button=(label,fn,cls='')=>{
    const b=create('button',cls,label);b.type='button';b.onclick=fn;return b;
  };
  const style=create('style');
  style.textContent=[
    '.staff-status:has(.tq-open:not([hidden])){display:flex!important;align-items:center;flex-wrap:wrap}',
    '.tq-open:not([hidden]),#studentImageModal .tq-notice:not([hidden]){display:inline-flex;align-items:center;gap:8px;white-space:nowrap;background:#ecf5ff;color:#124d91;border:1px solid #cbdff4;border-radius:8px;min-height:33px;font-family:inherit;font-size:13px;font-weight:700;line-height:1.35;padding:6px 11px;cursor:pointer;flex-shrink:0}',
    '.tq-open[data-hold=true],#studentImageModal .tq-notice[data-hold=true]{color:#8b380b;background:#fff1de;border-color:#e8c897}',
    '.tq-open:hover,#studentImageModal .tq-notice:hover{box-shadow:inset 0 0 0 1px currentColor}',
    'body.visitor-lookup-mode .tq-open,.tq-open[hidden],#studentImageModal .tq-notice[hidden]{display:none!important}',
    '#ttReview{width:min(960px,95vw);height:min(780px,92dvh);max-width:96vw;max-height:94dvh;margin:auto;padding:0;border:1px solid #cedbee;border-radius:19px;background:white;color:#132948;box-shadow:0 24px 85px #142f5552;font:14px/1.5 Pretendard,"Apple SD Gothic Neo",sans-serif;overflow:hidden;text-align:left}',
    '#ttReview[open]{display:flex;flex-direction:column}#ttReview::backdrop{background:rgba(12,31,55,.45);backdrop-filter:blur(3px)}',
    '#ttReview *{box-sizing:border-box}#ttReview :is(button,a,select,input){font:inherit;color:inherit;letter-spacing:normal}#ttReview :focus-visible{outline:3px solid #468fea;outline-offset:2px}',
    '#ttReview button,#ttReview input,#ttReview select,#ttReview a{appearance:auto;border:1px solid #ccd8e8;padding:8px 12px;border-radius:9px;background:white;min-height:38px;max-width:100%}',
    '#ttReview a,#ttReview button{cursor:pointer;font-weight:700;white-space:nowrap;text-decoration:none}',
    '#ttReview a{display:inline-flex;align-items:center;justify-content:center;gap:5px;color:#154f9d;min-width:70px;letter-spacing:.2px;background:#f5f9ff}',
    '#ttReview a:after{content:"↗";font-size:14px}#ttReview button:hover,#ttReview a:hover{background:#e6f0ff;border-color:#90b5e6}#ttReview button:disabled{opacity:.5;cursor:progress}',
    '#ttReview .tq-primary,#ttReview button[aria-pressed=true]{background:#173f78;color:white;border-color:#173f78}',
    '#ttReview header,#ttReview footer,#ttReview .tq-filters,#ttReview .tq-banner,#ttReview .tq-row,#ttReview .tq-actions,#ttReview .tq-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
    '#ttReview header{padding:20px 24px 14px}#ttReview h2{font-size:22px;line-height:1.3;margin:0 4px 0 0;color:#122e55;font-weight:800}',
    '#ttReview .tq-spacer{flex:1}#ttReview .tq-state,#ttReview .tq-tag{font-weight:700;border-radius:7px;background:#e9f6f3;color:#056554;padding:4px 8px;white-space:nowrap}',
    '#ttReview .tq-state[data-held=true],#ttReview .tq-tag.hold{color:#a03615;background:#ffe9df}#ttReview .tq-tag.check{background:#fff1d9;color:#895011}#ttReview .tq-tag.info{background:#eff3f9;color:#415677}',
    '#ttReview .tq-banner{margin:0 24px;padding:12px 16px;background:#f1f6fc;border-radius:12px;color:#29476c}#ttReview .tq-banner[data-held=true]{background:#fff6e7;color:#803e16}',
    '#ttReview .tq-filters{padding:16px 24px 12px;border-bottom:1px solid #e2e9f3}#ttReview .tq-filters input{min-width:150px;flex:1;background:#f8fafd}',
    '#ttReview .tq-pane{overflow:auto;min-height:100px;flex:1;padding:0 24px 14px;overscroll-behavior:contain;scrollbar-gutter:stable}',
    '#ttReview .tq-row{padding:13px 0;border-bottom:1px solid #ebf0f6;gap:12px}#ttReview .tq-copy{min-width:175px;flex:1;overflow-wrap:anywhere}#ttReview .tq-copy small,#ttReview .tq-meta{display:block;font-size:13px;color:#586e8a;margin-top:3px}',
    '#ttReview .tq-empty{padding:46px 0;text-align:center;color:#4c627f}#ttReview .tq-editor{width:100%;box-sizing:border-box;background:#f5f8fc;padding:14px;border-radius:10px}#ttReview .tq-editor label{display:inline-grid;gap:4px;margin:0 10px 8px 0;font-weight:600;font-size:13px}',
    '#ttReview footer{padding:14px 24px;background:#f7faff;border-top:1px solid #dfe8f4}#ttReview .tq-meta{margin:0;flex:1;min-width:160px}#ttReview .tq-msg{padding:8px 24px;color:#174789;font-weight:600}#ttReview .tq-msg:empty{display:none}',
    '@media(max-width:640px){#ttReview header,#ttReview footer,#ttReview .tq-filters{padding:10px 14px}#ttReview .tq-banner{margin:0 14px}#ttReview .tq-pane{padding-inline:14px}#ttReview .tq-row{gap:7px}#ttReview .tq-actions{flex-wrap:wrap}#ttReview .tq-filters input{width:100%}#ttReview h2{font-size:18px}#studentImageModal .tq-notice{font-size:12px}}'
  ].join('\n');
  document.head.append(style);
  const launch=button('원본 검수',open,'tq-open'),notice=button('원본 검수',open,'tq-notice');
  for(const trigger of [launch,notice]){trigger.hidden=true;trigger.setAttribute('aria-haspopup','dialog');}
  const dlg=create('dialog');dlg.id='ttReview';dlg.setAttribute('aria-labelledby','tqTitle');
  const head=create('header'),title=create('h2'),pill=create('span','tq-state');
  title.id='tqTitle';
  const reload=button('다시 검사',()=>read()),close=button('닫기',()=>dlg.close());
  head.append(title,pill,create('span','tq-spacer'),reload,close);
  const banner=create('div','tq-banner'),filters=create('div','tq-filters'),pane=create('div','tq-pane'),msg=create('div','tq-msg'),foot=create('footer');
  const search=create('input');search.type='search';search.autocomplete='off';search.placeholder='학생 · 강의실 · 셀 주소 검색';search.setAttribute('aria-label',search.placeholder);
  search.oninput=()=>list();
  msg.setAttribute('role','status');dlg.append(head,banner,filters,msg,pane,foot);document.body.append(dlg);
  let scope='',current=null,seq=0,day=null,mode='all',next=0,roster=[],busy=false,request=null,editor=null,dates=false;
  const active=()=>{
    if(typeof authState==='undefined'||!authState.loggedIn||!authState.isMaster||authState.isLookup||
       (typeof isTeacherViewActive==='function'&&isTeacherViewActive())||!currentSheetName||!/^\d{1,2}\/\d{1,2}\(/.test(currentSheetName))return '';
    return JSON.stringify([getScheduleSessionKey(),currentSheetName,attendanceDateKey(currentSheetName)]);
  };
  const messages={DAY_EXISTS:'이 날짜의 탭이 이미 있습니다. 원본을 확인하세요.',FORBIDDEN:'시간표·인트라넷 관리 권한을 확인해 주세요.',ROW_CHANGED:'원본이나 검수 기록이 바뀌었습니다. 다시 검사해 주세요.',
    INVALID_TIME:'해당 수업과 겹치는 30분 단위 시작·종료 시각을 입력하세요.',INVALID_DATE:'오늘부터 100일 안의 날짜를 선택하세요.',TEMPLATE_INVALID:'표준 양식이 변경되어 생성을 중단했습니다.',
    INVALID_SHEET:'날짜·요일 또는 원본 탭을 확인하세요.',AMBIGUOUS_SHEET:'같은 날짜의 탭이 여러 개입니다. 원본을 확인하세요.',ROW_LIMIT:'이 날짜의 검수 저장 한도에 도달했습니다.',BUSY:'다른 작업이 진행 중입니다. 잠시 후 다시 검사하세요.'};
  const say=s=>{msg.textContent=s||'';};
  function link(cell,ref=day,label=cell) {
    if(!/^[A-Z]{1,3}[1-9]\d{0,4}$/.test(cell)||!/^[a-zA-Z0-9_-]{20,110}$/.test(ref?.book)||!Number.isInteger(ref?.gid))return create('span','','주소 확인');
    const a=create('a','',label);a.href='https://docs.google.com/spreadsheets/d/'+ref.book+'/edit#gid='+ref.gid+'&range='+cell;
    a.target='_blank';a.rel='noopener noreferrer';a.title=ref.sheet+' '+cell+' 원본 셀 열기';return a;
  }
  async function call(action,input,id,session) {
    const auth=await getLiveFirebaseAuth();
    if(!auth.currentUser||id!==seq||session!==active())throw Error('STALE');
    const token=await auth.currentUser.getIdToken();
    if(id!==seq||session!==active())throw Error('STALE');
    const res=await fetch('https://asia-northeast3-fir-lms-prod.cloudfunctions.net/timetableAlimtalkApi',{method:'POST',cache:'no-store',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action,input}),signal:AbortSignal.any([request.signal,AbortSignal.timeout(85000)])});
    const result=await res.json();
    if(id!==seq||session!==active())throw Error('STALE');
    if(!res.ok)throw Error(result.code||'REVIEW_FAILED');return result;
  }
  function showStatus(){
    if(!scope)return;
    const count=day?.heldStudents||0,invalid=day?.invalidTable===true;
    const issues=(day?.issues||[]).filter(i=>i.level!=='info').length+roster.length;
    for(const el of [launch,notice]){
      el.dataset.hold=String(invalid||count>0);
      el.textContent=day?'원본 검수 '+issues+(invalid?' · 양식 확인':count?' · 개별 보류 '+count+'명':''):(busy?'원본 검사 중…':'원본 재검사');
      el.title=current.sheet+' 원본 검수 열기';
      el.hidden=false;
    }
    pill.dataset.held=banner.dataset.held=String(invalid||count>0);
    pill.textContent=day?(invalid?'양식 확인':count?'개별 보류 '+count+'명':'수업 '+day.slots.length+'건'):'확인 중';
    title.textContent=current.sheet+' 원본 검수';
    reload.disabled=busy;
    if(!day)return;
    const info=day.schoolLookup;
    const summary=info?[
      info.intranet?'인트라넷 일치 '+info.matched+'/'+info.intranet+'칸':day.slots.length?'인트라넷 수식 적용 0칸':'입력된 학생이 없습니다.',
      info.legacy?'기존 VLOOKUP '+info.legacy+'칸':'',
      info.manual?'직접 입력 '+info.manual+'칸':'',
      info.missing?'수식 확인 '+info.missing+'칸':''
    ].filter(Boolean).join(' · '):'인트라넷 대조 결과를 확인하지 못했습니다.';
    banner.replaceChildren(create('strong','','학교·학년'),create('span','tq-spacer',summary),link(invalid?'B2':'A1',day,'일자 원본'));
    if(invalid||count)banner.append(create('span','tq-meta',invalid?'강의실과 시간 행을 확인하세요.':'개별 검수가 필요한 학생만 보류됩니다. 다른 학생은 바로 발송할 수 있습니다.'));
  }
  function edit(row,s) {
    if(editor?.isConnected)editor.remove();
    editor=create('div','tq-editor');
    const select=create('select');
    for(const value of ['확인 필요','미확정','확정',''])select.add(new Option(value||'검수 설정 해제',value));
    select.value=s.state||'확인 필요';
    function control(label,el){const l=create('label','',label);l.append(el);editor.append(l);return el;}
    control('이 수업의 상태',select);
    const times=['시작','종료'].map((label,i)=>{
      const t=create('select');t.add(new Option('기본 시각',''));
      for(let min=480;min<=(i?1440:1410);min+=30){const val=String(Math.floor(min/60)).padStart(2,'0')+':'+(min%60?'30':'00');t.add(new Option(val,val));}
      t.value=i?s.end:s.start;return control(label,t);
    });
    const update=()=>times.forEach(t=>{t.disabled=!s.clock||select.value!=='확정';});
    select.onchange=update;update();
    editor.append(button('검수 저장',()=>{
      const [start,end]=times.map(t=>t.disabled?'':t.value);
      if((start||end)&&(!start||!end||start>=end))return say(messages.INVALID_TIME);
      read('set',{cell:s.cell,key:s.key,state:select.value,start,end,gid:day.gid,revision:day.revision,etag:day.etag});
    },'tq-primary'),button('취소',()=>{editor.remove();editor=null;}));
    editor.append(create('div','tq-meta',s.clock?'확정하고 시각을 입력하면 안내 시간에 반영됩니다. 원본 비고는 유지됩니다. 미확정·확인 필요를 선택하면 이 학생의 안내만 보류됩니다.':'복잡한 시각 메모는 원본에서 검수하세요. 미확정·확인 필요를 선택하면 이 학생의 안내만 보류됩니다.'));
    row.append(editor);select.focus();
  }
  function list(){
    pane.replaceChildren();editor=null;
    if(!day)return;
    const rows=mode==='slots'?day.slots.map(s=>({slot:s,cell:s.cell,title:s.context,level:'slot',context:[s.state||'개별 설정 없음',s.start?s.start+'–'+s.end:''].filter(Boolean).join(' · ')})):
      mode==='notice'?roster:day.issues.filter(i=>mode==='all'||i.level===mode);
    const q=search.value.toLowerCase().trim();
    const shown=rows.filter(r=>[r.cell,r.peer,r.title,r.context].join(' ').toLowerCase().includes(q)).sort((a,b)=>
      ['hold','check','info'].indexOf(a.level)-['hold','check','info'].indexOf(b.level));
    if(!shown.length)pane.append(create('div','tq-empty',q?'일치하는 검수 항목이 없습니다.':mode==='notice'?'아래의 ‘발송 명단 대조’로 최신 원본과 학생·학부모 명단을 확인하세요.':mode==='slots'?'입력된 수업이 없습니다.':'이 분류에서 확인할 항목이 없습니다.'));
    for(const item of shown){
      const row=create('div','tq-row'),copy=create('div','tq-copy');
      copy.append(create('strong','',item.title),create('small','',item.context||current.sheet));
      row.append(create('span','tq-tag '+item.level,({hold:'보류',check:'확인',info:'참고',slot:'수업'})[item.level]),copy);
      if(item.slot&&day.date>='2026-12-29')row.append(button('상태·시각',()=>edit(row,item.slot)));
      if(day.stale?.includes(item.cell)&&item.level==='hold')row.append(button('이전 설정 해제',()=>read('set',{gid:day.gid,revision:day.revision,etag:day.etag,cell:item.cell,state:'',start:'',end:''})));
      if(item.peer&&item.peer!==item.cell)row.append(link(item.peer,day,'비교 '+item.peer));
      row.append(link(item.cell));pane.append(row);
    }
    pane.scrollTop=0;
  }
  function tabs(){
    filters.replaceChildren();if(!day)return;
    for(const [key,label,n] of [['all','전체',day.issues.length],['hold','보류'],['check','확인'],['info','참고'],['slots','개별 수업',day.slots.length],['notice','명단',roster.length]]){
      const total=n??day.issues.filter(r=>r.level===key).length;
      const b=button(label+' '+total,()=>{mode=key;search.value='';tabs();list();});
      b.setAttribute('aria-pressed',String(mode===key));filters.append(b);
    }
    filters.append(search);
  }
  function footer(){
    foot.replaceChildren();dates=false;
    if(!day)return;
    const stamp=day.synced?new Date(day.synced).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit'}):'조회 지연';
    foot.append(create('div','tq-meta','인트라넷 대조 · '+stamp),button('학교·학년 새로고침',()=>read('sync',{force:true})),button('발송 명단 대조',compare,'tq-primary'));
    if(day.canCreate)foot.append(button('빈 날짜 만들기',()=>{
      dates=true;foot.replaceChildren();const date=create('input');date.type='date';date.setAttribute('aria-label','새 시간표 날짜');
      date.min=new Date(Date.now()+32400000).toISOString().slice(0,10);
      date.max=new Date(Date.now()+99*86400000+32400000).toISOString().slice(0,10);
      foot.append(create('strong','','새 날짜'),date,button('빈 양식 생성',()=>{if(date.value&&date.reportValidity())read('new',{date:date.value});else say('새 날짜를 선택해 주세요.');},'tq-primary'),button('취소',footer));
      date.focus();
    }));
  }
  function begin(){
    if(busy||!scope||scope!==active())return;
    busy=true;request=new AbortController();
    dlg.querySelectorAll('button').forEach(b=>{if(b!==close)b.disabled=true;});
    showStatus();return ++seq;
  }
  function finish(id){
    if(id!==seq)return;
    busy=false;dlg.querySelectorAll('button').forEach(b=>{b.disabled=false;});
    if(scope===active())showStatus();
  }
  async function compare(){
    const id=begin(),session=scope;
    if(!id)return;
    say('최신 원본과 학생·학부모 명단을 대조하고 있습니다. 알림톡은 발송되지 않습니다.');
    const issues=[],checks=[];
    try{
      for(const audience of ['guardian','student']){
        const label=audience==='guardian'?'학부모':'학생';
        try {
          const result=await call('batchRoster',{date:current.date,sheetHint:current.sheet,sourceMode:'live',audience},id,session);
          if(!Array.isArray(result.rows)||result.liveGridVersion!==day.revision)throw Error('CHANGED');
          const names=new Map();
          const norm=n=>String(n||'').trim().toLowerCase();
          for(const r of result.rows){
            const name=norm(r.name);if(!names.has(name))names.set(name,[]);names.get(name).push(r);
          }
          const seen=new Set();
          for(const slot of day.slots){
            const n=norm(slot.name);if(slot.excluded||seen.has(n))continue;
            seen.add(n);
            const matches=names.get(n)||[];
            let reason=!matches.length?'명단에서 찾을 수 없음':matches.length>1?'동명이인 확인':matches[0].issue?'발송 보류 사유 확인':!matches[0].studentId?'학생 연결 확인':'';
            if(reason)issues.push({cell:slot.cell,title:label+' · '+reason,level:'check',context:slot.context});
          }
          if(result.sourceProblem)checks.push(label+' 원본 해석 확인 필요');
          else checks.push(label+' 명단 '+result.rows.length+'명');
        }catch(e){
          if(id!==seq||session!==active())return;
          checks.push(label+(e.message==='CHANGED'?' 원본 변경 · 다시 검사하세요.':' 명단 조회 실패 · 재시도하세요.'));
          issues.push({cell:'B2',title:label+' 대조 미완료',level:'hold',context:'발송 명단에서 원본 상태를 확인하세요.'});
        }
      }
      if(id!==seq||session!==active())return;
      roster=issues;mode='notice';search.value='';tabs();list();say(checks.join(' · ')+'  /  확인 '+issues.length+'건');
      if(!issues.length)pane.replaceChildren(create('div','tq-empty','현재 대조에서 누락·보류 후보를 찾지 못했습니다. 실제 발송 전에는 발송 화면의 수신자를 확인하세요.'));
    }finally{finish(id);}
  }
  // The signed review sees the current book even when startup used a saved
  // catalog. Update date options only; never switch days or issue a send.
  function syncReviewedDates(names){
    if(!Array.isArray(names)||names.length>1500||!names.includes(current.sheet)||
       typeof availableSheets==='undefined'||!Array.isArray(availableSheets)||typeof timetableTabKey!=='function'||
       !names.every(n=>typeof n==='string'&&n.length<=100&&timetableTabKey(n)))return;
    const dates=[...new Set(names)],before=availableSheets.filter(timetableTabKey);
    // Do not carry an old date-prefixed copy forward as an administrative tab.
    const updated=dates.concat(availableSheets.filter(n=>!timetableTabKey(n)&&!/^\s*\d{1,2}\/\d{1,2}/.test(n)));
    if(typeof timetableStartup!=='undefined'){
      if(typeof timetableStartupSequence==='number')timetableStartupSequence++;
      timetableStartup={loginId:authState.loginId,sheets:updated.slice(),catalogSavedAt:Date.now()};
      if(typeof setCalendarLoadStatus==='function')setCalendarLoadStatus('원본에서 날짜 목록을 확인했습니다.',true);
    }
    if(typeof sheetNamesLoaded!=='undefined')sheetNamesLoaded=true;
    if(availableSheets.length===updated.length&&before.length===dates.length&&before.every((n,i)=>n===dates[i]))return;
    const focus=$('#calendarDateGrid button:focus')?.getAttribute('aria-label');
    availableSheets=updated;
    sheetMap=buildSheetMapFromNames(updated);
    saveSheetNamesCache(updated);
    populateMainSheetSelector(current.sheet,true);
    renderCalendar();
    calendarSync();
    if(focus)[...document.querySelectorAll('#calendarDateGrid button')].find(b=>b.getAttribute('aria-label')===focus)?.focus();
    if(typeof syncCardSheet==='function')syncCardSheet();
    if($('#noticeCalendar')?.open){renderNoticeMonth();inspectNoticeDay();}
  }
  async function read(op='review',extra={}){
    const id=begin(),session=scope;
    if(!id)return;
    say(op==='new'?'다른 날짜의 입력이 없는지 확인하고 있습니다.':op==='set'?'원본과 검수 기록을 다시 확인하고 있습니다.':'원본 셀과 인트라넷 정보를 확인하고 있습니다.');
    try{
      const result=await call('timetableQuality',{...current,op,...extra},id,session);
      if(op==='new'){
        if(!result.ok||!result.sheet||!Number.isInteger(result.gid)||result.date!==extra.date)throw Error('INVALID');
        footer();say(result.sheet+' 빈 양식을 만들었습니다. ');msg.append(link('A1',result,'새 탭 열기'));
        if(typeof availableSheets!=='undefined'&&!availableSheets.includes(result.sheet)){
          availableSheets=[result.sheet,...availableSheets];
          sheetMap=buildSheetMapFromNames(availableSheets);populateMainSheetSelector(current.sheet,true);saveSheetNamesCache(availableSheets);calendarSync();
        }
        return;
      }
      if(result.sheet!==current.sheet||result.date!==current.date||!Array.isArray(result.issues)||!Array.isArray(result.slots))throw Error('INVALID');
      day=result;roster=[];if(mode==='notice')mode='all';
      try{syncReviewedDates(result.calendarSheets);}catch{ /* A calendar error must not discard a completed review. */ }
      tabs();list();footer();say(op==='set'?'검수 설정을 저장했습니다. 원본 수업과 비고는 유지됩니다.':op==='sync'?'학교·학년을 다시 조회했습니다. 계산 중인 칸은 잠시 후 다시 검사하세요.':'');
      if(op==='set'||op==='sync'){
        window.invalidateNoticeReads?.();
        refreshData(false);
      }
      next=Date.now()+300000;
    }catch(e){
      if(id!==seq||session!==active())return;
      if(op==='review'){
        day=null;pane.replaceChildren();foot.replaceChildren();filters.replaceChildren();banner.replaceChildren();
        notice.textContent=launch.textContent='원본 재검사';
      }
      next=Date.now()+90000;
      say(messages[e.message]||'검수 결과를 확인하지 못했습니다. 잠시 후 다시 검사해 주세요.');
    }finally{finish(id);}
  }
  function open(){
    if(!scope||scope!==active())return;
    if(!dlg.open)dlg.showModal();
    if(!busy&&(!day||Date.now()>=next))read();
  }
  // Reopen a fresh inspection for a changed timetable.
  // Open only the signed-in operator's current sheet and read it again.
  function canInspect(date){
    const key=active();
    return !!key&&JSON.parse(key)[2]===date;
  }
  window.TimetableQuality={
    canInspect,
    sourceLink(date){
      if(!canInspect(date)||scope!==active()||day?.date!==date||day.sheet!==current.sheet)return;
      const source=link('B2',day,'원본 시간표 열기');
      if(source.tagName==='A')return source;
    },
    inspect(date){
      if(!canInspect(date))return;
      next=0;
      tick();
      if(!scope||scope!==active())return;
      mode='all';search.value='';open();
    }
  };
  function tick(){
    const key=active();
    if(key!==scope){
      ++seq;request?.abort();request=null;busy=false;
      if(dlg.open)dlg.close();
      day=null;current=null;editor=null;roster=[];mode='all';search.value='';scope=key;next=0;
      [pane,foot,banner,filters].forEach(e=>e.replaceChildren());say('');
      notice.hidden=launch.hidden=true;
      if(!key)return;
      const [,sheet,date]=JSON.parse(key);
      current={date,sheet};
    }
    if(!key||document.hidden)return;
    const target=$('.staff-status')||$('#snapshotNotice')?.parentElement,bar=$('#studentImageModal .card-modal-head');
    if(target&&launch.parentElement!==target)target.prepend(launch);
    if(bar&&notice.parentElement!==bar)bar.append(notice);
    if(!busy&&!dlg.open&&Date.now()>=next)read();
  }
  dlg.addEventListener('close',()=>{search.value='';if(day){mode='all';tabs();list();footer();}});
  window.addEventListener('focus',()=>{if(!busy&&active()&&day&&!editor&&!dates){next=0;if(dlg.open)read();else tick();}});
  document.addEventListener('visibilitychange',tick);
  $('#refreshBtn')?.addEventListener('click',()=>{next=0;});
  setInterval(tick,1000);tick();
})();
