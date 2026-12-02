'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const html = fs.readFileSync('docs/handoff.html', 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function inbox(role = {admin:false, canReviewHandoffs:true}) {
  const elements = new Map(), calls = [], handlers = {};
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      value:id==='stateFilter'?'all':'', innerHTML:'', textContent:'', hidden:false, disabled:false,
      classList:{add(){},remove(){},toggle(){}}, setAttribute(){}, addEventListener(){},
      showModal(){}, close(){}, querySelectorAll(){return [];}
    });
    return elements.get(id);
  }
  let reply;
  const ctx = {
    document:{getElementById:element}, window:{addEventListener:(type,fn)=>handlers[type]=fn},
    parent:{postMessage(){}}, setTimeout, clearTimeout, role,
    fixtureRpc:async body=>{calls.push(body);return reply(body);}
  };
  vm.createContext(ctx);
  const run = code=>vm.runInContext(code,ctx);
  run(script);
  run("identity=role;rpc=fixtureRpc;day='2026-12-02';setLocked(false);");
  return {run, element, calls, ctx, handlers, respond:fn=>reply=fn};
}

function submission(uid, state='미확인') {
  const latest={number:1,time:1,state,statusRevision:0,operationId:'operation-'+uid};
  return {uid,teacher:'강사'+uid,latest,version:{...latest,rows:[{id:1,name:'학생'+uid,start:600,end:680,type:'개별',note:''}],subjects:{10:'수학'}}};
}

test('desk can open inbox independent of privileged admin, reads only requested date and full version before status', async()=>{
  const p=inbox(), a=submission('A');
  let fail=false;
  p.respond(body=>{
    if(body.action==='list')return {items:[a]};
    if(body.action==='versions'){if(fail)throw Error('offline');return {versions:[a.version]};}
    if(body.action==='status')return {version:{...a.version,state:body.state,statusRevision:1}};
    throw Error('unexpected '+body.action);
  });
  await p.run("setMode('admin')");
  assert.deepEqual(p.calls.map(b=>b.action),['list','versions']);
  assert.match(p.element('board').innerHTML,/학생A/);
  assert.equal(p.element('done').disabled,false);
  await p.element('review').onclick();
  assert.equal(p.run('currentVersion().state'),'확인 중');
  assert.equal(p.element('review').disabled,true);
  assert.match(p.element('receipts').innerHTML,/확인 중/);
  fail=true;p.element('date').value='2026-12-03';p.element('date').onchange();
  await new Promise(setImmediate);
  assert.deepEqual(p.calls.slice(-2).map(b=>[b.action,b.date]),[['list','2026-12-03'],['versions','2026-12-03']]);
  assert.equal(p.element('date').value,'2026-12-03');
  assert.doesNotMatch(p.element('board').innerHTML,/학생A/);
  assert.equal(p.element('done').disabled,true);
  assert.equal(p.element('review').disabled,true);
  assert.equal(p.run('currentVersion()'),null);
  const before=p.calls.length;await p.run("changeStatus('반영 완료')");assert.equal(p.calls.length,before);
  assert.match(p.element('status').textContent,/새로고침/);
  assert.equal(p.element('saveRetry').hidden,true);
  fail=false;await p.element('refreshInbox').onclick();assert.equal(p.element('done').disabled,false);
});

test('status conflict clears stale version and refresh restores all pages and immutable older versions',async()=>{
  const p=inbox(), a=submission('A'), b=submission('B');
  let state='미확인';
  const a2={...a.version,number:2,operationId:'operation-A2'};
  p.respond(req=>{
    if(req.action==='list')return req.cursor?{items:[b]}:{items:[{...a,latest:a2}],cursor:'A'};
    if(req.action==='versions')return {versions:req.uid==='B'?[b.version]:[{...a2,state},a.version]};
    if(req.action==='status')throw Error('CONFLICT');
    throw Error('unexpected action');
  });
  await p.run("setMode('admin')");
  assert.equal(p.run('currentVersion().number'),2);
  assert.equal(p.element('receiptCount').textContent,'2건');
  await p.element('done').onclick();assert.equal(p.element('done').disabled,true);
  assert.match(p.element('status').textContent,/다른 직원/);
  assert.doesNotMatch(p.element('status').textContent,/초안/);
  assert.equal(p.element('reloadDraft').hidden,true);
  state='반영 완료';
  await p.element('refreshInbox').onclick();
  assert.equal(p.run('currentVersion().state'),state);assert.equal(p.element('done').disabled,true);
  p.element('versions').value='1';p.element('versions').onchange();assert.equal(p.run('currentVersion().state'),'미확인');
  await p.run("selectReceipt('B')");assert.match(p.element('board').innerHTML,/학생B/);
  p.element('teacherSearch').value='없는 강사';p.element('teacherSearch').oninput();assert.equal(p.run('selected'),'');
  assert.equal(p.element('done').disabled,true);
});

test('teacher cannot enter staff inbox and failed own draft does not block desk reviewers',async()=>{
  const t=inbox({admin:false,canReviewHandoffs:false});await t.run("setMode('admin')");
  assert.equal(t.run('mode'),'teacher');assert.equal(t.calls.length,0);
  const p=inbox();
  p.respond(b=>{if(b.action==='draft')throw Error('UNAVAILABLE');if(b.action==='list')return {items:[]};throw Error(b.action);});
  await assert.rejects(p.run("loadDay('2026-12-02')"));
  assert.equal(p.element('adminTab').disabled,false);
  await p.element('adminTab').onclick();
  assert.equal(p.run('mode'),'admin');
  assert.deepEqual(p.calls.map(x=>x.action),['draft','list']);
  assert.equal(p.element('done').disabled,true);
});

test('late date response cannot overwrite newer list or enable actions during its request',async()=>{
  const p=inbox(), old=submission('A'), latest=submission('B');
  let resolveOld, resolveNew;
  p.run("mode='admin';");
  p.respond(b=>{
    if(b.action==='list')return new Promise(resolve=>{if(b.date==='2026-12-02')resolveOld=resolve;else resolveNew=resolve;});
    if(b.action==='versions')return {versions:[latest.version]};
    throw Error(b.action);
  });
  const older=p.run('loadInbox()');
  const newer=p.run("day='2026-12-03';loadInbox()");
  resolveOld({items:[old]});await older;
  assert.equal(p.run('locked'),true);
  assert.equal(p.element('done').disabled,true);
  resolveNew({items:[latest]});await newer;
  assert.equal(p.run('locked'),false);assert.match(p.element('board').innerHTML,/학생B/);
  assert.doesNotMatch(p.element('receipts').innerHTML,/강사A/);
  assert.deepEqual(p.calls.map(b=>b.action),['list','list','versions']);
});
