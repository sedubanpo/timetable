const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {test} = require('node:test');

const fragment = fs.readFileSync('scripts/handoff-bridge.fragment.js', 'utf8');
const origin = 'https://sedubanpo.github.io';
function fixture() {
  let listener;
  const messages = [], requests = [];
  const frame = {contentWindow:{postMessage:(m,target) => {assert.equal(target, origin); messages.push(m);}}};
  const auth = {currentUser:{uid:'teacher',getIdToken:async () => 'test-token'}};
  const ctx = {
    window:{addEventListener:(_,fn) => {listener = fn;}},
    authState:{loggedIn:true,isLookup:false},getScheduleSessionKey:() => 'session',
    currentSheetName:'12/7(월)',attendanceDateKey:sheet => {assert.equal(sheet,'12/7(월)'); return '2026-12-07';},
    getLiveFirebaseAuth:async () => auth, AbortController, AbortSignal, setTimeout, clearTimeout, clearInterval,
    fetch:async (url, options) => {
      requests.push(JSON.parse(options.body));
      assert.equal(url,'https://asia-northeast3-fir-lms-prod.cloudfunctions.net/timetableHandoffApi');
      assert.equal(options.headers.Authorization, 'Bearer test-token');
      return {status:200,json:async () => ({ok:true})};
    }
  };
  vm.runInNewContext(fragment,ctx);
  ctx.handoffFrame = frame;
  ctx.handoffSession = 'session';
  function send(data = {id:'1',body:{action:'identity'}}, properties = {}) {
    return listener({source:frame.contentWindow,origin,data:{channel:'timetable-handoff',...data},...properties});
  }
  return {ctx,auth,send,frame,requests,messages};
}

test('the two entry points contain the deployed bridge', () => {
  for (const file of ['Index.html','docs/index.html']) assert(fs.readFileSync(file,'utf8').includes(fragment),file);
});
test('the current frame opens the date selected on the timetable', async () => {
  const {send,ctx,requests,messages} = fixture();
  await send({type:'ready'});
  assert.equal(messages[0].date,'2026-12-07');
  await send(undefined,{source:null});
  await send(undefined,{origin:'https://unrelated.example'});
  assert.equal(requests.length,0);
  await send();
  assert.equal(messages.at(-1).result.ok,true);
  ctx.authState.isLookup = true;
  await send();
  assert.equal(requests.length,1);
  assert.equal(ctx.handoffFrame,null);
});
test('a closed frame with a delayed token cannot dispatch the pending write', async () => {
  const {send,ctx,auth,requests} = fixture();
  let release, notify;
  const started = new Promise(resolve => {notify = resolve;});
  auth.currentUser.getIdToken = () => new Promise(resolve => {release = resolve; notify();});
  const pending = send({id:'2',body:{action:'saveDraft'}});
  await started;
  ctx.disposeTimetableHandoff();
  release('test-token');
  await pending;
  assert.equal(requests.length,0);
});
test('a replaced account cannot reuse an open frame', async () => {
  const {auth,send,ctx,requests} = fixture();
  await send();
  auth.currentUser = {uid:'another',getIdToken:async () => 'another-token'};
  await send({id:'2',body:{action:'submit'}});
  assert.equal(requests.length,1);
  assert.equal(ctx.handoffFrame,null);
});
test('validation and transport errors are distinguishable even for non-JSON authorization failures', async () => {
  const {send,ctx,messages} = fixture();
  for (const [status,code,expected] of [[400,'OVERLAP','OVERLAP'],[400,'INVALID_DATE','INVALID_DATE'],[404,'NOT_FOUND','NOT_FOUND'],[409,'NOT_ON_ROSTER','NOT_ON_ROSTER'],[409,'LINK_CHANGED','LINK_CHANGED'],[503,'backend detail','UNAVAILABLE'],[403,null,'FORBIDDEN'],[401,null,'UNAUTHORIZED']]) {
    ctx.fetch = async () => ({status,json:async () => {if(!code) throw Error(); return {ok:false,error:code};}});
    await send();
    assert.equal(messages.at(-1).error,expected);
  }
});
const day='2027-01-02',hoursApi='https://asia-northeast3-fir-lms-prod.cloudfunctions.net/timetableTeacherHoursApi';
const row={date:day,assigned:2,state:'empty'};
function reminders(){
  const {ctx,auth,send,messages}=fixture(),shown=[],calls=[];
  ctx.showHoursReminder=(dates,choose)=>shown.push({dates:Array.from(dates),choose});
  const started=[];
  ctx.openTimetableHandoff=date=>started.push(date);
  ctx.fetch=async(url,opts)=>{
    assert.equal(url,hoursApi);assert.equal(opts.headers.Authorization,'Bearer test-token');
    assert.equal(opts.redirect,'error');assert.equal(opts.cache,'no-store');
    const b=JSON.parse(opts.body);calls.push(b);
    const today='2027-01-03';
    const result=b.action==='hoursDue'?{ok:true,today,dates:[row,
      {date:today,assigned:1,state:'draft'}, {...row,date:'2027-01-01'},{...row,assigned:0},{...row,state:'applied'},
      {...row,state:'submitted'},{...row,state:'checking'},{...row,state:'returned'}]}:{ok:true};
    return {ok:true,status:200,json:async()=>result};
  };
  return {ctx,auth,send,messages,shown,calls,started};
}

