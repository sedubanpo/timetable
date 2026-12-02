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
    getLiveFirebaseAuth:async () => auth, AbortController, setTimeout, clearTimeout, clearInterval,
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
