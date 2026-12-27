'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {JSDOM}=require(process.env.ALIMTALK_JSDOM_PATH||'/tmp/timetable-alimtalk-test-tools/node_modules/jsdom');
function setup(){const dom=new JSDOM('<main id="host"></main>',{runScripts:'outside-only',url:'http://127.0.0.1/'}),w=dom.window;w.fetch=()=>{throw Error('OUTBOUND_FORBIDDEN');};for(const f of ['alimtalk-contract.js','alimtalk-ui.js','alimtalk-review-ui.js'])w.eval(fs.readFileSync('assets/'+f,'utf8'));return {dom,w,host:w.document.getElementById('host')};}
const sample={date:'2026-10-28',sendEnabled:false,previewId:'synthetic',counts:{students:1,messages:1,numbers:1},rows:[{studentId:'s1',name:'가상학생',reasons:[],excluded:[],choices:[],text:'가상 본문'}]};
test('never-settling preview expires; late response cannot replace timeout; retry works',async()=>{const {dom,w,host}=setup();let resolve,n=0;const ui=w.TimetableAlimtalkUI.mount({host,context:()=>({studentId:'s1',date:sample.date}),deadline:10,api:()=>++n===1?new Promise(r=>resolve=r):Promise.resolve(sample)});await ui.load();assert(host.textContent.includes('초과'));resolve(sample);await new Promise(r=>setTimeout(r,5));assert(!host.textContent.includes('가상 본문'));await ui.load();assert(host.textContent.includes('가상 본문'));assert([...host.querySelectorAll('button')].find(b=>b.textContent==='학부모에게 발송').disabled);dom.window.close();});
test('student/date/session switch discards response and reset does not expose stale preview',async()=>{const {dom,w,host}=setup();let resolve,session='login1';const ui=w.TimetableAlimtalkUI.mount({host,context:()=>({studentId:'s1',date:sample.date,session}),api:()=>new Promise(r=>resolve=r)});const pending=ui.load();session='login2';resolve(sample);await pending;assert(!host.textContent.includes('가상 본문'));ui.reset();assert.equal(host.textContent,'');dom.window.close();});
test('review failure shows explicit retry and never calls mutation automatically',async()=>{const {dom,w,host}=setup();const calls=[];const ui=w.TimetableAlimtalkReviewUI.mount({host,context:()=>({date:sample.date}),api:async action=>{calls.push(action);throw Object.assign(Error(),{code:'FORBIDDEN'});}});await ui.open();assert(host.textContent.includes('FORBIDDEN'));assert(host.textContent.includes('연결 기록 다시 확인'));assert.deepEqual(calls,['inspect']);dom.window.close();});
test('double preview click shares one UI operation and disabled send remains locked',async()=>{const {dom,w,host}=setup();let resolve,calls=0;const ui=w.TimetableAlimtalkUI.mount({host,context:()=>({studentId:'s1',date:sample.date}),api:()=>{calls++;return new Promise(r=>resolve=r);}});const a=ui.load(),b=ui.load();resolve(sample);await Promise.all([a,b]);assert.equal(calls,1);assert([...host.querySelectorAll('button')].find(b=>b.textContent==='학부모에게 발송').disabled);dom.window.close();});
test('incomplete source shows actionable holds without exposing selectable partial entries',async()=>{const {dom,w,host}=setup();const calls=[];const ui=w.TimetableAlimtalkReviewUI.mount({host,context:()=>({date:sample.date}),api:async action=>{calls.push(action);return {date:sample.date,complete:false,entries:[{label:'must not show'}],issues:['ROOM_UNRECOGNIZED','PARTIAL_TIME_REVIEW_REQUIRED']};}});await ui.open();assert(host.textContent.includes('강의실로 해석할 수 없는'));assert(host.textContent.includes('실제 수업 시각'));assert(!host.textContent.includes('must not show'));assert.equal(host.querySelectorAll('input').length,0);assert.deepEqual(calls,['inspect']);assert(host.querySelector('[role=alert]'));dom.window.close();});

