'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const core=require('./core'), rules=require('./alimtalk-contract');
const {parseSnapshot}=require('./alimtalk-grid');
const {compare,handle,sentLessons,attendance}=require('./teacher-changes');
const date='2026-12-24',sheet='12/24(목)', now=Date.parse(date+'T01:00Z');
function grid(rows) {
  const snap={date,sheet,capturedAt:now,schema:1,owners:{},rooms:{},data:{version:'v',headers:['1관 1강의실','3관 2강의실'],grid:{}}};
  for (let h=8;h<=23;h++) {
    snap.data.grid[h]=[[],[]];
    snap.owners[h]=[[],[]];
  }
  for (const [h,status='정규',teacher='강하늘',room=0,subject='수학',name='가나다',school='가상고1'] of rows) {
    snap.owners[h][room]=[teacher];
    snap.data.grid[h][room]=['개별 '+subject+' '+teacher+'T',name+' '+school+' '+status];
  }
  return parseSnapshot(snap,now,{},attendance);
}
function delivery(rows,extra={}) {
  const student={name:'가나다',id:'one',mappingVerified:true};
  const c=rules.compose(student,date,grid(rows).entries.map(e=>({...e.lesson,studentId:student.id})));
  assert.deepEqual(c.reasons,[]);
  return {date,studentId:'one',state:'DELIVERED',kind:'daily-lessons',academyId:'banpo',createdAt:1,variables:c.variables,...extra};
}
const two=delivery([[16],[17]]), owner='강하늘';
const diff=(rows,records=[two])=>compare(records,grid(rows),owner);
test('unaltered schedule and unrelated absence stay quiet, including duplicate recipient history',()=>{
  assert.deepEqual(diff([[16],[17],[22,'결석예고']],[two,two]),[]);
  assert.deepEqual(diff([[17]],['REQUESTING','ACCEPTED','FAILED','UNKNOWN'].map(state=>({...two,state}))),[]);
  assert.deepEqual(diff([[17]],[{...two,academyId:'other'},{...two,date:'2026-12-23'}]),[]);
  assert.deepEqual(diff([[17]],[two,delivery([[17]],{kind:'student-daily-lessons',createdAt:2})]),[]);
});
test('time, location, actual status, partial or total absence and class removal',()=>{
  assert.equal(diff([[16],[17],[18]])[0].title,'시간 변경');
  assert.equal(diff([[16,'정규','강하늘',1],[17,'정규','강하늘',1]])[0].title,'강의실 변경');
  for (const status of ['결석예고','당일취소','지각','보강','병결']) {
    const [change]=diff([[16,status],[17,status]]);
    assert.equal(change.after[0].status,status);
    assert.equal(change.title,'출결 변경');
  }
  assert.equal(diff([[16],[17,'결석예고']])[0].after.length,2);
  assert.equal(diff([])[0].title,'배정 제외');
});
test('only own assignment is revealed, transfer alerts both sides privately',()=>{
  const source=grid([[16,'정규','다른강사',1,'영어']]);
  const a=compare([two],source,owner),b=compare([two],source,'다른강사');
  assert.equal(a[0].title,'배정 제외');assert.equal(b[0].title,'수업 추가');
  assert.doesNotMatch(JSON.stringify(a),/다른강사|영어|3관/);
  assert.doesNotMatch(JSON.stringify(b),/강하늘|수학|1관|학생명|studentId/);
  assert.deepEqual(compare([two],source,'제삼자'),[]);
});
test('normalized notes, restricted identity matching and unknown formats',()=>{
  const school=diff([[16],[17,'정규',owner,0,'수학','가나다','다른고1']]);
  assert.equal(school[0].review,true);
  assert.equal(diff([[16]],[two,{...two,studentId:'another'}])[0].review,true);
  assert.equal(diff([[16]],[{...two,variables:{'#{학생명}':'가나다','#{수업목록}':'원문 불명'}}])[0].review,true);
  assert.equal(diff([[16,'정규 16:30~18:00'],[17]])[0].after[0].time,'16:30–18:00');
  const remote=rules.formatLesson({subject:'국어',type:'줌',teacher:owner,status:'보강',start:900,end:990,building:'2관',room:'1강의실',possibleArrival:915},0,date);
  assert.equal(sentLessons(remote,owner)[0].arrival,'15:15 도착 가능');
  assert.equal(sentLessons(remote,owner)[0].type,'줌');
});
test('server scopes by verified account and bound version before projection', async t=>{
  t.mock.method(Date,'now',()=>now);
  const who={uid:'x',role:'TEACHER',name:owner,full:false};
  const req={sheet,version:'v'};
  let reads=0;
  const read=async()=>{reads++;return {records:[two],source:grid([[17]])};};
  const call=(actor,input)=>handle({},actor,input,'','',read);
  for(const actor of [{role:'LOOKUP',full:true}, {...who,role:'DESK'}, {...who,uid:''}]) await assert.rejects(call(actor,req),{code:'FORBIDDEN'});
  await assert.rejects(call(who,{...req,teacher:'다른강사'}),{code:'FORBIDDEN'});
  assert.equal(reads,0);
  const result=await call(who,req);
  assert.equal(result.changes.length,1);
  assert.equal((await call(who,{...req,version:'old'})).stale,true);
  assert.notEqual((await call({...who,uid:'y'},req)).revision,result.revision);
  assert.equal((await call({...who,role:'ADMIN',full:true},{...req,teacher:owner})).changes.length,1);
});
test('only explicit date-scoped arrival notes count and no memo content leaves the server',()=>{
  for(const x of ['16:20 도착 가능','도착 완료 예정','등원 완료?','미등원인지 확인 요청','12/23 16:21 등원 완료','등원하지 않으면 전화']) assert.equal(attendance(x,date),'');
  assert.equal(attendance('12/24 16:21 등원 완료',date),'등원 완료');
  assert.equal(attendance('미등원 확인',date),'미등원');
  for(const fact of ['등원 완료','미등원']){
    const [change]=diff([[16,'정규 '+fact+', 비공개메모'],[17]]);
    assert.equal(change.title,'등원 기록');
    assert.equal(change.after[0].attendance,fact);
    assert(!JSON.stringify(change).includes('비공개메모'));
  }
  assert.equal(diff([[16,'정규 등원 완료'],[17,'정규 미등원']])[0].review,true);
  assert.equal(diff([[16,'결석예고 등원 완료'],[17,'결석예고']])[0].review,true);
});
test('signed owner conflicts are held even when the text matches',()=>{
  for(const owners of [[],['타강사'],[owner,'타강사']]) {
    const source=grid([[17]]);
    source.entries[0].lesson.owners=owners;
    const [change]=compare([two],source,owner);
    assert(change.review);
    assert.deepEqual(change.after,[]);
    assert.deepEqual(change.before,[]);
    assert.deepEqual(compare([two],source,'타강사'),[]);
  }
});
test('fresh authenticated comparison shares reads, never shares projections, and only requests an export',async t=>{
  t.mock.method(Date,'now',()=>now);
  const url='https://script.google.com/macros/s/fixture/exec';
  const secret='test-only'.repeat(5);
  const day={schema:1,date,sheet,capturedAt:now,data:{headers:['1관 1강의실'],version:'v',grid:{}},owners:{},rooms:{}};
  for(let h=8;h<=23;h++){
    day.data.grid[h]=h===17?[['개별 수학 강하늘T','가나다 가상고1 정규']]:[[]];
    day.owners[h]=h===17?[[owner]]:[[]];
  }
  let exports=0,queries=0;
  t.mock.method(globalThis,'fetch',async(u,options)=>{
    exports++;assert.equal(u,url);assert.equal(options.method,'POST');
    const envelope=JSON.parse(options.body);
    assert.equal(JSON.parse(envelope.body).action,'snapshot_export');
    assert.equal(JSON.parse(envelope.body).sheet,sheet);
    return {ok:true,json:async()=>({ok:true,sheets:[sheet],snapshots:[day]})};
  });
  const db={collection(name){
    assert.equal(name,'timetableAlimtalkDeliveries');
    return {where(field,op,d){assert.deepEqual([field,op,d],['date','==',date]);return this;},
      select(...fields){assert(!fields.includes('phone')&&!fields.includes('text'));return this;},
      limit(n){assert.equal(n,3001);return this;},
      async get(){queries++;return {size:1,docs:[{data:()=>two}]};}};
  }};
  const run=name=>handle(db,{role:'TEACHER',name,uid:name,full:false},{sheet,version:'v'},url,secret);
  const [own,other]=await Promise.all([run(owner),run('제삼자')]);
  assert.equal(own.changes[0].title,'시간 변경');
  assert.deepEqual(other.changes,[]);
  assert.equal(exports,1);assert.equal(queries,1);
});
