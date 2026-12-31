'use strict';
// Synthetic fixtures only. No timetable writes, credentials or provider traffic.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {openTimetablePage}=require('./timetable-page-fixture.cjs');
const {fixture}=require('./alimtalk-fixture.cjs');
const {createBatch}=require('../snapshot-functions/alimtalk-batch');
const {createHandler}=require('../snapshot-functions/alimtalk-http');
const {qualityService}=require('../snapshot-functions/timetable-quality');
const wait=()=>new Promise(done=>setImmediate(done));
const day='2026-12-31',sheet='12/31(목)',previous='12/30(수)';
const row={name:'가상학생',studentId:'test-student',state:'unsent',building:'1관',policyPreview:'검증용 본문'};
const saved=(version='v1')=>({rows:[{...row}],snapshotAt:Date.now()-2000,snapshotGridVersion:version,snapshotDiffers:false});
const held={code:'LIVE_CHANGED'};
function page(t,file='docs/index.html'){
 const {window:w,document:d,evaluate}=openTimetablePage(file,t);
 w.TimetableAlimtalk=require('../assets/alimtalk-contract');
 for(const name of ['alimtalk-ui','alimtalk-batch-ui'])evaluate(fs.readFileSync('assets/'+name+'.js','utf8'));
 w.getScheduleSessionKey=()=> 'fixture';
 w.getNavigableSheetNames=()=>[previous,sheet];
 w.attendanceDateKey=s=>s===sheet?day:'2026-12-30';
 w.renderStudentImagePreview=()=>{};
 w.HTMLElement.prototype.scrollIntoView=()=>{};
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;};
 d.querySelector('#studentImageModal').style.display='flex';
 evaluate("currentSheetName='12/31(목)';studentCardMode='message';cardAudience='guardian';lastSuccessfulSchedule={sheet:currentSheetName,session:'fixture',data:{version:'v1_T_staff'}}");
 const user={getIdToken:async()=> 'mock'};
 w.getLiveFirebaseAuth=async()=>({currentUser:user});
 const host=d.querySelector('#cardAlimtalkPanel');
 return {w,d,host,evaluate};
}
function button(el,label){
 const b=[...el.querySelectorAll('button')].find(x=>x.textContent===label);
 assert(b,'Missing button '+label);return b;
}

