'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fixture}=require('./hours-setup.cjs');
const preview=(f,opts={})=>f.call({withDetails:'reconcile',...opts});
const send=(f,p,changes,extra={})=>f.send(p,{readyKeys:p.details.filter(d=>d.readyKey).map(d=>d.readyKey),changes,...extra});
const move=f=>{f.cells={15:[[],['개별 수학 연습강사T','가상학생 예시고1 결석예고']]};};
async function stored(){
  const f=fixture();
  const p=await preview(f);
  assert.equal((await send(f,p,{})).saved,1);
  f.stored[0].draftRevision=2;
  return f;
}

test('exact repeat defaults to keep and is never inserted; only an explicit delete key can remove it',async()=>{
  const f=await stored(),p=await preview(f),row=p.changes[0];
  assert.equal(p.duplicate,1);assert.equal(p.ready,0);
  assert.deepEqual(p.details,[]);assert.equal(row.kind,'same');
  assert.deepEqual(row.actions,['keep','delete']);
  assert.equal((await send(f,p,{})).code,'PLAN_CHANGED');
  assert.equal((await send(f,p,{[row.key]:'edit'})).code,'PLAN_CHANGED');
  assert.equal((await send(f,p,{[row.key]:'add'})).code,'PLAN_CHANGED');
  assert.equal(f.changes.length,0);assert.equal(f.writes.length,1);
  const result=await send(f,p,{[row.key]:'delete'});
  assert.equal(result.deleted,1);assert.equal(result.saved,0);assert.equal(result.duplicate,0);
  assert(f.stored[0].deletedAt);assert.equal((await preview(f)).changes.length,0);
  assert.match((await preview(f)).review[0].reason,/삭제/);
  assert.equal((await send(f,p,{[row.key]:'delete'})).code,'PLAN_CHANGED');
  assert.equal(f.changes.length,1);
});

test('one student, course and date: teacher, time and status can change in place, including a scoped preview',async()=>{
  const f=await stored(),id=f.stored[0].id;
  f.stored[0].teacherUid='oldTeacher';f.stored[0].note='기존 비공개 메모';move(f);
  const p=await preview(f),row=p.changes[0];
  assert.deepEqual(row.actions,['keep','edit','add','delete']);
  assert.equal(row.kind,'changed');assert.equal(p.ready,0);assert.equal(p.duplicate,0);
  assert.doesNotMatch(JSON.stringify(p),/studentId|draftRevision|live-|fingerprint|oldTeacher|기존 비공개 메모/);
  assert.equal(p.details[0].changeKey,row.key);
  assert.equal(p.details[0].status,'결석예고');assert.equal(p.details[0].minutes,0);
  assert.equal((await f.call({withDetails:'selectable'})).ready,0);
  assert.equal(f.changes.length,0);
  const teacher='연습강사',scoped=await preview(f,{teacher});
  assert.equal(scoped.changes[0].kind,'changed');
  assert.equal((await send(f,scoped,{[row.key]:'edit'},{teacher})).code,'PLAN_CHANGED');
  const result=await send(f,p,{[row.key]:'edit'});
  assert.equal(result.saved,1);assert.equal(result.edited,1);assert.equal(result.remaining,0);
  assert.equal(f.stored.length,1);assert.equal(f.writes.length,1);assert.equal(f.changes.length,1);
  assert.equal(f.changes[0].lesson.id,id);assert.equal(f.changes[0].lesson.draftRevision,2);
  assert(!Object.hasOwn(f.changes[0].lesson,'teacherUid'));
  assert.equal(f.stored[0].teacher,'연습강사');assert.equal(f.stored[0].start,'15:00');
  assert.equal(f.stored[0].kind,'absence');assert.equal(f.stored[0].draftRevision,3);
  assert.equal((await preview(f)).duplicate,1);
  assert.equal((await send(f,p,{[row.key]:'edit'})).code,'PLAN_CHANGED');
});

test('only explicit additional slots create a second row; replays map to their exact slot',async()=>{
  const f=await stored();move(f);const p=await preview(f);
  assert.equal((await send(f,p,{[p.changes[0].key]:'add'})).saved,1);
  assert.equal(f.stored.length,2);assert.equal(f.changes.length,0);
  const next=await preview(f);
  assert.equal(next.ready,0);assert.equal(next.duplicate,1);
  assert.deepEqual(next.changes.map(c=>c.kind).sort(),['missing','same']);
});

test('removals are never implied by a teacher filter or a client omission, and never sweep other imports',async()=>{
  const f=await stored();
  const saved=f.stored[0];
  f.stored.push({...saved,id:'manual',studentId:'s2',source:'입력.xlsx'},{...saved,id:'otherday',date:'2026-12-11'});
  f.cells={12:[[],['개별 영어 연습강사T','신규학생 예시고1 정규']]};
  assert.equal((await preview(f,{teacher:'연습강사'})).changes.length,0);
  const p=await preview(f);
  assert.equal(p.changes.length,1);assert.equal(p.changes[0].kind,'missing');
  assert.deepEqual(p.changes[0].actions,['keep','delete']);
  assert.equal((await send(f,p,{})).saved,1);
  assert.equal(f.changes.length,0);assert(!saved.deletedAt);
  f.cells={};
  const empty=await preview(f);assert.equal(empty.changes.length,2);
  const del=empty.changes.find(c=>c.name==='가상학생');
  const done=await send(f,empty,{[del.key]:'delete'});
  assert.equal(done.deleted,1);assert.equal(done.saved,0);assert.equal(done.remaining,0);
  assert(saved.deletedAt);assert.equal(f.stored.filter(l=>l.deletedAt).length,1);
});