test('roster shows a visible loader on the active audience and separates delivery holds',()=>{
 const dom=new JSDOM('<main id="studentImageModal"><button data-card-audience="guardian">학부모 발송</button><button data-card-audience="student">학생 발송</button><div id="batchRosterStatus" role="status"></div><div id="list"></div><div id="rosterDetail"></div><section id="rosterComparison" hidden></section></main>',{runScripts:'outside-only'}),w=dom.window;
 Object.assign(w,{studentCardMode:'message',cardAudience:'student',currentSheetName:'11/12',attendanceDateKey:()=> '2026-11-12',getScheduleSessionKey:()=> 'operator',timetableLoginSequence:1,studentImageScheduleMap:{가학생:[],나학생:[],다학생:[],라학생:[]},selectedStudentForImage:'가학생',refreshStudentImageListSelectionState:()=>{}});
 w.eval(fs.readFileSync('assets/alimtalk-batch-ui.js','utf8'));w.eval(fs.readFileSync('assets/alimtalk-roster.js','utf8'));const list=w.document.getElementById('list');
 w.drawAlimtalkRoster(list,'');assert.equal(list.getAttribute('aria-busy'),'true');assert(w.document.querySelector('#batchRosterStatus .batch-orbit'));assert.equal(w.document.querySelector('[data-card-audience=student]').getAttribute('aria-busy'),'true');assert.match(list.textContent,/기록 확인 중/);
 w.cardRosterScope=w.rosterKey();w.cardRosterRows=[{name:'가학생',state:'unsent',building:'1관'},{name:'나학생',state:'unsent',issue:'본인 번호 없음 · 학부모만 안내'},{name:'다학생',state:'unsent',issue:'학생 연결 확인 필요'},{name:'라학생',state:'unsent',failed:true}];
 w.drawAlimtalkRoster(list,'');assert.equal(list.getAttribute('aria-busy'),'false');assert(!w.document.querySelector('#batchRosterStatus .batch-orbit'));
 for(const [group,name] of [['unsent','가학생'],['guardianOnly','나학생'],['held','다학생'],['failed','라학생']])assert.equal(list.querySelector('.roster-'+group+' button strong').textContent,name);
 assert.match(list.querySelector('.roster-hall button').title,/수신 완료된 기록 없음/);assert.equal(list.querySelector('.roster-hall h4').textContent,'1관');dom.window.close();
});

test('roster shortcuts are sibling controls, scoped to audience and status; ambiguous IDs and holds cannot send',()=>{
 const dom=new JSDOM('<main id="studentImageModal"><div id="batchRosterStatus"></div><div id="list"></div><div id="rosterDetail"></div><section id="rosterComparison" hidden></section></main>',{runScripts:'outside-only'}),w=dom.window;
 Object.assign(w,{studentCardMode:'message',cardAudience:'guardian',currentSheetName:'11/12',attendanceDateKey:()=> '2026-11-12',getScheduleSessionKey:()=> 'operator',timetableLoginSequence:1,studentImageScheduleMap:{대기:[],실패:[],확인:[],완료:[],동명:[],제외:[],변경:[]},selectedStudentForImage:'실패',refreshStudentImageListSelectionState:()=>{}});
 w.eval(fs.readFileSync('assets/alimtalk-batch-ui.js','utf8'));w.eval(fs.readFileSync('assets/alimtalk-roster.js','utf8'));const list=w.document.getElementById('list');
 w.cardRosterScope=w.rosterKey();w.cardRosterRows=[{name:'대기',studentId:'a',state:'unsent'},{name:'실패',studentId:'b',state:'unsent',failed:true},{name:'확인',studentId:'c',state:'pending'},{name:'완료',studentId:'d',state:'sent'},{name:'동명',studentId:'e',state:'unsent'},{name:'동명',studentId:'f',state:'unsent'},{name:'제외',studentId:'g',state:'unsent',issue:'본인 번호 없음'},{name:'변경',studentId:'h',state:'changed',current:'18:00 과학',comparisons:[{previous:'17:00 과학',relation:'모'},{previous:'17:00 과학',relation:'부'}]}];
 const calls=[];w.openCardRosterAction=(...args)=>calls.push(args);w.drawAlimtalkRoster(list,'');
 const detail=w.document.getElementById('rosterDetail'),pick=name=>list.querySelector('[data-student-name="'+name+'"]').click();
 w.selectStudentImageItem=name=>{w.selectedStudentForImage=name;};
 assert.equal(list.querySelectorAll('.roster-student-action').length,0);
 assert.equal(detail.querySelector('button').getAttribute('aria-label'),'실패 학부모 재발송');detail.querySelector('button').click();
 assert.deepEqual(calls,[['실패','failed']]);
 pick('변경');const comparison=w.document.querySelector('#rosterComparison');assert(!comparison.hidden);assert.deepEqual(Array.from(comparison.querySelectorAll('pre'),p=>p.textContent),['17:00 과학','18:00 과학']);assert.match(comparison.textContent,/모·부/);assert.equal(calls.length,1);detail.querySelector('.roster-student-action').click();
 assert.deepEqual(calls.at(-1),['변경','changed']);
 for(const name of ['동명','제외','완료']){pick(name);assert(comparison.hidden);assert.equal(detail.querySelectorAll('.roster-student-action').length,0);assert(detail.querySelector('.roster-contact-action'));}
 dom.window.close();
});