test('server reads each linked student once per list and never shares that result with a preview',async()=>{
 const f=fixture(),ids=Array.from({length:26},(_,i)=>'s'+i);
 const flags=[];let calls=0;
 const resolveStudent=async id=>{calls++;return {id,name:'가상'+id,identityRevision:'mock'};};
 const batch=createBatch({...f.deps,resolveStudent,
  store:{...f.deps.store,dayHistory:async()=>[]},reviewStore:{dayAssignments:async()=>({})},
  loadSource:async(a,date,signal,audience,options)=>{
   flags.push(typeof options.resolveForRoster==='function');
   await Promise.all(ids.map(id=>(options.resolveForRoster||resolveStudent)(id)));
   return {academyId:a.academyId,date,complete:true,revision:'stored',snapshotAt:123,snapshotRef:{version:'v1',sheet},
    entries:ids.map(id=>({id,sourceName:'가상'+id,lesson:{...f.lesson,date}})),directoryMatches:ids.map(id=>({id})),
    linkIssues:Object.fromEntries(ids.map(id=>['가상'+id,'확인 필요']))};
  }});
 const input={date:day,audience:'guardian',mode:'unsent',sourceMode:'snapshot'};
 const first=await batch.batchRoster('',input);
 assert.equal(first.snapshotGridVersion,'v1');assert.equal(first.rows.length,26);assert.equal(calls,26);
 assert(!first.items&&!first.previewId);
 await batch.batchRoster('',input);assert.equal(calls,52);
 await batch.batchPreview('',input);assert.equal(calls,104);
 assert.deepEqual(flags,[true,true,false]);assert.equal(f.sent.length,0);
});
test('HTTP preview ignores obsolete status fields and never echoes them on a source error',async()=>{
 let state='미확정',version='v1';
 const service=qualityService({now:()=>Date.parse('2026-12-30T08:00:00Z'),sourceSecret:'mock-review-signing-key-for-tests-only',request:async()=>({ok:true,json:async()=>({ok:true,state,blocked:true,version,heldNames:[]})})});
 const api=createHandler({review:{},delivery:{},allowedOrigins:['https://example.invalid'],batch:{
  batchPreview:async()=>{const source=await service.noticeSource({sheet,date:day},false);if(source.version!=='v1')throw {...held,dayState:state};return {checked:true};}
 }});
 const read=async()=>{
  const res={statusCode:200,set(){},status(code){this.statusCode=code;return this;},json(data){return {...data,status:this.statusCode};}};
  return api({headers:{'content-type':'application/json'},method:'POST',body:{action:'batchPreview',input:{date:day}}},res);
 };
 for(state of ['미확정','확인 필요','확정','기존 양식','',undefined])assert.deepEqual(await read(),{checked:true,status:200});
 version='v2';state='미확정';assert.deepEqual(await read(),{code:'LIVE_CHANGED',status:409});
});
for(const file of ['docs/index.html','Index.html']){
 test(file+' same snapshot reopens without HTTP. Age, version, audience, session and refresh remain isolated',async t=>{
  const {w,d,evaluate}=page(t,file);let calls=0;
  w.cardAlimtalkApi=async action=>{assert.equal(action,'batchRoster');calls++;return saved(w.noticeGridVersion());};
  const open=()=>w.reloadCardRoster({reuse:true,reopen:true});
  await open();await open();assert.equal(calls,1);assert(d.querySelector('.notice-reused'));
  button(d.querySelector('#batchRosterStatus'),'새로고침').click();await wait();assert.equal(calls,2);
  w.cardRosterCache.get(w.rosterKey()).at-=20000;await open();assert.equal(calls,3);
  w.cardRosterCache.get(w.rosterKey()).snapshotAt-=86400000;await open();assert.equal(calls,4);
  w.cardRosterCache.get(w.rosterKey()).snapshotDiffers=true;await open();assert.equal(calls,5);
  evaluate("lastSuccessfulSchedule.data.version='v2_T_staff'");await open();assert.equal(calls,6);
  w.cardAudience='student';await open();assert.equal(calls,7);
  evaluate('timetableLoginSequence++');await open();assert.equal(calls,8);
  w.cardNoticeSource='live';await open();await open();assert.equal(calls,10);
  w.invalidateNoticeReads();assert.equal(w.cardRosterCache.size,0);
 });
 for(const gridFirst of [true,false])test(file+' calendar refreshes a mismatched snapshot once across a date change, grid first = '+gridFirst,async t=>{
  const {w,d,evaluate}=page(t,file);const calls=[];
  evaluate("currentSheetName='12/30(수)';lastSuccessfulSchedule=null");
  let finish,move,release;
  w.fetch=async(_,init)=>{
   calls.push(JSON.parse(init.body));return {ok:true,json:()=>new Promise(r=>finish=r)};
  };
  w.loadData=name=>{w.currentSheetName=name;return new Promise(r=>{release=()=>{evaluate("lastSuccessfulSchedule={sheet:currentSheetName,session:'fixture',data:{version:'v2_T_staff'}}");r();};});};
  const change=w.changeCardSheet;w.changeCardSheet=(...args)=>move=change(...args);
  w.openNoticeCalendar(day);await wait();assert.equal(calls.length,1);
  assert.equal(calls[0].input.sheetHint,sheet);assert.equal(calls[0].action,'batchRoster');
  if(!gridFirst){finish(saved());await wait();assert.match(d.querySelector('#noticeDayStats').textContent,/미발송1명/);}
  w.applyNoticeDay();await wait();
  release();await wait();if(gridFirst)finish(saved());await wait();
  assert.equal(calls.length,2);assert.equal(calls[1].input.gridVersion,'v2');
  assert.equal(calls[1].input.sourceMode,'snapshot');assert.equal(calls[1].action,'batchRoster');
  finish({...saved('v2'),originChecked:true});await move;
  assert.equal(w.cardRosterScope,w.rosterKey());assert.equal(w.cardRosterRows[0].studentId,row.studentId);
  assert.equal(w.cardRosterCache.get(w.rosterKey()).snapshotDiffers,false);
  assert.doesNotMatch(d.querySelector('#noticeSnapshotInfo').textContent,/원본 변경/);
  assert(!d.querySelector('#rosterDetail .roster-live-action'));
  assert.equal(w.noticeCalendarRoster,null);
 });
}
test('calendar totals distinguish pending, held, sent and changed. Live fallbacks and preview tickets cannot be transferred',async t=>{
 const {w}=page(t);let calls=0;
 const counts=w.noticeCountRows(['sent','changed','pending','unsent','unsent'].map((state,i)=>({studentId:'u'+i,state,issue:i===4?'보류':''})));
 assert.deepEqual({...counts},{sent:1,changed:1,pending:1,unsent:1,held:1});
 w.cardAlimtalkApi=async()=>{calls++;return saved();};
 for(const result of [{rows:[row],liveGridVersion:'test'},{...saved(),items:[{ticket:'mock'}]},{...saved(),snapshotAt:10},{...saved(),snapshotDiffers:true}]){
  w.invalidateNoticeReads();await w.reloadCardRoster({reuse:true,calendarRoster:Promise.resolve(result)});
 }
 assert.equal(calls,4);
 w.noticeCalendarRoster={key:w.noticeStatsKey(sheet),at:Date.now(),read:Promise.resolve(saved())};
 w.cardAudience='student';assert.equal(w.takeNoticeCalendarRoster(sheet),undefined);
});
test('operator can inspect the changed source and retry only the preview',async t=>{
 const {w,d,host,evaluate}=page(t);const calls=[];
 Object.assign(w,{AbortController,AbortSignal,isTeacherViewActive:()=>false,setInterval:()=>1});
 evaluate("authState.loggedIn=true;authState.isMaster=true;authState.isLookup=false");
 w.fetch=async(_,init)=>{
  const {action,input}=JSON.parse(init.body);calls.push(action);
  if(action==='timetableQuality'){
   return {ok:true,json:async()=>({sheet,date:day,book:'testspreadsheetidentityabc',gid:42,revision:'v1',heldStudents:0,issues:[],slots:[]})};
  }
  assert.equal(action,'batchPreview');assert.equal(input.sourceMode,'snapshot');
  return {ok:false,json:async()=>held};
 };
 evaluate(fs.readFileSync('docs/timetable-quality.js','utf8'));await wait();
 assert.equal(w.TimetableQuality.canInspect('2026-12-30'),false);
 await w.openCardBulk('unsent');
 assert.match(host.textContent,/12월 31일 시간표가 변경/);assert.doesNotMatch(host.textContent,/발송 상태|미확정|W1/);
 assert.doesNotMatch(host.textContent,/LIVE_CHANGED|W1/);
 assert(host.querySelector('a[href$="gid=42&range=B2"]'));
 button(host,'원본 검수 열기').click();await wait();
 assert(d.querySelector('#ttReview').open);assert(d.querySelector('#ttReview a[href$="gid=42&range=A1"]'));
 assert.doesNotMatch(d.querySelector('.tq-open').textContent,/발송 보류/);d.querySelector('#ttReview').close();
 button(host,'미리보기 다시 확인').click();await wait();
 assert.deepEqual(calls,['timetableQuality','batchPreview','batchPreview','timetableQuality','batchPreview','batchPreview']);
 evaluate('authState.isLookup=true');assert.equal(w.TimetableQuality.canInspect(day),false);
 assert.equal(w.TimetableQuality.sourceLink(day),undefined);
});
test('individual change and quick action never retry a send or expose the server code',async t=>{
 const {w,host}=page(t),calls=[];
 const ctx={date:day,audience:'guardian',studentId:row.studentId,name:row.name};
 const api=async action=>{calls.push(action);throw held;};
 const single=w.TimetableAlimtalkUI.mount({host,api,context:()=>ctx});
 await single.load();assert.match(host.textContent,/시간표가 변경/);assert.doesNotMatch(host.textContent,/LIVE_CHANGED|W1/);
 button(host,'미리보기 다시 확인').click();await wait();assert.deepEqual(calls,['preview','preview']);
 const group=w.TimetableBatchUI.mount({host,api,context:()=>ctx,refresh:()=>{}});
 await group.quickSend('unsent',row);button(host,'미리보기 다시 확인').click();await wait();
 assert.deepEqual(calls,['preview','preview','batchPreview','batchPreview']);
 assert(!host.querySelector('.send-action'));assert(!group.isSending());
});
test('a source change during check removes prior confirmations, disables concurrent send and never dispatches',async t=>{
 const {w,d,host}=page(t);const calls=[];let reject;
 const group=w.TimetableBatchUI.mount({host,context:()=>({date:day,audience:'guardian'}),refresh:()=>{},api:async action=>{
  calls.push(action);
  if(action==='batchPreview')return {date:day,rows:[row],items:[{...row,relation:'보호자',masked:'시험 번호',ticket:'mock',text:'검증용'}],previewId:'test'};
  if(action==='batchCheck')return new Promise((_,r)=>reject=r);
  throw Error('No send allowed');
 }});
 await group.review('unsent');
 button(d.querySelector('#cardBatchPicker'),'전체 선택').click();
 d.querySelector('#noticeSendBar input').click();
 const send=d.querySelector('#noticeSendBar .send-action');assert(!send.disabled);
 button(host,'발송 없이 명단 점검').click();assert(send.disabled);send.click();
 reject(held);await wait();assert(!d.querySelector('#noticeSendBar .send-action'));assert.match(host.textContent,/시간표가 변경/);
 button(host,'미리보기 다시 확인').click();await wait();assert(d.querySelector('#noticeSendBar .send-action').disabled);
 assert.deepEqual(calls,['batchPreview','batchCheck','batchPreview']);
});
test('a persistent snapshot error retries one origin read then offers a separate live list',async t=>{
 const {w,d}=page(t);const actions=[];
 w.cardAlimtalkApi=async action=>{
  actions.push([action,w.cardNoticeSource]);if(w.cardNoticeSource==='snapshot')throw {code:'SNAPSHOT_REQUIRED'};
  return {rows:[row],liveGridVersion:'v1'};
 };
 await w.reloadCardRoster();assert.equal(actions.length,2);assert.equal(w.cardNoticeSource,'snapshot');
 button(d.querySelector('#batchRosterStatus'),'실시간 명단 보기').click();await wait();
 assert.deepEqual(actions,[['batchRoster','snapshot'],['batchRoster','snapshot'],['batchRoster','live']]);
 assert.equal(w.cardRosterRows.length,1);
});
test('a source change on the next chunk explains the unsent remainder without retrying the first chunk',async t=>{
 const {w,d,host}=page(t);const calls=[];
 const items=Array.from({length:5},(_,i)=>({...row,studentId:'id'+i,name:'수업'+i,ticket:'fake'+i,relation:'보호자',masked:'가상',text:'검증용'}));
 const group=w.TimetableBatchUI.mount({host,context:()=>({date:day,audience:'guardian'}),refresh:()=>{},api:async (action,input)=>{
  calls.push(action);
  if(action==='batchPreview')return {date:day,rows:items,items,previewId:'mock'};
  if(calls.length===2)return {results:input.tickets.map(()=>({state:'ACCEPTED'}))};
  throw {...held,beforeDispatch:true};
 }});
 await group.review('unsent');button(d.querySelector('#cardBatchPicker'),'전체 선택').click();
 d.querySelector('#noticeSendBar input').click();await d.querySelector('#noticeSendBar .send-action').onclick();
 assert.match(host.textContent,/남은 1건은 발송하지 않았습니다/);
 assert.match(host.textContent,/확인된 처리 4건/);assert.match(host.textContent,/시간표가 변경/);
 assert(!group.isSending());assert.deepEqual(calls,['batchPreview','batchSend','batchSend']);
 button(host,'남은 대상 다시 확인').click();await wait();
 assert.deepEqual(calls,['batchPreview','batchSend','batchSend','batchPreview']);
 assert(d.querySelector('#noticeSendBar .send-action').disabled);
});

