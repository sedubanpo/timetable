const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const core=require('./core');
function fixture(){
  const data=new Map(),secret='fixture-secret'.repeat(4);let sourceCalls=0,failSource=false,htmlSource=false,sourceGate=null,restTime=false;
  const now=Date.now(),date=core.dates(now)[0],parts=date.split('-'),sheet=Number(parts[1])+'/'+Number(parts[2])+'(월)';
  const snapshot={schema:1,date,sheet,capturedAt:now,data:{headers:['1강의실'],grid:{},version:'v1'},owners:{},rooms:{rooms:['1강의실'],rows:[]}};
  for(let h=8;h<=23;h++){snapshot.data.grid[h]=[['개별 수학 가상T','학생A']];snapshot.owners[h]=[['가상']];}
  const ref=id=>({id,set:async(v)=>data.set(id,v),get:async()=>({exists:data.has(id),data:()=>data.get(id)})});
  const db={collection:c=>({doc:id=>ref(c+'/'+id),where:()=>({select:()=>({limit(){return this;},get:async()=>({docs:[...data].filter(([k])=>k.startsWith(c+'/')).map(([,d])=>({data:()=>d}))})})})}),runTransaction:async fn=>fn({get:r=>r.get(),set:(r,d)=>data.set(r.id,d),delete:r=>data.delete(r.id)})};
  data.set('users/u',{role:'ADMIN',status:'ACTIVE',name:'가상'});
  const logs=[],exports={},context={exports,console:{warn(...a){logs.push(a);},error(...a){logs.push(a);},info(...a){logs.push(a);}},AbortSignal,Date,fetch:async(url,opts)=>{
    sourceCalls++;if(sourceGate)await sourceGate;const envelope=JSON.parse(opts.body);assert.equal(envelope.signature,crypto.createHmac('sha256',secret).update(envelope.body).digest('base64url'));
    return {ok:true,status:200,url:'https://script.google.com/macros/s/example/exec',text:async()=>htmlSource?'<html>Google Drive is temporarily unavailable. PrivateName secret-content</html>':JSON.stringify(failSource?{ok:false}:{ok:true,snapshots:[snapshot],sheets:[sheet,'10/3(토)'],catalogCapturedAt:now})};
  },require:name=>({
    'firebase-admin/app':{initializeApp(){}},'firebase-admin/auth':{getAuth:()=>({verifyIdToken:async(token,revoked)=>{assert.equal(revoked,true);if(token!=='valid')throw Error('auth');return {uid:'u'};}})},
    'firebase-admin/storage':{getStorage:()=>({bucket:()=>({file:()=>({save:async()=>{}})})})},'./teacher-confirmations':require('./teacher-confirmations'),'./annex-guides':require('./annex-guides'),'./visitor-media':require('./visitor-media'),'firebase-admin/firestore':{getFirestore:()=>db},'firebase-functions/v2/https':{onRequest:(config,handler)=>Object.assign(handler,{config})},
    'firebase-functions/v2/scheduler':{onSchedule:(config,handler)=>Object.assign(handler,{config})},'firebase-functions/params':{defineSecret:()=>({value:()=>secret}),defineString:()=>({value:()=>''})},'node:crypto':crypto,'./core':{...core,isSnapshotRestTime:()=>restTime}
  })[name]};
  vm.runInNewContext(fs.readFileSync(__dirname+'/index.js','utf8'),context);
  async function request(body,token='valid'){let status=200,result;await exports.timetableSnapshotApi({method:'POST',body,headers:{authorization:'Bearer '+token}},{set(){},status(s){status=s;return this;},json(v){result=v;return this;}});return {status,...result};}
  return {data,sheet,snapshot,exports,request,logs,rest(){restTime=true;},holdSource(){let release;sourceGate=new Promise(r=>release=r);return release;},fail(){failSource=true;},html(){htmlSource=true;},recover(){failSource=false;htmlSource=false;},calls:()=>sourceCalls};
}
test('manual ADMIN save, private read, failure preservation and fresh revocation',async()=>{
  const f=fixture();assert.equal((await f.request({action:'save',sheet:f.sheet})).ok,true);assert.equal(f.calls(),1);
  const read=await f.request({action:'read',sheet:f.sheet});assert.equal(read.data.version,'v1');assert.equal(f.calls(),1,'read must not use GAS');
  f.fail();assert.equal((await f.request({action:'save',sheet:f.sheet})).ok,false);assert.equal((await f.request({action:'read',sheet:f.sheet})).data.version,'v1');
  f.data.set('users/u',{role:'TEACHER',status:'ACTIVE',name:'다른'});assert.equal((await f.request({action:'save',sheet:f.sheet})).status,403);
  const restricted=await f.request({action:'read',sheet:f.sheet,teacher:'가상'});assert(!JSON.stringify(restricted).includes('학생A'));
  f.data.set('users/u',{role:'ADMIN',status:'DISABLED'});assert.equal((await f.request({action:'read',sheet:f.sheet})).status,403);
  assert.equal((await f.request({action:'read',sheet:f.sheet},'expired')).status,401);
});
test('two-hour job and concurrent writer lease',async()=>{
  const f=fixture();assert.equal(f.exports.timetableSnapshotEveryTwoHours.config.schedule,'0 0,10-22/2 * * *');
  assert.equal(f.exports.timetableSnapshotEveryTwoHours.config.retryCount,2);
  assert.equal(f.exports.timetableSnapshotEveryTwoHours.config.minBackoffSeconds,60);
  assert.equal(f.exports.timetableSnapshotEveryTwoHours.config.maxRetrySeconds,0);
  await f.exports.timetableSnapshotEveryTwoHours();assert.equal(f.calls(),1);
  f.data.set('liveTimetableSnapshotJobs/writer',{owner:'other',until:Date.now()+100000});
  assert.equal((await f.request({action:'save',sheet:f.sheet})).status,409);assert.equal(f.calls(),1);
  await assert.rejects(f.exports.timetableSnapshotEveryTwoHours(),/SNAPSHOT_SYNC_FAILED/,'busy scheduled job must retry instead of silently skipping today/tomorrow');
});
test('failed scheduled run preserves snapshots; retry can recover; diagnostics contain no source data',async()=>{
  const f=fixture();await f.exports.timetableSnapshotEveryTwoHours();
  f.fail();await assert.rejects(f.exports.timetableSnapshotEveryTwoHours(),/SNAPSHOT_SYNC_FAILED/);
  assert.equal(f.data.has('liveTimetableSnapshotJobs/writer'),false);
  assert.equal((await f.request({action:'read',sheet:f.sheet})).data.version,'v1');
  const failure=f.logs.find(a=>a[0]==='snapshotSyncStage');assert.equal(failure[1].stage,'source');
  assert.equal(failure[1].code,'SOURCE_UNAVAILABLE');
  assert(!JSON.stringify(f.logs).includes('학생A'));assert(!JSON.stringify(f.logs).includes('fixture-secret'));
  f.recover();await f.exports.timetableSnapshotEveryTwoHours();
});
test('HTTP 200 Google HTML is rejected, categorized privately, and a later run recovers',async()=>{
  const f=fixture();await f.exports.timetableSnapshotEveryTwoHours();f.html();
  await assert.rejects(f.exports.timetableSnapshotEveryTwoHours(),/SNAPSHOT_SYNC_FAILED/);
  const log=f.logs.find(a=>a[0]==='snapshotSourceFormat');assert.equal(log[1].kind,'GOOGLE_ERROR_PAGE');assert.equal(log[1].status,200);
  assert(!JSON.stringify(f.logs).includes('PrivateName'));assert(!JSON.stringify(f.logs).includes('secret-content'));
  assert.equal((await f.request({action:'read',sheet:f.sheet})).data.version,'v1');
  f.recover();await f.exports.timetableSnapshotEveryTwoHours();
});
test('bootstrap verifies fresh identity and returns date-only metadata without Apps Script',async()=>{
  const f=fixture();await f.request({action:'save',sheet:f.sheet});
  f.data.set('users/u',{role:'TEACHER',status:'ACTIVE',name:'가상',loginId:'01011112222'});
  const result=await f.request({action:'bootstrap'});
  assert.equal(result.identity.isMaster,false);assert.equal(result.identity.firebaseUid,'u');
  assert.equal(result.identity.teacherName,'가상');assert.equal(result.identity.loginId,'01011112222');
  assert(result.sheets.includes('10/3(토)'));assert.equal(result.savedSheets[0].sheet,f.sheet);
  assert(!JSON.stringify(result).includes('학생A'));assert(!JSON.stringify(result).includes('grid'));
  assert.equal(f.calls(),1,'bootstrap must not call origin');
  f.data.set('userAppAccess/u',{apps:{liveTimetable:false}});
  assert.equal((await f.request({action:'bootstrap'})).status,403);
  assert.equal((await f.request({action:'bootstrap'},'expired')).status,401);
});
test('bootstrap still works before catalog provisioning; no student data in date fallback',async()=>{
  const f=fixture();let result=await f.request({action:'bootstrap'});
  assert.equal(result.identity.isMaster,true);assert.equal(result.sheets.length,0);assert.equal(f.calls(),0);
  await f.request({action:'save',sheet:f.sheet});
  f.data.delete('liveTimetableSnapshotJobs/catalog');
  result=await f.request({action:'bootstrap'});assert.deepEqual([...result.sheets],[f.sheet]);
  assert(!JSON.stringify(result).includes('학생A'));
  f.data.set('liveTimetableSnapshotJobs/catalog',{sheets:['1/1(목)'],capturedAt:Date.now()-8*86400000});
  result=await f.request({action:'bootstrap'});assert(!result.sheets.includes('1/1(목)'));
});
test('signed manual capture bypasses failed origin, authenticates actor and rejects tampering/replay',async()=>{
  const f=fixture();f.fail();
  const make=(snapshot=f.snapshot)=>{const body=JSON.stringify({aud:'timetable-snapshot-capture',snapshot});return {body,signature:crypto.createHmac('sha256','fixture-secret'.repeat(4)).update(body).digest('base64url')};};
  const receipt=make();
  let result=await f.request({action:'save',sheet:f.sheet,receipt,actor:'spoofed'});
  assert.equal(result.ok,true);assert.equal(f.calls(),0);
  let history=await f.request({action:'history',sheet:f.sheet});assert.equal(history.items.length,1);assert.equal(history.items[0].actor,'가상');assert.equal(history.items[0].changes,null);assert.equal(history.items[0].source,'manual-capture');assert(!JSON.stringify(history).includes('학생A'));
  result=await f.request({action:'save',sheet:f.sheet,receipt});assert.equal(result.outcome,'already-newer');assert.equal((await f.request({action:'history',sheet:f.sheet})).items.length,1);
  result=await f.request({action:'save',sheet:f.sheet,receipt:{...receipt,body:receipt.body.replace('학생A','변조')}});assert.equal(result.error,'INVALID_RECEIPT');
  result=await f.request({action:'save',sheet:f.sheet,receipt:make({...f.snapshot,capturedAt:Date.now()-7200001})});assert.equal(result.error,'RECEIPT_EXPIRED');
  assert.equal((await f.request({action:'save',sheet:'10/1(목)',receipt})).error,'INVALID_RECEIPT');
  f.snapshot.capturedAt+=100;f.snapshot.data.grid[8][0].push('새 행');
  assert.equal((await f.request({action:'save',sheet:f.sheet,receipt:make()})).ok,true);
  history=await f.request({action:'history',sheet:f.sheet});assert.equal(history.items[0].changes,1);
  f.data.set('users/u',{role:'TEACHER',status:'ACTIVE',name:'가상'});assert.equal((await f.request({action:'history',sheet:f.sheet})).status,403);assert.equal((await f.request({action:'save',sheet:f.sheet,receipt:make()})).status,403);
  assert.equal(f.calls(),0);
});
test('history supports legacy backups and caps successful records at 50 without losing latest copy',async()=>{
  const f=fixture();const id='liveTimetableSnapshots/'+core.key(f.sheet,f.snapshot.date);
  f.data.set(id,{json:JSON.stringify(f.snapshot),capturedAt:f.snapshot.capturedAt});
  assert.equal((await f.request({action:'history',sheet:f.sheet})).legacySavedAt,f.snapshot.capturedAt);
  const ref=id=>({id,set:async(v)=>data.set(id,v),get:async()=>({exists:f.data.has(id),data:()=>f.data.get(id)})});
  const db={collection:c=>({doc:id=>ref(c+'/'+id)}),runTransaction:async fn=>fn({get:r=>r.get(),set:(r,d)=>f.data.set(r.id,d)})};
  for(let i=1;i<=55;i++) await core.save(db,{...f.snapshot,capturedAt:f.snapshot.capturedAt+i});
  const history=await f.request({action:'history',sheet:f.sheet});assert.equal(history.items.length,50);assert.equal(history.items[0].changes,0);assert.equal(history.items[0].actor,'자동 저장');
});
test('a committed snapshot remains successful when catalog or lease cleanup fails',async()=>{
  const f=fixture(),set=f.data.set.bind(f.data),del=f.data.delete.bind(f.data);
  f.data.set=(key,value)=>{if(key==='liveTimetableSnapshotJobs/catalog')throw Error('fixture catalog outage');return set(key,value);};
  f.data.delete=key=>{if(key==='liveTimetableSnapshotJobs/writer')throw Error('fixture release outage');return del(key);};
  assert.equal((await f.request({action:'save',sheet:f.sheet})).ok,true);
  assert.equal((await f.request({action:'read',sheet:f.sheet})).data.version,'v1');
  assert.equal((await f.request({action:'history',sheet:f.sheet})).items.length,1);
  assert(f.logs.some(a=>a[0]==='snapshotCatalogUnavailable'));assert(f.logs.some(a=>a[0]==='snapshotLeaseReleaseUnavailable'));
});
test('delayed origin read cannot replace a later receipt and reports the skipped write',async()=>{
  const f=fixture(),release=f.holdSource();
  const pending=f.request({action:'save',sheet:f.sheet});
  for(let i=0;i<20;i++)await Promise.resolve();assert.equal(f.calls(),1);
  const newer={...f.snapshot,capturedAt:f.snapshot.capturedAt+100,data:{...f.snapshot.data,version:'newer'}};
  const sign=snapshot=>{const body=JSON.stringify({aud:'timetable-snapshot-capture',snapshot});return {body,signature:crypto.createHmac('sha256','fixture-secret'.repeat(4)).update(body).digest('base64url')};};
  assert.equal((await f.request({action:'save',sheet:f.sheet,receipt:sign(newer)})).outcome,'saved');
  release();assert.equal((await pending).outcome,'already-newer');
  assert.equal((await f.request({action:'read',sheet:f.sheet})).data.version,'newer');
  assert.equal((await f.request({action:'history',sheet:f.sheet})).items.length,1);
  assert.equal((await f.request({action:'save',sheet:f.sheet,receipt:sign(f.snapshot)})).outcome,'already-newer','an older read signed later is still older');
});