test('same date, different subject or method remains independent; multiple possible targets require review',async()=>{
  for(const header of ['개별 영어 가상강사T','1:1 수학 가상강사T']){
    const f=await stored();
    f.cells={14:[[header,'가상학생 예시고1 정규']]};
    const p=await preview(f);
    assert.equal(p.ready,1);assert.deepEqual(p.changes.map(c=>c.kind),['missing']);
  }
  const f=await stored();move(f);
  f.stored.push({...f.stored[0],id:'second',start:'12:00',end:'13:00'});
  const p=await preview(f);assert.equal(p.ready,0);assert.equal(p.changes.length,0);
  assert.equal(p.review.length,1);assert.match(p.review[0].reason,/여러 건/);
  const g=await stored();move(g);
  g.cells[14]=[['개별 수학 가상강사T','가상학생 예시고1 정규']];
  const scoped=await preview(g,{teacher:'연습강사'});
  assert.equal(scoped.ready,0);assert.equal(scoped.changes.length,0);assert.equal(scoped.review.length,1);
});

test('different students with the same name are independent even when viewing a single teacher',async()=>{
  const f=await stored();move(f);
  f.students.push({...f.students[0],school:'견본고',id:'other-student'});
  f.cells[10]=[['개별 수학 가상강사T','가상학생 견본고1 정규']];
  const full=await preview(f),part=await preview(f,{teacher:'연습강사'});
  assert.equal(full.ready,1);assert.equal(part.ready,0);
  for(const plan of [full,part]){
    assert.equal(plan.review.length,0);assert.equal(plan.changes.length,1);
    assert.equal(plan.changes[0].kind,'changed');assert(!plan.changes[0].confirmation);
    assert.match(plan.changes[0].school,/예시고/);
  }
  assert.equal(f.changes.length,0);
});

test('unresolved links are never mistaken for removed classes; other missing subjects are still shown',async()=>{
  const f=await stored();
  f.stored.push({...f.stored[0],className:'영어-개별-가상강사',id:'live-'+'b'.repeat(64),start:'16:00',end:'17:00'});
  f.cells[10][0][1]='가상학생 미정고1 정규';
  const p=await preview(f);
  assert.equal(p.review.length,1);
  assert.equal(p.changes.length,1);assert.equal(p.changes[0].kind,'missing');
  assert.match(p.changes[0].before,/영어/);
  const link=p.review[0];
  const q=await preview(f,{choices:{[link.key]:link.options[0].key}});
  assert.equal(q.changes.length,2);
  assert.equal(q.changes.find(c=>c.kind==='missing').key,p.changes[0].key);
  assert.equal(f.changes.length,0);
});

test('overlapping classes of a different teaching method with the same teacher require review even for an absence',async()=>{
  const f=await stored();
  f.cells[10]=[['1:1 수학 가상강사T','가상학생 예시고1 결석예고']];
  const p=await preview(f);
  assert.equal(p.ready,0);assert.equal(p.review.length,1);
  assert.match(p.review[0].reason,/수업 방식/);
  assert(!p.changes.some(r=>r.kind==='changed'));
});

test('changed same-time attendance may be updated, never separately added; marked changes remain opt-in',async()=>{
  const f=await stored();
  f.cells[10][0][1]='가상학생 예시고1 당일취소 확인필요 원본메모';
  const p=await preview(f),r=p.changes[0];
  assert.match(r.confirmation,/확인 표시/);
  assert.deepEqual(r.sourceNotes,['원본메모']);
  assert.equal(r.actions.includes('add'),false);
  assert.equal((await send(f,p,{[r.key]:'add'})).code,'PLAN_CHANGED');
  assert.equal((await send(f,p,{})).code,'PLAN_CHANGED');
  assert.equal(f.changes.length,0);
  assert.equal((await send(f,p,{[r.key]:'edit'})).edited,1);
  assert.equal(f.stored[0].kind,'cancel');
});

test('a stale revision, new source, forged operation, omitted protocol and protected records cannot be changed',async()=>{
  const f=await stored();move(f);
  f.cells[12]=[['개별 수학 가상강사T','신규학생 예시고1 정규']];
  const p=await preview(f),key=p.changes[0].key;
  assert.equal((await send(f,p,{[key]:'replace'})).code,'BAD_REQUEST');
  assert.equal((await send(f,p,{[key]:{id:'x'}})).code,'BAD_REQUEST');
  assert.equal((await send(f,p,{['x'.repeat(43)]:'delete'})).code,'PLAN_CHANGED');
  assert.equal((await f.send(p,{readyKeys:[]})).code,'PLAN_CHANGED');
  assert.equal((await f.call({changes:{}})).code,'BAD_REQUEST');
  f.stored[0].draftRevision++;
  assert.equal((await send(f,p,{[key]:'delete'})).code,'PLAN_CHANGED');
  f.stored[0].draftRevision--;f.cells[15][1][1]+=' 메모';
  assert.equal((await send(f,p,{[key]:'edit'})).code,'PLAN_CHANGED');
  f.stored[0].medicalAbsence={};
  assert.equal((await preview(f)).changes.length,0);
  assert.equal(f.changes.length,0);assert.equal(f.writes.length,1);
});

test('an uncertain edit is not retried; stale conflict is reported without an insert fallback',async()=>{
  for(const lost of [false,true]){
    const f=await stored();move(f);const p=await preview(f);
    if(lost)f.lost=true;else f.rejected=409;
    const r=await send(f,p,{[p.changes[0].key]:'edit'});
    assert.equal(r.saved,0);assert.equal(r.remaining,0);
    assert.equal(r.uncertain,lost?1:0);
    assert.equal(r.review.length,lost?0:1);
    assert.equal(f.changes.length,1);assert.equal(f.writes.length,1);
  }
});