test('targeted roster refresh keeps other students usable, preserves scroll and ignores late results after audience change',async()=>{
 const dom=new JSDOM('<main id="studentImageModal"><div id="batchRosterStatus"></div><div id="list"></div><div id="rosterDetail"></div><section id="rosterComparison" hidden></section></main>',{runScripts:'outside-only'}),w=dom.window;
 Object.assign(w,{studentCardMode:'message',cardAudience:'student',currentSheetName:'11/12',attendanceDateKey:()=> '2026-11-12',getScheduleSessionKey:()=> 'operator',timetableLoginSequence:1,studentImageScheduleMap:{가학생:[],나학생:[]},selectedStudentForImage:'가학생',refreshStudentImageListSelectionState:()=>{},isStudentImageModalOpen:()=>true});
 w.eval(fs.readFileSync('assets/alimtalk-batch-ui.js','utf8'));w.eval(fs.readFileSync('assets/alimtalk-roster.js','utf8'));const list=w.document.getElementById('list');
 w.cardRosterScope=w.rosterKey();w.cardRosterRows=[{name:'가학생',studentId:'a',state:'unsent'},{name:'나학생',studentId:'b',state:'unsent'}];w.filterStudentImageList=()=>w.drawAlimtalkRoster(list,'');w.filterStudentImageList();list.scrollTop=123;
 const calls=[];let finish;w.cardAlimtalkApi=(action,input)=>{calls.push({action,input});return new Promise(r=>finish=r);};
 try{
 const first=w.reloadCardRoster({studentIds:['a'],submitted:true,background:true});
 assert.equal(w.cardRosterRows[0].state,'pending');assert.equal(list.getAttribute('aria-busy'),'false');assert.equal(list.scrollTop,123);
 w.selectStudentImageItem=name=>{w.selectedStudentForImage=name;};
 list.querySelector('[data-student-name="나학생"]').click();
 assert.equal(w.document.querySelector('#rosterDetail .roster-student-action').getAttribute('aria-label'),'나학생 학생 본인 발송');
 finish({rows:[{name:'가학생',studentId:'a',state:'sent'}]});await first;
 assert.deepEqual(Array.from(w.cardRosterRows,r=>r.state),['sent','unsent']);assert.deepEqual(Array.from(calls[0].input.studentIds),['a']);
 const late=w.reloadCardRoster({studentIds:['a'],background:true});w.cardAudience='guardian';w.cardRosterScope=w.rosterKey();w.cardRosterRows=[{name:'가학생',studentId:'a',state:'unsent'}];
 finish({rows:[{name:'가학생',studentId:'a',state:'sent'}]});await late;assert.equal(w.cardRosterRows[0].state,'unsent');
 }finally{dom.window.close();}
});

