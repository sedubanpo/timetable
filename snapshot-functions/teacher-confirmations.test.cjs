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
const fixture=t=>{
  let now=Date.parse(date+'T02:00Z');
  t.mock.method(Date,'now',()=>now);
  function grid(status,other='정규',version='v1'){
    const snap={date,sheet,capturedAt:now,schema:1,owners:{},rooms:{},data:{version,headers:['1관 2강의실','2관 2강의실'],grid:{}}};
    for(let h=8;h<=23;h++) {
      snap.data.grid[h]=[h===17&&status?['개별 수학 강하늘T','가학생 가상고1 '+status]:[],
        h===16?['개별 국어 김나래T','나학생 가상고1 '+other]:[]];
      snap.owners[h]=[h===17&&status?['강하늘']:[],h===16?['김나래']:[]];
    }
    return parseSnapshot(snap,now,{},attendance);
  }
  const records=grid('정규').entries.map((entry,i)=>{
    const student={name:entry.sourceName,id:'student-'+i,mappingVerified:true};
    const msg=rules.compose(student,date,[{...entry.lesson,studentId:student.id}]);
    return {date,academyId:'banpo',studentId:student.id,kind:'daily-lessons',state:'DELIVERED',variables:msg.variables,createdAt:now-30000};
  });
  let source=grid('결석예고'),reads=[],writes=0;
  const stored=new Map();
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
          doc:id=>({id:day+id,get:async()=>get(day+id,stored)}),
          limit(){return this;},
          async get(){return {size:stored.size,docs:[...stored.keys()].filter(k=>k.startsWith(day)).map(k=>({...get(k,stored),id:k.slice(10)}))};}
        };
      }})};
    },
    getAll(...refs){
      assert(refs.pop().fieldMask);
      return refs.map(({name,id})=>({id,data:()=>name==='userProfiles'?(id==='uid-two'?{displayName:instructor.name}:{}):
        id==='uid-three'?{instructorName:'김나래'}:id==='uid-denied'?{apps:{liveTimetable:false}}:{}}));
    },
    runTransaction(fn){return fn({get:ref=>ref.get(),set(ref,data){writes++;stored.set(ref.id,structuredClone(data));}});}
  };
  const reader=async args=>{reads.push(args);return {source,records};};
  const request=(who,action,extra={})=>handle(db,who,{action,sheet,version:source.revision,...extra},'',secret,reader);
  const view=(who=instructor,extra={})=>request(who,'teacher_changes',{includeConfirmation:true,includeHistory:true,...extra});
  const mark=(revision,who=instructor,extra={})=>request(who,'teacher_confirmation_mark',{revision,...extra});
  const status=(who=admin)=>request(who,'teacher_confirmation_status');
  return {view,mark,request,status,reads,stored,users,records,writes:()=>writes,tick:(ms=1000)=>now+=ms,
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