test('login reminder excludes today, unassigned and submitted days, and reappears on each visit',async()=>{
  const {ctx,shown,calls,started}=reminders();
  for(const state of [{loggedIn:false},{loggedIn:true,isLookup:true},{loggedIn:true,isMaster:true}]){
    ctx.authState=state;
    await ctx.checkHoursOnEntry();
  }
  assert.equal(calls.length,0);
  ctx.authState={loggedIn:true};
  await ctx.checkHoursOnEntry();await ctx.checkHoursOnEntry();
  assert.equal(shown.length,2);assert.deepEqual(shown[1].dates,[row]);
  shown[0].choose(day);assert.equal(started.length,0);
  shown[1].choose(day);assert.deepEqual(started,[day]);
  ctx.handoffDialog={open:true};
  await ctx.checkHoursOnEntry();
  assert.equal(shown.length,2);
});

test('empty months do not hide older assignments and malformed cursors cannot loop',async()=>{
  const {ctx}=reminders();
  let reads=0;
  const actual=await ctx.collectHoursDue(async b=>{
    reads++;assert(reads<=3);
    return {today:'2027-03-02',dates:b?[row]:[],before:'2027-02-01'};
  });
  assert.equal(reads,2);assert.deepEqual(Array.from(actual),[row]);
  assert.equal((await ctx.collectHoursDue(async()=>({today:'2027-01-02',dates:[],before:'2027-01-01'}))).length,0);
  assert.equal((await ctx.collectHoursDue(async()=>({today:'2027-01-02',dates:[row,{...row,date:'2027-01-01'}]}))).length,0);
  assert.equal((await ctx.collectHoursDue(async()=>({today:'2027-01-03',dates:Array.from({length:7},()=>row)}))).length,5);
});

test('a delayed reminder cannot survive sign-out, an account change or a missing service',async()=>{
  const {ctx,auth,calls,shown}=reminders();
  let release,notify;
  const started=new Promise(resolve=>notify=resolve);
  auth.currentUser.getIdToken=()=>new Promise(resolve=>{release=resolve;notify();});
  const checking=ctx.checkHoursOnEntry();
  await started;
  ctx.resetHoursReminder();release('test-token');await checking;
  assert.equal(calls.length,0);assert.equal(shown.length,0);
  auth.currentUser.getIdToken=async()=>'test-token';
  ctx.fetch=async()=>{throw Error('offline');};
  await ctx.checkHoursOnEntry();
  assert.equal(shown.length,0);
  ctx.fetch=async()=>{
    auth.currentUser={uid:'replacement'};
    return {ok:true,json:async()=>({ok:true,today:'2027-01-03',dates:[row]})};
  };
  await ctx.checkHoursOnEntry();assert.equal(shown.length,0);
});

test('hours use the separate authenticated endpoint and reminder date without changing the timetable day',async()=>{
  const {ctx,send,messages,calls}=reminders();
  ctx.handoffStartDate='2026-12-06';
  await send({type:'ready'});
  assert.equal(messages[0].enableTeacherHours,true);assert.equal(messages[0].openHours,true);
  assert.equal(messages[0].date,'2026-12-06');assert.equal(ctx.currentSheetName,'12/7(월)');
  for(const action of ['hoursMatch','hoursProfile','hoursInspect','hoursDay','hoursImport','hoursSubmit','hoursReview','hoursApply']){
    await send({id:'r'+calls.length,body:{action}});
    assert.deepEqual(calls.at(-1),{action});assert.equal(messages.at(-1).result.ok,true);
  }
  ctx.fetch=async()=>({status:403,json:async()=>({ok:false,error:'INTRANET_DENIED'})});
  await send({id:'403',body:{action:'hoursPreview'}});
  assert.equal(messages.at(-1).error,'INTRANET_DENIED');
});
test('outer teacher selection is only a display hint for the administrator',async()=>{
  const {ctx,messages,send}=fixture();
  ctx.getAdminSelectedTeacher=()=>'윤가람';
  await send({type:'ready'});
  assert.equal(messages[0].previewTeacher,'');
  ctx.authState.isMaster=true;
  await send({type:'ready'});
  assert.equal(messages[1].previewTeacher,'윤가람');
});

test('only a matching Hub account and parent open the requested teaching day, cold and warm',async()=>{
  const {ctx,send,messages,requests}=fixture();
  const acks=[],opened=[],nonce='n'.repeat(43);
  const source={postMessage:(m,target)=>{assert.equal(target,origin);acks.push(m);}};
  Object.assign(ctx.window,{parent:source,location:{href:origin+'/timetable/?hub_nonce='+nonce}});
  ctx.URL=URL;
  ctx.Date=class extends Date {static now(){return Date.parse('2027-01-18T11:00:00Z');}};
  ctx.openTimetableHandoff=d=>opened.push(d);
  const req={channel:'sedu-hours-v1',type:'open',requestId:'1',uid:'teacher',date:'2027-01-16',nonce};
  await send(req);await send(req,{source,origin:'https://other.invalid'});
  for(const change of [{uid:'other'},{nonce:'x'.repeat(43)},{date:'2027-01-01'},{date:'2027-01-19'},{date:'2027-01-32'}])
    await send({...req,...change},{source});
  ctx.authState.isMaster=true;await send(req,{source});ctx.authState.isMaster=false;
  assert.deepEqual(acks,[]);assert.deepEqual(opened,[]);
  await send(req,{source});
  assert.deepEqual(opened,[req.date]);
  ctx.handoffDialog={open:true};
  await send({...req,date:'2027-01-17'},{source});
  assert.equal(messages[0].type,'openHours');assert.equal(messages[0].date,'2027-01-17');
  assert.equal(acks.length,2);assert.equal(acks[0].type,'opened');
  assert.deepEqual(requests,[]);
});