test('individual history resolves a fallback on open and retains other receipts when a lookup fails',async()=>{
 const {dom,w,host}=setup(),calls=[];
 const checking={state:'PROCESSING',fallbackResult:'CHECKING'};
 const rows=[{id:'pending',...checking},{id:'ready',...checking},{id:'ordinary',state:'DELIVERED'}];
 const ui=w.TimetableAlimtalkUI.mount({host,context:()=>({studentId:'s',date:sample.date}),api:async(action,input)=>{
  calls.push([action,input.id]);
  if(action==='results')return {results:rows.map(r=>({...r}))};
  assert.equal(action,'reconcile');
  if(input.id==='pending')throw Error('offline');
  return {id:input.id,state:'DELIVERED',fallbackResult:'DELIVERED'};
 }});
 try{
  await ui.showResults();
  assert.deepEqual(calls,[['results',undefined],['reconcile','pending'],['reconcile','ready']]);
  assert.match(host.textContent,/대체 문자 수신 완료/);assert.match(host.textContent,/문자 대체 결과 확인 중/);assert.match(host.textContent,/조회가 지연/);
 }finally{dom.window.close();}
});

test('memo confirmation is saved without sending and survives remount and audience changes',async()=>{
 const {dom,w,host}=setup(),ctx={date:sample.date,studentId:'s1',session:'desk',audience:'guardian'};
 let body='10:00–13:00 / 16:00–19:00',available=true,savedBody='';
 const calls=[],api=async(action,input)=>{
  calls.push(action);if(action==='saveMemoReview'){assert.equal(input.previewId,'p');assert.equal(input.confirmed,true);savedBody=body;return {saved:true};}assert.equal(action,'preview');const t=input.targets[0];
  const id=ctx.audience==='student'?'student':'mother',key=ctx.audience+body;
  const confirmed=savedBody===body,ready=available&&confirmed&&t.recipientIds.join()===id;
  return {previewId:'p',counts:{students:+ready,messages:+ready,numbers:+ready},rows:[{studentId:'s1',text:body,variables:{'#{수업목록}':body},
   choices:available?[{id,relation:id,masked:'***'}]:[],reasons:ready?[]:['보류'],memoReview:{key,confirmed,persisted:confirmed,notes:['확인할 비고']}}]};
 };let ui=w.TimetableAlimtalkUI.mount({host,context:()=>ctx,api});
 try{
  await ui.load();const memo=host.querySelectorAll('fieldset')[1];assert.match(memo.textContent,/확인할 비고/);assert.equal(memo.querySelector('pre').textContent,body);assert(host.querySelector('input').checked);assert(host.querySelector('.send-action').disabled);
  host.querySelector('.memo-approve').click();await new Promise(r=>setTimeout(r,0));
  assert(!host.querySelector('.send-action').disabled);assert.match(host.textContent,/확인 완료 · 저장됨/);assert.equal(calls.filter(a=>a==='saveMemoReview').length,1);
  ui.reset();ctx.audience='student';ui=w.TimetableAlimtalkUI.mount({host,context:()=>ctx,api});await ui.load();
  assert(!host.querySelector('.send-action').disabled);assert.match(host.textContent,/확인 완료 · 저장됨/);
  ui.reset();body+=' 수정';await ui.load();assert(host.querySelector('.send-action').disabled);
  ui.reset();available=false;await ui.load();assert(host.querySelector('.send-action').disabled);
  assert(!calls.includes('send'));
 }finally{dom.window.close();}
});


test('failed memo save never enables send or claims saved confirmation; explicit reload recovers',async()=>{
 const {dom,w,host}=setup();let calls=0;
 const ui=w.TimetableAlimtalkUI.mount({host,context:()=>({studentId:'s1',date:sample.date}),api:async action=>{
  if(action==='saveMemoReview'){calls++;throw Object.assign(Error(),{code:'RESULT_UNCERTAIN'});}
  return {...sample,sendEnabled:true,counts:{students:0,messages:0,numbers:0},rows:[{studentId:'s1',text:'확인 본문',reasons:['시간 메모 확인 필요'],choices:[],memoReview:{key:'k',confirmed:false,persisted:false,notes:['비고']}}]};
 }});
 try{await ui.load();host.querySelector('.memo-approve').click();await new Promise(r=>setTimeout(r,0));assert.equal(calls,1);assert(host.querySelector('.send-action').disabled);assert(!host.textContent.includes('확인 완료 · 저장됨'));assert.match(host.textContent,/저장 결과를 확인하지 못했습니다/);await ui.load();assert(!host.querySelector('.memo-approve').disabled);}finally{dom.window.close();}
});

