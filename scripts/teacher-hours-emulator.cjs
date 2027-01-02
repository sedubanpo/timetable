'use strict';
// Run in a fresh, local Firebase Emulator Suite via emulators:exec. All identities
// and lessons are synthetic. External requests are rejected at the transport.
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {randomUUID}=require('node:crypto');
const project='demo-timetable-hours';
assert.equal(process.env.GCLOUD_PROJECT,project);
for(const name of ['FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST']){
  assert.match(process.env[name]||'',/^127\.0\.0\.1:\d+$/);
}
Object.assign(process.env,{FIREBASE_CONFIG:JSON.stringify({projectId:project}),
  TIMETABLE_SNAPSHOT_SECRET:randomUUID()+randomUUID()});
const {teacher,other,desk,students,assigned,snapshot,fixture,seedSnapshot}=require('./teacher-hours-fixture.cjs');
const {today}=require('../snapshot-functions/teacher-hours-domain');
const {TEACHERS,INBOX}=require('../snapshot-functions/teacher-hours');
const express=require('express');
const nativeFetch=globalThis.fetch;
const saved=[],calls=[],tokens=new Map();
let intranetPermission=false;
globalThis.fetch=async(input,opts)=>{
  const url=new URL(input.url||input);
  if(url.hostname==='127.0.0.1')return nativeFetch(input,opts);
  assert.equal(url.origin,'https://sedu-intranet-prod.web.app');
  assert.equal(opts.headers.Authorization,'Bearer '+tokens.get(desk.uid));
  calls.push(url.pathname);
  if(url.pathname==='/api/v1/bootstrap')return Response.json({
    actor:{uid:desk.uid,scope:{enabled:true,sendHours:intranetPermission,campusId:'banpo'}},
    students,teachers:[teacher,other]});
  if(url.pathname==='/api/v1/daily')return Response.json({lessons:saved});
  assert.equal(url.pathname,'/api/v1/daily-save');
  assert.equal(opts.method,'POST');
  saved.push(...JSON.parse(opts.body).lessons);
  return Response.json({ok:true});
};
const {timetableTeacherHoursApi}=require('../snapshot-functions/index');
const {getAuth}=require('firebase-admin/auth');
const {getFirestore}=require('firebase-admin/firestore');
const {getApp,deleteApp}=require('firebase-admin/app');
const db=getFirestore(),auth=getAuth();
const now=Date.now(),current=today(now),past=today(now-86400000);
const viewer={uid:'review-only',name:'검토자',role:'DESK'};
async function signIn({uid}){
  const email=uid+'@example.invalid',password=randomUUID();
  await auth.createUser({uid,email,password});
  const resp=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})
  });
  assert.equal(resp.status,200);
  const {idToken,localId}=await resp.json();
  assert.equal(localId,uid);assert(idToken);tokens.set(uid,idToken);
}
async function run(){
  const app=express();
  app.use(express.json({limit:'300kb'}));
  app.post('/hours',timetableTeacherHoursApi);
  const server=app.listen(0,'127.0.0.1');
  try{
    await once(server,'listening');
    const endpoint='http://127.0.0.1:'+server.address().port+'/hours';
    async function act(account,body,status=200){
      const response=await fetch(endpoint,{method:'POST',headers:{Origin:'https://sedubanpo.github.io',
        'Content-Type':'application/json',...account&&{Authorization:'Bearer '+tokens.get(account.uid)}},body:JSON.stringify(body)});
      const result=await response.json();
      assert.equal(response.status,status,body.action+' / '+result.error);
      assert.equal(result.ok,status===200);return result;
    }
    const f=fixture();
    f.db.data.set('intranetStaffScopes/'+desk.uid,{enabled:true,campusId:'banpo',sendHours:true});
    f.db.data.get('userAppAccess/'+desk.uid).apps.deskPortal=true;
    f.db.data.set('users/'+viewer.uid,{...viewer,status:'ACTIVE'});
    for(const d of [past,current])seedSnapshot(f.db,snapshot(d,assigned,undefined,now-3600000));
    const batch=db.batch();
    for(const [path,value] of f.db.data)batch.create(db.doc(path),value);
    await Promise.all([batch.commit(),...[teacher,other,desk,viewer].map(signIn)]);
    await act(null,{action:'hoursProfile'},401);
    const profile=await act(teacher,{action:'hoursProfile'});
    assert(profile.canSubmit&&!profile.canReview&&!profile.canApply);
    await act(teacher,{action:'hoursInbox',pending:true},403);
    assert.equal((await act(viewer,{action:'hoursProfile'})).canApply,false);
    await act(teacher,{action:'hoursAudit',date:past},403);
    await act(viewer,{action:'hoursAudit',date:past},403);
    await act(teacher,{action:'hoursImport',date:past,teacher:other.name},400);
    const calendar=await act(teacher,{action:'hoursOverview',month:past.slice(0,7)});
    assert.equal(calendar.days.find(d=>d.date===past).students.length,4);
    assert(!JSON.stringify(calendar).includes('유푸름'));
    const pending=(await act(teacher,{action:'hoursDue'})).dates;
    assert.deepEqual(pending,past>=profile.dueFrom?[{date:past,assigned:4,state:'empty'}]:[]);
    const match=await act(teacher,{action:'hoursMatch',name:'서이든'});
    assert.equal(match.options.length,2);
    assert.deepEqual(Object.keys(match.options[0]).sort(),['name','schoolGrade','token']);
    const imported=await act(teacher,{action:'hoursImport',date:past});
    assert.equal(imported.rows.length,4);
    assert.equal((await act(other,{action:'hoursImport',date:past})).rows.length,1);
    const rows=imported.rows.map(({options,...r},i)=>({...r,kind:i===2?'absence':'regular',note:'검증용'}));
    const draft={action:'hoursSave',date:past,rows,revision:0,operationId:randomUUID()};
    const d=await act(teacher,draft);
    assert.equal(d.state,'draft');
    assert.deepEqual(await act(teacher,draft),d);
    assert.equal((await act(other,{action:'hoursDay',date:past})).rows.length,0);
    assert.equal((await act(desk,{action:'hoursInbox',pending:true})).items.length,0);
    console.log('PASS local Auth + Firestore, assigned days, directory, isolated teacher drafts');
    const submit={...draft,action:'hoursSubmit',revision:d.revision,operationId:randomUUID()};
    const [a,b]=await Promise.all([act(teacher,submit),act(teacher,submit)]);
    assert.deepEqual(a,b);
    const [entry]=(await act(viewer,{action:'hoursInbox',pending:true})).items;
    const key=entry.key;
    const details=await act(viewer,{action:'hoursReview',key});
    assert.equal(details.rows.length,4);assert(!details.rows.some(r=>r.token));
    await act(viewer,{action:'hoursPreview',key,revision:a.revision},403);
    assert.equal(calls.length,0);
    assert.deepEqual((await act(teacher,{action:'hoursDue'})).dates,[]);
    const back=await act(viewer,{action:'hoursReturn',key,revision:a.revision,reason:'수업 확인',operationId:randomUUID()});
    assert.equal(back.state,'returned');
    const dueAfterReturn=await act(teacher,{action:'hoursDue'});
    assert.deepEqual(dueAfterReturn.dates,[]);
    if(past>=profile.dueFrom)assert.equal(dueAfterReturn.revisions[0].state,'returned');
    else assert.deepEqual(dueAfterReturn.revisions,[]);
    rows[0].note='수정 확인';
    const {revision}=await act(teacher,{...submit,revision:back.revision,rows,operationId:randomUUID()});
    const compare={action:'hoursPreview',key,revision};
    assert.equal((await act(desk,compare,403)).error,'INTRANET_DENIED');
    intranetPermission=true;
    const audit=await act(desk,{action:'hoursAudit',date:past});
    assert.equal(audit.totals.rows,5);
    assert.equal(audit.totals.registered,5);
    assert.equal(audit.proof,undefined);
    assert.equal(saved.length,0);
    const plan=await act(desk,compare);
    assert.equal(saved.length,0);assert.equal(plan.ready,4);
    const apply={action:'hoursApply',revision,key,proof:plan.proof,expires:plan.expires,operationId:randomUUID()};
    await act(teacher,apply,403);await act(viewer,apply,403);
    const result=await act(desk,apply);assert.equal(result.state,'applied');
    assert.deepEqual(await act(desk,apply),result);
    assert.equal(saved.length,4);assert.equal(saved[0].note,'수정 확인');
    const history=await db.collection(TEACHERS).doc(teacher.uid).collection('days').doc(past).collection('versions').get();
    assert.equal(history.size,2);
    assert.equal((await db.collection(INBOX).get()).size,1);
    assert.equal((await act(teacher,{action:'hoursOverview',month:past.slice(0,7)})).stats.count,4);
    await db.doc('users/'+teacher.uid).update({employmentStatus:'퇴사'});
    await act(teacher,{action:'hoursDay',date:past},403);
    console.log('PASS local concurrent submit, review only, return, access, compare, simulated save, no duplicate, history and disabled account');
  }finally{
    server.close();server.closeAllConnections?.();
    await deleteApp(getApp());
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
