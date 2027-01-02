'use strict';
// Offline cross-project contract test. Loads only pure validators and the query /
// transaction helpers. Never loads Firebase, an app entry point, or a remote service.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const path=require('node:path'),{pathToFileURL}=require('node:url');
const {randomUUID}=require('node:crypto');
const {teacher,desk,secret,fixture,students,row}=require('./teacher-hours-fixture.cjs');
const {service,receiptKey}=require('../snapshot-functions/teacher-hours');
const {makePlan,kinds}=require('../snapshot-functions/teacher-hours-domain');
const {intranetClient,withDayLock}=require('../snapshot-functions/hours-api');
const intranet=process.env.SEDU_INTRANET||path.resolve(__dirname,'../../sedu-intranet');
const read=name=>import(pathToFileURL(path.resolve(intranet,'functions',name+'.js')).href);
const prior='2026-12-29',date='2027-01-01';
const record=(d,rows)=>({date:d,uid:teacher.uid,teacher:teacher.name,rows});
async function context(){
  const [{dailyLesson},{prepareAutomaticMakeup,makeupRoute},{readDailyMonth}]=await Promise.all([
    read('daily'),read('makeup'),read('dailyMonth')
  ]);
  const f=fixture(),{db}=f;
  const original=makePlan(record(prior,[row(3,'absence'),row(4,'cancel')]),students,[teacher],[],secret);
  assert.equal(original.held,0);
  for(const input of original.ready){
    const l=dailyLesson(input);
    db.data.set('intranetStudentPeriods/'+l.studentId+'-2026-12',{
      month:prior.slice(0,7),studentId:l.studentId,lessons:[l]
    });
  }
  const payloads=[],paths=[];
  let attempts=0;
  const request=async(url,options)=>{
    const {pathname,searchParams}=new URL(url);
    const action=pathname.split('/').at(-1);
    paths.push(action);
    assert.equal(options.headers.Authorization,'Bearer simulated-desk');
    assert.equal(options.redirect,'error');
    const ok=body=>({ok:true,status:200,json:async()=>body});
    if(action==='bootstrap')return ok({actor:{uid:desk.uid,scope:{enabled:true,sendHours:true,campusId:'banpo'}},students,teachers:[teacher]});
    if(action==='daily')return ok({lessons:await readDailyMonth(db,searchParams.get('month'))});
    if(action==='makeup-links'){
      let result;
      await makeupRoute({db,who:desk,req:{method:'GET',query:Object.fromEntries(searchParams)},res:{json:data=>{result=data;}}});
      return ok(result);
    }
    if(action!=='daily-save')throw Error('Unexpected write '+action);
    attempts++;
    assert.equal(options.method,'POST');
    const entries=JSON.parse(options.body).lessons;
    const actual=entries.map(l=>dailyLesson(l));
    await db.runTransaction(async tx=>{
      const commit=await prepareAutomaticMakeup(db,tx,actual,desk,entries);
      actual.forEach(l=>tx.create(db.collection('intranetLessonDrafts').doc(l.id),{
        lesson:l,revision:1,month:l.date.slice(0,7),updatedAt:new Date(f.now()).toISOString()
      }));
      commit();
    });
    payloads.push(...entries);
    return ok({ok:true});
  };
  const client=intranetClient(request,'Bearer simulated-desk');
  const api=service({db,source:f.source,client,secret,withDayLock,now:f.now});
  const submit=async(d,rows)=>{
    const {revision}=await api(teacher,{action:'hoursSubmit',date:d,rows,revision:0,operationId:randomUUID()});
    const key=receiptKey(teacher.uid,d);
    const plan=await api(desk,{action:'hoursPreview',key,revision});
    const apply=()=>api(desk,{action:'hoursApply',key,revision,expires:plan.expires,proof:plan.proof,operationId:randomUUID()});
    return {plan,apply};
  };
  return {...f,original,client,submit,payloads,paths,attempts:()=>attempts};
}

test('intranet validates all seven types and links the two selected original lessons across a year boundary',async()=>{
  const c=await context();
  const rows=kinds.map((kind,i)=>({...row(i,kind,'17:00','19:00',kind.endsWith('Makeup')?prior:''),
    note:'수업 메모 '+(i+1)}));
  const {plan,apply}=await c.submit(date,rows);
  assert.equal(plan.ready,7);assert.equal(plan.held,0);assert.equal(c.attempts(),0);
  const result=await apply();
  assert.equal(result.state,'applied');assert.equal(result.accepted.saved,7);
  assert.equal(c.attempts(),1);
  assert.deepEqual(c.payloads.map(l=>l.kind),kinds);
  assert(c.payloads.every((l,i)=>l.note.endsWith(rows[i].note)));
  for(const month of ['2026-12','2027-01']){
    const {links,lessons}=await c.client.makeupMonth(month);
    assert.equal(links.length,2);
    assert.equal(lessons.length,month==='2026-12'?2:7);
    for(const pair of links){
      assert.equal(pair.original.date,prior);
      assert.equal(pair.makeup.date,date);
      assert.equal(pair.original.kind+'Makeup',pair.makeup.kind);
      assert.equal(pair.original.id,pair.makeup.makeupOriginalId);
      assert.equal(pair.studentId,pair.original.studentId);
    }
  }
  const {links,lessons}=await c.client.makeupMonth('2026-12');
  const again=makePlan(record(date,rows),students,[teacher],lessons.concat(await c.client.month('2027-01')),secret,links);
  assert.equal(again.held,0);assert.equal(again.same,7);assert.equal(again.ready.length,0);
  assert.deepEqual([...new Set(c.paths)].sort(),['bootstrap','daily','daily-save','makeup-links']);
});

test('a later submission cannot spend the same makeup minutes twice',async()=>{
  const c=await context();
  const first=await c.submit(date,[row(3,'absenceMakeup','16:00','17:30',prior)]);
  await first.apply();
  const later=await c.submit('2027-01-02',[row(3,'absenceMakeup','19:00','20:00',prior)]);
  assert.equal(later.plan.held,1);assert.match(later.plan.items[0].reason,/시간이 부족/);
  await assert.rejects(later.apply(),{code:'ROW_CONFLICT'});
  assert.equal(c.attempts(),1);
});

test('an original changed after desk comparison invalidates approval before intranet save',async()=>{
  const c=await context();
  const {apply}=await c.submit(date,[row(4,'cancelMakeup','10:00','12:00',prior)]);
  c.db.data.get('intranetStudentPeriods/'+students[4].id+'-2026-12').lessons[0].end='15:00';
  await assert.rejects(apply(),{code:'PLAN_CHANGED'});
  assert.equal(c.attempts(),0);
});
