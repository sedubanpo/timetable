// Browse generated timetable days without changing the working roster or its selection.
var noticeCalendarDay='',noticeCalendarMonth='',noticeCalendarSheet='',noticeCalendarRead=0;
var noticeCalendarTotals=new Map(),noticeCalendarPending=new Map(),noticeCalendarSession='';
// Hold only the selected day's summary response while its calendar is open.
// Never hand a live fallback, ticket or a different session's rows to the list.
var noticeCalendarRoster=null;
function takeNoticeCalendarRoster(sheet){
 const hit=noticeCalendarRoster;noticeCalendarRoster=null;
 if(cardNoticeSource!=='snapshot'||hit?.key!==noticeStatsKey(sheet)||Date.now()<hit.at||Date.now()-hit.at>=20000)return;
 return hit.read;
}
function noticeToday(){
 return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
}
function noticeDateOffset(key,days){
 const day=new Date(key+'T12:00:00Z');day.setUTCDate(day.getUTCDate()+days);
 return day.toISOString().slice(0,10);
}
function noticeDateLabel(key){
 const day=new Date(key+'T12:00:00Z');
 return (day.getUTCMonth()+1)+'월 '+day.getUTCDate()+'일 ('+'일월화수목금토'[day.getUTCDay()]+')';
}
function noticeSheetDays(){
 const days=new Map();
 for(const sheet of new Set([...getNavigableSheetNames(),currentSheetName])){
  if(!sheet||TimetableAlimtalk.isBackupSheet(sheet))continue;
  const key=attendanceDateKey(sheet);
  if(!key)continue;
  if(!days.has(key))days.set(key,[]);
  days.get(key).push(sheet);
 }
 return days;
}
function syncCardSheet(){
 const today=noticeToday(),days=noticeSheetDays(),active=attendanceDateKey(currentSheetName);
 const bar=document.getElementById('noticeDateNav');
 for(const button of bar.querySelectorAll('[data-offset]')){
  const offset=Number(button.dataset.offset),key=noticeDateOffset(today,offset);
  button.disabled=offset!==0&&!days.has(key);
  button.classList.toggle('current',active===key);
  button.title=noticeDateLabel(key)+(days.has(key)?'':' · 시간표 없음');
  button.querySelector('small').textContent=offset===0?noticeDateLabel(key):key.slice(5).replace('-','.');
 }
 const other=document.getElementById('noticeOtherDay');
 other.hidden=!active||Math.abs(Date.parse(active)-Date.parse(today))<=86400000;
 if(!other.hidden)other.textContent=noticeDateLabel(active);
}
function quickNoticeDay(offset){
 if(cardBulkUI?.isSending())return;
 const key=noticeDateOffset(noticeToday(),offset),sheets=noticeSheetDays().get(key)||[];
 if(offset===0||sheets.length>1)return openNoticeCalendar(key);
 if(sheets.length===1&&sheets[0]!==currentSheetName)changeCardSheet(sheets[0]);
}
function noticeCountRows(rows){
 const counts={sent:0,unsent:0,changed:0,pending:0,held:0},seen=new Set();
 for(const row of rows){
  const id=row.studentId||row.name;
  if(!id||seen.has(id))continue;
  seen.add(id);
  if(row.issue)counts.held++;
  else if(row.state==='pending')counts.pending++;
  else{
   const state=rosterCategory(row);
   if(['changed','unsent','sent'].includes(state))counts[state]++;
   else counts.held++;
  }
 }
 return counts;
}
function noticeStatsKey(sheet){
 return JSON.stringify([cardBatchContext().session,cardAudience,cardNoticeSource,sheet]);
}
function cachedNoticeCounts(sheet){
 const key=noticeStatsKey(sheet);
 if(sheet===currentSheetName&&cardRosterScope===rosterKey()){
  const entry=cardRosterCache.get(rosterKey());
  if(entry?.rows&&Date.now()-entry.at<60000)return noticeCountRows(entry.rows);
 }
 const hit=noticeCalendarTotals.get(key);
 return hit&&Date.now()-hit.at<60000?hit.counts:null;
}
function noticeElement(tag,label,cls){
 const node=document.createElement(tag);
 if(label!==undefined)node.textContent=label;
 if(cls)node.className=cls;
 return node;
}
function openNoticeCalendar(key=attendanceDateKey(currentSheetName)||noticeToday()){
 if(cardBulkUI?.isSending())return;
 const session=cardBatchContext().session;
 if(noticeCalendarSession!==session){noticeCalendarTotals.clear();noticeCalendarPending.clear();noticeCalendarSession=session;}
 const dialog=document.getElementById('noticeCalendar');
 dialog.onclose=()=>{if(!dialog.open)noticeCalendarRoster=null;};
 noticeCalendarDay=key;noticeCalendarMonth=key.slice(0,7);
 noticeCalendarSheet='';
 if(!dialog.open)dialog.showModal();
 renderNoticeMonth();inspectNoticeDay();
 const grid=document.getElementById('noticeMonthDays');
 (grid.querySelector('[aria-pressed=true]')||grid.querySelector('button:not(:disabled)')||document.getElementById('noticeCalendarClose')).focus();
}
function moveNoticeMonth(offset){
 const month=new Date(noticeCalendarMonth+'-01T12:00:00Z');month.setUTCMonth(month.getUTCMonth()+offset);
 noticeCalendarMonth=month.toISOString().slice(0,7);noticeCalendarDay='';noticeCalendarSheet='';
 renderNoticeMonth();inspectNoticeDay();
}
function renderNoticeMonth(){
 const days=noticeSheetDays(),today=noticeToday(),grid=document.getElementById('noticeMonthDays');
 const first=new Date(noticeCalendarMonth+'-01T12:00:00Z'),end=new Date(first);end.setUTCMonth(end.getUTCMonth()+1,0);
 document.getElementById('noticeMonthLabel').textContent=first.getUTCFullYear()+'년 '+(first.getUTCMonth()+1)+'월';
 grid.replaceChildren();
 for(let i=0;i<first.getUTCDay();i++)grid.append(noticeElement('span'));
 for(let n=1;n<=end.getUTCDate();n++){
  const key=noticeCalendarMonth+'-'+String(n).padStart(2,'0'),sheets=days.get(key);
  const day=noticeElement('button',String(n));day.type='button';day.disabled=!sheets;
  day.dataset.date=key;day.setAttribute('aria-pressed',String(key===noticeCalendarDay));
  day.setAttribute('aria-label',noticeDateLabel(key)+(sheets?' · 시간표 있음':' · 시간표 없음'));
  if(key===today)day.setAttribute('aria-current','date');
  if(sheets){
   day.append(noticeElement('i'));
   day.onclick=()=>{
    noticeCalendarDay=key;noticeCalendarSheet='';renderNoticeMonth();
    grid.querySelector('[aria-pressed=true]').focus();inspectNoticeDay();
   };
  }
  grid.append(day);
 }
}
async function inspectNoticeDay(){
 noticeCalendarRoster=null;
 const id=++noticeCalendarRead,day=noticeCalendarDay,sheets=noticeSheetDays().get(day)||[];
 const selected=sheets.includes(noticeCalendarSheet)?noticeCalendarSheet:sheets.includes(currentSheetName)?currentSheetName:sheets[0];
 const body=document.getElementById('noticeDayStats'),chooser=document.getElementById('noticeDaySheet'),open=document.getElementById('noticeOpenDay');
 noticeCalendarSheet=selected||'';
 document.getElementById('noticeDetailDate').textContent=day?noticeDateLabel(day):'수업일 선택';
 document.getElementById('noticeDetailAudience').textContent=(cardAudience==='student'?'학생 본인':'학부모')+' 발송 현황';
 chooser.replaceChildren(...sheets.map(s=>new Option(s,s,false,s===selected)));chooser.hidden=sheets.length<=1;
 open.disabled=!selected;
 if(!selected){body.textContent=day?'이 날짜에 생성된 시간표가 없습니다.':'점이 표시된 수업일을 선택하세요.';return;}
 const key=noticeStatsKey(selected),dialog=document.getElementById('noticeCalendar');
 const audience=cardAudience;
 const current=()=>dialog.open&&id===noticeCalendarRead&&key===noticeStatsKey(selected);
 function show(counts){
  body.replaceChildren();
  for(const [state,label] of [['sent','발송 완료'],['unsent','미발송'],['changed','변경 대상'],['pending','결과 확인 중'],['held','확인 필요']]){
   if(!counts[state]&&state!=='sent'&&state!=='unsent')continue;
   const row=noticeElement('div',undefined,'notice-day-count');row.dataset.state=state;
   row.append(noticeElement('span',label),noticeElement('strong',counts[state]+'명'));body.append(row);
  }
 }
 const cached=cachedNoticeCounts(selected);
 if(cached){show(cached);return;}
 body.replaceChildren(noticeElement('i',undefined,'batch-orbit'),noticeElement('span','발송 기록 확인 중…'));
 try{
  let task=noticeCalendarPending.get(key);
  if(!task){
   const active=selected===currentSheetName&&cardRosterCache.get(rosterKey())?.promise;
   // Calendar reads use the saved grid when available and can read historical dates from the original.
   const rows=active?active.catch(()=>null):Promise.resolve(null);
   task=rows.then(value=>{
    if(key!==noticeStatsKey(selected))throw Error('SESSION_CHANGED');
    return value?{rows:value}:cardAlimtalkApi('batchRoster',{date:day,audience,sheetHint:selected},'calendar');
   })
    .then(result=>{if(!Array.isArray(result?.rows))throw Error('INVALID_RESPONSE');return result;});
   noticeCalendarPending.set(key,task);
   const cleanup=()=>{if(noticeCalendarPending.get(key)===task)noticeCalendarPending.delete(key);};
   task.then(cleanup,cleanup);
  }
  if(selected!==currentSheetName&&cardNoticeSource==='snapshot')noticeCalendarRoster={key,at:Date.now(),read:task};
  const counts=noticeCountRows((await task).rows);
  if(!current())return;
  noticeCalendarTotals.set(key,{counts,at:Date.now()});show(counts);
 }catch(error){
  if(!current())return;
  const retry=noticeElement('button','다시 확인');retry.type='button';retry.onclick=inspectNoticeDay;
  body.replaceChildren(noticeElement('span',typeof TimetableBatchUI!=='undefined'?TimetableBatchUI.errorText(error):'발송 현황을 불러오지 못했습니다.'),retry);
 }
}
function applyNoticeDay(){
 const sheet=noticeCalendarSheet;
 if(!sheet||!noticeSheetDays().get(noticeCalendarDay)?.includes(sheet))return;
 const transfer=takeNoticeCalendarRoster(sheet);
 document.getElementById('noticeCalendar').close();
 if(sheet!==currentSheetName)changeCardSheet(sheet,transfer);
}