test('changed roster groups the visible names once per reason using delivered lesson text',()=>{
 const {dom,w}=setup(),{lesson,student,day}=require('./alimtalk-fixture.cjs').fixture();
 const rules=require('../assets/alimtalk-contract.js');
 const science={...lesson,sourceId:'science',subject:'과학',start:'17:00',end:'18:00'};
 const body=(...lessons)=>rules.compose(student,day.date,lessons).text;
 const current=body(lesson,science);
 const changed=(name,previous)=>({name,state:'changed',current,comparisons:[{previous}]});
 const room=body({...lesson,room:'2강의실'},science);
 const order=body({...science,start:lesson.start,end:lesson.end},{...lesson,start:science.start,end:science.end});
 const rows=[changed('가',room),changed('나',order),changed('다',room)];
 w.document.body.innerHTML='<div id="list"></div><div id="batchRosterStatus"></div>';
 Object.assign(w,{cardAudience:'guardian',currentSheetName:'10/28',attendanceDateKey:()=>day.date,getScheduleSessionKey:()=>'',timetableLoginSequence:1,studentImageScheduleMap:{가:[],나:[],다:[]},selectedStudentForImage:'가',selectStudentImageItem:n=>{w.selectedStudentForImage=n;},refreshStudentImageListSelectionState:()=>{}});
 w.eval(fs.readFileSync('assets/alimtalk-batch-ui.js','utf8'));w.eval(fs.readFileSync('assets/alimtalk-roster.js','utf8'));
 w.cardRosterScope=w.rosterKey();w.cardRosterRows=rows;
 const list=w.document.getElementById('list');w.drawAlimtalkRoster(list,'');
 assert.deepEqual([...list.querySelectorAll('.roster-change-cluster')].map(n=>n.textContent),['강의실 변경가다','과목 순서 변경나']);
 w.drawAlimtalkRoster(list,'다');assert.equal(list.querySelector('.roster-student-card').textContent,'강의실 변경다');
 const reason=(props)=>w.rosterChangeType({...rows[0],...props});
 assert.equal(reason({comparisons:[{previous:current}],current:body(lesson),absentSubjects:['과학']}),'absence');
 assert.equal(reason({issue:'중지생 · 이 수업일의 연락처 확인 필요'}),'stop');
 assert.equal(reason({comparisons:[{previous:current.replace(day.date,'2026-10-27')}]}),'wrong');
 assert.equal(reason({comparisons:[]}),'other');
 assert.equal(reason({comparisons:[{previous:room},{previous:order}]}),'mixed');
 dom.window.close();
});

function filteredRosterFixture(){
 const {dom,w}=setup();
 w.document.body.innerHTML=`<main id="studentImageModal">
   <input id="studentImageSearch"><button data-roster-filter="all">전체</button>
   <span class="student-preview-panel-title"></span><span class="student-preview-panel-sub"></span>
   <div id="batchRosterStatus"></div><div id="studentImageList"></div><div id="rosterDetail"></div>
   <div id="cardAlimtalkPanel" hidden></div></main>`;
 for(const f of ['alimtalk-batch-ui.js','alimtalk-roster.js'])w.eval(fs.readFileSync('assets/'+f,'utf8'));
 const html=fs.readFileSync('Index.html','utf8');
 w.eval(html.slice(html.indexOf('      function filterStudentImageList('),html.indexOf('      function getStudentPreviewThemeClass(')));
 const panel=w.document.getElementById('cardAlimtalkPanel');
 panel.scrollIntoView=()=>{};
 Object.assign(w,{studentCardMode:'message',studentCardFilter:'all',cardAudience:'guardian',currentSheetName:'11/25',
  attendanceDateKey:()=> '2026-11-25',getScheduleSessionKey:()=> 'operator',timetableLoginSequence:1,
  isStudentImageModalOpen:()=>true,studentImageScheduleMap:{가학생:[],나학생:[]},selectedStudentForImage:'가학생',
  getStudentCardStatusRecord:()=>({}),refreshStudentImageListSelectionState:()=>{},renderCardMessageReference:()=>{},
  resetCardAlimtalk:()=>{panel.hidden=true;panel.replaceChildren();w.cardBulkUI?.reset();},
  selectStudentImageItem:name=>{w.resetCardAlimtalk();w.selectedStudentForImage=name;}});
 const first={name:'가학생',studentId:'a',state:'unsent'},next={name:'나학생',studentId:'b',state:'unsent'};
 w.cardRosterScope=w.rosterKey();w.cardRosterRows=[first,next];w.rosterFilter='unsent';w.filterStudentImageList();
 return {dom,w,panel,first,next};
}