test('quiet hours skip scheduled executions and delayed retries but allow manual saving',async()=>{
  const f=fixture();f.rest();await f.exports.timetableSnapshotEveryTwoHours();assert.equal(f.calls(),0);
  assert.equal(f.exports.timetableSnapshotEveryTwoHours.config.timeZone,'Asia/Seoul');
  assert.equal((await f.request({action:'save',sheet:f.sheet})).ok,true);assert.equal(f.calls(),1);
});
test('media operations reject unauthorized and non-admin uploads before storage access',async()=>{
 const f=fixture();assert.equal((await f.request({action:'visitor_media'},'expired')).status,401);
 f.data.set('users/u',{role:'TEACHER',status:'ACTIVE',name:'강사'});
 for(const action of ['visitor_banner_save','visitor_banner_hide'])assert.equal((await f.request({action})).status,403);
});

test('active desk and staff can save and view history without account management privileges',async()=>{
 for(const role of ['STAFF','DESK']){
  const f=fixture();f.data.set('users/u',{role,status:'ACTIVE',name:'데스크 직원'});
  assert.equal((await f.request({action:'save',sheet:f.sheet})).ok,true);
  assert.equal((await f.request({action:'history',sheet:f.sheet})).ok,true);
  assert.equal((await f.request({action:'visitor_banner_hide'})).status,403);
  f.data.set('userAppAccess/u',{apps:{liveTimetable:false}});
  assert.equal((await f.request({action:'save',sheet:f.sheet})).status,403);
  f.data.delete('userAppAccess/u');f.data.set('users/u',{role,status:'DISABLED',name:'데스크 직원'});
  assert.equal((await f.request({action:'history',sheet:f.sheet})).status,403);
  assert.equal((await f.request({action:'save',sheet:f.sheet})).status,403);
 }
});

