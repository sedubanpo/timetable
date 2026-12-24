'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {handle}=require('./teacher-confirmations');
const {attendance}=require('./teacher-changes');
const {parseSnapshot}=require('./alimtalk-grid');
const rules=require('./alimtalk-contract');
const date='2026-12-24',sheet='12/24(목)',secret='only-for-tests'.repeat(4);
const instructor={uid:'uid-one',name:'강하늘',role:'TEACHER',full:false};
const admin={uid:'uid-manager',name:'관리',role:'ADMIN',full:true};
const another={...instructor,uid:'uid-two',role:'INSTRUCTOR'};
const fixture=(t,two=false)=>{
  let now=Date.parse(date+'T02:00Z');
  t.mock.method(Date,'now',()=>now);
  function grid(status,other='정규',version='v1',second='정규'){
    const snap={date,sheet,capturedAt:now,schema:1,owners:{},rooms:{},data:{version,headers:['1관 2강의실','2관 2강의실'],grid:{}}};
    for(let h=8;h<=23;h++) {
      snap.data.grid[h]=[h===17&&status?['개별 수학 강하늘T','가학생 가상고1 '+status]:[],
        h===16?['개별 국어 김나래T','나학생 가상고1 '+other]:[]];
      snap.owners[h]=[h===17&&status?['강하늘']:[],h===16?['김나래']:[]];
      if(h===17&&two&&status)snap.data.grid[h][0].push('다학생 가상고1 '+second);
    }
    return parseSnapshot(snap,now,{},attendance);
  }
  const records=grid('정규').entries.map((entry,i)=>{
    const student={name:entry.sourceName,id:'student-'+i,mappingVerified:true};
    const msg=rules.compose(student,date,[{...entry.lesson,studentId:student.id}]);
    return {date,academyId:'banpo',studentId:student.id,kind:'daily-lessons',state:'DELIVERED',variables:msg.variables,createdAt:now-30000};
  });
  let source=grid('결석예고'),reads=[],writes=0;
  const stored=new Map(),details=new Map();
  const users=[
    ['uid-one',{role:'TEACHER',name:instructor.name}],
    ['uid-two',{role:'INSTRUCTOR'}],
    ['uid-three',{role:'TEACHER'}],
    ['uid-disabled',{role:'TEACHER',name:instructor.name,disabled:true}],
    ['uid-retired',{role:'TEACHER',name:instructor.name,employmentStatus:'퇴사'}],
    ['uid-denied',{role:'TEACHER',name:instructor.name}],
    ['uid-manager',{role:'ADMIN',name:instructor.name}]
  ];
  const get=(id,store)=>({id,exists:store.has(id),data:()=>store.get(id)});
  const db={
    collection(name){
      if(name==='users')return {
        where(...args){assert.deepEqual(args,['status','==','ACTIVE']);return this;},
        select(...fields){assert(!fields.includes('loginId'));return this;},
        limit(){return this;},
        async get(){return {size:users.length,docs:users.map(([id,u])=>({id,data:()=>({...u,status:'ACTIVE'})}))};}
      };
      if(name==='userProfiles'||name==='userAppAccess')return {doc:id=>({name,id})};
      assert.equal(name,'liveTimetableTeacherConfirmations');
      return {doc:day=>({collection(key){
        assert.equal(key,'accounts');
        return {
          doc:id=>({id:day+id,get:async()=>get(day+id,stored),collection:key=>{
            assert.equal(key,'details');
            return {doc:at=>({id:at,path:day+id+'/'+at})};
          }}),
          limit(){return this;},
          async get(){return {size:stored.size,docs:[...stored.keys()].filter(k=>k.startsWith(day)).map(k=>({...get(k,stored),id:k.slice(10)}))};}
        };
      }})};
    },
    getAll(...refs){
      if(refs[0].path)return refs.map(ref=>({...get(ref.path,details),id:ref.id})).reverse();
      assert(refs.pop().fieldMask);
      return refs.map(({name,id})=>({id,data:()=>name==='userProfiles'?(id==='uid-two'?{displayName:instructor.name}:{}):
        id==='uid-three'?{instructorName:'김나래'}:id==='uid-denied'?{apps:{liveTimetable:false}}:{}}));
    },
    runTransaction(fn){return fn({get:ref=>ref.get(),set(ref,data){
      if(ref.path)details.set(ref.path,structuredClone(data));
      else {writes++;stored.set(ref.id,structuredClone(data));}
    },delete(ref){details.delete(ref.path);}});}
  };
  const reader=async args=>{reads.push(args);return {source,records};};
  const request=(who,action,extra={})=>handle(db,who,{action,sheet,version:source.revision,...extra},'',secret,reader);
  const view=(who=instructor,extra={})=>request(who,'teacher_changes',{includeConfirmation:true,includeHistory:true,...extra});
  const mark=(revision,who=instructor,extra={})=>request(who,'teacher_confirmation_mark',{revision,...extra});
  const status=(who=admin)=>request(who,'teacher_confirmation_status');
  const detail=(detailKey,who=admin,extra={})=>request(who,'teacher_confirmation_detail',{detailKey,...extra});
  return {view,mark,request,status,reads,stored,users,records,detail,details,writes:()=>writes,tick:(ms=1000)=>now+=ms,
    change:(...args)=>{source=grid(...args);},setTime:ms=>{source.capturedAt=ms;}};
};
test('each account and date is isolated, duplicate names never inherit another acknowledgement',async t=>{
  const f=fixture(t),a=await f.view(),b=await f.view(another);
  assert.equal(a.changes.length,1);assert.notEqual(a.revision,b.revision);
  assert.equal(a.confirmedAt,null);
  assert.equal((await f.mark(a.revision,another)).stale,true);
  assert.equal(f.writes(),0);
  const at=f.tick(),saved=await f.mark(a.revision);
  assert.equal(saved.confirmedAt,at);assert.equal(f.reads.at(-1).fresh,true);
  f.tick();
  assert.deepEqual(await f.mark(a.revision),saved);
  assert.equal(f.writes(),1);
  assert.equal((await f.view()).confirmedAt,at);assert.equal((await f.view(another)).confirmedAt,null);
  const before=f.reads.length;
  const poll=(who=instructor,day=sheet)=>f.request(who,'teacher_confirmation_read',{revision:a.revision,sheet:day});
  assert.equal((await poll()).confirmedAt,at);
  assert.equal((await poll(another)).confirmedAt,null);
  assert.equal((await poll(instructor,'12/25(금)')).confirmedAt,null);
  assert.equal(f.reads.length,before,'polling never exports a grid');
  assert.doesNotMatch(JSON.stringify([...f.stored]),/강하늘|uid-|가학생|수학|결석|가상고|student-/);
});
test('summary uses each instructor’s UID, access flags and current projection even before first login',async t=>{
  const f=fixture(t);
  const {revision}=await f.view();
  const {confirmedAt}=await f.mark(revision);
  const n=f.reads.length;
  const status=await f.status();
  assert.equal(f.reads.length,n+1);
  assert.deepEqual(status.rows.map(r=>[r.teacher,r.changeCount,r.confirmedAt]),
    [['강하늘',1,confirmedAt],['강하늘',1,null],['김나래',0,null]]);
  assert.deepEqual(status.unlinked,[]);
  assert.doesNotMatch(JSON.stringify(status),/uid-|가학생|나학생|수학|student-|revision|signature|variables/);
  assert.deepEqual(await f.status({...admin,role:'STAFF'}),status);
  const preview=await f.view(admin,{teacher:instructor.name});
  assert(!('confirmedAt' in preview));
  assert.equal(f.writes(),1);
  f.tick();f.change('');
  assert.equal((await f.status()).rows[0].changeCount,1,'removed classes remain in scope');
  assert.deepEqual(status.excludedManagers,[],'a separate instructor account is still confirmable');
  f.users.splice(0,f.users.length-1);
  const assignedManager=await f.status();
  assert.deepEqual(assignedManager.excludedManagers,[instructor.name]);
  assert.deepEqual(assignedManager.unlinked,['김나래']);
  assert.deepEqual(assignedManager.rows,[]);
  f.users.length=0;
  assert.equal((await f.status()).rows.length,0);
  assert.deepEqual(new Set((await f.status()).unlinked),new Set(['김나래','강하늘']));
});
test('roles, forged claims and invalid sheets are refused before saving',async t=>{
  const f=fixture(t),{revision}=await f.view();
  for(const who of [admin,{...admin,role:'STAFF'},{...instructor,role:'DESK'},{role:'LOOKUP',full:true},{...instructor,uid:null}]) {
    await assert.rejects(f.mark(revision,who),{code:'FORBIDDEN'});
    await assert.rejects(f.request(who,'teacher_confirmation_read',{revision}),{code:'FORBIDDEN'});
  }
  for(const who of [instructor,another,{...admin,role:'STAFF',full:false},{...admin,role:'LOOKUP'}])
    await assert.rejects(f.status(who),{code:'FORBIDDEN'});
  for(const extra of [{teacher:'강하늘'},{uid:'uid-two'},{accountId:'uid-two'},{confirmedAt:0}])
    await assert.rejects(f.mark(revision,instructor,extra),{code:'FORBIDDEN'});
  await assert.rejects(f.mark('bad'),{code:'INVALID_ACTION'});
  await assert.rejects(f.mark(revision,instructor,{sheet:'12/24(목) 가안'}));
  assert.equal(f.reads.length,1);assert.equal(f.writes(),0);
});
test('new revision requires reconfirmation, unrelated changes retain it, old requests cannot undo later confirmations',async t=>{
  const f=fixture(t),a=await f.view();
  const first=await f.mark(a.revision);
  f.tick();f.change('결석예고','보강','v2');
  assert.equal((await f.view()).confirmedAt,first.confirmedAt);
  assert.equal((await f.mark(a.revision,instructor,{version:'v1'})).stale,true);
  f.tick();f.change('지각','보강','v3');
  const b=await f.view();
  assert.equal(b.confirmedAt,null);
  assert.equal((await f.mark(a.revision)).stale,true);
  const row=(await f.status()).rows[0];
  assert.equal(row.confirmedAt,null);
  assert.deepEqual(row.previous,[{confirmedAt:first.confirmedAt,changeCount:1}]);
  const current=await f.mark(b.revision);
  assert(current.confirmedAt>first.confirmedAt);
  f.change('결석예고');f.setTime(first.confirmedAt);
  assert.equal((await f.mark(a.revision)).stale,true);
  f.tick();f.change('정규');
  const none=await f.view();
  assert.equal(none.changes.length,0);
  assert.equal((await f.mark(none.revision)).stale,true);
  assert.equal(f.writes(),2);
});
test('an invalid or inaccessible receipt never hides a change or produces a false positive',async t=>{
  const f=fixture(t),{revision}=await f.view();
  await f.mark(revision);
  f.stored.values().next().value.confirmedAt+=1000;
  const state=await f.view();
  assert.equal(state.changes.length,1);assert.equal(state.confirmationUnavailable,true);
  assert(!state.confirmedAt);
  await assert.rejects(f.mark(revision),{code:'UNAVAILABLE'});
  const row=(await f.status()).rows[0];
  assert.equal(row.unavailable,true);assert.equal(row.confirmedAt,null);
});

