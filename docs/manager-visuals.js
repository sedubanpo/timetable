'use strict';
// One presentation layer across the schedule, attendance, hours and desk views.
globalThis.managerVisuals=(()=>{
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const $=id=>document.getElementById(id);
  const icons=new Map(),broken=new Set(),seen=new Set(),hiddenHere=new Map();
  const schoolKey=s=>String(s||'').trim().replace(/^school:/i,'').replace(/\s+/g,'').toLowerCase()
    .replace(/(?:g?\d{1,4}(?:학년)?)$/,'').replace(/초등학교$/,'초').replace(/중학교$/,'중').replace(/고등학교$/,'고');
  const typePath={
    individual:'M5 3.5h13a1 1 0 0 1 1 1v16H6.5A2.5 2.5 0 0 1 4 18V5a1.5 1.5 0 0 1 1-1.5ZM4 18a2.5 2.5 0 0 1 2.5-2.5H19M9 4v7l2-1.5L13 11V4',
    single:'M15.5 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM5 20v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1',
    pair:'M12 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM2 20v-1a5.5 5.5 0 0 1 5.5-5.5h2A5.5 5.5 0 0 1 15 19v1M16 4.5a3.5 3.5 0 0 1 0 6.5m2 3a5.5 5.5 0 0 1 4 5v1',
    group:'M15 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM6.5 20v-1.5a5.5 5.5 0 0 1 11 0V20M5 6a3 3 0 0 0 0 6m14-6a3 3 0 0 1 0 6M1 19v-1a4 4 0 0 1 3-4m16 0a4 4 0 0 1 3 4v1',
    special:'m12 2 2.9 6.3 6.9.8-5.1 4.8 1.4 6.8-6.1-3.4-6.1 3.4 1.4-6.8-5.1-4.8 6.9-.8Z',
    remote:'M3 5h12v14H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm12 5 7-4v12l-7-4',
    extra:'M12 4a8 8 0 1 1-7.3 4.7M2 4v5h5M12 7v5l3 2',
    clinic:'M2 8.5 12 4l10 4.5-10 4.7L2 8.5ZM6 11v5q6 5 12 0v-5m4-2v7'
  };
  const glyph=(path,cls='')=>`<svg class="icon ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  const typeKey=t=>/줌|zoom|비대면|온라인/i.test(t)?'remote':t==='1:1'?'single':t==='2:1'?'pair':
    /:1|그룹/.test(t)?'group':t==='특강'?'special':/보강|보충/.test(t)?'extra':/클리닉|컨설팅|직보/.test(t)?'clinic':'individual';
  function type(t,iconOnly=false){
    if(!t)return '';
    const key=typeKey(t);
    return `<span class="mgr-type mt-${key}${iconOnly?' mgr-glyph':''}">${glyph(typePath[key])}${iconOnly?'':esc(t==='개별'?'개별정규':t)}</span>`;
  }
  function logo(grade){
    const key=schoolKey(grade);
    const url=icons.get(key);
    const monogram=key?esc(Array.from(key)[0].toUpperCase()):'';
    const fallback=key?`<i aria-hidden="true" data-letter="${monogram}"></i>`:glyph('M3 10 12 4l9 6m-16 0v10h14V10M10 20v-6h4v6');
    return `<span class="mgr-school" aria-hidden="true" title="${esc(grade||'학교 미입력')}">${fallback}${
      url&&!broken.has(url)?`<img alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" src="${esc(url)}">`:''}</span>`;
  }
  function person(name,grade){
    return `<span class="mgr-student">${logo(grade)}<span class="mgr-name">${esc(name)}</span></span>`;
  }
  function setSchool(element,grade){
    if(!element)return;
    const key=schoolKey(grade);
    if(key===element.dataset.schoolKey)return;
    element.dataset.schoolKey=key;
    element.innerHTML=logo(grade);
  }
  function setType(element,value){
    if(element)element.innerHTML=type(value,true);
  }
  function updateForm(){
    setSchool($('mgrEntrySchool'),$('schoolGrade').value);
    setType($('mgrEntryType'),$('type').value);
  }
  const guides={
    inspectOverview:['강사 미리보기','강사를 바꾸면 선택한 강사의 현황과 달력이 열립니다. 날짜를 눌러 배정과 시수를 확인하세요. 검토하려면 데스크로 돌아가세요.'],
    inspectDay:['출결·시수 미리보기','강사가 기록한 시수와 스냅샷 배정을 구분해 보여 줍니다. 임시저장한 비고는 공개되지 않습니다.'],
    inspectSchedule:['수업 시간표 미리보기','강사가 제출한 최신 시간표와 라이브 시간표 배정을 수업일별로 확인하세요. 작성 중인 시간표는 표시하지 않습니다.'],
    inspectAttendance:['출결 메모 미리보기','선택한 날짜에 강사가 저장한 출결과 비고입니다. 시수 제출 여부는 출결·시수에서 확인하세요.'],
    overview:['내 현황','원형 그래프에 마우스를 올리거나 항목을 눌러 건수와 시간을 확인하세요. 달력에서 학생 이름을 확인하고 날짜를 누르면 해당일의 시수가 열립니다.'],
    day:['출결·시수','수업일을 고르고 스냅샷에서 내 수업을 불러오세요. 출결과 비고를 입력하고, 보강·보충은 원수업일을 지정한 뒤 데스크에 제출하세요.'],
    teacher:['수업 시간표','알고 있는 일정의 날짜를 선택하세요. 학생명과 수업 시간을 입력해 추가하고, 시간대별 과목을 확인해 제출하세요. 시수는 출결·시수에서 따로 제출합니다.'],
    attendance:['출결 메모','명단에서 학생을 선택해 출결과 비고를 저장하세요. 출결·시수에서 같은 날짜의 스냅샷을 불러오면 일치하는 수업에 메모가 채워집니다.'],
    board:['제출 현황','날짜를 고르면 강사별 마지막 요청 시각과 읽음 여부가 표시됩니다. 이름을 눌러 배정을 보고, ‘요청’으로 한 명에게 또는 ‘시수 제출 요청’으로 여러 명에게 알립니다.'],
    desk:['시수 검토','강사와 수업일을 선택해 제출본을 검토하세요. 수정이 필요하면 사유를 보내고, 인트라넷 대조를 마친 뒤 반영하세요. 배정표 대조는 조회만 합니다.'],
    admin:['시간표 수신함','강사와 날짜를 선택해 제출한 시간표를 원본과 비교하세요. 검토 상태를 변경해도 라이브 시간표나 시수는 자동으로 변경되지 않습니다.']
  };
  let scope='',page='';
  function preference(value){
    const k='sedu.manager.guide.v1.'+scope+'.'+page;
    if(value!==undefined)hiddenHere.set(k,value);
    try{
      const store=window.localStorage;
      if(value!==undefined){
        if(value)store.setItem(k,'1');else store.removeItem(k);
      }
      if(!hiddenHere.has(k))hiddenHere.set(k,store.getItem(k)==='1');
    }catch{/* Storage blocked: use this visit's preferences only. */}
    return !!hiddenHere.get(k);
  }
  function toggle(show,manual=false){
    const box=$('managerGuide'),opener=$('managerHelp');
    box.hidden=!show;
    opener.setAttribute('aria-expanded',String(show));
    if(show){
      $('mgrGuideTitle').textContent=guides[page][0]+' 사용법';
      $('mgrGuideText').textContent=guides[page][1];
      $('mgrHide').checked=preference();
      if(manual)$('mgrDone').focus({preventScroll:true});
    }else if(manual)opener.focus({preventScroll:true});
  }
  function visit(next){
    if(!scope||!guides[next]||next===page)return;
    page=next;
    toggle(!seen.has(page)&&!preference());
    seen.add(page);
  }
  function start(profile){
    if(scope)return;
    scope=profile.guideKey;
    for(const entry of profile.schoolLogos||[]){
      for(const alias of entry.names){
        const key=schoolKey(alias);
        if(key)icons.set(key,entry.url);
      }
    }
    document.addEventListener('error',e=>{
      const image=e.target;
      if(!image.matches?.('.mgr-school img'))return;
      broken.add(image.src);image.remove();
    },true);
    $('managerHelp').hidden=false;
    $('managerHelp').onclick=()=>toggle($('managerGuide').hidden,true);
    $('mgrDone').onclick=()=>toggle(false,true);
    $('mgrHide').onchange=()=>preference($('mgrHide').checked);
    $('entry').addEventListener('input',updateForm);
    $('entry').addEventListener('change',updateForm);
    updateForm();
  }
  return {start,visit,logo,person,type,setSchool,setType,updateForm};
})();