test('background roster completion preserves contact edits when the student leaves the filter; explicit navigation still selects',async()=>{
 const {dom,w,panel,first,next}=filteredRosterFixture();
 try{
  let finish;w.cardAlimtalkApi=()=>new Promise(resolve=>{finish=resolve;});
  const pending=w.reloadCardRoster({background:true});
  panel.hidden=false;
  const input=w.document.createElement('input');panel.append(input);input.value='편집 중';input.focus();
  finish({rows:[{...first,state:'sent'},next]});await pending;
  assert.equal(w.selectedStudentForImage,first.name);assert.equal(panel.hidden,false);
  assert.equal(input.value,'편집 중');assert.equal(w.document.activeElement,input);
  assert.equal(w.document.querySelector('[data-student-name="가학생"]'),null);
  w.document.querySelector('[data-student-name="나학생"]').click();
  assert.equal(panel.hidden,true);assert.equal(w.selectedStudentForImage,next.name);
  assert.equal(w.document.querySelector('#rosterDetail .roster-student-action').getAttribute('aria-label'),'나학생 학부모 발송');
 }finally{dom.window.close();}
});

test('a fresh preview and receipt update cannot dismiss a quick-send result; returning reconciles filtered details',async()=>{
 const {dom,w,panel,first,next}=filteredRosterFixture();
 try{
  const actions=[];
  w.cardAlimtalkApi=async(action,input)=>{
   actions.push(action);
   if(action==='batchPreview'){
    const rows=[{...first,state:'sent'}];
    w.acceptCardRoster(rows,w.rosterKey(),input.studentIds);
    return {rows,items:[]};
   }
   assert.equal(action,'batchRoster');
   return {rows:[{...first,state:'sent'}]};
  };
  await w.openCardRosterAction(first.name,'unsent');
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(actions,['batchPreview','batchRoster']);
  assert.equal(panel.hidden,false);assert.match(panel.textContent,/현재 발송 가능한 번호가 없습니다/);
  assert.equal(w.selectedStudentForImage,first.name);
  [...panel.querySelectorAll('button')].find(b=>b.textContent==='← 학생 목록').click();
  assert.equal(panel.hidden,true);assert.equal(w.selectedStudentForImage,next.name);
  assert.equal(w.document.querySelector('#rosterDetail .roster-student-action').getAttribute('aria-label'),'나학생 학부모 발송');
 }finally{dom.window.close();}
});

test('background changes keep checked bulk recipients and the bulk title until explicit filter navigation',async()=>{
 const {dom,w,panel,first,next}=filteredRosterFixture();
 try{
  w.cardAlimtalkApi=async(action)=>{
   assert.equal(action,'batchPreview');
   return {rows:[first,next],items:[{...next,ticket:'selected',relation:'모',masked:'010-****-0000',text:'가상 안내'}]};
  };
  w.openCardBulk('unsent');
  await new Promise(r=>setImmediate(r));
  const pick=panel.querySelector('.batch-student-names input');
  pick.click();
  const title=w.document.querySelector('.student-preview-panel-title');
  const previousTitle=title.textContent;
  w.acceptCardRoster([{...first,state:'sent'},next],w.rosterKey());
  assert.equal(panel.hidden,false);assert.equal(title.textContent,previousTitle);
  assert.equal(panel.querySelector('.batch-student-names input'),pick);assert(pick.checked);
  w.document.querySelector('[data-roster-filter="all"]').click();
  assert.equal(panel.hidden,true);
 }finally{dom.window.close();}
});

