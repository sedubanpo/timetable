'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {handle} = require('./core');
const {fetchRoster} = require('./attendance');
const {database} = require('./test.cjs');

const original = '2026-12-01', makeup = '2026-12-02';
const first = 'a'.repeat(64), second = 'b'.repeat(64), unrelated = 'c'.repeat(64);

function setup(db = database()) {
  const teacher = {uid:randomUUID(), name:'가상 강사'};
  const other = {uid:randomUUID(), name:'다른 강사'};
  const sample = {id:first,student:'가상학생',schoolGrade:'가상중2',start:'14:30',end:'16:00',subject:'국어',
    type:'개별',room:'2관 7강의실',sourceStatus:'정규'};
  const sheets = new Map([[original,[sample]],[makeup,[{...sample,id:second},{...sample,id:unrelated,schoolGrade:'다른중2'}]]]);
  const source = (who, day) => Promise.resolve({ok:true,date:day,uid:who.uid,teacher:who.name,
    lessons:structuredClone(sheets.get(day) || []),sheetAvailable:sheets.has(day),capturedAt:123,sourceVersion:'grid'});
  const call = (action, body = {}, who = teacher, load = day => source(who,day)) =>
    handle(db,who,{date:makeup,action,...body},{loadAttendanceRoster:load});
  const write = (more={}) => ({id:second,status:'당취보충',note:'',link:null,revision:0,operationId:randomUUID(),...more});
  return {db,teacher,other,sample,sheets,source,call,write};
}

test('reads only current own source, maintains independent hourly lessons and note-only records', async () => {
  const f = setup();
  const initial = await f.call('attendanceDay');
  assert.equal(initial.rows.length,2);assert.equal(initial.rows[0].sourceStatus,'정규');
  assert.equal(initial.rows[0].record,null);
  const result = await f.call('attendanceSave',f.write({status:'',note:' 연락 예정 '}));
  assert.equal(result.record.note,'연락 예정');assert.equal(result.record.revision,1);
  assert.equal((await f.call('attendanceDay')).rows[1].record,null);
  assert((await f.call('attendanceDay',{},f.other)).rows.every(r=>r.record===null));
  await assert.rejects(f.call('attendanceSave',f.write({id:first})),{code:'NOT_ON_ROSTER'});
  await assert.rejects(f.call('attendanceDay',{uid:f.other.uid}),{code:'FORBIDDEN'});
  await assert.rejects(f.call('attendanceDay',{},f.teacher, day => f.source(f.other,day)),{code:'UNAVAILABLE'});
  await assert.rejects(f.call('attendanceDay',{},f.teacher, () => f.source(f.teacher,original)),{code:'UNAVAILABLE'});
  await assert.rejects(f.call('attendanceSave',f.write({status:'임의 상태'})),{code:'INVALID_DATA'});
  await assert.rejects(f.call('attendanceSave',f.write({note:'가'.repeat(501)})),{code:'INVALID_DATA'});
  const noSheet=await f.call('attendanceDay',{date:'2027-01-01'});
  assert.equal(noSheet.sheetAvailable,false);assert.deepEqual(noSheet.rows,[]);
  f.sheets.get(makeup).shift();
  const changed=await f.call('attendanceDay');
  assert.equal(changed.rows.length,1);assert.equal(changed.detachedRows[0].record.note,'연락 예정');
  assert.equal(changed.detachedRows[0].id,second);
  await assert.rejects(f.call('attendanceSave',f.write({revision:1})),{code:'NOT_ON_ROSTER'});
});