test('drill-down is manager-only, revalidates the active instructor and isolates date and same-name accounts',async t=>{
  const f=fixture(t),{revision}=await f.view();
  const before=await f.status();
  const [first,second,none]=before.rows;
  assert(first.detailKey&&second.detailKey&&first.detailKey!==second.detailKey);
  assert(!none.detailKey);
  for(const role of ['TEACHER','INSTRUCTOR','STAFF','LOOKUP','DESK']) {
    await assert.rejects(f.detail(first.detailKey,{...instructor,role}),{code:'FORBIDDEN'});
  }
  for(const extra of [{teacher:'강하늘'},{uid:'uid-one'},{accountId:'u'},{sheet:'12/25(금)'},{detailKey:'?'},{detailKey:'x'.repeat(43)}]) {
    await assert.rejects(f.detail(first.detailKey,admin,extra),{code:'FORBIDDEN'});
  }
  assert.equal(f.reads.length,2);
  const pending=await f.detail(first.detailKey);
  assert.equal(pending.checks.length,0);
  assert.equal(pending.changes.length,1);assert.equal(pending.changes[0].name,'가학생');
  assert.equal(pending.changes[0].before[0].status,'정규');
  assert.equal(pending.changes[0].after[0].status,'결석예고');
  assert.equal(f.writes(),0);
  assert.doesNotMatch(JSON.stringify(pending),/uid-|김나래|나학생|student-|signature|variables|revision|phone|가상고|#\{/);
  const saved=await f.mark(revision);
  assert.equal((await f.detail(first.detailKey,{...admin,role:'STAFF'})).confirmedAt,saved.confirmedAt);
  assert.equal((await f.detail(second.detailKey)).confirmedAt,null);
  assert.equal(f.details.size,1);
  assert.doesNotMatch(JSON.stringify([...f.details]),/강하늘|가학생|정규|결석|수학|uid-|student-/);
  f.users[0][1].employmentStatus='퇴사';
  await assert.rejects(f.detail(first.detailKey),{code:'FORBIDDEN'});
  assert.equal(f.writes(),1);
});
test('two changed students, only one changes again, then a recheck and a return to baseline',async t=>{
  const f=fixture(t,true);
  f.change('결석예고','정규','v2','보강');
  const active=await f.view();
  assert.equal(active.changes.length,2);
  const key=(await f.status()).rows[0].detailKey;
  const first=await f.mark(active.revision);
  const original=await f.detail(key);
  assert.equal(original.checks[0].items.length,2);
  assert(original.changes.every(c=>c.confirmedAt===first.confirmedAt));
  f.tick();f.change('지각','정규','v3','보강');
  const partial=await f.detail(key);
  assert.equal(partial.confirmedAt,null);
  const c=partial.changes.find(c=>c.name==='가학생');
  assert.equal(c.lastConfirmed.at,first.confirmedAt);
  assert.equal(c.lastConfirmed.after[0].status,'결석예고');
  assert.equal(c.after[0].status,'지각');
  assert(!c.confirmedAt);
  assert.equal(partial.changes.find(c=>c.name==='다학생').confirmedAt,first.confirmedAt);
  assert.equal(partial.checks[0].items.find(c=>c.name==='가학생').after[0].status,'결석예고');
  const b=await f.view(),second=await f.mark(b.revision);
  await f.mark(b.revision);
  assert.equal(f.details.size,2);
  f.tick();f.change('정규','정규','v4');
  const unchanged=(await f.status()).rows[0];
  assert.equal(unchanged.changeCount,0);assert(unchanged.detailKey);
  const none=await f.detail(unchanged.detailKey);
  assert.equal(none.changes.length,0);
  assert.deepEqual(none.checks.map(r=>[r.confirmedAt,r.items.find(i=>i.name==='가학생').after[0].status]),
    [[second.confirmedAt,'지각'],[first.confirmedAt,'결석예고']]);
  assert.equal(f.writes(),2);
});
test('old aggregate records prove an identical current set only, never a guessed historical list',async t=>{
  const f=fixture(t),{revision}=await f.view(),first=await f.mark(revision);
  const key=(await f.status()).rows[0].detailKey;
  f.details.clear();
  const original=await f.detail(key);
  assert.equal(original.checks[0].items.length,1);
  assert.equal(original.changes[0].confirmedAt,first.confirmedAt);
  f.tick();f.change('지각');
  const changed=await f.detail(key);
  assert.equal(changed.checks[0].legacy,true);
  assert(!changed.checks[0].items&&!changed.changes[0].confirmedAt&&!changed.changes[0].lastConfirmed);
  assert.equal(changed.confirmedAt,null);
});
test('unverified or unavailable historical detail cannot assign confirmation to an item',async t=>{
  const f=fixture(t),a=await f.view();
  await f.mark(a.revision);
  const key=(await f.status()).rows[0].detailKey;
  f.tick();f.change('지각');
  f.details.values().next().value.content[0]^=1;
  const changed=await f.detail(key);
  assert.equal(changed.checks[0].unavailable,true);
  assert(!changed.checks[0].items&&!changed.changes[0].confirmedAt&&!changed.changes[0].lastConfirmed);
  f.stored.values().next().value.confirmedAt+=1000;
  const invalid=await f.detail(key);
  assert(invalid.unavailable);assert.equal(invalid.checks.length,0);
  assert.equal(invalid.changes.length,1);
});
test('a detail view must not describe a cached day older than the teacher confirmation as a new change',async t=>{
  const f=fixture(t);
  const first=await f.mark((await f.view()).revision);
  const key=(await f.status()).rows[0].detailKey;
  f.setTime(first.confirmedAt-2000);
  const n=f.reads.length;
  await assert.rejects(f.detail(key),{code:'UNAVAILABLE'});
  assert.deepEqual(f.reads.slice(n).map(r=>r.fresh),[false,true]);
  f.setTime(first.confirmedAt);
  assert.equal((await f.detail(key)).confirmedAt,first.confirmedAt);
  assert.equal(f.writes(),1);
});
test('a reassigned name does not expose a former student’s historical lessons',async t=>{
  const f=fixture(t);
  await f.mark((await f.view()).revision);
  const key=(await f.status()).rows[0].detailKey;
  f.tick();f.change('지각');
  f.records.find(r=>r.variables['#{학생명}']==='가학생').studentId='replacement';
  const changed=await f.detail(key);
  assert.deepEqual(changed.checks[0].items,[{unresolved:true}]);
  assert.equal(changed.changes[0].confirmedAt,undefined);
  assert.equal(changed.changes[0].lastConfirmed,undefined);
  assert.equal(f.writes(),1);
});
test('confirmation detail follows the same 50-entry retention as the signed account ledger',async t=>{
  const f=fixture(t);
  for(let i=0;i<52;i++) {
    f.tick();f.change(i%2?'지각':'결석예고');
    await f.mark((await f.view()).revision);
  }
  const detail=await f.detail((await f.status()).rows[0].detailKey);
  assert.equal(f.details.size,50);assert.equal(detail.checks.length,50);
  assert(detail.checks.every(c=>c.items?.length===1));
  assert(detail.checks.every((c,i)=>!i||c.confirmedAt<detail.checks[i-1].confirmedAt));
});