test('selecting a time-memo hold opens the review once and leaves an active panel alone',()=>{
 const {dom,w}=setup();
 try{
  w.document.body.innerHTML='<div id="list"></div><div id="batchRosterStatus"></div><div id="rosterDetail"></div><div id="cardAlimtalkPanel" hidden></div>';
  const panel=w.document.getElementById('cardAlimtalkPanel'),list=w.document.getElementById('list');
  let opens=0;
  Object.assign(w,{cardAudience:'guardian',currentSheetName:'11/28',attendanceDateKey:()=>sample.date,getScheduleSessionKey:()=>'',timetableLoginSequence:1,studentImageScheduleMap:{가:[],나:[]},selectedStudentForImage:'가',selectStudentImageItem:name=>{w.selectedStudentForImage=name;panel.hidden=true;},refreshStudentImageListSelectionState:()=>{},openCardAlimtalk:results=>{assert.equal(results,false);opens++;panel.hidden=false;}});
  w.eval(fs.readFileSync('assets/alimtalk-roster.js','utf8'));
  w.cardRosterScope=w.rosterKey();w.cardRosterRows=[{name:'가',studentId:'a',state:'unsent'},{name:'나',studentId:'b',state:'unsent',issue:'시간 메모 확인 필요'}];
  w.drawAlimtalkRoster(list,'');assert.equal(opens,0);
  list.querySelector('[data-student-name="나"]').click();assert.equal(opens,1);
  w.drawAlimtalkRoster(list,'',{background:true});assert.equal(opens,1);
 }finally{dom.window.close();}
});

test('approval receipt stays visible while only the approved student is refreshed',async()=>{
 const {dom,w,host}=setup(),calls=[],refreshed=[];
 const ui=w.TimetableAlimtalkUI.mount({host,context:()=>({studentId:'s1',date:sample.date}),
  api:async(action)=>{calls.push(action);if(action==='saveMemoReview')return {saved:true};
   return {...sample,rows:[{...sample.rows[0],memoReview:{notes:['시간 변경 확인'],persisted:false}}]};},
  onMemoSaved:async id=>refreshed.push(id)});
 try{
  await ui.load();await host.querySelector('.memo-approve').onclick();
  assert.deepEqual(calls,['preview','saveMemoReview']);assert.deepEqual(refreshed,['s1']);
  assert.match(host.textContent,/승인 저장 완료/);
 }finally{dom.window.close();}
});

test('held seat shows both names and refreshes the selected student before enabling individual dispatch',async()=>{
 const {dom,w,host}=setup();
 host.innerHTML='<div id="batchRosterStatus"></div><div id="rosterDetail"></div><div id="list"></div>';
 w.eval(fs.readFileSync('assets/alimtalk-roster.js','utf8'));
 const row={name:'가학생',studentId:'a',state:'unsent',issue:'학생 연결 확인 필요',
  repair:{token:'reviewed',rows:[{slot:'17:00 본관 8강의실 수학',previous:'나학생',current:'가학생'}]}};
 const draw=()=>w.drawAlimtalkRoster(host.querySelector('#list'),'');
 const calls=[];
 Object.assign(w,{studentCardMode:'message',cardAudience:'guardian',currentSheetName:'11/30(월)',
  attendanceDateKey:()=> '2026-11-30',getScheduleSessionKey:()=> 'test',timetableLoginSequence:1,
  studentImageScheduleMap:{가학생:[]},selectedStudentForImage:'가학생',isStudentImageModalOpen:()=>true,
  refreshStudentImageListSelectionState:()=>{},filterStudentImageList:draw,
  cardAlimtalkApi:async(action,input)=>{
   calls.push(action);
   if(action==='batchCorrectRowLinks'){assert.equal(input.token,'reviewed');assert.equal(input.studentId,'a');return {};}
   assert.equal(action,'batchRoster');return {rows:[{...row,repair:null,issue:''}]};
  }});
 w.cardRosterScope=w.rosterKey();w.cardRosterRows=[row];draw();
 const detail=host.querySelector('#rosterDetail');
 assert.match(detail.textContent,/17:00 본관 8강의실 수학 · 기존 연결 나학생 → 현재 원본 가학생/);
 await [...detail.querySelectorAll('button')].find(b=>b.textContent==='원본대로 학생 연결 정정').onclick();
 assert.deepEqual(calls,['batchCorrectRowLinks','batchRoster']);
 assert(detail.querySelector('[aria-label="가학생 학부모 발송"]'));
 assert.match(detail.textContent,/정정했습니다/);
 dom.window.close();
});