async function verifyTransactions(db) {
  const f = setup(db);
  const origin = f.write({id:first,date:original,status:'당일취소',note:'취소 요청'});
  const duplicate = await Promise.all([f.call('attendanceSave',origin),f.call('attendanceSave',origin)]);
  assert.deepEqual(duplicate[0],duplicate[1]);assert.equal(duplicate[0].record.revision,1);
  const candidates = () => f.call('attendanceCandidates',{id:second,status:'당취보충'});
  const list=await candidates();
  assert.deepEqual(list.items.map(i=>[i.date,i.id,i.status]),[[original,first,'당일취소']]);
  assert.deepEqual((await f.call('attendanceCandidates',{id:unrelated,status:'당취보충'})).items,[]);
  const unlinked = await f.call('attendanceSave',f.write());
  assert.equal(unlinked.record.link,null);
  const link={date:original,id:first};
  await assert.rejects(f.call('attendanceSave',f.write({id:unrelated,link})),{code:'LINK_CHANGED'});
  await assert.rejects(f.call('attendanceSave',f.write({revision:1,status:'결석보강',link})),{code:'LINK_CHANGED'});
  await assert.rejects(f.call('attendanceSave',f.write({link}),f.other),{code:'LINK_CHANGED'});
  const linked = f.write({revision:1,link});
  assert.equal((await f.call('attendanceSave',linked)).record.link.date,original);
  const concurrent=await Promise.allSettled(['시간 변경','지각'].map(status=>f.call('attendanceSave',f.write({id:first,
    date:original,revision:1,status}))));
  assert.equal(concurrent.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(concurrent.find(r=>r.status==='rejected').reason.code,'CONFLICT');
  assert.deepEqual((await candidates()).items,[]);
  assert.equal((await f.call('attendanceDay')).rows[0].record.link,null);
  await f.call('attendanceSave',f.write({id:first,date:original,revision:2,status:'당일취소'}));
  assert.equal((await candidates()).items.length,1);
  assert.equal((await f.call('attendanceDay')).rows[0].record.link,null);
  await f.call('attendanceSave',f.write({id:first,date:original,revision:3,status:'결석예고'}));
  const absence=(await f.call('attendanceCandidates',{id:second,status:'결석보강'})).items;
  assert.equal(absence[0].status,'결석예고');
  const makeupRecord=await f.call('attendanceSave',f.write({revision:2,status:'결석보강',link}));
  assert.equal(makeupRecord.record.link.status,'결석예고');
  assert.deepEqual((await f.call('attendanceSave',linked)).record,makeupRecord.record,'a retried old request returns current state');
  f.sheets.clear();
  assert.equal((await f.call('attendanceSave',linked)).record.revision,3,'a lost response can be recovered after sheet edits');
  await assert.rejects(f.call('attendanceSave',{...linked,note:'다른 내용'}),{code:'INVALID_OPERATION'});
}

test('optional links, same student, live corrections, response loss and simultaneous changes',()=>verifyTransactions(database()));

test('all eight statuses can be selected without linking and can be cleared',async()=>{
  const f=setup();let revision=0;
  for(const status of ['출석','지각','당일취소','결석예고','시간 변경','당취보충','결석보강','무료보충','']) {
    const reply=await f.call('attendanceSave',f.write({status,revision}));
    assert.equal(reply.record.status,status);assert.equal(reply.record.link,null);
    revision=reply.record.revision;
  }
  f.sheets.clear();
  assert.deepEqual((await f.call('attendanceDay')).detachedRows,[]);
});

test('separate makeups may share a single original cancellation, and removing a link keeps the original',async()=>{
  const f=setup();
  const third='d'.repeat(64);
  f.sheets.get(makeup).push({...f.sample,id:third,start:'17:00',end:'18:00'});
  await f.call('attendanceSave',f.write({date:original,id:first,status:'당일취소'}));
  const link={date:original,id:first};
  await Promise.all([second,third].map(id=>f.call('attendanceSave',f.write({id,link}))));
  const rows=(await f.call('attendanceDay')).rows.filter(r=>r.record);
  assert.deepEqual(rows.map(r=>r.record.link.id),[first,first]);
  await f.call('attendanceSave',f.write({id:third,revision:1,link:null}));
  assert.equal((await f.call('attendanceDay',{date:original})).rows[0].record.status,'당일취소');
  assert.equal((await f.call('attendanceCandidates',{id:second,status:'당취보충'})).items.length,1);
});

test('older source candidates remain reachable by cursor without duplicate results',async()=>{
  const f=setup();
  for(let i=1;i<=28;i++) {
    const day='2026-11-'+String(i).padStart(2,'0');
    f.sheets.set(day,[f.sample]);
    await f.call('attendanceSave',f.write({date:day,id:first,status:'결석예고'}));
  }
  const firstPage=await f.call('attendanceCandidates',{id:second,status:'결석보강'});
  const older=await f.call('attendanceCandidates',{id:second,status:'결석보강',cursor:firstPage.cursor});
  assert.equal(firstPage.items.length,25);
  assert.equal(older.items.length,3);assert.equal(older.cursor,null);
  assert.equal(new Set([...firstPage.items,...older.items].map(i=>i.date)).size,28);
  await assert.rejects(f.call('attendanceCandidates',{id:second,status:'결석보강',cursor:'untrusted'}),{code:'INVALID_DATA'});
});

test('GAS source transport sends credentials only to original fixed HTTPS POST',async()=>{
  const calls=[];
  const source=async(url,options)=>{
    calls.push([String(url),options]);
    return calls.length===1 ? new Response(null,{status:302,headers:{location:'https://script.googleusercontent.com/macros/echo?synthetic=1'}})
      : Response.json({ok:true});
  };
  assert.deepEqual(await fetchRoster('synthetic',makeup,source),{ok:true});
  assert.equal(calls[0][1].method,'POST');
  assert.deepEqual(JSON.parse(calls[0][1].body),{action:'attendance_roster',date:makeup,idToken:'synthetic'});
  assert.equal(calls[1][1].method,'GET');assert.equal(calls[1][1].body,undefined);assert.equal(calls[1][1].headers,undefined);
  await assert.rejects(fetchRoster('synthetic',makeup,async()=>new Response(null,{status:302,headers:{location:'https://example.com'}})),{code:'UNAVAILABLE'});
});

module.exports={verifyTransactions};