for(const code of ['SNAPSHOT_REQUIRED','SNAPSHOT_OUTDATED'])test(code+' offers live review without saving or sending',async t=>{
 const {w,host}=page(t),calls=[];
 w.cardAlimtalkApi=async action=>{
  calls.push([action,w.cardNoticeSource]);
  if(w.cardNoticeSource==='snapshot')throw {code};
  return {date:day,audience:'guardian',liveGridVersion:'v2',rows:[],items:[],changes:[]};
 };
 await w.openCardBulk('unsent');
 button(host,'실시간 명단 보기').click();await wait();
 assert.equal(w.cardNoticeSource,'live');assert.deepEqual(calls,[['batchPreview','snapshot'],['batchPreview','snapshot'],['batchPreview','live']]);
 assert(!host.querySelector('.send-action'));
});

for(const file of ['Index.html','docs/index.html']){
 test(file+' verified source supersedes a lagging desk view once and keeps the new roster across audiences',async t=>{
  const {w,d,evaluate}=page(t,file),calls=[];
  w.fetch=async(_,init)=>{
   const {action,input}=JSON.parse(init.body);calls.push([action,input.audience,input.gridVersion]);
   assert.equal(action,'batchRoster');assert.equal(input.sourceMode,'snapshot');
   const version=calls.length>=3?'v3':'v2';
   return {ok:true,json:async()=>({...saved(version),originChecked:true,rows:[{...row,policyPreview:version}]})};
  };
  await w.reloadCardRoster();assert.equal(w.cardRosterScope,w.rosterKey());
  assert.equal(w.noticeGridVersion(),'v2');assert.equal(w.cardRosterRows[0].policyPreview,'v2');
  assert(!d.querySelector('#rosterDetail .roster-live-action'));
  await w.reloadCardRoster({reuse:true,reopen:true});assert.equal(calls.length,1);
  w.cardAudience='student';await w.reloadCardRoster({reuse:true});
  evaluate("lastSuccessfulSchedule.data.version='v3_T_staff'");
  await w.reloadCardRoster({reuse:true});assert.equal(w.cardRosterRows[0].policyPreview,'v3');
  assert.deepEqual(calls,[['batchRoster','guardian','v1'],['batchRoster','student','v2'],['batchRoster','student','v3']]);
 });
 test(file+' an open bulk preview rebuilds on a polling change, clears old selection and only checks new tickets',async t=>{
  const {w,d,host}=page(t,file),calls=[];let version='v1';
  w.fetch=async(_,init)=>{
   const {action,input}=JSON.parse(init.body);calls.push([action,input.gridVersion]);
   assert.equal(input.sourceMode,'snapshot');
   if(action==='batchCheck'){
    assert.deepEqual(input.tickets,['ticket-v2']);assert.equal(input.previewId,'plan-v2');
    return {ok:true,json:async()=>({checked:1})};
   }
   assert.equal(action,'batchPreview');
   return {ok:true,json:async()=>({...saved(version),originChecked:true,date:day,audience:'guardian',previewId:'plan-'+version,
    items:[{...row,relation:'보호자',masked:'가상',ticket:'ticket-'+version,text:'본문 '+version}],changes:[]})};
  };
  await w.openCardBulk('unsent');
  const select=()=>{button(d.querySelector('#cardBatchPicker'),'전체 선택').click();d.querySelector('#noticeSendBar input').click();};
  select();const old=d.querySelector('#noticeSendBar .send-action');assert(!old.disabled);
  version='v2';w.refreshOpenNotice('v2');await wait();
  assert(!old.isConnected);old.click();await wait();
  assert.equal(w.noticeGridVersion(),'v2');assert.equal(w.cardNoticeSource,'snapshot');
  assert.match(host.textContent,/변경을 반영/);assert(d.querySelector('#noticeSendBar .send-action').disabled);
  w.refreshOpenNotice('v2');await wait();
  button(host,'발송 없이 명단 점검').click();await wait();
  assert.match(host.textContent,/1건 점검 완료/);
  assert.deepEqual(calls,[['batchPreview','v1'],['batchPreview','v1'],['batchCheck','v2']]);
 });
}
test('an outdated quick-send body opens an unchecked review for that pupil and never retries a send',async t=>{
 const {w,d,host}=page(t),calls=[];
 const group=w.TimetableBatchUI.mount({host,context:w.cardBatchContext,refresh:()=>{},api:async(action,input)=>{
  calls.push(action);assert.equal(action,'batchPreview');assert.deepEqual([...input.studentIds],[row.studentId]);
  return {date:day,rows:[row],items:[{...row,relation:'보호자',masked:'가상',text:'변경된 본문',ticket:'new'}]};
 }});
 await group.quickSend('unsent',{...row,reviewed:{ATA:'이전 본문'}});
 assert.deepEqual(calls,['batchPreview','batchPreview']);assert(!group.isSending());
 assert.match(host.textContent,/변경을 반영/);assert(d.querySelector('#noticeSendBar .send-action').disabled);
});
test('a stale roster response triggers one uncached read with no manual live selection',async t=>{
 const {w,d}=page(t),calls=[];
 w.fetch=async(_,init)=>{
  const {action,input}=JSON.parse(init.body);calls.push([action,input.sourceMode,input.gridVersion]);
  return {ok:true,json:async()=>calls.length===1?{...saved('v0'),snapshotDiffers:true}:{...saved('v2'),originChecked:true}};
 };
 await w.reloadCardRoster();
 assert.equal(w.noticeGridVersion(),'v2');assert(!d.querySelector('#rosterDetail .roster-live-action'));
 assert.deepEqual(calls,[['batchRoster','snapshot','v1'],['batchRoster','snapshot',undefined]]);
});
test('a single student preview drops its confirmation on a new version without submitting',async t=>{
 const {w,d,host}=page(t),calls=[];
 const one=w.TimetableAlimtalkUI.mount({host,context:()=>({date:day,audience:'student',studentId:row.studentId,name:row.name}),api:async action=>{
  calls.push(action);assert.equal(action,'preview');
  return {date:day,previewId:'p'+calls.length,snapshotRef:{sheet,version:'v'+calls.length},counts:{messages:1,numbers:1,students:1},
   rows:[{...row,text:'본문 '+calls.length,choices:[{id:'student'}],recipients:[{id:'student',relation:'본인',masked:'가상'}],reasons:[]}]};
 }});
 await one.load();button(host,'학생 본인에게 발송').click();assert(d.querySelector('.alimtalk-confirm'));
 assert(one.refreshPreview());await wait();
 assert(!d.querySelector('.alimtalk-confirm'));assert.match(host.textContent,/본문 2/);assert.deepEqual(calls,['preview','preview']);
});
test('temporary snapshot write failure keeps verified live revision for preview and retries the cache on the next read',async t=>{
 const {w,d}=page(t);const called=[];
 w.fetch=async(_,init)=>{
  const {action,input}=JSON.parse(init.body);called.push([action,input.sourceMode,input.gridVersion]);
  return {ok:true,json:async()=>called.length===1?{rows:[row],liveGridVersion:'v2'}:{...saved('v2'),originChecked:true}};
 };
 await w.reloadCardRoster();assert.equal(w.noticeGridVersion(),'v2');
 assert.match(d.querySelector('#noticeSnapshotInfo').textContent,/최신 원본 사용 중/);
 await w.reloadCardRoster({reuse:true});
 assert.doesNotMatch(d.querySelector('#noticeSnapshotInfo').textContent,/최신 원본 사용 중/);
 assert.deepEqual(called,[['batchRoster','snapshot','v1'],['batchRoster','snapshot','v2']]);
});
test('a one-pupil revision change refreshes the whole roster instead of mixing dates or versions',async t=>{
 const {w}=page(t),calls=[];
 w.fetch=async(_,init)=>{
  const {action,input}=JSON.parse(init.body);calls.push([action,input.studentIds?.length||0]);
  const rows=[row,{...row,studentId:'second',name:'예시생',policyPreview:'new'}];
  return {ok:true,json:async()=>calls.length===1?saved():{...saved('v2'),originChecked:true,rows:input.studentIds?[row]:rows}};
 };
 await w.reloadCardRoster();await w.reloadCardRoster({studentIds:[row.studentId]});
 assert.equal(w.cardRosterRows.length,2);assert.equal(w.cardRosterRows[1].policyPreview,'new');
 assert.deepEqual(calls,[['batchRoster',0],['batchRoster',1],['batchRoster',0]]);
});
