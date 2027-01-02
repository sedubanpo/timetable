'use strict';
function createTeacherHours({rpc,profile,selectedDay,previewTeacher='',deskTarget=null,onSchedule}){
  const visual=globalThis.managerVisuals;
  const $=id=>document.getElementById(id);
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon=name=>`<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const info={
    regular:['출석','#206b67'],absence:['결석예고','#d09236'],cancel:['당일취소','#bc5268'],
    absenceMakeup:['결석보강','#426ab0'],cancelMakeup:['당취보충','#815fa6'],
    special:['특강','#428eae'],free:['무료보충','#788a9c']
  };
  const states={empty:'미제출',draft:'임시저장',submitted:'검토 대기',checking:'반영 확인 중',applied:'반영 완료',returned:'수정 요청'};
  const errors={
    UNAUTHORIZED:'로그인이 만료되었습니다. 다시 로그인해 주세요.',FORBIDDEN:'이 계정으로 처리할 수 없습니다.',
    MATCH_CHANGED:'등록 정보가 달라졌습니다. 학생 이름을 다시 입력해 확인해 주세요.',
    BEFORE_ENROLLMENT:'첫 수업일보다 이른 기록이 있습니다. 수업일과 학생을 확인해 주세요.',
    TEACHER_CHANGED:'강사 계정을 한 명으로 확인할 수 없습니다. 데스크에 계정 확인을 요청해 주세요.',
    INTRANET_DENIED:'인트라넷 시수 입력 권한이 필요합니다. 권한이 있는 근무자가 반영해 주세요.',
    INTRANET_UNAVAILABLE:'인트라넷에서 기록을 읽지 못했습니다. 잠시 후 다시 대조해 주세요.',
    INVALID_DATE:'수업일과 원수업일을 확인해 주세요.',INVALID_DATA:'학생과 수업 항목을 확인해 주세요.',
    INVALID_TIME:'수업 시각은 08:00부터 24:00 사이로 입력해 주세요.',OVERLAP:'같은 학생의 수업 시간이 겹칩니다.',
    UNFINISHED_INPUT:'학생과 출결을 모두 입력해 주세요.',NEED_ORIGINAL:'보강할 원수업일을 지정해 주세요.',
    SNAPSHOT_INVALID:'저장본을 확인하지 못했습니다. 직접 입력하거나 데스크에 확인해 주세요.',
    SNAPSHOT_AMBIGUOUS:'운영 시간표가 여러 개이거나 요일이 다릅니다. 수업일을 확인한 뒤 직접 입력해 주세요.',
    SNAPSHOT_CHANGED:'저장본이 바뀌었습니다. 스냅샷을 다시 불러와 주세요.',
    NEED_REASON:'강사가 확인할 수정 요청 내용을 입력해 주세요.',
    CONFLICT:'다른 창에서 내용이 바뀌었습니다. 최신 기록을 불러와 확인해 주세요.',
    INVALID_OPERATION:'저장 상태가 달라졌습니다. 최신 기록을 다시 불러오세요.',
    PLAN_CHANGED:'대조 결과가 바뀌었거나 5분이 지났습니다. 다시 대조해 주세요.',
    ROW_CONFLICT:'기존 시수와 충돌합니다. 인트라넷과 다시 대조해 주세요.',
    IN_PROGRESS:'같은 날짜의 시수를 반영하고 있습니다. 잠시 후 다시 조회해 주세요.',
    RESULT_UNKNOWN:'저장 결과를 확인하지 못했습니다. 최신 기록을 불러온 뒤 다시 대조해 주세요.',
    LOCKED:'이미 제출했거나 처리한 내역입니다. 최신 기록을 불러와 주세요.',
    TOO_MANY_ROWS:'하루 100건까지 불러올 수 있습니다. 데스크에 수업 수를 확인해 주세요.',
    TOO_MANY_MONTHS:'보강 원수업일의 범위가 넓습니다. 데스크와 날짜를 확인해 주세요.',
    SOURCE_INCOMPLETE:'전체 기록을 확인하지 못했습니다. 데스크에 날짜 범위를 확인해 주세요.',
    NOT_FOUND:'제출 내역을 찾지 못했습니다. 수신함을 새로고침해 주세요.'
  };
  const errorText=e=>errors[e.message]||'연결을 확인한 뒤 다시 시도해 주세요.';
  const timeLabel=n=>n?`${Math.floor(n/60)?Math.floor(n/60)+'시간':''}${n%60?(n>=60?' ':'')+n%60+'분':''}`:'0시간';
  const dateLabel=(d,full=false)=>(full?d.slice(0,4)+'년 ':'')+new Date(d+'T12:00:00+09:00').toLocaleDateString('ko-KR',
    {timeZone:'Asia/Seoul',month:'long',day:'numeric',weekday:'short'});
  const stamp=n=>new Date(n).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Seoul',hour12:false});
  const monthLabel=m=>`${m.slice(0,4)}년 ${Number(m.slice(5))}월`;
  const shiftMonth=(m,delta)=>new Date(Date.UTC(+m.slice(0,4),+m.slice(5)-1+delta,1)).toISOString().slice(0,7);
  const needDate=kind=>kind==='absenceMakeup'||kind==='cancelMakeup';
  const selectable=state=>['draft','empty','returned'].includes(state);
  const isDue=d=>d.date>=profile.dueFrom&&d.date<today;
  const dayStatus=d=>d.state==='empty'&&!isDue(d)?status('available',inspected?'배정':'입력 가능'):status(d.state);
  const status=(s,text=states[s])=>`<span class="hr-state hr-${s}">${esc(text)}</span>`;
  const validName=name=>/^[가-힣A-Za-z]{2,25}$/.test(name.trim());
  const hourText=s=>/^\d{1,2}$/.test(s)?s.padStart(2,'0')+':00':/^\d{3,4}$/.test(s)?s.slice(0,-2).padStart(2,'0')+':'+s.slice(-2):s;
  const controls=['name','schoolGrade','token','subject','type','start','end','kind','originalDate','note'];
  const editableRow=r=>({
    ...Object.fromEntries(controls.map(k=>[k,r[k]||''])),
    ...(r.sourceStatus?{sourceStatus:r.sourceStatus}:{}),...(r.check?{check:true}:{})
  });
  const makeRow=()=>({...editableRow({}),start:'14:00',end:'16:00',type:'개별',expanded:true});
  const option=(value,label,current)=>`<option value="${esc(value)}"${value===current?' selected':''}>${esc(label)}</option>`;
  const focusNode=node=>{node?.focus({preventScroll:true});node?.scrollIntoView({block:'nearest'});};
  const shell=$('hoursShell'),body=$('hoursBody'),heading=$('hoursHeading'),footer=$('hoursFooter'),scroller=$('hoursScroll');
  const today=profile.today;
  let month=today.slice(0,7),date=selectedDay&&selectedDay<=today?selectedDay:today,view='',generation=0;
  let detail=null,rows=[],saving=null,timer=null,pendingWrite=null,pendingSubmit=null,changed=false,busy=false;
  let saveIssue=null,sourceInfo='',expandedPast=false;
  let inbox=[],picked=null,receipt=null,plan=null,query='',pendingOnly=true,reviewRequest=0;
  let otherDue=[],activeFilter='all',currentHome=null;
  const action=(key,label,attr='')=>`<button type="button" data-act="${key}" ${attr}>${label}</button>`;

  let inspected=null,teachers=null,loadingTeachers=null,deskMonth=month;
  const inspecting=()=>!!inspected;
  const inspectRead=(view,fields)=>rpc({action:'hoursInspect',view,teacherKey:inspected.key,...fields});
  const nameKey=name=>name.replace(/\s|[·ㆍ•]/g,'').replace(/선생님$|T$/i,'').toLowerCase();
  const hint=$('hrReadOnly'),picker=$('hrTeacher');
  let boardEnd=date,boardDate=date,boardFilter='all',boardSearch='',boardData=null,returnView='desk',restoreKey='';
  function fillTeachers(items){
    teachers=items;
    const unique=items.filter(p=>!p.ambiguous&&items.filter(t=>nameKey(t.name)===nameKey(p.name)).length===1);
    picker.innerHTML='<option value="" disabled selected>강사 선택</option>'+items.map(p=>unique.includes(p)?
      option(p.key,p.name,''):'<option disabled>'+esc(p.name)+' · 동명이인</option>').join('');
    picker.disabled=!unique.length;
    hint.textContent=unique.length?'강사를 선택하면 읽기 전용으로 열립니다.':'미리 볼 수 있는 강사가 없습니다.';
    $('hrRetryTeachers').hidden=!!unique.length;
    return unique;
  }
  async function loadTeachers(){
    if(!profile.canInspect)return;
    if(loadingTeachers)return loadingTeachers;
    $('hrInspect').hidden=false;
    $('hrRetryTeachers').hidden=true;
    picker.disabled=true;
    hint.textContent='강사 명단을 불러오고 있습니다.';
    loadingTeachers=rpc({action:'hoursInspect',view:'list'}).then(({items})=>{
      if(view!=='desk'||inspected)return;
      const unique=fillTeachers(items);
      const wanted=previewTeacher;
      previewTeacher='';
      if(!wanted||view!=='desk'||busy)return;
      const match=unique.find(p=>nameKey(p.name)===nameKey(wanted));
      if(match)return switchTeacher(match);
      hint.textContent='선택한 강사의 계정을 확인할 수 없습니다. 명단에서 다시 선택하세요.';
    }).catch(()=>{
      if(view!=='desk'||inspected)return;
      picker.innerHTML='<option>조회 실패</option>';
      hint.textContent='강사 명단을 불러오지 못했습니다.';
      $('hrRetryTeachers').hidden=false;
    }).finally(()=>{loadingTeachers=null;});
    return loadingTeachers;
  }
  function switchTeacher(person,when){
    if(busy||!profile.canInspect||(!inspected&&view!=='desk'&&view!=='board')||$('hoursDialog').open){
      picker.value=inspected?.key||'';return;
    }
    if(!inspected){deskMonth=month;returnView=view;restoreKey=view==='board'?person.key:'';}
    $('hrExitInspect').textContent=returnView==='board'?'제출 현황으로':'데스크로 돌아가기';
    $('hoursBoardNav').hidden=!!person;
    inspected=person;
    picker.value=person?.key||'';
    $('hrInspect').classList.toggle('hr-inspecting',!!person);
    $('hrExitInspect').hidden=!person;
    $('hoursDeskNav').hidden=$('adminTab').parentElement.hidden=!!person;
    $('hoursDayNav').hidden=$('hoursHomeNav').hidden=!person;
    hint.textContent=person?'읽기 전용 · 저장과 제출은 할 수 없습니다.':'강사를 선택하면 읽기 전용으로 열립니다.';
    currentHome=null;otherDue=[];inbox=[];picked=null;query='';live('');
    date=when||(selectedDay&&selectedDay<=today?selectedDay:today);
    month=person?date.slice(0,7):deskMonth;
    return show(person?(when?'day':'overview'):returnView,when);
  }
  if(profile.canInspect){
    picker.onchange=()=>{
      const selected=teachers?.find(p=>p.key===picker.value);
      if(selected)switchTeacher(selected);
    };
    $('hrExitInspect').onclick=()=>{switchTeacher(null);if(returnView==='desk')picker.focus();};
    $('hrRetryTeachers').onclick=()=>{teachers=null;loadTeachers();};
  }
  // Keep the selected column, filters and return target local to this manager.
  const boardStates=['all','empty','submitted','returned','applied'];
  const boardGroup=cell=>cell?.state==='checking'?'submitted':cell?.state;
  const boardShift=(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10);
  const shortDay=d=>Number(d.slice(5,7))+'/'+Number(d.slice(8))+' ('+'일월화수목금토'[new Date(d).getUTCDay()]+')';
  const issues={missing:'스냅샷 없음',ambiguous:'원본 확인 필요',invalid:'배정 확인 불가'};
  function boardNote(d){
    return [issues[d.issue],d.unmatched&&'강사 매칭 필요 '+d.unmatched+'건',
      d.unlinked&&'계정 확인이 필요한 제출 '+d.unlinked+'건'].filter(Boolean).join(' · ');
  }
  function changeBoardEnd(value){
    boardEnd=value< '2000-01-01'?'2000-01-01':value>today?today:value;
    boardDate=boardEnd;boardFilter='all';
    return show('board');
  }
  async function boardView(sequence){
    boardData=null;
    heading.innerHTML=headingMarkup('시수 제출 현황','강사명을 누르면 선택한 날의 출결과 배정을 볼 수 있습니다.',
      '<div class="hr-board-picker">'+action('weekBack',icon('chevron'),'aria-label="이전 7일" '+(boardEnd==='2000-01-01'?'disabled':''))+
      '<input type="date" id="hrBoardDate" aria-label="조회 기준일" min="2000-01-01" max="'+today+'" value="'+boardEnd+'">'+
      action('weekNext',icon('chevron'),'aria-label="다음 7일" '+(boardEnd===today?'disabled':''))+'</div>'+
      action('boardToday','오늘')+action('reload',icon('refresh')+'<span>새로고침</span>','aria-label="새로고침"'));
    $('hrBoardDate').onchange=e=>{
      const field=e.currentTarget;
      if(field.value&&field.validity.valid)changeBoardEnd(field.value);
      else field.value=boardEnd;
    };
    const data=await rpc({action:'hoursInspect',view:'board',date:boardEnd});
    if(sequence!==generation)return;
    if(data.days.at(-1)?.date!==boardEnd||!data.days.some(d=>d.date===boardDate))throw Error('SNAPSHOT_CHANGED');
    boardData=data;
    fillTeachers(data.items);
    body.innerHTML='<section class="hr-board" aria-labelledby="hrBoardTitle">'+
      '<div class="hr-section-label"><h2 id="hrBoardTitle"></h2>'+
      '<div class="hr-board-actions"><input type="search" aria-label="강사명 검색" id="hrBoardSearch" placeholder="강사명 검색" value="'+esc(boardSearch)+'">'+
      action('requestHours','시수 제출 요청','class="primary" id="hrRequest" disabled')+'</div></div>'+
      '<div id="hrBoardFilters" role="group" aria-label="선택일 제출 상태"></div>'+
      '<div id="hrBoardStrip" role="group" aria-label="수업일 선택"></div>'+
      '<div id="hrBoardGrid"></div><div id="hrBoardNotes"></div></section>';
    $('hrBoardSearch').oninput=e=>{boardSearch=e.target.value;boardRows();};
    boardSummary();
    if(restoreKey){
      const i=data.items.findIndex(p=>p.key===restoreKey);
      restoreKey='';
      focusNode(body.querySelector('[data-act="boardName"][data-index="'+i+'"]')||$('hrBoardTitle'));
    }
  }
  function boardSummary(){
    const {days,items}=boardData;
    const cells=items.map(p=>p.days[boardDate]).filter(Boolean);
    $('hrBoardTitle').textContent=dateLabel(boardDate,true)+(boardDate===today?' · 오늘':'');
    $('hrBoardFilters').innerHTML=boardStates.map(s=>{
      const count=s==='all'?cells.length:cells.filter(c=>boardGroup(c)===s).length;
      return action('boardFilter','<span>'+(s==='all'?'전체':states[s])+'</span><strong>'+count+'</strong>',
        'data-filter="'+s+'" aria-pressed="'+(s===boardFilter)+'"');
    }).join('');
    $('hrBoardStrip').innerHTML=days.map(d=>dateButton(d,true)).join('');
    const notes=[];
    if(boardDate===today)notes.push('오늘 수업도 지금 제출 요청을 보낼 수 있습니다. 강사 접속 시 미제출 안내는 내일부터 표시됩니다.');
    if(items.some(p=>p.requests?.[boardDate]?.unavailable))notes.push('일부 알림을 조회하지 못했습니다. 새로고침해 주세요.');
    if(boardDate<profile.dueFrom)notes.push('도입 전 배정은 미제출 집계에서 제외합니다.');
    if(cells.some(c=>c.state==='checking'))notes.push('반영 확인 중인 건은 검토 대기에 포함합니다.');
    const meta=days.find(d=>d.date===boardDate);
    if(meta.staff)notes.push('관리자 배정 '+meta.staff+'건 제외');
    const warnings=days.filter(boardNote).map(d=>shortDay(d.date)+' '+boardNote(d));
    $('hrBoardNotes').innerHTML='<p>'+esc(notes.join(' · '))+'</p>'+
      (warnings.length?'<p class="hr-board-warning">'+esc(warnings.join(' / '))+'  · 확인되지 않은 배정은 미제출로 집계하지 않습니다.</p>':'');
    boardRows();
  }
  function dateButton(d,compact){
    const label=shortDay(d.date);
    const text=compact?'<span>'+label.slice(-2,-1)+'</span><b>'+label.split(' ')[0]+'</b>':label;
    return action('boardDay',text+(boardNote(d)?'<small>확인</small>':''),
      'data-day="'+d.date+'" aria-pressed="'+(d.date===boardDate)+'" aria-label="'+esc(dateLabel(d.date,true)+' '+boardNote(d))+'"');
  }
  // The teaching day selects the request. Its actual send date can be later.
  function boardRequest(person,cell){
    const record=person.requests?.[boardDate];
    if(person.ambiguous||boardDate<profile.dueFrom)return '<span class="hr-no-entry">–</span>';
    if(!person.requests||record?.unavailable)return '<span class="hr-delivery-unknown">조회 불가</span>';
    if(!record)return '<span class="hr-no-entry">'+(cell?'미발송':'–')+'</span>';
    const local=new Date(Date.parse(record.sentAt)+9*3600000).toISOString();
    const time=Number(local.slice(5,7))+'/'+Number(local.slice(8,10))+' '+local.slice(11,16);
    const [style,label]=record.read===true?['read','읽음']:record.read===false?['unread','안 읽음']:['unknown','확인 불가'];
    return '<div class="hr-delivery" title="'+local.slice(0,10)+' '+local.slice(11,19)+' 발송 (한국 시간) · '+label+'">'+
      '<time datetime="'+esc(record.sentAt)+'" aria-label="'+local.slice(0,10)+' '+local.slice(11,19)+' 발송">'+time+'</time>'+
      '<span class="hr-delivery-'+style+'">'+label+'</span></div>';
  }
  function boardRows(){
    const {days,items}=boardData;
    const needle=nameKey(boardSearch.trim());
    const sent=p=>!!p.requests?.[boardDate]?.sentAt;
    const list=items.map((p,i)=>({p,i,cell:p.days[boardDate]}))
      .filter(({p,cell})=>(needle?nameKey(p.name).includes(needle):Object.keys(p.days).length||sent(p))&&
        (boardFilter==='all'||boardGroup(cell)===boardFilter))
      .sort((a,b)=>Number(!!b.cell||sent(b.p))-Number(!!a.cell||sent(a.p)));
    requestList=list.filter(({p,cell})=>!p.ambiguous&&cell?.state==='empty').map(r=>r.p);
    $('hrRequest').disabled=!requestList.length;
    $('hrRequest').title=requestList.length?'화면에 표시된 미제출 강사 중 요청할 대상을 선택합니다.':'선택한 날짜와 검색 조건에 해당하는 미제출 강사가 없습니다.';
    const col=d=>d.date===boardDate?' class="is-selected"':'';
    const row=({p,i,cell})=>{
      const who=esc(p.name);
      const name=p.ambiguous?who+' · 계정 확인':action('boardName',who+icon('chevron'),
        'data-index="'+i+'" aria-label="'+who+' '+shortDay(boardDate)+' 미리보기"');
      const cells=days.map(d=>{
        const c=p.days[d.date];
        if(!c)return '<td'+col(d)+'><span class="hr-no-entry">'+(d.issue?'미확인':'–')+'</span></td>';
        const label=c.state==='before'?'배정':states[c.state];
        if(p.ambiguous)return '<td'+col(d)+'>'+status(c.state,label)+'</td>';
        const detail=c.count==null?'배정 '+c.assigned+'건':'제출 '+c.count+'건'+(c.submittedAt?' · '+stamp(c.submittedAt):'');
        const attrs='data-index="'+i+'" data-day="'+d.date+'" title="'+esc(detail)+'" aria-label="'+
          who+' '+shortDay(d.date)+' '+label+' '+esc(detail)+' 미리보기"';
        return '<td'+col(d)+'>'+action('boardCell',status(c.state,label)+
          '<span class="hr-cell-count">'+(c.count==null?'배정 '+c.assigned:'제출 '+c.count)+'건</span>',attrs)+'</td>';
      }).join('');
      const request=requestList.includes(p)?action('requestOne','요청','data-index="'+i+'" aria-label="'+who+' 시수 제출 요청"'):'';
      return '<tr'+(!cell&&!sent(p)&&!needle?' class="hr-other-day"':'')+'><th scope="row"><div class="hr-board-person">'+name+request+'</div></th>'+
        '<td class="hr-delivery-cell">'+boardRequest(p,cell)+'</td>'+cells+'</tr>';
    };
    const active=list.filter(r=>r.cell||sent(r.p)).length;
    const empty=action('boardClear','필터 초기화');
    const title=needle?'검색 결과가 없습니다.':boardFilter!=='all'?'해당 상태의 강사가 없습니다.':'이 기간에 배정이나 제출 기록이 없습니다.';
    $('hrBoardGrid').innerHTML='<table id="hrBoardTable" aria-label="날짜별 강사 시수 제출 현황">'+
      '<thead><tr><th scope="col">강사명</th><th scope="col" class="hr-delivery-cell">'+
      '<span>'+shortDay(boardDate).split(' ')[0]+' 제출 요청</span><span>발송 시각 · 읽음</span></th>'+days.map(d=>'<th scope="col"'+col(d)+'>'+dateButton(d,false)+'</th>').join('')+
      '</tr></thead><tbody>'+list.map(row).join('')+'</tbody></table>'+
      (!list.length?'<div class="hr-board-empty">'+title+(needle||boardFilter!=='all'?empty:'')+'</div>':
       !active&&!needle?'<div class="hr-board-empty hr-compact-only">선택한 날의 기록이 없습니다.</div>':'');
    live(dateLabel(boardDate)+' '+(states[boardFilter]||'전체')+' '+active+'명');
  }
  // A click opens a fresh eligibility check. Only a separate, explicit
  // confirmation can write Hub inbox entries. No delivery action runs on close.
  let requestList=[];
  const requestReasons={duplicate:'오늘 요청 완료',submitted:'이미 제출',changed:'배정 변경',noHub:'허브 접근 불가'};
  async function requestDialog(person){
    const el=$('hoursDialog'),sequence=generation,day=boardDate;
    const people=person?[person]:requestList;
    if(!profile.canInspect||view!=='board'||inspected||el.open||!people.length)return;
    const onScreen=()=>el.open&&generation===sequence&&view==='board'&&boardDate===day&&el.onclose===closed;
    let sending=false,refresh=false;
    function closed(){
      el.classList.remove('hr-request');el.oncancel=null;
      if(refresh&&sequence===generation)show('board');
    }
    function finish(title,copy,details=''){
      el.innerHTML='<h2 id="hoursDialogTitle">'+esc(title)+'</h2><p role="status">'+esc(copy)+'</p>'+details+
        '<div class="actions"><button type="button" class="primary" id="hrRequestDone">확인</button></div>';
      $('hrRequestDone').onclick=()=>el.close('cancel');
      $('hrRequestDone').focus();
    }
    el.returnValue='cancel';el.onclose=closed;
    el.oncancel=e=>{if(sending)e.preventDefault();};
    el.classList.add('hr-request');
    el.innerHTML='<h2 id="hoursDialogTitle">시수 제출 요청</h2><p role="status">미제출 여부와 오늘의 요청 기록을 확인하고 있습니다.</p>'+
      '<div class="actions"><button type="button">취소</button></div>';
    el.querySelector('button').onclick=()=>el.close('cancel');
    el.showModal();
    let plan;
    try{plan=await rpc({action:'hoursRequestPreview',date:day,teacherKeys:people.map(p=>p.key)});}
    catch(e){if(onScreen())finish('대상을 확인하지 못했습니다',errorText(e));return;}
    if(!onScreen())return;
    const names=new Map(people.map(p=>[p.key,p.name]));
    const eligible=plan.items.filter(t=>!t.reason&&names.has(t.key));
    const skipped=items=>items.filter(t=>t.reason).map(t=>
      '<li>'+esc(names.get(t.key))+' · '+esc(requestReasons[t.reason]||'확인 필요')+'</li>').join('');
    const omitted=skipped(plan.items);
    const note=omitted?'<ul class="hr-skipped">'+omitted+'</ul>':'';
    refresh=plan.items.some(t=>['submitted','changed'].includes(t.reason));
    if(!eligible.length){finish('요청할 강사가 없습니다',dateLabel(day,true)+' · 새 알림을 보내지 않았습니다.',note);return;}
    el.innerHTML='<h2 id="hoursDialogTitle">시수 제출 요청</h2>'+
      '<p class="hr-request-date">'+dateLabel(day,true)+' 수업 · 내 업무 알림</p>'+
      '<div class="hr-request-copy"><strong>'+esc(plan.title)+'</strong><div>'+esc(plan.summary)+'</div></div>'+
      '<div class="hr-request-select"><label><input id="hrRequestAll" type="checkbox">전체 선택</label>'+
      '<span id="hrRequestCount" role="status"></span></div>'+
      '<div class="hr-recipients">'+eligible.map((t,i)=>'<label><input type="checkbox" data-recipient="'+i+'"'+
        (person?' checked':'')+'><b>'+esc(names.get(t.key))+'</b><span>배정 '+t.assigned+'건</span></label>').join('')+note+'</div>'+
      '<p class="hr-request-limit">같은 수업일의 요청은 강사별 하루 한 번만 보냅니다.</p>'+
      '<div class="actions"><button id="hrRequestCancel" type="button">취소</button>'+
      '<button class="primary" type="button" id="hrRequestSend" disabled>요청 보내기</button></div>';
    const all=$('hrRequestAll'),send=$('hrRequestSend'),cancel=$('hrRequestCancel');
    const inputs=[...el.querySelectorAll('[data-recipient]')];
    const checked=()=>inputs.filter(i=>i.checked).map(i=>eligible[Number(i.dataset.recipient)]);
    function update(){
      const n=checked().length;
      all.checked=n===eligible.length;all.indeterminate=n>0&&!all.checked;
      $('hrRequestCount').textContent=n+' / '+eligible.length+'명 선택';
      send.disabled=n===0;send.textContent=n?n+'명에게 요청 보내기':'요청 보내기';
    }
    inputs.forEach(i=>i.onchange=update);
    all.onchange=()=>{inputs.forEach(i=>i.checked=all.checked);update();};
    cancel.onclick=()=>el.close('cancel');
    update();cancel.focus();
    send.onclick=async()=>{
      const targets=checked();
      if(!onScreen()||sending||!targets.length)return;
      sending=true;refresh=true;
      for(const c of el.querySelectorAll('button,input'))c.disabled=true;
      send.textContent='요청 중…';
      try{
        const result=await rpc({action:'hoursRequest',date:day,confirmed:true,expires:plan.expires,
          teacherKeys:targets.map(t=>t.key),proofs:targets.map(t=>t.proof)});
        if(!onScreen())return;
        const excluded=skipped(result.items);
        finish(result.sent?'시수 제출 요청 완료':'새로 보낸 요청이 없습니다',
          dateLabel(day,true)+' · '+result.sent+'명 발송 · '+(targets.length-result.sent)+'명 제외',
          '<ul class="hr-skipped">'+result.items.filter(t=>!t.reason).map(t=>'<li>'+esc(names.get(t.key))+' · 요청 완료</li>').join('')+excluded+'</ul>');
      }catch(e){
        if(onScreen())finish('요청 결과를 확인해 주세요',e.message==='PLAN_CHANGED'?'확인 시간이 지났습니다. 대상을 다시 선택해 주세요.':
          '제출 현황에서 요청 대상을 다시 확인해 주세요. 오늘 요청이 완료된 강사는 자동으로 제외됩니다.');
      }finally{sending=false;}
    };
  }
  function boardAction(task,control){
    if(task==='weekBack'||task==='weekNext')return changeBoardEnd(boardShift(boardEnd,task==='weekBack'?-7:7));
    if(task==='boardToday')return changeBoardEnd(today);
    if(!boardData)return;
    const {index,day,filter}=control.dataset;
    if(task==='requestHours')return requestDialog();
    if(task==='requestOne'&&requestList.includes(boardData.items[index]))return requestDialog(boardData.items[index]);
    if(task==='boardName'||task==='boardCell'){
      const p=boardData.items[index];
      if(p&&!p.ambiguous)return switchTeacher(p,day||boardDate);
      return;
    }
    if(task==='boardClear'){
      boardSearch=$('hrBoardSearch').value='';boardFilter='all';
    }else if(task==='boardFilter')boardFilter=filter===boardFilter?'all':filter;
    else if(task==='boardDay'){boardDate=day;boardFilter='all';}
    else return;
    const compact=control.closest('#hrBoardStrip');
    boardSummary();
    const target=day?(compact?'#hrBoardStrip':'#hrBoardTable')+' [data-day="'+day+'"]':
      '#hrBoardFilters [data-filter="'+(filter||'all')+'"]';
    body.querySelector(target)?.focus({preventScroll:true});
  }

  async function inspectDate(sequence){
    const [title,caption]={
      day:['출결·시수','강사가 기록한 시수와 시간표 배정을 확인하세요.'],
      attendance:['출결 메모','강사가 저장한 학생별 출결과 비고입니다.'],
      schedule:['수업 시간표','강사가 제출한 최신 시간표와 배정 내역입니다.']
    }[view];
    const max=view==='schedule'?'2099-12-31':today;
    heading.innerHTML=headingMarkup(title,caption,
      '<label class="hr-date-input">수업일<input type="date" data-date-picker aria-label="미리보기 수업일" min="2000-01-01" max="'+max+'" value="'+date+'"></label>'+
      action('today','오늘',date===today?'disabled':'')+action('reload',icon('refresh')+' 새로고침'));
    const data=await inspectRead(view,{date});
    if(sequence!==generation)return;
    if(data.date!==date)throw Error('SNAPSHOT_CHANGED');
    const section=(title,items,empty,meta='',column='출결')=>
      '<section class="hr-preview-section"><div class="hr-section-label"><h2>'+esc(title)+' <span>'+items.length+'건</span></h2>'+meta+'</div>'+
      (items.length?readonlyRows(items,null,column):'<p class="hr-preview-empty">'+esc(empty)+'</p>')+'</section>';
    const assigned=()=>section('스냅샷 배정',data.assigned,
      data.available?'이 강사에게 배정된 수업이 없습니다.':'이 날짜에 저장된 스냅샷이 없습니다.',
      data.capturedAt?'<span>'+esc(stamp(data.capturedAt))+' 저장</span>':'','원본 출결');
    if(view==='attendance'){
      body.innerHTML=section('저장된 출결 메모',data.rows,'이 날짜에 저장된 출결 메모가 없습니다.');
    }else if(view==='schedule'){
      const plan=data.schedule;
      body.innerHTML=section('제출한 시간표',plan?.rows||[],'강사가 제출한 시간표가 없습니다.',
        plan?'<span>'+esc(plan.number)+'차 제출 · '+esc(stamp(plan.time))+' · '+esc(plan.state)+'</span>':'','수업 유형')+assigned();
    }else{
      body.innerHTML=section('강사 시수',data.rows,'이 날짜에 강사가 입력한 시수가 없습니다.',
        '<div class="hr-day-title">'+(data.submittedAt?'<small>'+esc(stamp(data.submittedAt))+' 제출</small>':'')+
        status(data.state,data.state==='empty'?'입력 전':states[data.state])+'</div>')+
        (data.state==='draft'?'<p class="hr-footnote">임시저장한 비고는 표시하지 않습니다.</p>':'')+assigned();
    }
    live(inspected.name+' 선생님 '+dateLabel(date,true)+' '+title+' 조회 완료');
  }

  const monthControl=()=>`<div class="hr-month">
    ${action('prev',icon('chevron'),`aria-label="이전 달" ${month==='2000-01'?'disabled':''}`)}
    <label><span>${monthLabel(month)}</span><input type="month" min="2000-01" max="${today.slice(0,7)}" value="${month}" aria-label="조회 월" data-month></label>
    ${action('next',icon('chevron'),`aria-label="다음 달" ${month>=today.slice(0,7)?'disabled':''}`)}
  </div>`;
  function live(text){$('hoursLive').textContent=text;}
  function message(text,issue=false){
    const el=$('hrStatus');
    if(el){el.textContent=text;el.classList.toggle('hr-error',issue);}
    live(text);
  }
  function headingMarkup(title,sub,buttons){
    return `<div><h1 id="hrTitle" tabindex="-1">${esc(title)}</h1><p>${esc(sub)}</p></div><div class="hr-tools">${buttons}</div>`;
  }
  function showProgress(){
    body.innerHTML='<div class="hr-loading" role="status"><span>기록을 불러오고 있습니다.</span><i></i><i></i><i></i></div>';
    footer.hidden=true;footer.replaceChildren();
  }
  function failView(e){
    body.innerHTML=`<div class="hr-empty hr-error" role="alert"><h2>조회하지 못했습니다</h2><p>${esc(errorText(e))}</p>${action('reload',icon('refresh')+' 다시 불러오기')}</div>`;
    footer.hidden=true;
  }
  function dialog({title,copy,yes,choice=false,reason=false}){
    const el=$('hoursDialog');
    if(el.open)return Promise.resolve(false);
    el.innerHTML=`<form method="dialog"><h2 id="hoursDialogTitle">${esc(title)}</h2><p>${esc(copy)}</p>
      ${reason?'<label>수정 요청 내용<textarea maxlength="500" rows="4" required placeholder="예) 오후 수업의 종료 시각을 확인해 주세요."></textarea></label>':''}
      <div class="actions"><button value="cancel" formnovalidate>취소</button>
      ${choice?'<button value="discard" formnovalidate>저장하지 않고 이동</button>':''}
      <button value="ok" class="primary">${esc(yes)}</button></div></form>`;
    el.returnValue='cancel';
    const form=el.querySelector('form'),field=el.querySelector('textarea');
    form.onsubmit=e=>{
      if(e.submitter?.value==='ok'&&field&&!field.value.trim()){
        e.preventDefault();field.setCustomValidity('요청 내용을 입력해 주세요.');field.reportValidity();
      }
    };
    if(field)field.oninput=()=>field.setCustomValidity('');
    return new Promise(resolve=>{
      el.onclose=()=>resolve(el.returnValue==='ok'?(field?.value.trim()||true):el.returnValue==='discard'?'discard':false);
      el.showModal();(field||el.querySelector('[value="cancel"]')).focus();
    });
  }
  function chart(stats){
    const total=stats.count;
    let offset=0;
    const point=deg=>{
      const theta=(deg-90)*Math.PI/180;
      return `${(100+78*Math.cos(theta)).toFixed(4)} ${(100+78*Math.sin(theta)).toFixed(4)}`;
    };
    const slices=Object.entries(info).map(([kind,[name,color]])=>{
      const n=stats.byKind[kind].count;
      if(!n)return '';
      const angle=n/total*360;
      const gap=Math.min(1.1,angle*.16);
      const shape=n===total?'circle':'path';
      const attr=n===total?'cx="100" cy="100" r="78"':
        `d="M${point(offset+gap)} A78 78 0 ${angle-gap*2>180?1:0} 1 ${point(offset+angle-gap)}"`;
      offset+=angle;
      return `<${shape} ${attr} data-chart="${kind}" stroke="${color}" fill="none" stroke-width="24"/>`;
    }).join('');
    return `<div class="hr-breakdown">
      <div class="hr-chart" role="img" aria-label="제출한 학생별 출결 ${total}건">
        <svg viewBox="0 0 200 200" aria-hidden="true">${total?slices:'<circle cx="100" cy="100" r="78" fill="none" stroke="#e7edf1" stroke-width="24"/>'}</svg>
        <div class="hr-donut-value" aria-hidden="true"></div>
      </div>
      <ul class="hr-key" aria-label="출결 유형별 상세">${Object.entries(info).map(([kind,[name,color]])=>{
        const s=stats.byKind[kind];
        return `<li><button type="button" data-chart="${kind}" aria-pressed="false" style="--ink-kind:${color}"
          aria-label="${name} ${s.count}건, ${timeLabel(s.minutes)}, 전체의 ${percent(s.count,total)}">
          <i></i><span>${name}</span><b>${s.count}건</b><span>${timeLabel(s.minutes)}</span></button></li>`;
      }).join('')}</ul>
    </div>`;
  }
  const percent=(n,all)=>(all?+(100*n/all).toFixed(1):0)+'%';
  function chartEvents(stats){
    const chart=body.querySelector('.hr-breakdown'),center=chart.querySelector('.hr-donut-value');
    let pinned='',focus='',hover='';
    function repaint(){
      const active=hover||focus||pinned;
      chart.classList.toggle('hr-inspect',!!active&&stats.byKind[active].count>0);
      chart.querySelectorAll('[data-chart]').forEach(el=>{
        el.classList.toggle('hr-active',el.dataset.chart===active);
        if(el.tagName==='BUTTON')el.setAttribute('aria-pressed',String(pinned===el.dataset.chart));
      });
      const {count,minutes}=active?stats.byKind[active]:stats;
      center.innerHTML=`<span>${active?info[active][0]:'출결 기록'}</span><strong>${count}<small>건</small></strong>`+
        (active?`<span class="hr-share">${percent(count,stats.count)}</span><span class="hr-time">${timeLabel(minutes)}</span>`:'');
      center.classList.toggle('hr-peek',!!active);
    }
    chart.querySelectorAll('[data-chart]').forEach(el=>{
      const k=el.dataset.chart;
      el.onpointerenter=e=>{if(e.pointerType!=='touch'){hover=k;repaint();}};
      el.onpointerleave=()=>{hover='';repaint();};
      el.onfocus=()=>{if(el.matches(':focus-visible')){focus=k;repaint();}};
      el.onblur=()=>{focus='';repaint();};
      el.onclick=()=>{pinned=pinned===k?'':k;focus='';repaint();};
    });
    chart.onkeydown=e=>{if(e.key==='Escape'){hover=focus=pinned='';repaint();}};
    repaint();
  }
  function calendarStudents(day){
    // Preserve the union. A partial draft must never hide a scheduled student.
    const people=new Map();
    for(const key of ['students','entered']){
      for(const row of day[key]||[]){
        if(!row.name)continue;
        const id=JSON.stringify([row.name,row.schoolGrade]);
        let item=people.get(id);
        if(!item){
          item={name:row.name,schoolGrade:row.schoolGrade,students:[],entered:[]};
          people.set(id,item);
        }
        item[key].push(row);
      }
    }
    const sorted=[...people.values()].sort((a,b)=>(a.entered[0]||a.students[0]).start.localeCompare((b.entered[0]||b.students[0]).start)||a.name.localeCompare(b.name,'ko'));
    const homonyms=new Set(sorted.filter((s,i,a)=>a.some(b=>b!==s&&s.name===b.name)).map(s=>s.name));
    return sorted.map(s=>{
      const sessions=s.entered.length?s.entered:s.students;
      const missing=day.state!=='empty'&&!s.entered.length;
      const title=[s.name,s.schoolGrade,...sessions.map(r=>[r.start+'–'+r.end,r.subject,r.type].filter(Boolean).join(' ')),missing?'배정표에만 있음':''].filter(Boolean).join(' · ');
      return `<span class="hr-cal-person${missing?' hr-cal-unlisted':''}" title="${esc(title)}">${visual.person(s.name,s.schoolGrade)}${
        homonyms.has(s.name)?`<small>${esc(s.schoolGrade||'학교 확인')}</small>`:''}${sessions.length>1?`<small>×${sessions.length}</small>`:''}${missing?'<small>배정만</small>':''}</span>`;
    }).join('');
  }
  function homeDays(){
    const days=currentHome.days.filter(d=>activeFilter==='all'||(d.state===activeFilter&&(activeFilter!=='empty'||isDue(d))));
    const byDate=new Map(days.map(d=>[d.date,d]));
    const first=new Date(month+'-01T00:00:00Z').getUTCDay();
    const last=new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).getUTCDate();
    const list=$('hrDates');
    const weekdays=Array.from('일월화수목금토').map(w=>`<span class="hr-cal-dow">${w}</span>`).join('');
    const cells=[],mini=[];
    let hasMissing=false;
    for(let i=0;i<Math.ceil((first+last)/7)*7;i++){
      const n=i-first+1;
      if(n<=0||n>last){cells.push('<span class="hr-outside"></span>');mini.push('<span></span>');continue;}
      const key=month+'-'+String(n).padStart(2,'0'),d=byDate.get(key),when=dateLabel(key);
      const current=key===today?' aria-current="date"':'';
      const head=`<span class="hr-cal-number">${n}</span>`;
      const disabled=key>today||activeFilter!=='all';
      if(!d){
        const error=currentHome.skipped.includes(key);
        const blank=`${head}${error?'<small>저장본 확인</small>':''}`;
        cells.push(disabled?`<span class="hr-cal-blank"${current}>${blank}</span>`:
          `<button type="button" data-act="day" data-empty="${key}" class="hr-cal-blank" aria-label="${when} ${inspected?'시수 보기':'시수 직접 입력'}"${current}>${blank}</button>`);
        mini.push(disabled?`<span${current}>${n}</span>`:`<button type="button" data-act="day" data-empty="${key}" aria-label="${when} ${inspected?'시수 보기':'직접 입력'}"${current}>${n}</button>`);
        continue;
      }
      const people=calendarStudents(d);
      if(people.includes('hr-cal-unlisted'))hasMissing=true;
      const summary=d.stats?timeLabel(d.stats.teachingMinutes):`${d.assigned}건 배정`;
      const dayTime=d.submittedAt?` · ${stamp(d.submittedAt)} 제출`:'';
      mini.push(`<button type="button" data-act="findDay" data-jump="${key}" class="hr-mini-day hr-mark-${d.state}" aria-label="${when} 명단 보기"${current}>${n}</button>`);
      cells.push(`<button type="button" class="hr-cal-day" data-act="day" data-date="${key}"${current}>
        <span class="hr-cal-top">${head}<span class="hr-sr">${when}</span><span class="hr-cal-week">${'일월화수목금토'[i%7]}요일</span>${dayStatus(d)}</span>
        <span class="hr-cal-names">${people||'<small>학생명 입력 전</small>'}</span>
        <span class="hr-cal-summary" title="${esc(summary+dayTime)}">${summary}${d.stats?` · ${d.stats.count}건`:''}</span>
      </button>`);
    }
    list.innerHTML=`<div class="hr-mini" aria-label="${monthLabel(month)} 달력">${weekdays}${mini.join('')}</div>
      <div class="hr-calendar" aria-label="${monthLabel(month)} 날짜별 기록">${weekdays}${cells.join('')}</div>
      ${hasMissing?'<p class="hr-footnote">‘배정만’은 스냅샷에는 있고 입력한 시수에는 없는 학생입니다.</p>':''}
      ${!days.length?`<div class="hr-empty"><p>${activeFilter==='all'?'이 달에 배정되거나 입력한 수업이 없습니다.':'이 상태의 기록이 없습니다.'}</p>
        ${activeFilter==='all'?action('newDay',inspected?'날짜별 시수 보기':'직접 시수 입력'):action('clearFilter','전체 기록 보기')}</div>`:''}`;
  }
  function taskList(){
    const mine=currentHome.days.filter(d=>isDue(d)&&selectable(d.state)&&d.assigned);
    const byDate=new Map([...mine,...otherDue].map(d=>[d.date,d]));
    const dates=[...byDate.values()].sort((a,b)=>Number(b.state==='returned')-Number(a.state==='returned')||b.date.localeCompare(a.date));
    $('hrTasks').innerHTML=`<h2>제출할 시수 <span>${dates.length}일</span></h2>
      ${dates.length?`<div class="hr-tasks">${dates.slice(0,expandedPast?dates.length:4).map(d=>`<button type="button" data-act="day" data-date="${d.date}">
          <span><strong>${dateLabel(d.date,d.date.slice(0,4)!==today.slice(0,4))}</strong><small>${d.assigned?'배정 '+d.assigned+'건':'수정 요청'}</small></span>
          ${status(d.state)}${icon('arrow')}</button>`).join('')}</div>`:
        '<p class="hr-all-set">조회한 기간에 미제출한 배정 수업이 없습니다.</p>'}
      ${dates.length>4?action('moreDue',expandedPast?'목록 접기':'전체 '+dates.length+'일 보기','class="hr-link"'):''}
      <p id="hrTaskFoot" class="hr-footnote">어제까지 배정된 수업 중 ${dateLabel(profile.dueFrom,true)} 수업부터 표시합니다.</p>`;
  }
  async function pastDue(sequence){
    let before=month+'-01';
    const skip=new Set();
    try{
      while(before>profile.dueFrom&&sequence===generation){
        const result=await (inspected?inspectRead('due',{before}):rpc({action:'hoursDue',before}));
        if(sequence!==generation)return;
        otherDue.push(...result.dates,...(result.revisions||[]));result.skipped.forEach(d=>skip.add(d));
        if(!result.before||result.before>=before)break;
        before=result.before;
      }
      if(sequence!==generation)return;
      taskList();
      if(skip.size)$('hrTaskFoot').textContent=`저장본을 확인할 수 없는 이전 수업일 ${skip.size}일은 제외했습니다.`;
    }catch{
      if(sequence===generation)$('hrTaskFoot').innerHTML='이전 달 미제출 조회 실패 '+action('retryDue','다시 조회','class="hr-link"');
    }
  }
  async function overview(sequence){
    heading.innerHTML=headingMarkup(inspected?inspected.name+' 선생님 수업 현황':'내 수업 현황','제출한 시수를 기준으로 집계합니다.',
      monthControl()+action('newDay',inspected?icon('calendar')+' 시수 보기':icon('plus')+' 시수 입력','class="primary"'));
    const home=await (inspected?inspectRead('overview',{month}):rpc({action:'hoursOverview',month}));
    if(sequence!==generation)return;
    currentHome=home;otherDue=[];expandedPast=false;activeFilter='all';
    const {stats,schedule}=home;
    const teachingDays=home.days.filter(d=>['submitted','checking','applied'].includes(d.state)&&d.stats?.teachingMinutes).length;
    const waiting=home.days.filter(d=>['submitted','checking'].includes(d.state)).length;
    const applied=home.days.filter(d=>d.state==='applied').length;
    body.innerHTML=`<div class="hr-home-grid">
      <section class="hr-summary">
        <div class="hr-section-label"><h2>${Number(month.slice(5))}월 출결 현황</h2><span>수업일 ${teachingDays}일</span></div>
        ${chart(stats)}
        <div class="hr-statline"><div><span>강의시간</span><strong>${timeLabel(stats.teachingMinutes)}</strong></div>
          <div><span>검토 대기</span><strong>${waiting}일</strong></div><div><span>반영 완료</span><strong>${applied}일</strong></div></div>
        <p class="hr-footnote">강의시간은 결석예고와 당일취소를 빼고, 동시 수업을 한 번만 셉니다.</p>
      </section>
      <section class="hr-todo">
        <div id="hrTasks"></div>
        <div class="hr-schedule-bridge"><div><h3>오늘의 시간표</h3><p>${schedule?`${schedule.number}차 제출 · ${esc(schedule.state)}`:inspected?'오늘 제출한 시간표가 없습니다.':'알고 있는 수업 일정을 데스크에 제출하세요.'}</p></div>
          ${action('schedule',schedule?'제출본 보기':inspected?'시간표 보기':'시간표 작성')}</div>
      </section></div>
      ${home.skipped.length?`<p class="hr-alert">저장본을 확인할 수 없는 날짜가 있습니다. ${home.skipped.map(d=>dateLabel(d)).join(', ')} 수업은 직접 확인해 주세요.</p>`:''}
      <section class="hr-history">
        <div class="hr-section-label"><h2>날짜별 기록</h2><select id="hrFilter" aria-label="제출 상태">
          ${option('all','전체 상태','all')+Object.entries(states).map(([s,name])=>option(s,name,'')).join('')}</select></div>
        <p class="hr-footnote">날짜를 눌러 시수를 확인하세요. 같은 학생의 수업이 여러 건이면 이름 옆에 횟수가 표시됩니다.</p>
        <div id="hrDates"></div>
      </section>`;
    chartEvents(stats);homeDays();taskList();
    $('hrTaskFoot').textContent='이전 달 미제출 내역을 확인하고 있습니다.';
    pastDue(sequence);
  }

  function studentMatch(r,i){
    if(r.token)return `<span class="hr-matched">${icon('check')}${esc(r.schoolGrade)}</span>`;
    if(r.lookup)return '<span>등록관리 조회 중…</span>';
    if(r.options?.length)return `<span>학교·학년을 확인해 주세요.</span><div class="hr-options">${r.options.map((o,index)=>
      action('pickStudent',esc(o.schoolGrade)+(o.token?'':' · 구분 필요'),`data-choice="${index}" ${o.token?'':'disabled'}`)).join('')}</div>
      ${r.options.some(o=>!o.token)?'<span>동명이인 구분은 데스크에 요청해 주세요.</span>':''}`;
    if(r.lookupIssue)return `<span class="hr-error">${esc(r.lookupIssue)}</span> ${action('lookup','다시 조회','class="hr-link"')}`;
    return r.name?'<span>이름 전체를 입력해 주세요.</span>':'<span>등록관리에서 학교·학년을 찾습니다.</span>';
  }
  function originalInput(r){
    if(!needDate(r.kind))return '';
    const cancelled=r.kind==='cancelMakeup';
    return `<label class="hr-original">원수업일 · ${cancelled?'당일취소':'결석예고'}
      <input data-field="originalDate" type="date" min="2000-01-01" ${cancelled?`max="${date}"`:''}
        value="${esc(r.originalDate)}" aria-label="${esc(r.name)} 원수업일" required></label>`;
  }
  function expandedRow(r,i){
    const types=[...new Set(['개별','1:1','2:1','3:1','그룹','특강','정규','줌','클리닉',r.type].filter(Boolean))];
    return `<div class="hr-edit">
      <div><label>학생명<span class="mgr-input"><span class="mgr-prefix hr-edit-logo">${visual.logo(r.schoolGrade)}</span><input data-field="name" value="${esc(r.name)}" maxlength="30" autocomplete="off" placeholder="이름 입력" aria-label="${i+1}번 학생명"></span></label>
        <div class="hr-match" role="status">${studentMatch(r,i)}</div></div>
      <label>과목<input data-field="subject" value="${esc(r.subject)}" maxlength="40" placeholder="예) 수학" autocomplete="off"></label>
      <label>수업 유형<span class="mgr-input"><span class="mgr-prefix hr-edit-type">${visual.type(r.type,true)}</span><select data-field="type">${types.map(v=>option(v,v==='개별'?'개별정규':v,r.type)).join('')}</select></span></label>
      <div class="hr-times">${[['start','시작'],['end','종료']].map(([k,n])=>`<label>${n} 시각<input data-field="${k}" value="${esc(r[k])}" inputmode="numeric" maxlength="5" placeholder="14:00"></label>`).join('')}</div>
      <div class="hr-edit-actions">${action('remove','삭제','class="hr-remove"')}${action('collapse','입력 완료')}</div>
    </div>`;
  }
  function rowHint(r){
    if(r.fromAttendance&&r.kind)return '출결 메모에서 불러옴';
    if(r.sourceStatus&&r.sourceStatus!=='출석')return (r.fromAttendance?'출결 메모':'배정표')+' · '+r.sourceStatus;
    return r.check?'배정표 확인 필요':'';
  }
  function rowMarkup(r,i){
    const label=esc(r.name||`${i+1}번 학생`);
    return `<section class="hr-row" data-row="${i}" aria-label="${label} 출결 입력">
      <div class="hr-student">
        <div><b>${visual.person(r.name||`${i+1}번 학생`,r.schoolGrade)}</b><span class="hr-grade">${esc(r.schoolGrade||'학교·학년 확인')}</span></div>
        <div><strong>${esc(r.start)}–${esc(r.end)}</strong><span class="hr-subject">${esc(r.subject||'과목 미입력')} ${visual.type(r.type)}</span></div>
        ${r.expanded?'':action('expand',icon('edit')+' 수정',`aria-label="${label} 수업 수정" class="hr-link"`)}
      </div>
      <div class="hr-kind"><label><span class="hr-mobile-only">출결</span>
        <select data-field="kind" aria-label="${label} 출결" class="${r.kind?'hr-selected':''}">
          ${option('','출결 선택',r.kind)+Object.entries(info).map(([k,[title]])=>option(k,title,r.kind)).join('')}
        </select></label><div class="hr-origin">${originalInput(r)}</div>
        <small class="hr-hint${r.fromAttendance&&r.kind?' hr-memo':''}">${esc(rowHint(r))}</small>
      </div>
      <label class="hr-note"><span class="hr-mobile-only">비고</span>
        <textarea data-field="note" rows="1" aria-label="${label} 비고" placeholder="비고 입력 (선택)" maxlength="500">${esc(r.note)}</textarea>
      </label>
      ${r.expanded?expandedRow(r,i):''}
      <p class="hr-row-error hr-error" role="alert" hidden></p>
    </section>`;
  }
  function readonlyRows(items,comparison,column='출결'){
    const schedule=column==='수업 유형';
    return `<div class="hr-read-table${comparison?' hr-checked':''}"><div class="hr-read-head"><span>학생</span><span>수업</span><span>${column}</span><span>비고</span>${comparison?'<span class="hr-results-label">대조 결과</span>':''}</div>
      ${items.map((r,i)=>{
        const check=comparison?.items[i];
        return `<div class="hr-read-row">
          <div><b>${visual.person(r.name,r.schoolGrade)}</b><small>${esc(r.schoolGrade)}</small></div>
          <div><b>${esc(r.start)}–${esc(r.end)}</b><small>${esc(r.subject)} ${schedule?'':visual.type(r.type)}</small></div>
          <div><span>${schedule?visual.type(r.type):esc(r.label||info[r.kind]?.[0]||'미입력')}</span>${r.originalDate?`<small>원수업 ${esc(r.originalDate)}</small>`:''}</div>
          <p>${esc(r.note||'–')}</p>
          ${check?`<div class="hr-row-result hr-result-${check.state}"><strong>${({new:'신규',same:'기존 유지',hold:'확인 필요'})[check.state]}</strong> ${esc(check.reason)}</div>`:''}
        </div>`;
      }).join('')}</div>`;
  }
  function rowIssue(r,index){
    if(!r.token||!r.name.trim())return ['name','등록된 학생의 이름과 학교·학년을 확인해 주세요.'];
    if(!/^[가-힣A-Za-z0-9 ()·+./:_-]{1,40}$/.test(r.subject.trim())||/^(?:자습|자기주도(?:학습)?|자율학습|식사)$/.test(r.subject.trim()))return ['subject','강사가 담당한 수업의 과목을 입력해 주세요.'];
    if(!/^[가-힣A-Za-z0-9 :/+.]{1,24}$/.test(r.type.trim()))return ['type','수업 유형을 선택해 주세요.'];
    if(!/^(?:0[89]|1\d|2[0-3]):[0-5]\d$/.test(r.start))return ['start','시작 시각은 08:00 이후로 입력해 주세요.'];
    if(!/^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(r.end)||r.start>=r.end)return ['end','종료 시각은 시작 이후, 24:00까지 입력해 주세요.'];
    if(rows.slice(0,index).some(o=>o.token===r.token&&o.start<r.end&&r.start<o.end))return ['start',errors.OVERLAP];
    if(!r.kind)return ['kind','출결을 선택해 주세요.'];
    if(needDate(r.kind)&&(!r.originalDate||r.originalDate<'2000-01-01'||r.originalDate>'2099-12-31'||(r.kind==='cancelMakeup'&&r.originalDate>date)))return ['originalDate','원수업일을 확인해 주세요.'];
    return null;
  }
  function flagInvalid(i,editOnly=false){
    const row=rows[i],issue=rowIssue(row,i);
    if(!issue||(editOnly&&['kind','originalDate'].includes(issue[0])))return false;
    if(!['kind','originalDate'].includes(issue[0])&&!row.expanded){row.expanded=true;renderRows();}
    const section=body.querySelector(`[data-row="${i}"]`),error=section.querySelector('.hr-row-error');
    error.textContent=issue[1];error.hidden=false;
    const control=section.querySelector(`[data-field="${issue[0]}"]`);
    control?.setAttribute('aria-invalid','true');focusNode(control);
    return true;
  }
  function updateSummary(){
    const marked=rows.filter((r,i)=>!rowIssue(r,i)).length;
    if($('hrProgress'))$('hrProgress').textContent=`${rows.length}건 중 ${marked}건 입력 완료`;
    if($('hrSubmit')){
      $('hrSubmit').disabled=busy||!rows.length||!!saveIssue;
      $('hrSubmit').textContent=pendingSubmit?'제출 결과 확인':detail?.state==='returned'?'수정본 제출':'데스크에 제출';
    }
    if($('hrBulk'))$('hrBulk').disabled=!rows.some(canMark);
    if($('hrAdd'))$('hrAdd').disabled=rows.length>=100;
  }
  function canMark(r){return r.token&&!r.kind&&!r.check&&(!r.sourceStatus||r.sourceStatus==='출석');}
  function renderRows(){
    $('hrEntries').innerHTML=rows.length?`<div class="hr-column-labels"><span>학생 · 수업 시간</span><span>출결 구분</span><span>비고</span></div>
      ${rows.map(rowMarkup).join('')}`:`<div class="hr-empty"><h2>이 날짜에 입력한 시수가 없습니다</h2>
      <p>내 수업을 불러오거나 수업 한 건을 직접 추가하세요.</p>
      <div>${action('import',icon('download')+' 스냅샷 불러오기','class="primary"')}${action('add',icon('plus')+' 직접 추가')}</div></div>`;
    $('hrListTools').hidden=!rows.length;
    $('hrSource').textContent=sourceInfo;$('hrSource').hidden=!sourceInfo;
    updateSummary();
  }
  function dayScreen(){
    const editable=selectable(detail.state);
    heading.innerHTML=headingMarkup('출결·시수',editable?'수업일을 고르고 학생별 출결을 기록하세요.':'제출한 시수와 데스크 처리 상태를 확인하세요.',
      `<label class="hr-date-input">수업일<input type="date" data-date-picker aria-label="시수 수업일" min="2000-01-01" max="${today}" value="${date}"></label>`+
      action('today','오늘',date===today?'disabled':''));
    body.innerHTML=`<div class="hr-form">
      ${detail.feedback?`<aside class="hr-alert"><strong>데스크 수정 요청</strong> ${esc(detail.feedback)}</aside>`:''}
      <div class="hr-section-label"><div class="hr-day-title"><h2>${dateLabel(date)}</h2>${dayStatus(detail)}</div>
        ${editable?`<div class="hr-tools" id="hrListTools">${action('import',icon('download')+' 스냅샷 불러오기')}${action('add',icon('plus')+' 수업 추가','id="hrAdd"')}</div>`:action('reload',icon('refresh')+' 상태 새로고침')}</div>
      ${editable?`<p id="hrSource" hidden></p>
        <div id="hrEntries"></div>`:`<p class="hr-receipt-time">${detail.number}차 제출 · ${stamp(detail.submittedAt)}${detail.state==='applied'?' · 인트라넷 반영 완료':' · 데스크에서 확인 중입니다.'}</p>`+readonlyRows(rows)}
      </div>`;
    footer.hidden=false;
    if(!editable){
      footer.innerHTML=`<div><b>${rows.length}건 · 강의시간 ${timeLabel(detail.stats.teachingMinutes)}</b><p id="hrStatus">변경이 필요하면 데스크에 알려 주세요.</p></div>${action('home','내 현황으로','class="primary"')}`;
      return;
    }
    footer.innerHTML=`<div class="hr-saved"><b id="hrProgress"></b><p id="hrStatus" role="status">${detail.updatedAt?'임시저장 · '+stamp(detail.updatedAt):'자동으로 임시저장됩니다.'}</p></div>
      <div class="hr-tools">${action('mark',icon('check')+' 미입력 출석 처리','id="hrBulk"')}
      ${action('save','임시저장','id="hrSave"')}${action('server','최신 기록 보기','id="hrServer" hidden')}
      ${action('submit','데스크에 제출','id="hrSubmit" class="primary"')}</div>`;
    renderRows();
  }
  async function dayView(sequence){
    heading.innerHTML=headingMarkup('출결·시수',dateLabel(date,true),'');
    const result=await rpc({action:'hoursDay',date});
    if(sequence!==generation)return;
    detail=result;sourceInfo='';saveIssue=null;pendingWrite=null;pendingSubmit=null;changed=false;
    rows=result.rows.map(r=>({...r,expanded:!r.token||!r.subject}));
    dayScreen();
    rows.forEach(r=>{if(!r.token&&validName(r.name))lookup(r);});
  }
  function updateMatching(row){
    const i=rows.indexOf(row);
    const box=body.querySelector(`[data-row="${i}"] .hr-match`);
    if(!box)return;
    box.innerHTML=studentMatch(row,i);
    const section=box.closest('.hr-row');
    const student=section.querySelector('.hr-student');
    if(row.token&&section.querySelector('[data-field="name"][aria-invalid="true"]')){
      section.querySelector('[data-field="name"]').removeAttribute('aria-invalid');
      section.querySelector('.hr-row-error').hidden=true;
    }
    student.querySelector('b').innerHTML=visual.person(row.name||`${i+1}번 학생`,row.schoolGrade);
    student.querySelector('.hr-grade').textContent=row.schoolGrade||'학교·학년 확인';
    visual.setSchool(section.querySelector('.hr-edit-logo'),row.schoolGrade);
  }
  function lookup(row){
    clearTimeout(row.delay);
    const key=(row.request||0)+1,name=row.name.trim(),seq=generation;
    row.request=key;row.options=[];row.lookupIssue='';row.lookup=validName(name);
    updateMatching(row);
    if(!row.lookup)return;
    const current=()=>seq===generation&&rows.includes(row)&&key===row.request&&row.name.trim()===name;
    row.delay=setTimeout(async()=>{
      if(!current())return;
      try{
        const result=await rpc({action:'hoursMatch',name});
        if(!current())return;
        row.options=result.options;
        if(row.options.length===1&&row.options[0].token&&(!row.schoolGrade||row.schoolGrade===row.options[0].schoolGrade)){
          Object.assign(row,row.options[0]);markChanged();
        }else if(!row.options.length)row.lookupIssue='등록관리에서 찾지 못했습니다.';
      }catch(e){if(current())row.lookupIssue=errorText(e);}
      if(current()||row.request===key&&seq===generation&&rows.includes(row)){
        row.lookup=false;updateMatching(row);updateSummary();
      }
    },280);
  }

  function lock(on){
    busy=on;
    if(profile.canInspect)$('hrInspect').inert=on;
    body.inert=on||!!pendingSubmit;
    heading.inert=on;
    footer.inert=on;
    shell.setAttribute('aria-busy',String(on));
    if($('hrSave'))$('hrSave').disabled=!!pendingSubmit;
    if($('hrServer'))$('hrServer').hidden=!saveIssue&&!pendingSubmit;
    updateSummary();
  }
  function markChanged(){
    if(view!=='day'||!detail||!selectable(detail.state)||pendingSubmit)return;
    changed=true;
    clearTimeout(timer);
    updateSummary();
    if(saveIssue)return;
    message('변경사항이 있습니다.');
    timer=setTimeout(()=>flush().catch(()=>{}),750);
  }
  function flush(){
    clearTimeout(timer);
    if(saving)return saving;
    if(!changed&&!pendingWrite)return Promise.resolve();
    const store=async()=>{
      while(changed||pendingWrite){
        if(!pendingWrite){
          pendingWrite={action:'hoursSave',date,revision:detail.revision,operationId:crypto.randomUUID(),rows:rows.map(editableRow)};
          changed=false;
        }
        message('임시저장 중…');
        const result=await rpc(pendingWrite);
        pendingWrite=null;Object.assign(detail,result);saveIssue=null;
        const badge=body.querySelector('.hr-day-title .hr-state');
        if(badge)badge.outerHTML=dayStatus(detail);
        if($('hrServer'))$('hrServer').hidden=true;
        if($('hrSave'))$('hrSave').textContent='임시저장';
        if($('hrProgress'))message('임시저장 · '+stamp(result.updatedAt));
        updateSummary();
      }
    };
    saving=store().catch(error=>{
      saveIssue=error;
      if(['INVALID_DATA','INVALID_DATE','INVALID_TIME'].includes(error.message)){pendingWrite=null;changed=true;}
      message('저장하지 못했습니다. '+errorText(error),true);
      if($('hrSave'))$('hrSave').textContent='저장 재시도';
      if($('hrServer'))$('hrServer').hidden=false;
      updateSummary();
      throw error;
    }).finally(()=>{saving=null;});
    return saving;
  }
  async function importSnapshot(){
    if(!selectable(detail.state)||pendingSubmit)return;
    lock(true);message('내 수업을 확인하고 있습니다.');
    try{
      const result=await rpc({action:'hoursImport',date});
      if(!result.rows.length){
        message(result.available?'저장본에 내 수업이 없습니다. 직접 추가할 수 있습니다.':'이 날짜의 저장본이 없습니다. 직접 추가할 수 있습니다.');
        return;
      }
      const additions=[];
      let kept=0;
      for(const row of result.rows){
        const existing=rows.find(r=>((r.token&&r.token===row.token)||r.name===row.name&&r.schoolGrade===row.schoolGrade)&&r.start<row.end&&row.start<r.end);
        if(existing){
          kept++;
          if(existing.start===row.start&&existing.end===row.end&&existing.subject===row.subject){
            if(existing.sourceStatus!==row.sourceStatus||!!existing.check!==row.check){
              existing.sourceStatus=row.sourceStatus;existing.check=row.check;changed=true;
            }
          }
          continue;
        }
        additions.push({...row,expanded:!row.token||!row.subject,
          lookupIssue:row.options?.length?'':'등록관리에서 찾지 못했습니다.'});
      }
      if(rows.length+additions.length>100)throw Error('TOO_MANY_ROWS');
      rows.push(...additions);
      rows.sort((a,b)=>a.start.localeCompare(b.start)||a.name.localeCompare(b.name,'ko'));
      sourceInfo=`${stamp(result.capturedAt)} 저장본 · ${additions.length}건 추가`+(kept?` · 겹치는 ${kept}건은 현재 입력을 유지했습니다.`:'');
      renderRows();
      if(additions.length||changed)markChanged();
      message(sourceInfo);
    }catch(error){message(errorText(error),true);}
    finally{lock(false);}
  }
  async function submit(){
    if(!rows.length||saveIssue||!selectable(detail.state))return;
    if(!pendingSubmit){
      for(let i=0;i<rows.length;i++)if(flagInvalid(i))return;
      if(!await dialog({title:'시수를 데스크에 제출할까요?',copy:`${dateLabel(date,true)} · ${rows.length}건을 제출합니다. 데스크에서 검토한 뒤 인트라넷에 반영합니다.`,yes:'제출하기'}))return;
    }
    lock(true);
    try{
      if(!pendingSubmit){
        await flush();
        pendingSubmit={action:'hoursSubmit',operationId:crypto.randomUUID(),date,revision:detail.revision,rows:rows.map(editableRow)};
      }
      message('제출 결과를 확인하고 있습니다.');
      const result=await rpc(pendingSubmit);
      pendingSubmit=null;Object.assign(detail,result);
      dayScreen();message('제출 완료 · 데스크 검토 후 인트라넷에 반영됩니다.');
      focusNode($('hrTitle'));
    }catch(error){
      if(saveIssue)return;
      if(!['UNAVAILABLE','TIMEOUT','RESULT_UNKNOWN'].includes(error.message))pendingSubmit=null;
      if($('hrServer'))$('hrServer').hidden=false;
      message(pendingSubmit?'제출 결과를 확인하지 못했습니다. 같은 제출 건의 결과를 다시 확인해 주세요.':errorText(error),true);
      if(!pendingSubmit&&['CONFLICT','LOCKED','INVALID_OPERATION'].includes(error.message))saveIssue=error;
    }finally{lock(false);}
  }
  async function discardAndReload(){
    if((changed||pendingWrite||pendingSubmit)&&!await dialog({
      title:'최신 기록을 다시 불러올까요?',copy:'이 창에서 아직 저장되지 않은 입력은 사라집니다.',yes:'다시 불러오기'}))return;
    clearTimeout(timer);pendingWrite=null;pendingSubmit=null;changed=false;saveIssue=null;
    await show('day',date);
  }
  async function markPresent(){
    const available=rows.filter(canMark);
    if(!available.length||!await dialog({title:`미입력 ${available.length}건을 출석으로 표시할까요?`,
      copy:'이미 입력한 출결과 결석·확인이 필요한 배정은 유지합니다. 제출 전에 검토할 수 있습니다.',yes:'출석 처리'}))return;
    for(const r of available)if(canMark(r))r.kind='regular';
    renderRows();markChanged();
  }
  function addRow(){
    if(rows.length>=100)return;
    const last=rows.at(-1),r=makeRow();
    if(last)Object.assign(r,{subject:last.subject,type:last.type,start:last.start,end:last.end});
    rows.push(r);renderRows();markChanged();
    focusNode(body.querySelector(`[data-row="${rows.length-1}"] [data-field="name"]`));
  }
  function updateRow(el,final){
    const i=+el.closest('[data-row]').dataset.row;
    const r=rows[i],field=el.dataset.field;
    if(!r||!controls.includes(field)||pendingSubmit||!selectable(detail.state))return;
    const section=el.closest('.hr-row');
    el.removeAttribute('aria-invalid');
    section.querySelector('.hr-row-error').hidden=true;
    if(final&&['start','end'].includes(field))el.value=hourText(el.value.trim());
    if(r[field]===el.value)return;
    r[field]=el.value;
    if(field==='name'){
      r.token='';r.schoolGrade='';lookup(r);
    }
    if(field==='type'||field==='subject'){
      section.querySelector('.hr-subject').innerHTML=esc(r.subject||'과목 미입력')+' '+visual.type(r.type);
      visual.setType(section.querySelector('.hr-edit-type'),r.type);
    }
    if(field==='kind'){
      r.originalDate='';r.fromAttendance=false;
      el.classList.toggle('hr-selected',!!el.value);
      section.querySelector('.hr-origin').innerHTML=originalInput(r);
      section.querySelector('.hr-hint').textContent=rowHint(r);
      section.querySelector('.hr-hint').classList.remove('hr-memo');
      if(needDate(r.kind))focusNode(section.querySelector('[data-field="originalDate"]'));
    }
    markChanged();
  }
  const filteredReceipts=()=>inbox.filter(d=>`${d.teacher} ${d.date} ${dateLabel(d.date)}`.includes(query.trim()));
  function listReceipts(){
    const filtered=filteredReceipts(),index=filtered.findIndex(d=>d.key===picked);
    $('hrReceiptNav').hidden=filtered.length<2;
    $('hrPrevReceipt').disabled=index<=0;
    $('hrNextReceipt').disabled=index>=filtered.length-1;
    $('hrReceiptCount').textContent=filtered.length+'건';
    $('hrReceipts').innerHTML=filtered.length?filtered.map(d=>`<button type="button" data-act="review" data-key="${d.key}" aria-pressed="${d.key===picked}">
        <span><strong>${esc(d.teacher)}</strong>${status(d.state)}</span>
        <span>${dateLabel(d.date,d.date.slice(0,4)!==today.slice(0,4))} · ${d.stats.count}건 · ${d.number}차</span></button>`).join(''):
      `<div class="hr-empty"><p>${query?'검색 결과가 없습니다.':pendingOnly?'검토를 기다리는 시수가 없습니다.':'이 달에는 제출된 시수가 없습니다.'}</p></div>`;
  }
  function reviewMarkup(){
    const r=receipt,canReturn=r.state==='submitted',canCheck=profile.canApply&&['submitted','checking'].includes(r.state);
    $('hrDetail').innerHTML=`<div class="hr-detail-top">
      <div><h2 tabindex="-1" id="hrReceiptTitle">${esc(r.teacher)} · ${dateLabel(r.date,true)}</h2>
      <p>${r.number}차 제출 · ${stamp(r.submittedAt)} · ${r.rows.length}건 · 강의시간 ${timeLabel(r.stats.teachingMinutes)}</p></div>
      ${status(r.state)}</div>
      ${r.feedback?`<p class="hr-alert">수정 요청 · ${esc(r.feedback)}</p>`:''}
      ${r.state==='checking'?'<p class="hr-alert">저장 결과를 확인 중입니다. 인트라넷과 다시 대조해 주세요.</p>':''}
      ${plan?`<p class="hr-compare ${plan.held?'hr-alert':'hr-success'}">신규 ${plan.ready}건 · 기존 유지 ${plan.same}건 · 확인 필요 ${plan.held}건</p>`:''}
      ${readonlyRows(r.rows,plan)}`;
    footer.hidden=false;
    footer.innerHTML=`<div class="hr-saved"><b>${esc(r.teacher)} · ${dateLabel(r.date)} · ${r.rows.length}건</b>
      <p id="hrStatus" role="status">${r.state==='applied'?'인트라넷 반영이 완료됐습니다.':r.state==='returned'?'강사에게 수정 요청을 남겼습니다.':
        !canCheck?'시수 반영은 권한이 있는 근무자가 진행합니다.':plan?.held?'확인할 항목이 있습니다. 기존 기록은 변경되지 않습니다.':
          plan?'대조한 항목을 확인하고 반영해 주세요.':'대조할 때는 시수를 저장하지 않습니다.'}</p></div>
      <div class="hr-tools">${canReturn?action('return','수정 요청'):''}
        ${canCheck?action('compare',plan?'다시 대조':'인트라넷 대조',plan?'':'class="primary"'):''}
        ${canCheck&&plan?action('apply',plan.ready?`인트라넷 반영 ${plan.ready}건`:'동일 기록 확인',`class="primary" ${plan.held?'disabled':''}`):''}
      </div>`;
  }
  async function openReceipt(key,move=false){
    const request=++reviewRequest,seq=generation;
    picked=key;receipt=null;plan=null;footer.hidden=true;
    listReceipts();
    const pane=$('hrDetail');
    pane.innerHTML='<p class="hr-empty" role="status">제출 내용을 읽고 있습니다.</p>';
    try{
      const r=await rpc({action:'hoursReview',key});
      if(request!==reviewRequest||seq!==generation)return;
      receipt=r;
      const index=inbox.findIndex(d=>d.key===key);
      if(index>=0)inbox[index]=r;
      listReceipts();reviewMarkup();
      const chosen=$('hrReceipts').querySelector('[aria-pressed=true]');
      if(chosen){
        const wrap=$('hrReceipts'),pos=chosen.getBoundingClientRect(),box=wrap.getBoundingClientRect();
        if(pos.left<box.left||pos.right>box.right)wrap.scrollLeft+=pos.left-box.left;
        if(pos.top<box.top||pos.bottom>box.bottom)wrap.scrollTop+=pos.top-box.top;
      }
      if(move)focusNode($('hrReceiptTitle'));
    }catch(e){
      if(request!==reviewRequest||seq!==generation)return;
      pane.innerHTML=`<div class="hr-empty hr-error"><p>${esc(errorText(e))}</p>${action('review','다시 조회',`data-key="${key}"`)}</div>`;
    }
  }
  function auditMarkup(){
    if(!profile.canApply)return '';
    return `<details class="hr-audit" id="hrAudit">
      <summary>${icon('calendar')} 배정표 대조 <span>조회 전용</span><span class="hr-return-inbox">제출 내역으로</span>${icon('chevron')}</summary>
      <div class="hr-audit-tools"><label>수업일 <input type="date" id="hrAuditDate" min="2000-01-01" max="${today}" value="${date}"></label>
        ${action('audit','대조하기')}<p>저장된 배정표를 등록관리와 인트라넷 시수에 대조합니다. 제출하거나 반영하지 않습니다.</p></div>
      <div class="hr-audit-result" id="hrAuditResult" role="status"></div>
    </details>`;
  }
  async function checkAssignments(control){
    if(view!=='desk'||!profile.canApply||control.disabled)return;
    const field=$('hrAuditDate'),pane=$('hrAuditResult'),seq=generation;
    if(!field.value||!field.validity.valid){field.reportValidity();return;}
    const selected=field.value;
    control.disabled=field.disabled=true;
    pane.textContent='배정표와 등록 학생, 기존 시수를 확인하고 있습니다.';
    try{
      const r=await rpc({action:'hoursAudit',date:selected});
      if(generation!==seq||!pane.isConnected)return;
      if(r.date!==selected)throw Error('SNAPSHOT_CHANGED');
      const n=r.totals;
      pane.innerHTML=`<div class="hr-audit-head"><strong>${esc(r.sheet)} · ${r.rawCount}건</strong>
        <span>${stamp(r.capturedAt)} 저장본</span></div>
        <p>강사 담당 ${n.instructor}건 · 관리자 담당 ${n.staff}건 · 등록 일치 ${n.registered}건</p>
        ${r.rawCount===n.rows?'':`<p class="hr-alert">배정표 ${r.rawCount}건과 계정별 조회 ${n.rows}건이 다릅니다. 강사명 중복과 미배정 수업을 확인하세요.</p>`}
        <p>기존 일치 ${n.same}건 · 신규 ${n.new}건 · 확인 필요 ${n.hold}건</p>
        <div class="hr-audit-list">
         ${r.issues.map(o=>`<div class="hr-audit-issue"><b>${visual.person(o.name,o.schoolGrade)}</b>
           <span>${esc(o.teacher)} · ${esc(o.subject)} ${visual.type(o.type)} ${esc(o.start)}–${esc(o.end)}</span>
           <span>${esc(o.reason)}</span></div>`).join('')}
        </div>
        <details><summary>담당자별 대조 내역 ${r.teachers.length}명</summary>
          <table><thead><tr>${['담당자','배정','등록 일치','기존 일치','신규','확인 필요'].map(x=>`<th scope="col">${x}</th>`).join('')}</tr></thead>
          <tbody>${r.teachers.map(t=>`<tr><th scope="row">${esc(t.teacher)}${t.staff?' (관리자)':''}</th><td>${t.rows}</td><td>${t.registered}</td><td>${t.same}</td><td>${t.new}</td><td>${t.hold}</td></tr>`).join('')}</tbody>
          </table>
        </details><p class="hr-footnote">배정표에 적힌 출결 기준입니다. 최종 검토는 강사가 제출한 내역에서 진행하세요.</p>`;
    }catch(e){
      if(seq===generation)pane.textContent=e.message==='NOT_FOUND'?'이 날짜에 저장된 배정표가 없습니다.':errorText(e);
    }finally{control.disabled=field.disabled=false;}
  }
  async function deskView(sequence){
    if(deskTarget&&deskTarget.date<=today){
      month=deskTarget.date.slice(0,7);
      pendingOnly=false;
      query=[deskTarget.teacher,deskTarget.date].filter(Boolean).join(' ');
      deskTarget=null;
    }
    heading.innerHTML=headingMarkup('데스크 시수 검토','강사가 제출한 출결을 확인한 뒤 인트라넷과 대조하세요.',
      `<label class="hr-scope"><input type="checkbox" id="hrPending" ${pendingOnly?'checked':''}>검토할 시수만</label>`+
      (pendingOnly?'':monthControl())+action('reload',icon('refresh')+' 새로고침'));
    const response=await rpc({action:'hoursInbox',month,pending:pendingOnly});
    if(sequence!==generation)return;
    inbox=response.items;
    body.innerHTML=`${auditMarkup()}<div class="hr-desk">
      <aside><div class="hr-section-label"><h2>제출 내역 <span id="hrReceiptCount"></span></h2>
        <nav id="hrReceiptNav" aria-label="제출본 이동" hidden>
          ${action('previousReceipt',icon('chevron'),'id="hrPrevReceipt" aria-label="이전 제출본"')}
          ${action('nextReceipt',icon('chevron'),'id="hrNextReceipt" aria-label="다음 제출본"')}
        </nav></div>
        <input type="search" id="hrSearch" value="${esc(query)}" placeholder="강사명 또는 수업일 검색" aria-label="강사명 또는 수업일 검색">
        <div id="hrReceipts"></div>
      </aside><section id="hrDetail" aria-label="제출 상세"></section></div>`;
    filterInbox();
  }
  function filterInbox(){
    const filtered=filteredReceipts();
    const key=filtered.find(d=>d.key===picked)?.key||filtered[0]?.key;
    if(key){if(key!==receipt?.key)openReceipt(key);else listReceipts();return;}
    ++reviewRequest;picked=null;receipt=null;plan=null;footer.hidden=true;listReceipts();
    $('hrDetail').innerHTML='<div class="hr-empty"><h2>제출 내역을 선택해 주세요</h2><p>검토를 마친 시수는 ‘검토할 시수만’을 끄고 월별로 조회할 수 있습니다.</p></div>';
  }
  async function reviewAction(task){
    if(!receipt||busy||$('hrAudit')?.open)return;
    const {key,revision,date:day,teacher}=receipt;
    const common={key,revision};
    let data={...common,action:'hoursPreview'};
    if(task==='apply'){
      if(!plan||plan.held||!profile.canApply)return;
      const yes=await dialog({title:plan.ready?'인트라넷에 시수를 반영할까요?':'기존 시수와 동일한가요?',
        copy:`${teacher} · ${dateLabel(day,true)}\n신규 ${plan.ready}건, 기존 유지 ${plan.same}건입니다. 기존 시수를 수정하거나 포털로 전송하지 않습니다.`,
        yes:plan.ready?'반영하기':'확인 완료'});
      if(!yes)return;
      data={...common,action:'hoursApply',proof:plan.proof,expires:plan.expires,operationId:crypto.randomUUID()};
    }
    if(task==='return'){
      const reason=await dialog({title:'수정을 요청할까요?',copy:`${teacher} · ${dateLabel(day,true)} 제출본을 돌려보냅니다.`,yes:'수정 요청',reason:true});
      if(!reason)return;
      data={...common,action:'hoursReturn',operationId:crypto.randomUUID(),reason};
    }
    lock(true);
    message(task==='compare'?'인트라넷과 대조 중…':task==='return'?'수정 요청을 저장하는 중…':'최신 기록을 다시 대조하고 있습니다.');
    try{
      const result=await rpc(data);
      if(task==='compare'){plan=result;reviewMarkup();focusNode($('hrReceiptTitle'));return;}
      Object.assign(receipt,result);plan=null;
      if(pendingOnly)inbox=inbox.filter(d=>d.key!==key);
      listReceipts();reviewMarkup();focusNode($('hrReceiptTitle'));
    }catch(e){
      plan=null;
      if(task!=='compare'||['LOCKED','CONFLICT'].includes(e.message)){
        await openReceipt(key);if(!receipt)return;
      }else reviewMarkup();
      message(errorText(e),true);
    }finally{lock(false);}
  }

  function hide(){
    generation++;reviewRequest++;clearTimeout(timer);
    rows.forEach(r=>clearTimeout(r.delay));
    rows=[];detail=null;receipt=null;plan=null;view='';
    for(const id of ['hoursHomeNav','hoursDayNav','hoursBoardNav','hoursDeskNav'])$(id).setAttribute('aria-current','false');
    body.replaceChildren();footer.replaceChildren();
  }
  async function show(next,selected){
    if(busy)return;
    if(inspected?!['overview','day','schedule','attendance'].includes(next):next==='board'?!profile.canInspect:next==='desk'?!profile.canReview:!profile.canSubmit)return;
    hide();view=next;
    $('hrInspect').hidden=!profile.canInspect||view==='board';
    if(view==='desk'&&profile.canInspect&&!teachers){
      const preload=!!previewTeacher,sequence=generation;
      if(preload){heading.replaceChildren();showProgress();await loadTeachers();if(sequence!==generation)return;}
      else loadTeachers();
    }
    visual.visit(inspected?'inspect'+view[0].toUpperCase()+view.slice(1):view);
    if(selected&&(next==='day'||inspected))date=selected;
    if(next!=='schedule'&&date>today)date=today;
    const sequence=generation;
    lock(false);resetMatch();
    const current={overview:'hoursHomeNav',day:'hoursDayNav',board:'hoursBoardNav',desk:'hoursDeskNav',schedule:'scheduleNav',attendance:'attendanceNav'}[view];
    ['hoursHomeNav','hoursDayNav','hoursBoardNav','hoursDeskNav','scheduleNav','attendanceNav'].forEach(id=>$(id).setAttribute('aria-current',id===current?'page':'false'));
    shell.dataset.view=view;scroller.scrollTop=0;window.scrollTo(0,0);
    showProgress();
    try{await (inspected&&view!=='overview'?inspectDate:({overview,day:dayView,board:boardView,desk:deskView})[view])(sequence);}
    catch(e){if(sequence===generation)failView(e);}
  }
  const hasChanges=()=>!!(changed||pendingWrite||saving||pendingSubmit);
  async function leave(next){
    if($('hoursDialog').open){if(!$('hoursDialog').classList.contains('hr-request')||!$('hrRequestSend')||!$('hrRequestCancel')?.disabled)$('hoursDialog').close('cancel');return;}
    if(busy)return;
    if(view==='day'&&hasChanges()){
      if(pendingSubmit){
        if(!await dialog({title:'제출 결과를 아직 확인하지 못했습니다',copy:'입력한 초안은 저장했습니다. 다시 열면 실제 제출 상태를 확인할 수 있습니다.',yes:'이동하기'}))return;
        pendingSubmit=null;
      }
      lock(true);
      try{await flush();}
      catch(e){
        lock(false);
        const answer=await dialog({title:'임시저장에 실패했습니다',copy:errorText(e),yes:'저장 재시도',choice:true});
        if(answer==='discard'){clearTimeout(timer);pendingWrite=null;changed=false;saveIssue=null;}
        else if(answer)return leave(next);
        else return;
      }
      lock(false);
    }
    return next();
  }
  let matchTimer,matchSerial=0,waitingMatch=false,queuedAdd=false,lastMatchedGrade='',matchChoice=false;
  function resetMatch(loadedGrade=''){
    clearTimeout(matchTimer);matchSerial++;waitingMatch=false;queuedAdd=false;matchChoice=false;lastMatchedGrade=loadedGrade;
    $('scheduleMatch').hidden=true;$('scheduleMatch').replaceChildren();
  }
  function pendingMatch(){
    if(waitingMatch){queuedAdd=true;$('feedback').textContent='등록된 학생을 확인한 뒤 추가합니다.';return true;}
    if(matchChoice){
      $('feedback').textContent='동명이인의 학교·학년을 선택해 주세요.';
      focusNode($('scheduleMatch').querySelector('button:not([disabled])'));
      return true;
    }
    return false;
  }
  if(profile.canSubmit){
    const name=$('student'),school=$('schoolGrade'),match=$('scheduleMatch');
    function choose(s){
      school.value=s.schoolGrade;lastMatchedGrade=school.value;
      school.dispatchEvent(new Event('input',{bubbles:true}));
      match.textContent='등록관리 · '+school.value;matchChoice=false;
    }
    name.addEventListener('input',event=>{
      if(lastMatchedGrade&&school.value===lastMatchedGrade)school.value='';
      resetMatch();visual.updateForm();
      if(event.isComposing||!validName(name.value))return;
      const serial=matchSerial,query=name.value.trim(),original=school.value;
      match.hidden=false;match.textContent='등록관리 조회 중…';waitingMatch=true;
      matchTimer=setTimeout(async()=>{
        try{
          const result=await rpc({action:'hoursMatch',name:query});
          if(serial!==matchSerial||query!==name.value.trim())return;
          if(!result.options.length)match.textContent='등록 정보가 없습니다. 학교·학년을 직접 입력하세요.';
          else if(result.options.length===1&&result.options[0].token&&school.value===original&&!original)choose(result.options[0]);
          else{
            match.textContent='등록된 학교·학년 선택 ';
            matchChoice=result.options.length>1;
            for(const opt of result.options){
              const button=document.createElement('button');
              button.type='button';button.textContent=opt.schoolGrade+(opt.token?'':' · 구분 필요');
              button.disabled=!opt.token;button.onclick=()=>choose(opt);match.appendChild(button);
            }
          }
        }catch{if(serial===matchSerial)match.textContent='조회를 마치지 못했습니다. 학교·학년을 직접 확인해 주세요.';}
        finally{
          if(serial===matchSerial){
            waitingMatch=false;
            if(queuedAdd){queuedAdd=false;$('entry').requestSubmit();}
          }
        }
      },280);
    });
    name.addEventListener('compositionend',()=>name.dispatchEvent(new Event('input',{bubbles:true})));
  }

  shell.addEventListener('input',event=>{
    if(busy)return;
    const el=event.target;
    if(el.id==='hrSearch'){query=el.value;filterInbox();return;}
    if(el.dataset.field)updateRow(el,false);
  });
  shell.addEventListener('change',event=>{
    if(busy)return;
    const el=event.target;
    if(el.dataset.field){updateRow(el,true);return;}
    if(el.id==='hrFilter'){activeFilter=el.value;homeDays();return;}
    if(el.id==='hrAuditDate'){$('hrAuditResult').replaceChildren();return;}
    if(el.id==='hrPending'){pendingOnly=el.checked;picked=null;show('desk');return;}
    if(el.hasAttribute('data-month')){
      if(el.value&&el.validity.valid){month=el.value;show(view);}else el.value=month;
    }
    if(el.hasAttribute('data-date-picker')){
      const selected=el.value;el.value=date;
      if(selected&&selected!==date&&selected<=el.max&&selected>='2000-01-01')leave(()=>show(inspected?view:'day',selected));
      else if(selected>today)message('오늘까지의 시수만 입력할 수 있습니다.',true);
    }
  });
  shell.addEventListener('click',async event=>{
    const control=event.target.closest('button[data-act]');
    if(!control||busy||control.disabled)return;
    const task=control.dataset.act;
    if(task==='prev'||task==='next'){month=shiftMonth(month,task==='prev'?-1:1);return show(view);}
    if(task==='day')return show('day',control.dataset.date||control.dataset.empty);
    if(task==='findDay'){
      const card=$('hrDates').querySelector('[data-date="'+control.dataset.jump+'"]');
      card?.focus({preventScroll:true});card?.scrollIntoView({block:'center'});return;
    }
    if(task==='newDay')return show('day',month===today.slice(0,7)?today:month+'-01');
    if(task==='home')return leave(()=>{month=date.slice(0,7);return show('overview');});
    if(task==='schedule')return inspected?show('schedule',today):onSchedule(today);
    if(task==='today')return leave(()=>show(inspected?view:'day',today));
    if(task==='moreDue'){expandedPast=!expandedPast;taskList();return;}
    if(task==='retryDue'){otherDue=[];return pastDue(generation);}
    if(task==='clearFilter'){activeFilter='all';$('hrFilter').value='all';homeDays();return;}
    if(task==='reload')return leave(()=>show(view,date));
    if(inspected)return;
    if(view==='board')return boardAction(task,control);
    if(task==='audit')return checkAssignments(control);
    if(task==='review')return openReceipt(control.dataset.key,true);
    if(task==='previousReceipt'||task==='nextReceipt'){
      const list=filteredReceipts();
      const index=list.findIndex(d=>d.key===picked);
      const item=list[index+(task==='nextReceipt'?1:-1)];
      if(item)await openReceipt(item.key,true);
      return;
    }
    if(['apply','return','compare'].includes(task))return reviewAction(task);
    if(task==='server')return discardAndReload();
    if(task==='submit')return submit();
    if(task==='save'){
      if(!hasChanges()){message('변경된 내용이 없습니다.');return;}
      try{await flush();}catch{/* The status line provides retry and reload. */}
      return;
    }
    if(pendingSubmit||view!=='day'||!detail||!selectable(detail.state))return;
    if(task==='import')return importSnapshot();
    if(task==='add')return addRow();
    if(task==='mark')return markPresent();
    const i=Number(control.closest('[data-row]')?.dataset.row),row=rows[i];
    if(!row)return;
    if(task==='lookup')return lookup(row);
    if(task==='pickStudent'){
      const choice=row.options?.[Number(control.dataset.choice)];
      if(!choice?.token)return;
      Object.assign(row,choice);updateMatching(row);markChanged();return;
    }
    if(task==='expand'||task==='collapse'){
      if(task==='collapse'&&flagInvalid(i,true))return;
      row.expanded=task==='expand';renderRows();
      const section=body.querySelector(`[data-row="${i}"]`);
      focusNode(section.querySelector(row.expanded?'[data-field="name"]':'[data-field="kind"]'));
    }
    if(task==='remove'){
      if((row.name||row.note||row.kind)&&!await dialog({title:'이 수업을 입력 목록에서 뺄까요?',
        copy:`${row.name} · ${row.start}–${row.end}\n원본 시간표와 출결 메모는 유지됩니다.`,yes:'목록에서 빼기'}))return;
      clearTimeout(row.delay);rows.splice(i,1);renderRows();markChanged();
    }
  });
  return {show,leave,hide,inspecting,busy:()=>busy,lastDate:()=>date,focusedDate:()=>view==='day'?date:null,
    hasChanges,resetMatch,pendingMatch};

}
