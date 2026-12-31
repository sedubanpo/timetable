// Page adapter for the date-wide list. A roster read is independent of the highlighted student.
var cardBulkUI=null,cardRosterRows=null,cardRosterScope='',cardRosterError='',cardRosterRead=0;
var cardRosterSourceBlocked=false,cardNoticeSource='snapshot',cardRosterErrorCode='';
function cardBatchContext(){return {sourceMode:cardNoticeSource,date:attendanceDateKey(currentSheetName),sheet:currentSheetName,audience:cardAudience,session:getScheduleSessionKey()+'|'+timetableLoginSequence};}
// Do not open a previous day's roster while a new date is still loading.
// Same-day background refreshes keep the displayed schedule available.
function setNoticeLauncherLoading(loading){
 const button=document.getElementById('studentImageBtn');
 if(!button)return;
 button.disabled=loading;
 button.setAttribute('aria-busy',String(loading));
 button.setAttribute('aria-label',loading?'시간표 발송 준비 중':'시간표 발송');
 button.title=loading?'선택한 날짜의 시간표를 불러오고 있습니다.':'시간표 발송';
 const caption=button.querySelector('span'),short=button.querySelector('.short-label');
 if(caption)caption.textContent=loading?'조회 중…':'시간표 발송';
 if(short)short.textContent=loading?'조회 중':'발송';
}
function syncCardNoticeSource(){
 document.querySelectorAll('[data-notice-source]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.noticeSource===cardNoticeSource)));
}
function setCardNoticeSource(mode){
 if(!['live','snapshot'].includes(mode)||mode===cardNoticeSource||cardBulkUI?.isSending())return;
 const panel=document.getElementById('cardAlimtalkPanel');
 const bulkMode=!panel.hidden&&panel.dataset.bulk==='true'&&panel.dataset.bulkMode;
 resetCardAlimtalk();cardNoticeSource=mode;cardRosterRows=null;cardRosterError='';cardRosterSourceBlocked=false;
 syncCardNoticeSource();renderCardMessageReference();
 if(mode==='live')cardRosterCache.delete(rosterKey());
 if(['unsent','changed'].includes(bulkMode)){
  filterStudentImageList({background:true});openCardBulk(bulkMode);
 }else{
  reloadCardRoster({reuse:true});
  if(bulkMode==='history')openCardBulk('history');
 }
}
// The timetable may still be loading when the dialog opens. Scope the
// saved roster to the live revision used in its comparison, not just the date.
var lastNoticeOrigin=null;
function displayedNoticeVersion(){
 const grid=typeof lastSuccessfulSchedule!=='undefined'&&lastSuccessfulSchedule;
 const version=grid&&grid.sheet===currentSheetName&&grid.session===getScheduleSessionKey()&&grid.data?.version;
 return typeof version==='string'?version.split('_T_')[0]:'';
}
function rememberNoticeOrigin(version){
 if(typeof version!=='string'||!version)return;
 lastNoticeOrigin={session:cardBatchContext().session,sheet:currentSheetName,displayed:displayedNoticeVersion(),version};
}
function noticeGridVersion(){
 const displayed=displayedNoticeVersion(),live=lastNoticeOrigin;
 return live&&live.session===cardBatchContext().session&&live.sheet===currentSheetName&&live.displayed===displayed?live.version:displayed;
}
// Bind the verified response to the displayed revision that started the read.
// A later timetable update supersedes this hint, even without closing the modal.
function adoptNoticeRevision(key,version){
 if(key!==rosterKey()||cardNoticeSource!=='snapshot'||!version||version===noticeGridVersion())return false;
 rememberNoticeOrigin(version);
 invalidateNoticeReads();
 return true;
}
function refreshOpenNotice(version){
 if(!version||cardNoticeSource!=='snapshot'||!isStudentImageModalOpen()||studentCardMode!=='message'||
    cardSheetLoading||cardBulkUI?.isSending()||version===noticeGridVersion())return;
 // No send or contact operation is replayed. Active previews discard their
 // old confirmation and are rebuilt by their own scoped read handlers.
 if(cardBulkUI?.refreshPreview?.()||cardAlimtalkController?.refreshPreview?.())return;
 if(!cardRosterCache.get(rosterKey())?.promise)void reloadCardRoster({background:true,verify:true});
}
function rosterKey(){
 const ctx=cardBatchContext();
 if(ctx.sourceMode==='snapshot')ctx.gridVersion=noticeGridVersion();
 return JSON.stringify(ctx);
}
var cardRosterCache=new Map(),cardRosterCacheScope='';
function clearNoticeCalendar(){
 if(typeof noticeCalendarTotals!=='undefined'){
  noticeCalendarTotals.clear();noticeCalendarPending.clear();noticeCalendarRoster=null;
  noticeCalendarRead++;
 }
}
function invalidateNoticeReads(){
 cardRosterCache.clear();cardRosterStudentReads.clear();cardRosterRead++;clearNoticeCalendar();
}
function usableNoticeSnapshot(entry){
 const age=Date.now()-entry?.snapshotAt;
 return Number.isFinite(entry?.snapshotAt)&&age>=-60000&&age<=86400000&&
  typeof entry.snapshotGridVersion==='string'&&entry.snapshotGridVersion.length>0&&Array.isArray(entry.rows);
}
function acceptCardRoster(rows,key,studentIds,snapshotAt,snapshotDiffers,origin={}){
 if(key!==rosterKey()||!isStudentImageModalOpen()||studentCardMode!=='message'||!Array.isArray(rows))return;
 if(studentIds){
  if(!Array.isArray(cardRosterRows)||cardRosterScope!==key)return;
  const changed=new Map(rows.filter(r=>studentIds.includes(r.studentId)).map(r=>[r.studentId,r]));
  rows=cardRosterRows.map(r=>changed.get(r.studentId)||r);
 }
 const previous=cardRosterCache.get(key);
 const metadata=studentIds?previous:{
  at:Date.now(),snapshotAt,snapshotDiffers,snapshotGridVersion:origin.snapshotGridVersion,
  verifiedVersion:origin.originChecked&&origin.snapshotGridVersion,liveFallback:!!origin.liveGridVersion
 };
 cardRosterCache.set(key,{...metadata,rows,at:metadata?.at??0,sourceProblem:previous?.sourceProblem});
 // A completed preview supersedes older in-flight roster reads.
 cardRosterRead++;cardRosterScope=key;cardRosterRows=rows;cardRosterError='';cardRosterSourceBlocked=false;
 filterStudentImageList({background:true});
}
var cardRosterStudentReads=new Map();
async function reloadCardRosterStudents(options){
 const key=rosterKey(),ids=options.studentIds,read=Symbol();
 if(!Array.isArray(cardRosterRows)||cardRosterScope!==key)return reloadCardRoster({background:true});
 ids.forEach(id=>cardRosterStudentReads.set(key+'|'+id,read));
 // Pending is provisional: never claim receipt success from an accepted send response.
 if(options.submitted){
  const rows=cardRosterRows.filter(r=>ids.includes(r.studentId)).map(r=>({...r,state:'pending',failed:false,localStatus:'발송 결과 갱신 중'}));
  acceptCardRoster(rows,key,ids);
 }
 try{
  const response=await cardAlimtalkApi('batchRoster',{date:cardBatchContext().date,audience:cardAudience,studentIds:ids},true);
  if(!Array.isArray(response.rows))throw Object.assign(Error(),{code:'INVALID_RESPONSE'});
  const fresh=ids.filter(id=>cardRosterStudentReads.get(key+'|'+id)===read);
  if(!fresh.length||key!==rosterKey())return;
  if(response.snapshotDiffers)return reloadCardRoster({background:true,verify:true});
  if(adoptNoticeRevision(key,response.originChecked?response.snapshotGridVersion:response.liveGridVersion)){
   return reloadCardRoster({background:true});
  }
  const received=new Set(response.rows.map(r=>r.studentId));
  if(fresh.some(id=>!received.has(id)))throw Object.assign(Error(),{code:'INVALID_RESPONSE'});
  if(fresh.length)acceptCardRoster(response.rows,key,fresh);
 }catch(e){
  if(key===rosterKey()){
   if(['SOURCE_INCOMPLETE','SNAPSHOT_REQUIRED','SNAPSHOT_OUTDATED'].includes(e.code)&&ids.some(id=>cardRosterStudentReads.get(key+'|'+id)===read))return reloadCardRoster({verify:true});
   const fresh=ids.filter(id=>cardRosterStudentReads.get(key+'|'+id)===read);
   if(fresh.length)acceptCardRoster((cardRosterRows||[]).filter(r=>fresh.includes(r.studentId)).map(r=>({...r,localStatus:'목록 갱신 지연 · 결과 확인'})),key,fresh);
  }
 }
}
async function reloadCardRoster(options={}){
 if(!isStudentImageModalOpen()||studentCardMode!=='message')return;
 if(options.studentIds?.length)return reloadCardRosterStudents(options);
 cardRosterStudentReads.clear();
 const ctx=cardBatchContext(),scope=JSON.stringify([ctx.session,ctx.date,ctx.sheet]);
 if(!options.reuse&&typeof clearNoticeCalendar==='function')clearNoticeCalendar();
 if(scope!==cardRosterCacheScope||!options.reuse){cardRosterCache.clear();cardRosterCacheScope=scope;}
 const key=rosterKey();
 const seq=++cardRosterRead,version=ctx.sourceMode==='snapshot'?noticeGridVersion():'';
 let entry=cardRosterCache.get(key);
 if(entry?.rows){
  const age=Date.now()-entry.at;
  if(age<0||age>=60000||entry.snapshotDiffers||entry.liveFallback||
     (version&&entry.snapshotGridVersion&&version!==entry.snapshotGridVersion)||
     (options.reopen&&(!version||age>=20000||!usableNoticeSnapshot(entry)||entry.snapshotGridVersion!==version))){
   cardRosterCache.delete(key);entry=null;
  }else if(options.reopen)entry.reused=true;
 }
 // A saved roster can arrive before the concurrently loaded timetable.
 // Reconcile the server's saved revision locally once the grid is available.
 if(!entry&&version){
  const earlyKey=JSON.stringify({...ctx,gridVersion:''}),early=cardRosterCache.get(earlyKey);
  if(early?.rows)cardRosterCache.delete(earlyKey);
  if(!options.verify&&usableNoticeSnapshot(early)&&!early.snapshotDiffers&&early.snapshotGridVersion===version&&Date.now()>=early.at&&Date.now()-early.at<20000){
   entry=early;cardRosterCache.set(key,entry);
  }
 }
 if(!entry){
  entry={};cardRosterCache.set(key,entry);
  const read=(verify=options.verify)=>cardAlimtalkApi('batchRoster',{date:ctx.date,audience:ctx.audience},verify?'origin':true);
  const outdated=r=>ctx.sourceMode==='snapshot'&&(r.snapshotDiffers||
    !r.originChecked&&version&&r.snapshotGridVersion&&version!==r.snapshotGridVersion);
  const transferred=options.calendarRoster&&ctx.sourceMode==='snapshot';
  const fromCalendar=async()=>{
   const result=await options.calendarRoster.catch(()=>null);
   if(JSON.stringify(ctx)!==JSON.stringify(cardBatchContext())||cardRosterCache.get(key)!==entry||!isStudentImageModalOpen())throw {code:'SESSION_CHANGED'};
   if(!usableNoticeSnapshot(result)||result.snapshotDiffers||result.items||result.previewId||
      (version&&result.snapshotGridVersion!==version))return read();
   entry.reused=true;
   return result;
  };
  entry.promise=(transferred?fromCalendar():read()).then(r=>{
   if(outdated(r))throw {code:'SNAPSHOT_OUTDATED'};
   return r;
  }).catch(error=>{
   const stale=['SNAPSHOT_REQUIRED','SNAPSHOT_OUTDATED'].includes(error.code);
   if(ctx.sourceMode==='live'||(!stale&&!['SOURCE_TIMEOUT','SOURCE_UNAVAILABLE','NETWORK_UNAVAILABLE','TIMEOUT'].includes(error.code))||
      key!==rosterKey()||cardRosterCache.get(key)!==entry||!isStudentImageModalOpen()||studentCardMode!=='message')throw error;
   entry.retrying=stale?'origin':'network';filterStudentImageList({background:true});
   return read(true);
  }).then(r=>{
   if(outdated(r))throw {code:'SNAPSHOT_OUTDATED'};
   if(!Array.isArray(r.rows))throw Object.assign(Error(),{code:'INVALID_RESPONSE'});
   if(cardRosterCache.get(key)===entry){
    entry.rows=r.rows;entry.snapshotAt=r.snapshotAt;entry.snapshotGridVersion=r.snapshotGridVersion;
    entry.verifiedVersion=r.originChecked?r.snapshotGridVersion:r.liveGridVersion;
    entry.liveFallback=ctx.sourceMode==='snapshot'&&!!r.liveGridVersion;
    entry.snapshotDiffers=false;
    entry.sourceProblem=r.sourceProblem;entry.at=Date.now();delete entry.promise;
   }
   return r.rows;
  }).catch(e=>{if(cardRosterCache.get(key)===entry)cardRosterCache.delete(key);throw e;});
 }
 const existing=options.background&&cardRosterScope===key?cardRosterRows:null;
 cardRosterScope=key;cardRosterRows=entry.rows||existing||null;cardRosterError='';cardRosterSourceBlocked=false;filterStudentImageList({background:true});
 if(entry.rows)return;
 try{
  const rows=await entry.promise;
  if(seq!==cardRosterRead||!isStudentImageModalOpen()||studentCardMode!=='message')return;
  if(key!==rosterKey()){
   if(JSON.stringify(ctx)!==JSON.stringify(cardBatchContext()))return;
   return reloadCardRoster({reuse:true,background:true});
  }
  if(entry.verifiedVersion&&adoptNoticeRevision(key,entry.verifiedVersion)){
   cardRosterScope=rosterKey();cardRosterCache.set(cardRosterScope,entry);
  }
  cardRosterRows=rows;
 }catch(e){
  if(seq!==cardRosterRead||JSON.stringify(ctx)!==JSON.stringify(cardBatchContext()))return;
  if(key!==rosterKey())return reloadCardRoster({reuse:true,background:true});
  cardRosterRows=null;cardRosterErrorCode=e.code;if(e.code==='SOURCE_INCOMPLETE'){cardRosterSourceBlocked=!!e.sourceProblem;}cardRosterError=TimetableBatchUI.errorText(e);
 }
 if(isStudentImageModalOpen()&&studentCardMode==='message')filterStudentImageList({background:true});
}
function cardRosterGroup(row){
 if(!row)return 'held';
 if(row.issue)return row.issue.includes('본인 번호 없음')?'guardianOnly':'held';
 if(row.state==='pending'&&row.trackingMissing)return 'unconfirmed';
 if(row.state==='unsent'&&row.failed)return 'failed';
 return row.state;
}
function rosterStudentId(){
 if(cardRosterScope!==rosterKey())return null;
 const matches=(cardRosterRows||[]).filter(r=>r.name===selectedStudentForImage);
 return matches.length===1?matches[0].studentId:null;
}
async function saveCurrentNoticeSnapshot(refreshOrigin){
 const key=JSON.stringify(cardBatchContext()),sheet=currentSheetName;
 if(refreshOrigin){
  const previous=lastSuccessfulSchedule;
  await loadData(sheet,true);
  if(key!==JSON.stringify(cardBatchContext())||!isStudentImageModalOpen()||snapshotView||lastSuccessfulSchedule===previous||lastSuccessfulSchedule?.sheet!==sheet)return false;
 }
 if(await saveScheduleSnapshot()!==true||key!==JSON.stringify(cardBatchContext())||!isStudentImageModalOpen())return false;
 await reloadCardRoster();
 return key===JSON.stringify(cardBatchContext())&&isStudentImageModalOpen()&&!cardRosterError;
}
function reportBulkRosterError(error){
 const key=rosterKey();
 if(cardRosterScope===key&&Array.isArray(cardRosterRows)&&!['SNAPSHOT_OUTDATED','SNAPSHOT_REQUIRED','SOURCE_INCOMPLETE'].includes(error.code))return;
 cardRosterRead++;cardRosterCache.delete(key);cardRosterRows=null;cardRosterScope=key;
 cardRosterErrorCode=error.code;cardRosterError=TimetableBatchUI.errorText(error);cardRosterSourceBlocked=!!error.sourceProblem;
 filterStudentImageList({background:true});
}
// On phones a selected student gets the full review area. Keep the list's
// scroll position independent from the message and its delivery history.
var noticeRosterScroll=0;
function setNoticePane(pane){
 const modal=document.getElementById('studentImageModal');
 if(!modal)return;
 const list=document.getElementById('studentImageList');
 if(pane==='detail'&&modal.dataset.noticePane!=='detail')noticeRosterScroll=list?.scrollTop||0;
 modal.dataset.noticePane=pane;
 const tools=document.getElementById('rosterTools');
 if(tools)tools.open=!!window.matchMedia?.('(min-width: 1140px)').matches;
 const work=modal.querySelector('.card-workarea');
 if(work)work.scrollTop=0;
 if(pane==='list'&&list)list.scrollTop=noticeRosterScroll=0;
}
function returnToNoticeRoster(){
 if(cardBulkUI?.isSending())return;
 const list=document.getElementById('studentImageList');
 const top=document.getElementById('studentImageModal')?.dataset.noticePane==='detail'?noticeRosterScroll:list?.scrollTop;
 resetCardAlimtalk();setNoticePane('list');filterStudentImageList();
 if(cardRosterScope!==rosterKey()||!Array.isArray(cardRosterRows))void reloadCardRoster({reuse:true});
 if(list){
  list.scrollTop=top||0;
  const selected=list.querySelector('[aria-pressed=true]');
  (selected||document.getElementById('studentImageSearch'))?.focus({preventScroll:true});
  if(selected?.getClientRects().length)selected.scrollIntoView({block:'nearest'});
 }
}
function syncNoticePager(list,selectable,name){
 const pager=document.getElementById('noticeStudentPager');
 if(!pager)return;
 const i=selectable.indexOf(name);
 pager.hidden=i<0||selectable.length<2||!Array.isArray(cardRosterRows);
 if(pager.hidden)return;
 pager.querySelector('output').textContent=(i+1)+' / '+selectable.length;
 for(const button of pager.querySelectorAll('button')){
  const target=selectable[i+Number(button.dataset.noticeStep)];
  button.disabled=!target;
  button.title=target?button.getAttribute('aria-label')+' · '+target:'';
  button.onclick=()=>{
   if(button.disabled||cardBulkUI?.isSending()||!document.getElementById('cardAlimtalkPanel')?.hidden)return;
   const next=Array.from(list.querySelectorAll('button[data-student-name]')).find(b=>b.dataset.studentName===target);
   if(!next)return;
   next.click();
   if(next.getClientRects().length)next.scrollIntoView({block:'nearest'});
   if(!button.disabled)button.focus({preventScroll:true});
  };
 }
}
function markNoticeSection(mode){
 document.querySelectorAll('[data-notice-view]').forEach(button=>{
  if(button.dataset.noticeView===mode)button.setAttribute('aria-current','page');
  else button.removeAttribute('aria-current');
 });
}
function openCardBulk(mode){
 resetCardAlimtalk();
 const host=document.getElementById('cardAlimtalkPanel');
 if(!cardBulkUI)cardBulkUI=TimetableBatchUI.mount({host,api:cardAlimtalkApi,context:cardBatchContext,refresh:reloadCardRoster,onRosterError:reportBulkRosterError,onSnapshotOutdated:()=>saveCurrentNoticeSnapshot(true),onBack:returnToNoticeRoster});
 const label=cardAudience==='student'?'학생 본인':'학부모';
 document.querySelector('#studentImageModal .student-preview-panel-title').textContent=mode==='unsent'?label+' 일괄 발송':mode==='history'?label+' · 전체 발송 이력':'변경 대상자 알림톡';
 document.querySelector('#studentImageModal .student-preview-panel-sub').textContent='';
 document.getElementById('rosterDetail')?.replaceChildren();
 host.hidden=false;host.dataset.bulk='true';host.dataset.bulkMode=mode;
 markNoticeSection(mode);
 const ready=mode==='history'?cardBulkUI.history():cardBulkUI.review(mode);
 host.scrollIntoView({block:'nearest'});
 return ready;
}
// Open a fresh server-reviewed plan for exactly one student and the current audience.
function openCardRosterAction(name,state){
 if(cardBulkUI?.isSending()||cardRosterScope!==rosterKey())return;
 if(!['pending','unconfirmed'].includes(state)&&cardNoticeSource==='snapshot'&&cardRosterCache.get(rosterKey())?.snapshotDiffers)return;
 const rows=(cardRosterRows||[]).filter(r=>r.name===name);
 if(rows.length!==1||!rows[0].studentId||cardRosterGroup(rows[0])!==state)return;
 selectStudentImageItem(name,{skipListRender:true});refreshStudentImageListSelectionState();
 const row=rows[0],target={studentId:row.studentId,name};
 if(row.policyPreview)target.reviewed={ATA:row.smsOnly?undefined:row.policyPreview,LMS:row.smsPreview};
 resetCardAlimtalk();
 const host=document.getElementById('cardAlimtalkPanel');
 if(!cardBulkUI)cardBulkUI=TimetableBatchUI.mount({host,api:cardAlimtalkApi,context:cardBatchContext,refresh:reloadCardRoster,onRosterError:reportBulkRosterError,onSnapshotOutdated:()=>saveCurrentNoticeSnapshot(true),onBack:returnToNoticeRoster});
 host.hidden=false;host.dataset.bulk='true';host.dataset.bulkMode='student';
 document.querySelector('#studentImageModal .student-preview-panel-title').textContent=name+' · '+currentSheetName;
 document.querySelector('#studentImageModal .student-preview-panel-sub').textContent=(cardAudience==='student'?'학생 본인':'학부모')+' · '+(['pending','unconfirmed'].includes(state)?'기존 발송의 수신 결과를 먼저 확인하세요.':'확인된 번호로 바로 발송합니다.');
 const task=['pending','unconfirmed'].includes(state)?cardBulkUI.history(target):cardBulkUI.quickSend(state==='changed'?'changed':'unsent',target);
 host.tabIndex=-1;host.focus({preventScroll:true});host.scrollIntoView({block:'nearest'});
 return task;
}
var rosterFilter='all';
const rosterFilters={all:'전체',changed:'변경 대상',unsent:'미발송',sent:'수신 완료',other:'기타'};
function rosterCategory(row){
 if(row?.liveOnly)return 'other';
 if(row?.state==='changed')return 'changed';
 const state=cardRosterGroup(row);
 if(state==='sent')return 'sent';
 if(['held','unsent','failed'].includes(state)&&!row?.issue?.startsWith('안내 대상 수업 없음'))return 'unsent';
 return 'other';
}
const rosterChangeLabels={
 time:'시간 변경',room:'강의실 변경',teacher:'강사 변경',order:'과목 순서 변경',lessons:'수업 구성 변경',
 mixed:'복합 변경',absence:'결석 전환',removed:'현재 수업 없음',stop:'중지',wrong:'오발송',other:'변경 확인 필요'
};
function rosterComparisonType(previous,current,excluded){
 const day=body=>/^▶ 수업일: (\d{4}-\d{2}-\d{2})$/m.exec(body||'')?.[1];
 if(day(previous)&&day(current)&&day(previous)!==day(current))return 'wrong';
 const before=TimetableBatchUI.readLessons(previous),after=TimetableBatchUI.readLessons(current);
 if(!before||!after)return 'other';
 const subjects=list=>list.map(l=>l.subject);
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const reordered=same(subjects(before).sort(),subjects(after).sort())&&!same(subjects(before),subjects(after));
 const changes=new Set();
 if(reordered)changes.add('order');
 const slotsChanged=!same(before.map(l=>l.time),after.map(l=>l.time));
 for(const diff of TimetableBatchUI.lessonChanges(previous,current)){
  const old=diff.before,next=diff.after;
  if(!old||!next){
   changes.add(old&&excluded.includes(old.subject)?'absence':'lessons');
   continue;
  }
  if(old.subject!==next.subject||old.type!==next.type||old.status!==next.status)changes.add('lessons');
  if(old.room!==next.room)changes.add('room');
  if(old.teacher!==next.teacher)changes.add('teacher');
  if(old.arrival!==next.arrival)changes.add('time');
  if(old.time!==next.time&&(!reordered||slotsChanged))changes.add('time');
 }
 if(!changes.size&&previous.match(/^▶ 등원 시각: .+$/m)?.[0]!==current.match(/^▶ 등원 시각: .+$/m)?.[0])changes.add('time');
 return changes.size===1?[...changes][0]:changes.size?'mixed':'other';
}
function rosterChangeType(row){
 const issue=row.issue||'';
 if(/^오발송(?:$| ·)/.test(issue))return 'wrong';
 if(row.stoppedWithoutLessons||/^중지생 ·/.test(issue))return 'stop';
 if(issue.startsWith('안내 대상 수업 없음 · ')){
  const reasons=issue.slice('안내 대상 수업 없음 · '.length).split(', ').filter(r=>r!=='자동 생성 공강');
  if(reasons.length&&reasons.every(r=>['결석예고','결석','당일취소','당취'].includes(r)))return 'absence';
  return 'removed';
 }
 if(issue.startsWith('현재 시간표에 수업 없음'))return 'removed';
 const types=new Set((row.comparisons||[]).map(r=>rosterComparisonType(r.previous,row.current,row.absentSubjects||[])));
 return types.size===1?[...types][0]:types.size?'mixed':'other';
}
// Use the delivered body, not a reconstruction of a former timetable.
const pendingDayChoices=new Set();
function renderDayStudentChoices(out,row){
 const key=rosterKey(),ctx=cardBatchContext(),name=row.name,scope=JSON.stringify([ctx.session,ctx.date,name]);
 const make=(tag,value)=>{const n=document.createElement(tag);n.textContent=value;return n;};
 const panel=document.createElement('section'),status=make('div','');
 panel.className='day-student-choice';status.setAttribute('role','status');
 const date=ctx.date.slice(5).replace('-','/');
 panel.append(make('strong','시간표의 '+name+' · '+row.schoolChoices[0].sourceSchool),
  make('p','이름이 같은 원장 학생을 선택하세요. '+date+' 알림톡에만 연결되며, 발송은 별도입니다.'));
 const buttons=[];
 for(const choice of row.schoolChoices){
  const button=document.createElement('button'),info=document.createElement('span');
  button.type='button';button.disabled=pendingDayChoices.has(scope);
  info.append(make('strong',name+' · '+choice.school),make('small',choice.contacts.join(' · ')||'등록 번호 확인 필요'));
  button.append(info,make('b','이 학생 연결'));
  button.onclick=async()=>{
   if(pendingDayChoices.has(scope)||key!==rosterKey()||name!==selectedStudentForImage||!out.contains(button)||cardBulkUI?.isSending())return;
   pendingDayChoices.add(scope);
   buttons.forEach(b=>b.disabled=true);status.textContent='시간표와 학생 정보를 다시 확인 중입니다…';
   let saved=false;
   try{
    await cardAlimtalkApi('batchConfirmDayStudent',{date:ctx.date,audience:ctx.audience,studentId:choice.studentId,token:choice.token,confirmed:true},true);
    saved=true;
    invalidateNoticeReads();
    if(key!==rosterKey()||!isStudentImageModalOpen())return;
    if(selectedStudentForImage===name)cardAlimtalkSelections[cardAlimtalkKey()]=choice.studentId;
    status.textContent='연결했습니다. 수신자와 발송 상태를 확인 중입니다…';
    pendingDayChoices.delete(scope);
    await reloadCardRoster({background:true});
    if(key===rosterKey()&&selectedStudentForImage===name&&rosterStudentId()===choice.studentId){
     const feedback=make('span',date+' · '+choice.school+' 학생으로 연결됨');
     feedback.setAttribute('role','status');document.getElementById('rosterDetail')?.prepend(feedback);
    }
   }catch(e){
    if(key!==rosterKey()||name!==selectedStudentForImage)return;
    status.textContent=saved?'연결 후 명단을 불러오지 못했습니다. ':['TIMEOUT','RESULT_UNCERTAIN','NETWORK_UNAVAILABLE'].includes(e.code)?'연결 결과를 확인해 주세요. ':'시간표나 학생 정보가 변경됐거나 연결할 수 없습니다. ';
    const reload=make('button','명단 다시 확인');reload.type='button';reload.onclick=()=>reloadCardRoster();status.append(reload);
   }finally{pendingDayChoices.delete(scope);}
  };
  buttons.push(button);panel.append(button);
 }
 panel.append(status);out.replaceChildren(panel);
}
function renderRosterSchedule(row){
 const host=document.getElementById('rosterSchedule');
 if(!host)return;
 host.replaceChildren();host.hidden=true;
 if(!row?.policyPreview||row.state==='changed'||row.smsOnly)return;
 // Only parse the server-approved preview, never a possibly different live grid.
 const lessons=window.TimetableBatchUI?.readLessons?.(row.policyPreview);
 if(!lessons?.length)return;
 host.hidden=false;
 const el=(tag,label)=>{const n=document.createElement(tag);n.textContent=label;return n;};
 const title=el('h3','수업 일정');title.append(el('span',lessons.length+'개 수업'));
 host.append(title);
 for(const l of lessons){
  const item=el('div',''),time=el('strong',l.time);
  time.append(el('span',[l.subject,l.status].filter(Boolean).join(' ')));
  item.append(time,el('p',[l.teacher,l.type].filter(Boolean).join(' · ')),el('p',l.room));
  if(l.arrival)item.append(el('p',l.arrival));
  host.append(item);
 }
}
function renderRosterComparison(row){
 const host=document.getElementById('rosterComparison');
 if(!host)return;
 host.replaceChildren();host.hidden=row?.state!=='changed';
 if(host.hidden)return;
 const el=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n;};
 const histories=new Map(),who=cardAudience==='student'?'학생 본인':'학부모';
 for(const record of row.comparisons||[]){
  if(!histories.has(record.previous))histories.set(record.previous,new Set());
  histories.get(record.previous).add(record.relation||who);
 }
 if(!histories.size)histories.set('',new Set([who]));
 for(const [before,relations] of histories){
  const grid=el('div','');grid.className='roster-versions';
  const current=row.current||'';
  const schedule=text=>{
   const match=/▶ 등원 시각:[^\n]*\n+\[수업 안내[^\]]*\]\n([\s\S]*?)\n\n수업 일정에 관한/.exec(text);
   return match?match[0].split('\n')[0]+'\n\n'+(match[1].trim()||'안내할 수업 없음'):text;
  };
  let left=schedule(before),right=schedule(current);
  if(left===right&&before!==current){left=before;right=current;}
  if(row.issue?.startsWith('안내 대상 수업 없음')||row.issue?.startsWith('현재 시간표에 수업 없음'))right=row.issue;
  for(const [heading,body] of [['변경 전 · '+[...relations].join('·')+' 수신본',left||'이전 본문 기록 없음'],['변경 후 · 현재 시간표',right||row.issue||'현재 본문 기록 없음']]){
   const pane=el('section',''),pre=el('pre','');
   const other=new Set((grid.childElementCount?left:right).split('\n'));
   body.split('\n').forEach((line,index)=>{
    if(index)pre.append('\n');
    pre.append(line&&!other.has(line)?el('mark',line):document.createTextNode(line));
   });
   pane.append(el('h3',heading),pre);grid.append(pane);
  }
  const summary=el('div','');summary.className='notice-changes';
  const heading=el('h3','변경 내역');
  const recipient=[...relations].map(r=>({모:'어머니',부:'아버지',학생:'학생 본인'}[r]||r)).join('·');
  heading.append(el('span','이전 안내 · '+recipient));
  summary.append(heading);
  const removed=row.issue?.startsWith('안내 대상 수업 없음')||row.issue?.startsWith('현재 시간표에 수업 없음');
  if(removed){
   const note=el('p',row.issue.startsWith('현재 시간표')?'현재 시간표에 이 학생의 수업이 없습니다.':row.issue.split(' · ').slice(1).join(' · ')+' · 안내할 수업이 없습니다.');
   note.className='notice-exclusion';summary.append(note);
   const prior=TimetableBatchUI.readLessons(before);
   for(const lesson of prior||[]){
    const item=el('div','');item.className='change-lesson';
    item.append(el('strong',lesson.subject+' · '+lesson.time),el('p',[lesson.teacher,lesson.room].join(' · ')));
    summary.append(item);
   }
  }else TimetableBatchUI.appendLessonChanges(summary,before,current);
  const versions=el('details','');versions.className='notice-versions';
  versions.append(el('summary','변경 전후 자세히 보기'),grid);
  host.append(summary,versions);
 }
}
var noticeSnapshotSave=null;
function updateNoticeSnapshotInfo(entry){
 const info=document.getElementById('noticeSnapshotInfo');
 if(!info)return;
 const key=JSON.stringify(cardBatchContext()),task=noticeSnapshotSave?.key===key?noticeSnapshotSave:null;
 const stale=!!entry?.snapshotDiffers;
 info.hidden=cardNoticeSource!=='snapshot'||!(entry?.snapshotAt||entry?.liveFallback||stale||task?.pending);
 if(info.hidden)return;
 const label=info.querySelector('span'),save=info.querySelector('button');
 const time=entry?.snapshotAt?snapshotHistoryTime(entry.snapshotAt):'';
 info.title=time?'스냅샷 저장 시각 '+time:'';
 info.classList.toggle('needs-update',stale);
 if(entry?.liveFallback){label.textContent='최신 원본 사용 중';info.title='스냅샷 저장이 지연되어 확인한 원본으로 안내합니다.';}
 else if(task?.pending)label.textContent='저장 중…';
 else if(stale)label.textContent=task?.failed?'저장 실패':'원본 변경';
 else{
  const at=new Date(entry.snapshotAt),day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(at);
  const prefix=day===noticeToday()?'':Number(day.slice(5,7))+'/'+Number(day.slice(8))+' ';
  label.textContent=prefix+new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(at)+' 저장';
  if(entry.verifiedVersion)info.title+=' · 최신 원본 확인 완료';
 }
 save.hidden=!stale;save.disabled=!!noticeSnapshotSave?.pending;
}
async function refreshNoticeSnapshotFromHeader(){
 const key=JSON.stringify(cardBatchContext()),entry=cardRosterCache.get(rosterKey());
 if(cardBulkUI?.isSending()||cardNoticeSource!=='snapshot'||!entry?.snapshotDiffers||noticeSnapshotSave?.pending)return;
 const task={key,pending:true,failed:false};noticeSnapshotSave=task;
 updateNoticeSnapshotInfo(entry);
 try{
  // A direct live read may be newer than the grid behind the dialog.
  const saved=await saveCurrentNoticeSnapshot(!displayedNoticeVersion()||displayedNoticeVersion()!==noticeGridVersion());
  if(key!==JSON.stringify(cardBatchContext())||!isStudentImageModalOpen())return;
  task.failed=!saved;
  if(saved){resetCardAlimtalk();filterStudentImageList();}
 }catch{task.failed=true;}
 finally{
  task.pending=false;
  if(!task.failed||key!==JSON.stringify(cardBatchContext()))noticeSnapshotSave=null;
  updateNoticeSnapshotInfo(cardRosterScope===rosterKey()&&Array.isArray(cardRosterRows)?cardRosterCache.get(rosterKey()):null);
 }
}
function drawAlimtalkRoster(list,keyword,options={}){
 const ready=cardRosterScope===rosterKey()&&Array.isArray(cardRosterRows),byName=new Map();
 for(const row of ready?cardRosterRows:[]){if(!byName.has(row.name))byName.set(row.name,row);else byName.set(row.name,{name:row.name,state:'held',issue:'동명이인 · 개별 확인'});}
 const stale=ready&&cardNoticeSource==='snapshot'&&cardRosterCache.get(rosterKey())?.snapshotDiffers;
 // A saved roster can predate an addition to the displayed timetable.
 // Keep these hints out of the server rows, contact selection and send plans.
 if(stale&&displayedNoticeVersion()&&displayedNoticeVersion()===noticeGridVersion()&&
    !snapshotView&&lastSuccessfulSchedule.data===lastData){
  for(const [name,lessons] of Object.entries(studentImageScheduleMap)){
   if(byName.has(name)||!/^[가-힣A-Za-z]+$/.test(name)||!lessons.some(l=>l.status||l.school))continue;
   byName.set(name,{name,state:'held',liveOnly:true,issue:'스냅샷에 없는 학생 · 실시간 확인 필요'});
  }
 }
 const names=[...new Set([...(ready||cardRosterError?[]:Object.keys(studentImageScheduleMap)),...byName.keys()].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ko'));
 const groups={changed:['시간표 변경','이전에 받은 안내와 현재 시간표가 다릅니다. 변경 발송을 누르면 최신 시간표를 바로 보냅니다.'],unsent:['발송 대기','발송 버튼을 누르면 확인된 번호로 바로 전송됩니다.'],failed:['발송 실패','실패 사유와 번호를 확인한 뒤 재시도하세요.'],unconfirmed:['접수 확인 필요','최초 발송의 접수 기록을 찾지 못했습니다. 결과 조회가 필요합니다.'],pending:['결과 확인 중','최종 수신 결과를 확인하고 있습니다.'],guardianOnly:['학부모만 안내','학생 본인 번호가 없어 학생 발송 대상에서 제외됩니다.'],held:['확인 필요','학생별 사유를 확인하고 정보를 보완해 주세요.'],sent:['수신 완료','현재 안내를 알림톡 또는 문자로 받았습니다.']};
 if(!ready&&cardRosterSourceBlocked)groups.held=['원본 수정 대기','원본 수정 후 명단을 다시 조회하세요.'];
 else if(!ready)groups.held=[cardRosterError?'조회 실패':'기록 확인 중',cardRosterError?'다시 확인을 눌러 조회해 주세요.':'서버 기록을 확인한 뒤 발송 상태를 표시합니다.'];
 const counts={all:names.length,changed:0,unsent:0,sent:0,other:0};
 if(ready)for(const name of names){const category=rosterCategory(byName.get(name));if(category)counts[category]++;}
 for(const b of document.querySelectorAll('[data-roster-filter]')){
  const key=b.dataset.rosterFilter;
  b.hidden=key==='other'&&!counts.other&&rosterFilter!=='other';
  const count=document.createElement('strong');count.textContent=ready||key==='all'?counts[key]:'…';
  b.replaceChildren(rosterFilters[key]+' ',count);
  b.disabled=!ready&&key!=='all';
  b.setAttribute('aria-pressed',String(key===rosterFilter));
  b.onclick=()=>{rosterFilter=key;resetCardAlimtalk();list.scrollTop=list.scrollLeft=0;filterStudentImageList();};
 }
 const visible=names.filter(n=>(rosterFilter==='all'||(ready&&rosterCategory(byName.get(n))===rosterFilter))&&(!keyword||n.toLowerCase().includes(keyword)));
 const sections=new Map(),details=new Map();
 const detail=document.getElementById('rosterDetail');
 function showDetail(name,keepPanelTitle=false){
  if(!detail)return;
  const entry=details.get(name);
  syncNoticePager(list,selectable,name);
  if(!keepPanelTitle&&document.getElementById('cardMessageReferenceBody'))renderCardMessageReference();
  const panel=document.getElementById('cardAlimtalkPanel');
  if(keepPanelTitle&&panel?.dataset.bulk==='true'&&panel.dataset.bulkMode!=='student'){detail.replaceChildren();return;}
  renderRosterComparison(entry?.row);
  renderRosterSchedule(entry?.row);
  const contact=document.getElementById('rosterContact');
  contact?.replaceChildren();
  detail.replaceChildren();
  if(entry){
   const row=entry.row;
   const changed=row?.state==='changed'&&(!row.issue||/^(안내 대상 수업 없음|현재 시간표에 수업 없음)/.test(row.issue));
   const status=changed?rosterChangeLabels[rosterChangeType(row)]:row?.repair?'학생 확인 필요':
    (row?.liveOnly||row?.localStatus||row?.trackingMissing||(row?.issue&&row.policyPreview))?entry.summary:groups[cardRosterGroup(row)]?.[0]||entry.summary;
   const caption=make('span',status);
   caption.className='notice-status';caption.dataset.tone=changed?'changed':row?.issue?'hold':row?.state||'';
   caption.title=entry.summary;
   const notes=[...(entry.row?.timeReviewDetails||[]),...(entry.row?.memoWarnings||[])];
   if(notes.length){
    const block=make('details');block.className='notice-staff-notes';block.open=!!entry.row.issue;
    block.append(make('summary',entry.row.issue?'확인할 메모':'참고 메모'));
    notes.forEach(note=>block.append(make('p',note)));detail.append(block);
   }
   detail.prepend(caption,...entry.controls);
   const contactAction=detail.querySelector('.roster-contact-action');
   if(contact&&contactAction)contact.append(contactAction);
   const browsing=document.getElementById('studentImageModal')?.dataset.noticePane==='list'&&window.matchMedia?.('(max-width: 720px)').matches;
   if(!browsing&&entry.row?.issue==='시간 메모 확인 필요'&&entry.row.studentId&&document.getElementById('cardAlimtalkPanel')?.hidden){
    openCardAlimtalk(false);
   }
  }
 }
 list.replaceChildren();
 const make=(tag,s)=>{const n=document.createElement(tag);if(s!==undefined)n.textContent=s;return n;};
 const msg=document.getElementById('batchRosterStatus');msg.replaceChildren();
 updateNoticeSnapshotInfo(ready?cardRosterCache.get(rosterKey()):null);
 const loading=!ready&&!cardRosterError;
 msg.classList.toggle('roster-loading',loading);list.setAttribute('aria-busy',String(loading));
 document.querySelectorAll('[data-card-audience]').forEach(b=>b.setAttribute('aria-busy',String(loading&&b.dataset.cardAudience===cardAudience)));
 if(loading){const spinner=make('span');spinner.className='batch-orbit';spinner.setAttribute('aria-hidden','true');msg.append(spinner);}

 if(!ready){
  const activePanel=document.getElementById('cardAlimtalkPanel');
  const reviewError=cardRosterError&&activePanel?.hidden===false&&activePanel.dataset.bulk==='true';
  const notice=make('span',reviewError?'명단 확인 필요':cardRosterError||(cardRosterCache.get(rosterKey())?.retrying==='origin'?'변경된 원본과 발송 명단을 갱신하고 있습니다.':cardRosterCache.get(rosterKey())?.retrying?'시간표 서버 응답이 늦어 한 번 더 확인하고 있습니다.':'')||((cardAudience==='student'?'학생':'학부모')+' 발송 기록 확인 중…'));notice.style.whiteSpace='pre-line';msg.append(notice);
  if(cardRosterError&&!reviewError){
   const retry=make('button','다시 확인');retry.type='button';retry.onclick=()=>reloadCardRoster();msg.append(retry);
   if(cardNoticeSource==='snapshot'&&['SNAPSHOT_REQUIRED','SNAPSHOT_OUTDATED'].includes(cardRosterErrorCode)){
    const live=make('button','실시간 명단 보기');live.type='button';live.onclick=()=>setCardNoticeSource('live');msg.append(live);
   }
  }
 }else{
  const entry=cardRosterCache.get(rosterKey()),problem=entry?.sourceProblem;
  if(entry?.reused&&!stale&&document.getElementById('cardAlimtalkPanel')?.hidden){
   const bar=make('div');bar.className='notice-reused';
   const time=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(entry.at));
   const reload=make('button','새로고침');reload.type='button';reload.onclick=()=>reloadCardRoster();
   bar.append(make('span',time+' 기준 명단'),reload);msg.append(bar);
  }
  if(problem){const details=make('details');details.append(make('summary','원본 확인 필요 '+(problem.count||problem.locations?.length||1)+'건'));const body=make('div',TimetableBatchUI.sourceProblemText(problem));body.style.whiteSpace='pre-line';details.append(body);msg.append(details);}
 }
 for(const name of visible){
  const row=byName.get(name),state=cardRosterGroup(row);
  const group=row?.state==='changed'?'changed':state;
  if(!sections.has(group))sections.set(group,[]);
  const b=make('button');b.type='button';b.className='recipient-student';b.dataset.studentName=name;b.setAttribute('aria-pressed',String(name===selectedStudentForImage));
  b.append(make('strong',name));
  const sub=row?.localStatus||row?.issue||(row?.trackingMissing?'접수 기록 연결 확인 필요':'')||(!studentImageScheduleMap[name]&&!row?.policyPreview&&!row?.waitReason?'현재 수업 없음':row?.failed?'이전 발송 실패 · 결과 확인':!ready?groups.held[0]:!row?'시간표 대조 필요':state==='changed'?'시간표 변경 · 새 안내 필요':state==='unsent'?(row.waitReason||'현재 수신 번호로 수신 완료된 기록 없음'):state==='sent'?'수신 완료':'');
  const caption=[sub||groups[group][0],...(row?.timeReviewDetails||[]),...(row?.memoWarnings||[])].join(' · '),controls=[];
  b.title=caption;
  if(row?.repair){
   const panel=make('details'),title=make('summary','학생 정보 비교');
   panel.className='notice-identity-review';panel.append(title);
   for(const item of row.repair.rows){
    panel.append(make('div',item.slot+' · 기존 연결 '+item.previous+' → 현재 원본 '+item.current));
   }
   const confirm=make('button','원본대로 학생 연결 정정'),status=make('span');
   confirm.type='button';confirm.className='roster-student-action';status.setAttribute('role','status');
   const key=rosterKey(),ctx=cardBatchContext();
   confirm.onclick=async()=>{
    if(key!==rosterKey()||confirm.disabled)return;
    confirm.disabled=true;status.textContent=' 정정 중…';
    try{
     await cardAlimtalkApi('batchCorrectRowLinks',{date:ctx.date,audience:ctx.audience,studentId:row.studentId,token:row.repair.token},true);
     if(key===rosterKey()){
      await reloadCardRoster({background:true});
      if(key===rosterKey()&&selectedStudentForImage===name){
       const saved=make('span','학생 연결을 원본대로 정정했습니다.');
       saved.setAttribute('role','status');detail?.prepend(saved);
      }
     }
    }catch(e){
     status.textContent=' '+TimetableBatchUI.errorText(e)+' 최신 상태를 다시 확인해 주세요.';
     confirm.textContent='최신 상태 다시 확인';confirm.disabled=false;confirm.onclick=()=>reloadCardRoster();
    }
   };
   if(!stale)panel.append(confirm,status);controls.push(panel);
  }
  details.set(name,{summary:sub||groups[group][0],controls,row});
  b.onclick=()=>{if(!studentImageScheduleMap[name]&&!row?.studentId&&!row?.schoolChoices?.length&&row?.state!=='changed'){openCardBulk('history');return;}
   const modal=document.getElementById('studentImageModal');
   if(modal?.dataset.noticePane)setNoticePane('detail');
   selectStudentImageItem(name,{skipListRender:true});refreshStudentImageListSelectionState();showDetail(name);
   if(modal?.dataset.noticePane){
    const back=document.getElementById('noticeRosterReturn');
    if(back?.getClientRects().length)back.focus({preventScroll:true});
   }
  };
  const tile=make('div');tile.className='roster-student-card';tile.append(b);
  const actionLabel={unsent:'발송',failed:'재발송',changed:'변경 발송',pending:'결과 확인',unconfirmed:'접수 확인'}[state];
  if(ready&&row?.studentId&&row.issue==='시간 메모 확인 필요'){
   const review=make('button','비고 확인 후 개별 발송 준비');review.type='button';review.className='roster-student-action';
   review.onclick=()=>openCardAlimtalk(false);controls.push(review);
  }
  if(row?.liveOnly||ready&&row?.studentId&&actionLabel){
   const check=['pending','unconfirmed'].includes(state);
   const label=check?actionLabel:(cardAudience==='student'?'학생 본인':'학부모')+' '+actionLabel;
   const action=make('button',label);action.type='button';action.className='roster-student-action';
   if(row?.liveOnly||stale&&!check){
    // Explicitly switch to a fresh read. This control never invokes quickSend.
    action.textContent='실시간으로 확인';action.className='roster-live-action';
    action.title='저장 후 바뀐 원본 시간표를 불러옵니다.';
    action.onclick=()=>setCardNoticeSource('live');
   }else{
   action.dataset.intent=check?'check':'send';
   action.setAttribute('aria-label',name+' '+(cardAudience==='student'?'학생 본인':'학부모')+' '+actionLabel);
   action.title=['pending','unconfirmed'].includes(state)?'기존 접수 기록과 수신 결과만 조회합니다.':'현재 수업일의 안내를 확인된 '+(cardAudience==='student'?'학생 번호':'학부모 번호')+'로 바로 발송합니다.';
   action.onclick=async()=>{
    if(cardBulkUI?.isSending())return;
    action.disabled=true;action.setAttribute('aria-busy','true');action.textContent=['pending','unconfirmed'].includes(state)?'조회 중':'발송 중';
    try{await openCardRosterAction(name,state);}finally{action.disabled=false;action.removeAttribute('aria-busy');action.textContent=label;}
   };
   }
   controls.push(action);
  }
  if(!row?.liveOnly&&(studentImageScheduleMap[name]||row?.studentId)){const contactButton=make('button',/학교·학년 미기재|학교 표기 확인 필요|신규·미등록 학생/.test(row?.issue||'')?'수업·수신번호 확인':'등록·임시 연락처');contactButton.type='button';contactButton.className='roster-contact-action';contactButton.onclick=()=>openCardNoticeContacts();controls.push(contactButton);}
  sections.get(group).push(tile);
 }
 for(const [state,[title,description]] of Object.entries(groups)){
  const rows=sections.get(state)||[];if(!rows.length)continue;
  const g=make('section'),h=make('div'),grid=make('div');g.className='roster-group roster-'+state;h.className='roster-heading';h.title=description;
  h.append(make('strong',title),make('span',rows.length+'명'));grid.className='roster-tiles';
  if(state==='unsent'||state==='sent'){
   const halls=new Map();
   for(const tile of rows){
    const hall=byName.get(tile.firstChild.dataset.studentName)?.building||'관 미확인';
    if(!halls.has(hall))halls.set(hall,[]);
    halls.get(hall).push(tile);
   }
   const rank=hall=>hall==='혼합'?1000:hall==='관 미확인'?1001:parseInt(hall)||999;
   for(const [hall,tiles] of [...halls].sort(([a],[b])=>rank(a)-rank(b))){
    const cluster=make('section'),heading=make('h4',hall),people=make('div');
    cluster.className='roster-hall';cluster.setAttribute('aria-label',hall);
    people.className='hall-students';people.append(...tiles);cluster.append(heading,people);grid.append(cluster);
   }
  }else if(state==='changed'){
   const tilesByType=new Map();
   for(const tile of rows){
    const type=rosterChangeType(byName.get(tile.firstChild.dataset.studentName));
    if(!tilesByType.has(type))tilesByType.set(type,[]);
    tilesByType.get(type).push(tile);
   }
   for(const [type,label] of Object.entries(rosterChangeLabels)){
    const tiles=tilesByType.get(type);if(!tiles)continue;
    const cluster=make('div'),tag=make('span',label);
    cluster.className='roster-change-cluster';cluster.setAttribute('role','group');cluster.setAttribute('aria-label',label);
    tag.className='roster-change-tag change-'+type;tiles[0].prepend(tag);
    cluster.append(...tiles);grid.append(cluster);
   }
  }else grid.append(...rows);
  const desc=make('p',description);desc.className='roster-description';g.append(h,desc,grid);list.append(g);
 }
 if(!visible.length&&!cardRosterError)list.append(make('p',keyword?'검색 결과가 없습니다.':ready?'해당 상태의 학생이 없습니다.':'발송 상태를 확인하고 있습니다.'));
 // The editor owns its current student until the operator returns to the list.
 const keepPanel=options.background && document.getElementById('cardAlimtalkPanel')?.hidden===false;
 const ordered=Array.from(list.querySelectorAll('button[data-student-name]'),b=>b.dataset.studentName);
 const selectable=ordered.filter(n=>Object.hasOwn(studentImageScheduleMap,n)||byName.get(n)?.schoolChoices?.length||byName.get(n)?.studentId||byName.get(n)?.state==='changed');
 if(!keepPanel&&!selectable.includes(selectedStudentForImage)&&(ready||cardRosterError)){
  const modal=document.getElementById('studentImageModal');
  if(modal?.dataset.noticePane==='detail')setNoticePane('list');
  if(selectable.length&&ready)selectStudentImageItem(selectable[0],{skipListRender:true});
  else if(!selectable.length&&selectedStudentForImage){selectedStudentForImage='';resetCardAlimtalk();renderCardMessageReference();}
 }
 refreshStudentImageListSelectionState();showDetail(selectedStudentForImage,keepPanel);
}
