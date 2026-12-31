(function(root){
'use strict';
const el=(tag,s,cls)=>{const n=document.createElement(tag);if(s!==undefined)n.textContent=s;if(cls)n.className=cls;return n;};
const button=(s,fn)=>{const b=el('button',s);b.type='button';b.onclick=fn;return b;};
const body=(title,text,channel)=>{const d=el('details');d.append(el('summary',title),channel&&root.TimetableAlimtalkUI?root.TimetableAlimtalkUI.messagePreview(text,channel):el('pre',text));return d;};
const audienceName=a=>a==='student'?'학생 본인':'학부모';
function sourceProblemText(problem){
 if(!problem?.locations?.length)return '';
 const lines=problem.locations.map(({hour,room,position,kind,first})=>{
  const location=hour+':00 · '+room+' · '+position+'번째 항목'+(first?' (‘'+first+'’로 시작)':'');
  return location+' — '+(kind==='header'?'수업 제목의 과목과 수업 유형을 확인하고, 강사명 뒤에 T를 붙여 주세요.':'수업 제목과 학생 줄을 구분해 주세요. 학생 줄에는 이름, 학교·학년, 수업 상태를 입력해 주세요.');
 });
 if(problem.count>lines.length)lines.push('외 '+(problem.count-lines.length)+'건');
 return [problem.sheet+' 원본 시간표에서 '+problem.count+'개 항목을 확인해 주세요.',...lines,'원본 시트를 수정한 뒤 다시 확인을 누르세요.'].join('\n');
}
const sourceIssue=e=>['LIVE_CHANGED','SOURCE_SHEET_UNCONFIRMED','SOURCE_INCOMPLETE','REVIEW_UNAVAILABLE','SOURCE_TIMEOUT','SOURCE_UNAVAILABLE','SOURCE_NOT_FRESH'].includes(e?.code);
const savedIssue=e=>['SNAPSHOT_OUTDATED','SNAPSHOT_REQUIRED'].includes(e?.code);
// Refresh the preview only. A change must never resume a previous dispatch.
function sourceRecovery(e,date,retry,labelText='미리보기 다시 확인'){
 const block=el('section',undefined,'notice-source-review');
 block.setAttribute('role','alert');
 const label=/^\d{4}-\d{2}-\d{2}$/.test(date)?Number(date.slice(5,7))+'월 '+Number(date.slice(8))+'일 ':'';
 block.append(el('strong',label+(e.code==='LIVE_CHANGED'?'시간표가 변경되었습니다':'원본 시간표 확인')),el('p',errorText(e)));
 const actions=el('div');
 if(retry)actions.append(button(labelText,retry));
 if(root.TimetableQuality?.canInspect?.(date)){
  actions.append(button('원본 검수 열기',()=>root.TimetableQuality.inspect(date)));
  const source=root.TimetableQuality.sourceLink?.(date);
  if(source)actions.append(source);
 }
 block.append(actions);
 return block;
}
const errorText=e=>e?.code==='SOURCE_INCOMPLETE'&&sourceProblemText(e.sourceProblem)||({LIVE_CHANGED:'미리본 뒤 원본 시간표가 바뀌었습니다. 최신 본문을 다시 확인해 주세요.',SNAPSHOT_REQUIRED:'저장본을 불러오지 못했습니다. 최신 명단을 다시 확인해 주세요.',SNAPSHOT_OUTDATED:'시간표가 변경되었습니다. 최신 명단과 본문을 다시 확인해 주세요.',BATCH_CHANGED:'시간표, 번호 또는 발송 기록이 바뀌었습니다. 명단과 본문을 다시 확인하세요.',
 PREVIEW_EXPIRED:'검토 시간이 지났거나 대상이 바뀌었습니다. 다시 검토하세요.',FORBIDDEN:'반포관 실무자 권한을 확인할 수 없습니다. 허브 로그인과 시간표·데스크 접근 권한을 확인해 주세요.',
 RESULT_UNCERTAIN:'서버에서 이번 묶음의 결과를 확정하지 못했습니다.',TIMEOUT:'서버 응답이 늦어 이번 묶음의 결과를 확인하지 못했습니다.',NETWORK_UNAVAILABLE:'네트워크 연결이 끊겼습니다.',SOURCE_TIMEOUT:'시간표를 읽는 데 평소보다 오래 걸립니다. 잠시 후 다시 확인해 주세요.',SOURCE_UNAVAILABLE:'시간표 서버에 연결할 수 없습니다. 잠시 후 다시 확인해 주세요.',SOURCE_SHEET_UNCONFIRMED:'이 수업일의 발송용 시간표를 특정할 수 없습니다. 원본 시트 목록에서 날짜와 시트 이름을 확인해 주세요.',SOURCE_INCOMPLETE:'원본 시간표에 해석할 수 없는 수업이 있습니다.',RATE_LIMIT:'잠시 후 이력을 확인하고 다시 검토하세요.',
 RECEIPT_FOUND:'기존 접수 기록이 확인되거나 상태가 바뀌었습니다. 발송 이력을 갱신해 주세요.',RECEIPT_REVIEW_REQUIRED:'접수 미확정 기록만 미접수 확인 처리할 수 있습니다.',RECEIPT_REVIEW_TOO_EARLY:'최초 요청 후 10분 동안은 접수 기록을 다시 확인해 주세요.',
 SOURCE_NOT_FRESH:'최신 원본을 다시 읽어 주세요.',REVIEW_UNAVAILABLE:'최신 원본을 불러오지 못했습니다. 잠시 후 미리보기를 다시 확인해 주세요.',BUSY:'원본 시트에서 다른 작업이 진행 중입니다. 잠시 후 다시 확인해 주세요.',
 UNAUTHORIZED:'로그인이 만료되었습니다. 허브에서 다시 로그인해 주세요.',SESSION_CHANGED:'날짜 또는 로그인 정보가 바뀌었습니다. 명단을 다시 확인해 주세요.',
 TEMPLATE_MISMATCH:'승인된 알림톡 양식을 확인할 수 없습니다.'}[e?.code]||'서버에서 확인하지 못했습니다. '+(e?.code||''));
function readLessons(text){
 const match=/\[수업 안내[^\]\n]*\]\n([\s\S]*?)\n\n수업 일정에 관한/.exec((text||'').replace(/\r/g,''));
 if(!match)return null;
 const list=match[1].trim();
 if(!list)return [];
 const lessons=[];
 for(const block of list.split(/\n\s*\n/)){
  const [heading,teacher,room,...extra]=block.trim().split('\n');
  const parts=/^(?:[①-⑳]|\d+\.)\s+(\S+)(.*?)\s+(\d\d:\d\d\s*[–~-]\s*\d\d:\d\d(?:\(자정\))?|10:00 또는 11:00 시작 · \d\d:\d\d 종료)$/.exec(heading);
  if(!parts||!teacher||!room||extra.length>1||extra.length&&!/^\d{2}:\d{2} 도착 가능$/.test(extra[0]))return null;
  const [instructor,...format]=teacher.split(' · ');
  lessons.push({subject:parts[1],status:parts[2].trim(),time:parts[3].replace(/(\d)\s*[~-]\s*(?=\d)/,'$1–'),
   teacher:instructor,room,...(extra.length?{arrival:extra[0]}:{}),type:format.join(' · ').replace(/\s+\d+(?:시간|분).*$/,'')});
 }
 return lessons;
}
const lessonFields={subject:'과목',status:'수업 구분',time:'시간',teacher:'강사',room:'장소',type:'수업 방식',arrival:'도착 메모'};
function lessonChanges(previous,current){
 const old=readLessons(previous),next=readLessons(current);
 if(!old||!next)return null;
 const changes=[];
 // Remove unchanged occurrences first. Only pair revisions with an unambiguous counterpart.
 for(let i=old.length-1;i>=0;i--){
  const j=next.findIndex(l=>Object.keys(lessonFields).every(k=>old[i][k]===l[k]));
  if(j>=0){old.splice(i,1);next.splice(j,1);}
 }
 for(const keys of [['subject','time'],['subject','teacher','room','status'],['subject'],['time']]){
  for(const before of [...old]){
   const same=l=>keys.every(k=>l[k]===before[k]);
   const candidates=next.filter(same);
   if(candidates.length!==1||old.filter(same).length!==1)continue;
   const after=candidates[0];
   changes.push({before,after});old.splice(old.indexOf(before),1);next.splice(next.indexOf(after),1);
  }
 }
 return [...changes,...old.map(before=>({before})),...next.map(after=>({after}))];
}
function appendLessonChanges(group,previous,current){
 const diff=lessonChanges(previous,current);
 for(const {before,after} of diff||[]){
  const lesson=after||before, row=el('div',undefined,'change-lesson');
  const kind=before&&after?'edit':after?'add':'remove';
  const label={edit:'변경',add:'추가',remove:'제외'}[kind];
  const title=el('div',undefined,'change-title');
  title.append(el('span',label,'change-tag '+kind),el('strong',lesson.subject+' '+lesson.status));
  row.append(title);
  if(kind==='edit'){
   for(const [key,caption] of Object.entries(lessonFields)){
    if(before[key]===after[key])continue;
    const line=el('div',undefined,'change-field');
    line.append(el('span',caption),el('del',before[key]||'미표기'),el('span','→'),el('strong',after[key]||'미표기'));
    row.append(line);
   }
   if(before.time===after.time)row.append(el('small',lesson.time));
  }else row.append(el('p',[lesson.time,lesson.teacher,lesson.room,lesson.type].filter(Boolean).join(' · ')));
  group.append(row);
 }
 // Arrival may change independently of the lessons (e.g. the Saturday option).
 const arrival=text=>/^▶ 등원 시각: (.+)$/m.exec(text||'')?.[1];
 const old=arrival(previous),next=arrival(current);
 if(old&&next&&old!==next&&!diff?.some(d=>d.before?.time!==d.after?.time)){
  const row=el('div',undefined,'change-lesson'),line=el('div',undefined,'change-field');
  line.append(el('span','등원 시각'),el('del',old),el('span','→'),el('strong',next));
  row.append(line);group.append(row);
 }else if(!diff?.length)group.append(el('p','수업 목록 외 문구 또는 이전 양식의 변경입니다. 두 본문을 확인하세요.'));
}
function appendChangeHistory(group,student,who){
 // Two guardians may have received different versions for the same student.
 const histories=new Map();
 for(const r of student.comparisons||[]){
  if(!histories.has(r.previous))histories.set(r.previous,new Set());
  histories.get(r.previous).add(r.relation||who);
 }
 for(const [previous,relations] of histories){
  group.append(el('div','이전 안내 · '+[...relations].join(' · '),'change-caption'));
  if(student.current)appendLessonChanges(group,previous,student.current);
  group.append(body('이전에 받은 본문',previous||'이전 본문 기록 없음'));
 }
}
function renderChanges(host,p,who){
 const changes=p.changes||[];
 const count=el('div',undefined,'change-overview');
 count.append(el('h3','변경 대상자 알림톡'),el('span',who+' · '+p.date));
 host.replaceChildren(count);
 if(!changes.length){
  const empty=el('section',undefined,'change-empty');
  empty.append(el('strong','변경된 안내가 없습니다'),el('p',who+'에게 전달된 알림톡 중 현재 시간표와 달라진 안내가 없습니다.'));
  host.append(empty);return;
 }
 host.append(el('p','수업 안내가 달라진 학생 '+changes.length+'명','change-count'));
 for(const student of changes){
  const group=el('section',undefined,'change-student');
  group.append(el('h4',student.name));
  if(student.issue)group.append(el('span',student.issue,'change-hold'));
  appendChangeHistory(group,student,who);
  if(student.current)group.append(body('현재 안내 본문',student.current));
  host.append(group);
 }
}
function mount({host,api,context,refresh,onBack,onSnapshotOutdated,onRosterError}){
 let seq=0,sending=false,reopen=null;
 const autoUpdate=e=>context().sourceMode==='snapshot'&&(savedIssue(e)||e?.code==='LIVE_CHANGED');
 function refreshPreview(){
  if(!reopen||sending)return false;
  void reopen();return true;
 }

 // Only lock this modal. Session and date changes still invalidate outstanding requests.
 function lock(){
  const modal=host.closest('#studentImageModal');
  const controls=Array.from(modal?.querySelectorAll('.card-modal-head,.card-mode-tabs,.batch-bar,.student-list-panel,#rosterDetail,#noticeBackToRoster,.card-actions')||[]).filter(n=>!n.inert);
  for(const n of controls)n.inert=true;
  const warn=e=>{e.preventDefault();e.returnValue='';};
  root.addEventListener('beforeunload',warn);
  return ()=>{for(const n of controls)n.inert=false;root.removeEventListener('beforeunload',warn);};
 }
 const sidebar=host.id==='cardAlimtalkPanel'?document.getElementById('cardBatchPicker'):null;
 const footerSlot=host.id==='cardAlimtalkPanel'?document.getElementById('noticeSendBar'):null;
 const reset=()=>{seq++;reopen=null;sidebar?.replaceChildren();footerSlot?.replaceChildren();};
 function view(){reset();const generation=seq,key=JSON.stringify(context());host.hidden=false;host.replaceChildren();return ()=>generation===seq&&key===JSON.stringify(context());}
 const note=(s)=>el('p',s,'bulk-note');
 function loading(message){
  const box=el('div',undefined,'roster-loading');box.setAttribute('role','status');
  const spinner=el('span',undefined,'batch-orbit');spinner.setAttribute('aria-hidden','true');
  box.append(spinner,note(message));return box;
 }
 function holds(rows){
  for(const [title,items,help] of [
   ['학부모만 안내',rows.filter(r=>r.issue?.includes('본인 번호 없음')),'학생 본인 번호가 없어 이번 학생 발송에서 제외됩니다. 학부모 수신 여부는 학부모 발송 메뉴에서 확인하세요.'],
   ['정보 확인 필요',rows.filter(r=>r.issue&&!r.issue.includes('본인 번호 없음')),'수업 원본·학생·연락처에 확인할 내용이 있는 학생은 자동 제외합니다. 나머지 준비된 학생만 선택해 발송할 수 있습니다.']
  ]){
   if(!items.length)continue;
   const details=el('details',undefined,'bulk-holds');details.append(el('summary',title+' '+items.length+'명'),note(help));
   items.forEach(r=>details.append(note(r.name+' · '+r.issue)));host.append(details);
  }
 }
 function snapshotRecovery(current,reviewAgain){
  const save=button('최신 시간표 저장하고 다시 확인',async()=>{
   save.disabled=true;
   save.textContent='최신 시간표 확인 중…';
   try{
    if(await onSnapshotOutdated()&&current()){await reviewAgain();return;}
    if(current())save.textContent='저장 확인 필요 · 다시 확인';
   }catch{if(current())save.textContent='저장 확인 필요 · 다시 확인';}
   finally{save.disabled=false;}
  });
  const actions=el('div',undefined,'notice-reused');
  if(context().sourceMode==='snapshot'&&typeof root.setCardNoticeSource==='function'){
   actions.append(button('실시간 명단 보기',()=>{if(current()&&!sending)root.setCardNoticeSource('live');}));
  }
  actions.append(save);
  return actions;
 }
 function studentBack(target){
  if(target)host.prepend(button('← 학생 목록',()=>{reset();host.hidden=true;delete host.dataset.bulk;onBack?.();}));
 }
 // The card button is the user's send instruction. Server checks still run before dispatch.
 async function quickSend(mode,target){
  if(sending||!target?.studentId)return;
  const current=view(),ctx=context(),{date,audience}=ctx,who=audienceName(audience);
  sending=true;const unlock=lock();let attempted=false,results=null,renew=false;
  const title=el('h3',target.name+' · '+who),status=loading('받는 번호와 최신 시간표를 확인하고 있습니다…');
  host.append(title,note(date+' 수업 안내'),status);
  try{
   const p=await api('batchPreview',{date,audience,mode,studentIds:[target.studentId]});if(!current())return;
   if(p.readOnly)throw Object.assign(Error(),{code:'FORBIDDEN'});
   const items=(p.items||[]).filter(r=>r.studentId===target.studentId);
   if(!items.length){
    const row=(p.rows||[]).find(r=>r.studentId===target.studentId);
    status.replaceChildren(note(row?.issue||'현재 발송 가능한 번호가 없습니다. 기존 발송 결과를 확인해 주세요.'));
    return;
   }
   // A quick send confirms the body on screen. Stop if a second edit has
   // replaced it between the roster read and this fresh server preview.
   if(p.snapshotDiffers)throw Object.assign(Error(),{code:'SNAPSHOT_OUTDATED'});
   if(target.reviewed&&items.some(r=>r.text!==target.reviewed[r.channel==='LMS'?'LMS':'ATA']))throw Object.assign(Error(),{code:'LIVE_CHANGED'});
   host.append(note(items.map(r=>r.relation+' · '+r.masked+(r.channel==='LMS'?' · 문자 전용':'')).join(' / ')),...[...new Set(items.map(item=>item.text))].map(text=>body('발송 본문',text,items.find(r=>r.text===text).channel||'ATA')));
   status.querySelector('p').textContent=who+' '+items.length+'건 발송 중…';
   attempted=true;
   const response=await api('batchSend',{date,audience,mode,previewId:p.previewId,confirmed:true,tickets:items.map(r=>r.ticket)});
   if(!current())return;
   if(!Array.isArray(response?.results)||response.results.length!==items.length||!response.results.every(r=>r.studentId===target.studentId&&Object.hasOwn(root.TimetableAlimtalk.labels,r.state)))throw Object.assign(Error(),{code:'RESULT_UNCERTAIN'});
   results=response.results;
   const allDelivered=results.every(r=>r.state==='DELIVERED'),attention=results.some(r=>['FAILED','UNKNOWN'].includes(r.state));
   status.replaceChildren(el('strong',allDelivered?'수신 완료':attention?'발송 결과 확인 필요':'발송 요청 접수 완료'),note(allDelivered?'안내 수신이 확인되었습니다.':attention?'실패 또는 미확정 건은 발송 이력에서 확인하세요.':'최종 수신 결과는 확인 중입니다. 다음 학생에게 이어서 발송할 수 있습니다.'));
  }catch(e){
   if(current()&&e.beforeDispatch)attempted=false;
   if(current()&&!attempted&&autoUpdate(e))renew=true;
   else if(current()&&!attempted&&savedIssue(e)&&onSnapshotOutdated){
    status.classList.remove('roster-loading');
    status.replaceChildren(note(errorText(e)),snapshotRecovery(current,()=>review(mode,target)));
   }else if(current()&&!attempted&&sourceIssue(e)){
    status.classList.remove('roster-loading');
    status.replaceChildren(sourceRecovery(e,date,()=>review(mode,target)),note(attempted?'기존 접수 여부는 발송 이력에서 확인해 주세요.':'이번 안내는 발송되지 않았습니다.'));
   }else if(current())status.replaceChildren(note(errorText(e)),note(attempted&&!e.beforeDispatch?'접수 여부는 발송 이력에서 확인하세요. 같은 요청을 자동으로 다시 보내지 않습니다.':'발송 전 확인을 완료하지 못해 보내지 않았습니다.'));
  }finally{
   sending=false;unlock();
   if(current()&&renew)await review(mode,target,false,true);
   else if(current()){
    status.setAttribute('role','status');
    host.append(button('이 학생 발송 이력 보기',()=>history(target)));
    studentBack(target);
    // Updating one student never clears or blocks the rest of the roster.
    refresh({studentIds:[target.studentId],submitted:attempted,results,background:true});
   }
  }
 }
 async function review(mode,target=null,compareOnly=false,renewed=false){
  if(sending)return;
  const current=view(),{date,audience}=context(),who=audienceName(audience),showHistory=()=>history(target),reviewAgain=()=>review(mode,target,compareOnly);
  host.append(loading('최신 시간표와 발송 기록을 확인하고 있습니다…'));
  try{
   const response=await api('batchPreview',{date,audience,mode,compareOnly,...(target?{studentIds:[target.studentId]}:{})});if(!current())return;
   // Filter by stable student ID, never by display name; send only these server-issued tickets.
   const p=target?{...response,items:response.items.filter(r=>r.studentId===target.studentId),rows:response.rows.filter(r=>r.studentId===target.studentId),changes:(response.changes||[]).filter(r=>r.studentId===target.studentId),eligibleStudents:(response.eligibleStudents||[]).filter(r=>r.studentId===target.studentId)}:response;
   host.replaceChildren();
   if(target)host.append(el('h3',target.name+' · '+who+' 발송 확인'));
   if(p.snapshotDiffers)throw Object.assign(Error(),{code:'SNAPSHOT_OUTDATED'});
   reopen=()=>review(mode,target,compareOnly,true);
   if(renewed)host.append(note('시간표 변경을 반영했습니다. 받는 분과 새 본문을 다시 확인해 주세요.'));
   if(context().sourceMode==='snapshot'&&p.liveGridVersion)host.append(note('저장 지연으로 최신 원본을 사용합니다. 발송 직전에 다시 확인합니다.'));
   studentBack(target);
   if(compareOnly){renderChanges(host,p,who);studentBack(target);return;}
   if(target&&p.readOnly){host.append(note('조회 전용 권한입니다. 발송 권한이 있는 실무자 계정으로 확인해 주세요.'));return;}
   const changePicker=mode==='changed'&&!target&&sidebar&&!p.readOnly&&p.items.length>0;
   if(mode==='changed'&&!target&&!changePicker){
    renderChanges(host,p,who);
    if(p.readOnly||!p.items.length)return;
    host.append(el('h4','변경 안내를 받을 번호 선택'));
   }
   if(p.readOnly){
    const head=el('div',undefined,'change-overview');
    head.append(el('h3',who+' 일괄 발송 미리보기'),el('span',date+' · 조회 전용'));
    const eligible=p.eligibleStudents,held=p.rows.filter(r=>r.issue);
    const counts=el('p','전체 '+p.rows.length+'명 · 발송 가능 '+eligible.reduce((n,r)=>n+r.count,0)+'건 · 제외 '+held.length+'명','change-count');
    host.replaceChildren(head,counts);
    if(eligible.length){
     host.append(el('h4','발송 가능한 학생'));
     for(const r of eligible)host.append(body(r.name+' · '+r.count+'건 · 본문 보기',r.text));
    }
    holds(held);
    return;
   }
   const BATCH_SIZE=[8,40].includes(p.batchSize)?p.batchSize:4;
   const data=p.items,held=mode==='changed'?[]:p.rows.filter(r=>r.issue);
   let checking=false;
   const toolsPanel=el('details',undefined,'batch-review-tools');
   toolsPanel.append(el('summary','명단 점검'));
   if(!target && data.length){
    const status=note('');
    status.setAttribute('role','status');
    const check=button('발송 없이 명단 점검',async()=>{
     if(checking||sending||!current())return;
     checking=true;check.disabled=true;update();
     let checked=0;
     try{
      for(let i=0;i<data.length;i+=BATCH_SIZE){
       if(!current())return;
       status.textContent=checked+' / '+data.length+'건 점검 중…';
       const part=data.slice(i,i+BATCH_SIZE);
       const result=await api('batchCheck',{date,audience,mode,previewId:p.previewId,tickets:part.map(x=>x.ticket)});
       if(result?.checked!==part.length)throw Error('INVALID_RESPONSE');
       checked+=result.checked;
      }
      if(current())status.textContent=checked+'건 점검 완료 · 발송 요청 0건';
     }catch(e){
      if(!current()||sending)return;
      if(autoUpdate(e))return review(mode,target,compareOnly,true);
      if(sourceIssue(e)||savedIssue(e)){
       const fresh=view();
       if(savedIssue(e)&&onSnapshotOutdated)host.append(note(errorText(e)),snapshotRecovery(fresh,reviewAgain));
       else host.append(sourceRecovery(e,date,reviewAgain));
      }else status.textContent=errorText(e);
     }
     finally{checking=false;check.disabled=false;if(current())update();}
    });
    toolsPanel.append(check,status);
   }
   if(!data.length){holds(held);host.append(note(mode==='changed'?'이전에 받은 안내와 내용이 다르고, 받는 번호까지 확인된 대상이 없습니다.':'현재 발송할 수 있는 대기 번호가 없습니다. 수신 결과는 전체 발송 이력에서 확인하세요.'));host.append(button(target?'이 학생 발송 이력 보기':'전체 발송 이력 보기',showHistory));return;}
   const chosen=new Set(),checks=[];
   const bulk=el('div',undefined,'batch-all-actions');
   const selectionCount=el('span',undefined,'batch-person-count');
   selectionCount.setAttribute('role','status');
   const selectAll=button('전체 선택',()=>selectEveryRecipient(true));
   const clearAll=button('선택 해제',()=>selectEveryRecipient(false));
   selectAll.title='검색 조건과 관계없이 발송 가능한 모든 학생과 번호 선택';
   bulk.append(selectionCount,selectAll,clearAll);
   const students=new Map();for(const item of data){if(!students.has(item.studentId))students.set(item.studentId,[]);students.get(item.studentId).push(item);}
   const studentPicks=[],filterButtons=[],hallPicks=new Map();
   let listFilter='all';
   const search=el('input'),empty=note('조건에 맞는 학생이 없습니다.');
   if(!target){
    const picker=el('section',undefined,'batch-student-picker');
    const heading=el('h4',changePicker?'변경 안내 대상':'받을 학생');
    if(sidebar){
     const fold=button('명단 접기',()=>{
      const collapse=fold.getAttribute('aria-expanded')==='true';
      fold.setAttribute('aria-expanded',String(!collapse));
      fold.textContent=collapse?'명단 펼치기':'명단 접기';
      sidebar.scrollTop=0;
     });
     fold.className='batch-fold';fold.setAttribute('aria-expanded','true');
     heading.append(fold);
    }
    const filters=el('div',undefined,'history-filters');
    filters.setAttribute('role','group');filters.setAttribute('aria-label','학생 선택 상태');
    for(const [key,label] of [['all','전체'],['included','포함'],['excluded','제외']]){
     const b=button(label,()=>{listFilter=key;paintPicker();});
     filterButtons.push({key,label,b});filters.append(b);
    }
    search.type='search';search.placeholder='학생 이름 검색';search.setAttribute('aria-label','일괄 발송 대상 이름 검색');search.oninput=paintPicker;
    const names=el('div',undefined,'batch-student-names');
    const halls=new Map(),buildingFor=new Map(p.rows.map(row=>[row.studentId,row.building||'관 미확인']));
    for(const items of students.values()){
     const hall=buildingFor.get(items[0].studentId)||'관 미확인';
     let cluster=halls.get(hall);
     if(!cluster){
      cluster=el('section',undefined,'roster-hall');
      const heading=el('h4'),label=el('label'),toggle=el('input');toggle.type='checkbox';
      toggle.setAttribute('aria-label',hall+' 표시 학생 전체 선택');
      label.title='현재 표시된 '+hall+' 학생 전체 선택';label.append(toggle,document.createTextNode(hall));heading.append(label);cluster.append(heading);
      hallPicks.set(hall,{toggle,cluster,picks:[]});halls.set(hall,cluster);
      toggle.onchange=()=>{
       const visible=hallPicks.get(hall).picks.filter(pick=>!pick.label.hidden);
       for(const pick of visible)for(const item of pick.items)setChosen(item.ticket,toggle.checked);
       sync();
      };
     }
     const label=el('label'),check=el('input');check.type='checkbox';
     label.append(check,document.createTextNode(items[0].name));cluster.append(label);
     const pick={label,check,items};studentPicks.push(pick);hallPicks.get(hall).picks.push(pick);
     check.onchange=()=>{
      for(const item of items)setChosen(item.ticket,check.checked);
      select.value=items[0].studentId;showPreview();sync();
     };
    }
    for(const [hall,cluster] of [...halls].sort(([a],[b])=>a.localeCompare(b,'ko',{numeric:true}))){
     names.append(cluster);
    }
    picker.append(heading,bulk,search,filters,names,empty);
    (sidebar||host).append(picker);
    if(changePicker){
     const all=p.changes||[],excluded=all.filter(r=>!students.has(r.studentId));
     const overview=el('details',undefined,'batch-comparisons');
     const content=el('div');
     overview.append(el('summary','전체 변경 내역 '+all.length+'명'+(excluded.length?' · 발송 제외 '+excluded.length+'명':'')),content);
     // Do not bury the recipient picker or preview under the full change log.
     overview.ontoggle=()=>{
      if(!overview.open||content.childElementCount)return;
      renderChanges(content,{...p,changes:[...excluded,...all.filter(r=>students.has(r.studentId))]},who);
     };
     sidebar.append(overview);
    }
   }
   function setChosen(ticket,included){
    if(included)chosen.add(ticket);else chosen.delete(ticket);
   }
   function paintPicker(){
    if(target)return;
    let visible=0;
    for(const {label,check,items} of studentPicks){
     const n=items.filter(item=>chosen.has(item.ticket)).length,key=n?'included':'excluded';
     check.checked=n===items.length;check.indeterminate=n>0&&!check.checked;
     label.hidden=(listFilter!=='all'&&listFilter!==key)||!items[0].name.includes(search.value.trim());
     if(!label.hidden)visible++;
    }
    for(const {toggle,cluster,picks} of hallPicks.values()){
     const tickets=picks.filter(pick=>!pick.label.hidden).flatMap(pick=>pick.items);
     const count=tickets.filter(item=>chosen.has(item.ticket)).length;
     cluster.hidden=!tickets.length;toggle.checked=count>0&&count===tickets.length;toggle.indeterminate=count>0&&count<tickets.length;
    }
    for(const {key,label,b} of filterButtons){
     b.textContent=label;b.setAttribute('aria-pressed',String(key===listFilter));
    }
    empty.hidden=visible>0;
   }
   const preview=el('section',undefined,'batch-notice-preview');
   const previewHead=el('div',undefined,'batch-preview-head'),select=el('select');
   select.setAttribute('aria-label','미리볼 학생');
   const previewTitle=el('h4');previewHead.append(previewTitle);
   if(!target)previewHead.append(select);
   const group=el('section',undefined,'bulk-review-row');
   const selectedChange=el('section',undefined,'batch-selected-change');
   preview.append(previewHead);
   if(changePicker)preview.append(selectedChange);
   preview.append(group);host.append(preview);
   for(const [id,items] of students){
    const option=el('option',items[0].name);option.value=id;select.append(option);
   }
   function showPreview(){
    const items=students.get(select.value)||students.values().next().value;
    previewTitle.textContent=items.every(item=>item.channel==='LMS')?'문자 미리보기':'카카오톡 미리보기';
    group.replaceChildren();checks.length=0;
    if(changePicker){
     const student=p.changes?.find(row=>row.studentId===items[0].studentId);
     selectedChange.replaceChildren();
     if(student)appendChangeHistory(selectedChange,student,who);
     const work=host.closest('.card-workarea');
     if(work)work.scrollTop=0;
    }
    for(const item of items){
     const label=el('label'),check=el('input');check.type='checkbox';check.checked=chosen.has(item.ticket);
     checks.push([check,item.ticket]);check.onchange=()=>{setChosen(item.ticket,check.checked);sync();};
     label.append(check,document.createTextNode(' '+item.relation+' · '+item.masked+(item.channel==='LMS'?' · 문자 전용':'')+(item.retry?' · 실패 건 재시도':'')));
     group.append(label);
    }
    for(const text of new Set(items.map(item=>item.text))){
     const channel=items.find(item=>item.text===text).channel||'ATA';
     group.append(root.TimetableAlimtalkUI?root.TimetableAlimtalkUI.messagePreview(text,channel):el('pre',text));
    }
    if(mode==='changed'&&target)group.append(body('이전에 받은 본문',items[0].previous||'이전 본문 기록 없음'));
   }
   select.onchange=showPreview;showPreview();
   holds(held);
   if(!target){
    toolsPanel.append(note(data.some(item=>item.channel==='LMS')?'문자 전용 번호에는 장문 문자를 보냅니다.':'알림톡 전달에 실패하면 같은 번호로 문자 대체 발송을 시도합니다.'));
    host.append(toolsPanel);
   }
   const foot=el('div',undefined,'bulk-confirm-footer bulk-send-footer');
   const ack=el('label',undefined,'bulk-pick'),ck=el('input');ck.type='checkbox';
   ack.append(ck,document.createTextNode(' 수신자와 본문을 확인했습니다.'));
   const selected=el('strong',undefined,'bulk-selection'),guidance=el('span',undefined,'bulk-guidance');
   const send=button('',start);send.className='send-action';
   foot.append(selected,ack,guidance,send);
   const manifest=el('details',undefined,'bulk-manifest'),manifestTitle=el('summary'),manifestList=el('ul');
   if(!target){manifest.append(manifestTitle,manifestList);host.append(manifest);}
   (footerSlot||host).append(foot);
   function selectEveryRecipient(include){
    for(const item of data)setChosen(item.ticket,include);
    sync();
   }
   function sync(){
    ck.checked=false;ck.disabled=!chosen.size;
    selectAll.disabled=chosen.size===data.length;clearAll.disabled=!chosen.size;
    for(const [check,ticket] of checks)check.checked=chosen.has(ticket);
    if(!target){
     paintPicker();
     manifestList.replaceChildren();
     for(const items of students.values()){
      const recipients=items.filter(item=>chosen.has(item.ticket));
      if(recipients.length)manifestList.append(el('li',items[0].name+' · '+recipients.map(item=>item.relation+' '+item.masked+(item.channel==='LMS'?' · 문자 전용':'')).join(' / ')));
     }
     selectionCount.textContent=manifestList.childElementCount+' / '+students.size+'명 선택';
     manifest.hidden=!chosen.size;
     manifestTitle.textContent='최종 발송 명단 · '+manifestList.childElementCount+'명 · '+chosen.size+'건';
    }
    update();
   }
   function update(){selected.textContent=date+' · '+who+' · '+chosen.size+'건 선택';guidance.textContent='';send.textContent=who+' '+chosen.size+'건 '+(mode==='changed'?'변경 안내 발송':'발송');send.disabled=!chosen.size||!ck.checked||sending||checking;}
   ck.onchange=update;
   if(target)for(const [i,t] of checks){i.checked=true;chosen.add(t);}
   sync();
   async function start(){
    if(sending||send.disabled||!current()||!ck.checked||!chosen.size)return;
    reopen=null;sending=true;send.disabled=true;const unlock=lock();sidebar?.replaceChildren();footerSlot?.replaceChildren();
    const selection=data.filter(x=>chosen.has(x.ticket)),total=selection.length,batches=Math.ceil(total/BATCH_SIZE);
    const card=el('section',undefined,'batch-journey'),meta=el('span',date+'  /  '+who+'  /  '+(mode==='changed'?'변경 안내':'시간표 안내'),'batch-meta');
    const title=el('h3','알림톡 발송 중'),icon=el('span',undefined,'batch-orbit');icon.setAttribute('aria-hidden','true');
    const top=el('div',undefined,'batch-journey-head');top.append(icon,title);
    const number=el('strong'),step=el('span'),line=el('div',undefined,'batch-line');line.append(number,step);
    const track=el('div',undefined,'batch-track'),fill=el('span');track.append(fill);track.setAttribute('role','progressbar');
    track.setAttribute('aria-label','발송 요청 처리');track.setAttribute('aria-valuemin','0');track.setAttribute('aria-valuemax',String(total));
    const active=el('p',undefined,'batch-active'),elapsed=el('span',undefined,'batch-elapsed');
    const hint=note('처리 건수는 서버 응답 후 갱신됩니다. 이 화면을 열어 두세요.'),live=el('p',undefined,'batch-sr');live.setAttribute('role','status');
    card.append(meta,top,line,track,active,elapsed,hint,live);host.replaceChildren(card);card.tabIndex=-1;card.focus({preventScroll:true});card.scrollIntoView?.({block:'nearest'});
    let done=0,offset=0,submitted=true,renew=false;const counts=new Map(),started=Date.now();
    const tick=()=>{const seconds=Math.floor((Date.now()-started)/1000);elapsed.textContent='경과 '+Math.floor(seconds/60)+'분 '+String(seconds%60).padStart(2,'0')+'초';};
    tick();const timer=root.setInterval(()=>{if(current())tick();else root.clearInterval(timer);},1000);
    function paint(batch){number.textContent=done+' / '+total+'건 처리';step.textContent=batch+' / '+batches+' 묶음';track.setAttribute('aria-valuenow',String(done));fill.style.width=(100*done/total)+'%';live.textContent=number.textContent+' · '+step.textContent;}
    try{
     for(offset=0;offset<total;offset+=BATCH_SIZE){
      if(!current())return;
      const part=selection.slice(offset,offset+BATCH_SIZE),batch=1+offset/BATCH_SIZE;paint(batch);active.textContent=(offset+1)+'–'+(offset+part.length)+'번째 안내를 처리하고 있습니다…';
      const result=await api('batchSend',{date,audience,mode,previewId:p.previewId,confirmed:true,tickets:part.map(x=>x.ticket)});
      if(!current())return;
      if(!Array.isArray(result?.results)||result.results.length!==part.length||!result.results.every(x=>x&&Object.hasOwn(root.TimetableAlimtalk.labels,x.state)))throw Object.assign(Error(),{code:'RESULT_UNCERTAIN'});
      for(const x of result.results)counts.set(x.state,(counts.get(x.state)||0)+1);
      done+=part.length;paint(batch);
     }
     const attention=counts.has('FAILED')||counts.has('UNKNOWN'),delivered=counts.get('DELIVERED')||0;
     card.dataset.state=attention?'attention':delivered===total?'done':'submitted';
     title.textContent=attention?'발송 결과를 확인해 주세요':delivered===total?'모든 안내 수신 완료':'발송 요청 접수 완료';
     active.textContent=total+'건의 요청 처리를 마쳤습니다.';
     hint.textContent=attention?'실패 또는 결과 미확정 건이 있습니다. 이력에서 결과와 받는 번호를 먼저 확인하세요.':delivered===total?'선택한 모든 안내의 수신 완료가 확인되었습니다.':'접수된 안내의 최종 수신 결과는 아직 확인 중입니다. 아래에서 수신 결과를 확인하세요.';
    }catch(e){
     if(!current())return;
     card.dataset.state='attention';title.textContent='발송을 멈췄습니다';
     const thisBatch=Math.min(BATCH_SIZE,total-offset);
     active.textContent='확인된 처리 '+done+'건 · 전체 '+total+'건';
     const notStarted=e?.beforeDispatch===true||['BATCH_CHANGED','PREVIEW_EXPIRED','TEMPLATE_MISMATCH','RATE_LIMIT'].includes(e?.code);
     submitted=done>0||!notStarted;
     hint.textContent=errorText(e)+(notStarted?' 남은 '+(total-offset)+'건은 발송하지 않았습니다.':' 이후 '+Math.max(0,total-offset-thisBatch)+'건은 요청하지 않았습니다. 자동으로 재시도하지 않습니다.');
     if(!done&&e.beforeDispatch===true&&autoUpdate(e))renew=true;
     else if(sourceIssue(e)&&notStarted){
      hint.textContent='남은 '+(total-offset)+'건은 발송하지 않았습니다.'+(done?' 이전 묶음은 이력에서 확인해 주세요.':'');
      card.append(sourceRecovery(e,date,reviewAgain,'남은 대상 다시 확인'));
     }else if(done&&notStarted&&autoUpdate(e))card.append(button('남은 대상 다시 확인',reviewAgain));
     else if(notStarted&&savedIssue(e)&&onSnapshotOutdated)card.append(snapshotRecovery(current,reviewAgain));
     else if(notStarted)card.append(button('남은 대상 다시 확인',reviewAgain));
     else card.append(note('중단된 묶음 '+thisBatch+'건은 접수되었을 수 있습니다. 중복 발송을 막기 위해 이력에서 먼저 확인하세요.'));
    }finally{
     root.clearInterval(timer);tick();sending=false;unlock();
     if(current()&&renew)await review(mode,target,compareOnly,true);
     else if(current()){
      if(counts.size){const chips=el('div',undefined,'batch-totals');for(const [state,n] of counts)chips.append(el('span',root.TimetableAlimtalk.labels[state]+' '+n+'건'));card.append(chips);}
      live.textContent=title.textContent+' · '+number.textContent;
      const results=button(target?'이 학생 발송 이력 보기':'전체 발송 이력 보기',showHistory);results.className='send-action';card.append(results);refresh(target?{studentIds:[target.studentId],submitted,background:true}:{background:true});
     }
    }
   }
  }catch(e){
   if(!current())return;
   if(!renewed&&autoUpdate(e))return review(mode,target,compareOnly,true);
   if(!target)onRosterError?.(e);
   if(sourceIssue(e)){
    host.replaceChildren(sourceRecovery(e,date,reviewAgain));studentBack(target);return;
   }
   host.replaceChildren(note(errorText(e)),savedIssue(e)&&onSnapshotOutdated?snapshotRecovery(current,reviewAgain):button('명단 다시 확인',reviewAgain));
  }
 }
 async function recoverUnreceived(record,target){
  if(sending)return;
  const current=view(),{date,audience}=context();
  host.append(el('h3',record.name+' · 미접수 확인 후 신규 발송'),note(date+' · '+audienceName(audience)+' · '+record.masked),
   note('솔라피 발송 내역에서 이 수신번호와 최초 요청 시각의 메시지가 없는지 확인한 경우에만 진행하세요. 조회 오류만으로 미접수라고 판단하면 중복 수신될 수 있습니다.'),body('기존 요청 본문',record.text||''));
  const label=el('label',undefined,'bulk-pick'),ack=el('input');ack.type='checkbox';
  label.append(ack,document.createTextNode(' 솔라피 발송 내역에서 해당 요청이 없는 것을 확인했습니다.'));
  const send=button('미접수 확인하고 이 학생에게 신규 발송',async()=>{
   if(sending||!ack.checked||!current())return;
   sending=true;const unlock=lock();send.disabled=true;ack.disabled=true;
   const progress=loading('기존 접수 기록을 마지막으로 확인하고 있습니다…');host.append(progress);
   let released=false;
   try{await api('batchReleaseUnreceived',{date,audience,id:record.id,studentId:record.studentId,confirmedNotReceived:true});released=true;}
   catch(e){if(current()){progress.replaceChildren(note(errorText(e)),note('새 메시지는 발송하지 않았습니다. 발송 이력에서 현재 상태를 확인하세요.'));}}
   finally{sending=false;unlock();}
   if(current()){
    if(released)await quickSend('unsent',target);
    else host.append(button('발송 이력 확인',()=>history(target)));
   }
  });send.disabled=true;ack.onchange=()=>{send.disabled=!ack.checked;};
  host.append(label,send,button('취소 · 발송 이력으로',()=>history(target)));
 }
 async function history(target=null,autoCheck=true,lookupError=null){
  if(sending)return;
  const current=view(),{date,audience}=context(),showHistory=()=>history(target);
  host.append(loading(audienceName(audience)+' 발송 이력을 불러오고 있습니다…'));
  try{
   const response=await api('batchHistory',{date,audience,...(target?{studentIds:[target.studentId]}:{})});if(!current())return;
   if(target||!autoCheck||response.recoveryChecked)refresh(target?{studentIds:[target.studentId],background:true}:{background:true});
   const results=target?response.results.filter(r=>r.studentId===target.studentId):response.results;
   host.replaceChildren(el('h3',(target?target.name+' · ':'')+audienceName(audience)+' · '+(target?'발송 이력':'전체 발송 이력')),note(date+' 수업 안내 · 최근 요청 순'));
   studentBack(target);
   if(lookupError)host.append(note(errorText(lookupError)+' 미확정 결과는 다시 조회할 수 있습니다.'));
   if(response.recoveryDeferred)host.append(note('접수 기록 자동 확인이 지연됐습니다. 결과 갱신으로 다시 확인해 주세요.'));
   if(!results.length){host.append(note('이 수업일에 해당 대상으로 발송한 안내 기록이 없습니다.'));return;}
   let refreshing=false;
   const pending=results.filter(r=>['REQUESTING','ACCEPTED','PROCESSING','UNKNOWN'].includes(r.state));
   if(target){
    if(pending.length)host.append(note(pending.some(r=>r.trackingMissing)?'이전 요청의 접수 여부를 확인하지 못했습니다. 조회 버튼은 기존 기록만 찾으며 새 메시지를 보내지 않습니다.':'아직 수신 결과가 확정되지 않았습니다. 결과를 갱신한 뒤 실패가 확인되면 재발송할 수 있습니다.'));
    else if(results.some(r=>['FAILED','NOT_ACCEPTED'].includes(r.state))&&!results.some(r=>r.state==='DELIVERED'))host.append(button('실패·미접수 건 재발송',()=>quickSend('unsent',target)));
   }
   let autoRefresh;
   if(pending.length){
    let progress;
    const update=button('미확정 '+pending.length+'건 결과 갱신',()=>refreshResults(pending));
    host.append(update);
    async function refreshResults(records){
     if(refreshing||!current())return;
     refreshing=true;update.disabled=true;
     progress?.remove();progress=loading('수신 결과 확인 중 · 0 / '+records.length+'건');update.after(progress);
     try{
      let lookupError=null;
      for(let i=0;i<records.length;i+=5){
       if(!current())return;
       const ids=records.slice(i,i+5).map(r=>r.id);
       try{await api('batchRefresh',{date,audience,ids});}
       catch(e){lookupError=e;}
       if(!current())return;
       progress.querySelector('p').textContent='수신 결과 확인 중 · '+Math.min(i+5,records.length)+' / '+records.length+'건';
      }
      await history(target,false,lookupError);
     }finally{refreshing=false;}
    }
    const checking=pending.filter(r=>r.fallbackResult==='CHECKING');
    if(autoCheck&&checking.length)autoRefresh=()=>refreshResults(checking);
   }
   // Keep each follow-up beside its original, with the latest activity first.
   const chains=new Map(),byId=new Map(results.map(r=>[r.id,r]));
   const rootId=row=>{let r=row;const seen=new Set();while((r.retryOf||r.originalDeliveryId)&&!seen.has(r.id)){seen.add(r.id);const id=r.retryOf||r.originalDeliveryId;if(!byId.has(id))return id;r=byId.get(id);}return r.id;};
   for(const row of results){
    const key=rootId(row);
    if(!chains.has(key))chains.set(key,[]);
    chains.get(key).push(row);
   }
   const category=rows=>rows.some(r=>r.state==='DELIVERED')?'delivered':rows.some(r=>['FAILED','UNKNOWN','NOT_ACCEPTED'].includes(r.state))?'attention':'pending';
   const groups=Array.from(chains.values());
   const filters=el('div',undefined,'history-filters');filters.setAttribute('role','group');filters.setAttribute('aria-label','발송 결과 필터');
   const list=el('div'),announcement=el('p',undefined,'bulk-note');announcement.setAttribute('role','status');
   const entries=[],buttons=[];
   for(const [key,label] of [['all','전체'],['attention','확인 필요'],['pending','결과 대기'],['delivered','수신 완료']]){
    const n=key==='all'?groups.length:groups.filter(rows=>category(rows)===key).length;
    const filter=button(label+' '+n+'건',()=>{
     buttons.forEach(([b,k])=>b.setAttribute('aria-pressed',String(key===k)));
     entries.forEach(([node,k])=>node.hidden=key!=='all'&&key!==k);
     announcement.textContent=n?label+' '+n+'건 표시':'해당하는 안내가 없습니다.';
    });filter.setAttribute('aria-pressed',String(key==='all'));buttons.push([filter,key]);filters.append(filter);
   }
   host.append(note('발송 기록 기준입니다. 재발송은 원래 기록과 묶고, 수신 완료되면 이전 실패는 참고 이력으로 남깁니다.'),filters,announcement,list);
   for(const rows of groups){
    const chain=el('div',undefined,'history-chain'),kind=category(rows);chain.dataset.result=kind;entries.push([chain,kind]);list.append(chain);
    if(rows.length>1){const latest=rows.find(r=>r.state==='DELIVERED')||rows[0];chain.append(el('strong',latest.name+' · '+(kind==='delivered'?'재발송 수신 완료':'재발송 결과 확인'),'history-chain-title'));}
    for(const r of rows){const group=el('section',undefined,'bulk-review-row');
    const stamp=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(r.createdAt);
    group.append(el('strong',r.name+' · '+root.TimetableAlimtalk.historyLabel(r)),note([r.relation,r.masked,stamp,r.originalDeliveryId?'문자 재발송':r.channel==='LMS'?'문자 전용':r.retryOf?'알림톡 재발송':r.batch?'일괄 알림톡':'개별 알림톡'].join(' · ')));
    if(r.originalDeliveryId&&r.updatedAt){
     const time=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(r.updatedAt);
     group.append(note('솔라피 결과 확인 · '+time));
    }
    if(r.fallbackResult)group.append(note(({CHECKING:'문자 대체 결과 확인 중',DELIVERED:'대체 문자 수신 완료',FAILED:'대체 문자 발송 실패',NOT_SENT:'대체 문자 미발송'})[r.fallbackResult]+' · 알림톡 실패 '+r.ataErrorCode));
    if(r.recoveryResolution)group.append(note('담당자 미접수 확인 · '+new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit'}).format(r.recoveryResolution.confirmedAt)+' · 기존 기록을 보존하고 신규 발송을 허용했습니다.'));
    if(r.trackingMissing&&r.state==='UNKNOWN'){
     group.append(note(r.trackingIssue==='RECEIPT_NOT_FOUND'?'솔라피에서 이 요청과 일치하는 접수 기록을 찾지 못했습니다. 연락처 등록 문제가 아니라, 최초 요청의 접수 여부가 확인되지 않은 상태입니다. 조회를 반복해도 기록이 없으면 이 상태가 유지됩니다.':'발송 응답에서 접수번호를 확보하지 못했습니다. 번호·요청 시각·발송 식별자로 접수 기록을 다시 확인합니다.'));
    }
    if(r.lastResultCheckAt)group.append(note('최근 결과 조회 · '+new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(r.lastResultCheckAt)));
    if(r.errorCode)group.append(note('결과 코드: '+r.errorCode));
    for(const event of r.scheduleChanges||[]){
     const revision=el('details'),when=new Date(event.capturedAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
     revision.append(el('summary',when+' · 일정 변경'),body('변경 전',event.previous),body('변경 후',event.current));group.append(revision);
    }
    if(!target&&r.hasScheduleChanges)group.append(button('일정 변경 이력',()=>history({studentId:r.studentId,name:r.name})));
    if(r.text)group.append(body('보낸 본문',r.text));
    if(['REQUESTING','PROCESSING','ACCEPTED','UNKNOWN'].includes(r.state)){
     const check=button(r.trackingMissing?'접수 기록 다시 찾기':'수신 결과 조회',async()=>{if(refreshing)return;refreshing=true;check.disabled=true;check.textContent='수신 결과 확인 중…';try{await api(audience==='student'?'studentReconcile':'reconcile',{id:r.id});if(current()){await history(target,false);}}catch(e){if(current()){group.append(note(errorText(e)));check.disabled=false;check.textContent='수신 결과 다시 조회';}}finally{refreshing=false;}});group.append(check);}
    if(r.state==='UNKNOWN'&&r.trackingMissing&&r.trackingIssue==='RECEIPT_NOT_FOUND'&&Date.now()-r.createdAt>=600000){
     const scoped={studentId:r.studentId,name:r.name};
     group.append(button('솔라피 미접수 확인 후 신규 발송',()=>recoverUnreceived(r,scoped)));
    }
    chain.append(group);}
   }
   if(autoRefresh)await autoRefresh();
  }catch(e){if(current())host.replaceChildren(note(errorText(e)),button('이력 다시 확인',showHistory));}
 }
 return {review,refreshPreview,compare:target=>review('changed',target,true),quickSend,history,reset,errorText,isSending:()=>sending};
}
root.TimetableBatchUI={mount,sourceIssue,sourceRecovery,errorText,sourceProblemText,lessonChanges,readLessons,appendLessonChanges};
})(globalThis);