test('banner API permits managing staff and revokes immediately with permissions',async()=>{
 const f=fixture();f.data.set('users/u',{role:'STAFF',status:'ACTIVE',name:'직원'});
 f.data.set('userAppAccess/u',{permissions:{canManageSchedules:true}});
 const image='data:image/gif;base64,'+Buffer.from('GIF89a-fixture').toString('base64');
 assert.equal((await f.request({action:'visitor_banner_save',image,slot:2})).ok,true);
 assert(f.data.get('liveTimetableVisitorMedia/banner2').enabled);
 f.data.set('userAppAccess/u',{permissions:{}});
 assert.equal((await f.request({action:'visitor_banner_hide',slot:2})).status,403);
});

test('annex completion API checks active role and survives date changes',async()=>{const f=fixture();f.data.set('users/u',{role:'DESK',status:'ACTIVE',name:'직원'});assert.equal((await f.request({action:'annex_guide_mark',student:'검증',building:3,done:true})).ok,true);assert.equal((await f.request({action:'annex_guide_read',student:'검증',sheet:'10/20'})).guides[3].done,true);f.data.set('users/u',{role:'TEACHER',status:'ACTIVE',name:'강사'});assert.equal((await f.request({action:'annex_guide_read',student:'검증'})).status,403);});

test('expired read is 410, corruption is 422, valid data and role checks unchanged',async()=>{
 const f=fixture();await f.request({action:'save',sheet:f.sheet});const key='liveTimetableSnapshots/'+core.key(f.sheet,f.snapshot.date),saved=f.data.get(key);
 const stale=JSON.parse(saved.json);stale.capturedAt=Date.now()-86400001;f.data.set(key,{...saved,json:JSON.stringify(stale)});
 const expired=await f.request({action:'read',sheet:f.sheet});assert.equal(expired.status,410);assert.equal(expired.error,'SNAPSHOT_EXPIRED');assert(!expired.data);assert(f.logs.some(x=>x[1]?.reason==='expired'&&x[1]?.action==='read'));
 f.data.set(key,{...saved,json:'broken'});const corrupt=await f.request({action:'rooms',sheet:f.sheet});assert.equal(corrupt.status,422);assert.equal(corrupt.error,'INVALID_SNAPSHOT');assert(!corrupt.data);assert(f.logs.some(x=>x[1]?.reason==='json'));
 f.data.set(key,saved);assert.equal((await f.request({action:'read',sheet:f.sheet})).status,200);
 f.data.set('users/u',{role:'ADMIN',status:'DISABLED'});assert.equal((await f.request({action:'read',sheet:f.sheet})).status,403);
 assert(!JSON.stringify(f.logs).includes('학생A'));
});
test('schedule changes require an active instructor, and a quiet day never writes or forces a source read',async()=>{
  const f=fixture(),teacher={role:'TEACHER',status:'ACTIVE',name:'검증'};
  const input={action:'teacher_changes',sheet:f.sheet.split('(')[0],version:'v1'};
  f.data.set('users/u',teacher);
  assert.equal((await f.request(input,'expired')).status,401);
  assert.equal((await f.request({...input,teacher:'타인'})).status,403);
  assert.equal((await f.request(input)).changes.length,0);
  assert.equal(f.calls(),0);
  assert.equal(f.data.size,1);
  for (const extra of [{role:'DESK'},{status:'DISABLED'},{disabled:true},{active:false},{employmentStatus:'휴직'}]) {
    f.data.set('users/u',{...teacher,...extra});
    assert.equal((await f.request(input)).status,403);
  }
  f.data.set('users/u',teacher);
  f.data.set('userAppAccess/u',{apps:{liveTimetable:false}});
  assert.equal((await f.request(input)).status,403);
});
test('confirmation routes validate session, role, employment and live timetable access before reads or writes',async()=>{
  const f=fixture(), base={sheet:f.sheet.split('(')[0],version:'v1',revision:'a'.repeat(64)};
  for(const action of ['teacher_confirmation_read','teacher_confirmation_mark','teacher_confirmation_status','teacher_confirmation_detail']){
    const input={...base,action};
    assert.equal((await f.request(input,'expired')).status,401);
    for(const role of ['DESK','STAFF',...(/_(status|detail)$/.test(action)?['TEACHER','INSTRUCTOR']:['ADMIN'])]){
      f.data.set('users/u',{role,name:'검증',status:'ACTIVE'});
      assert.equal((await f.request(input)).status,403,role+' '+action);
    }
    const user={role:/_(status|detail)$/.test(action)?'ADMIN':'INSTRUCTOR',name:'검증',status:'ACTIVE'};
    for(const extra of [{disabled:true},{active:false},{employmentStatus:'퇴직'},{isActive:false},{status:'INACTIVE'}]){
      f.data.set('users/u',{...user,...extra});
      assert.equal((await f.request(input)).status,403);
    }
    f.data.set('users/u',user);
    f.data.set('userAppAccess/u',{apps:{liveTimetable:false}});
    assert.equal((await f.request(input)).status,403);
    f.data.delete('userAppAccess/u');
    if(action.endsWith('_status')){
      assert.equal((await f.request(input)).noDeliveries,true);
    }else if(action.endsWith('_detail')){
      assert.equal((await f.request(input)).status,403,'a row handle is required');
    }else if(action.endsWith('_mark')){
      assert.equal((await f.request(input)).stale,true);
    }
  }
  assert.equal(f.data.size,1);assert.equal(f.calls(),0);
});