test('a sole verified number is ready in a single preview request and both channels display the exact text',async()=>{
 const {dom,w,host}=setup(),calls=[],recipient={id:'mother',relation:'모',masked:'010-****-0000'};
 const text='수학 16:30–18:30\n17:00 도착 가능\n수업 문의';
 const ui=w.TimetableAlimtalkUI.mount({host,context:()=>({studentId:'s1',date:sample.date,audience:'guardian'}),
  api:async(action,input)=>{calls.push({action,input});return {...sample,rows:[{...sample.rows[0],choices:[recipient],recipients:[recipient],text}]};}});
 await ui.load();
 assert.deepEqual(calls.map(c=>c.action),['preview']);assert.equal(calls[0].input.selectOnlyRecipient,true);
 assert.equal(host.querySelector('.notice-message').textContent,text);assert(host.querySelector('input:checked'));
 const sms=w.TimetableAlimtalkUI.messagePreview(text,'LMS');
 assert.equal(sms.querySelector('.notice-strip').textContent,'문자 메시지');assert.equal(sms.querySelector('.notice-inquiry'),null);
 dom.window.close();
});

test('a student added after the snapshot is searchable only as a read-only live check for the current grid',()=>{
 const dom=new JSDOM('<main id="studentImageModal"><div id="batchRosterStatus"></div><div id="list"></div><div id="rosterDetail"></div></main>',{runScripts:'outside-only'}),w=dom.window;
 const data={version:'v2'},sheet='11/12',calls=[];
 Object.assign(w,{studentCardMode:'message',cardAudience:'guardian',currentSheetName:sheet,attendanceDateKey:()=> '2026-11-12',getScheduleSessionKey:()=> 'operator',timetableLoginSequence:1,
  lastSuccessfulSchedule:{sheet,session:'operator',data},lastData:data,snapshotView:null,studentImageScheduleMap:{기존학생:[{status:'정규'}],추가학생:[{school:'가상중2',status:'보강'}],특이사항:[{}],'ㅈ':[{status:'정규'}]},
  selectedStudentForImage:'추가학생',refreshStudentImageListSelectionState:()=>{},resetCardAlimtalk:()=>{},renderCardMessageReference:()=>{}});
 w.eval(fs.readFileSync('assets/alimtalk-roster.js','utf8'));
 const list=w.document.getElementById('list'),detail=w.document.getElementById('rosterDetail');
 w.setCardNoticeSource=mode=>calls.push(mode);
 w.cardRosterRows=[{name:'기존학생',state:'sent',studentId:'s1'}];w.cardRosterScope=w.rosterKey();
 const entry={snapshotDiffers:true,rows:w.cardRosterRows};w.cardRosterCache.set(w.rosterKey(),entry);
 w.drawAlimtalkRoster(list,'추가');
 assert.equal(list.querySelector('.roster-held button strong').textContent,'추가학생');
 assert.match(detail.textContent,/스냅샷에 없는 학생/);
 assert.equal(w.rosterStudentId(),null);
 assert.equal(detail.querySelectorAll('.roster-student-action,.roster-contact-action').length,0);
 detail.querySelector('.roster-live-action').click();assert.deepEqual(calls,['live']);
 assert.equal(w.cardRosterRows.length,1);
 w.drawAlimtalkRoster(list,'');assert.equal(list.querySelectorAll('[data-student-name]').length,2);
 for(const change of [()=>{w.snapshotView={sheet};},()=>{w.snapshotView=null;w.lastData={version:'old'};},()=>{w.lastData=data;entry.snapshotDiffers=false;}]){
  change();w.drawAlimtalkRoster(list,'추가');assert.equal(list.querySelectorAll('[data-student-name]').length,0);
 }
 dom.window.close();
});
