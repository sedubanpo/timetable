'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{createRuntime,templateProvider,selectSourceSheet}=require('../snapshot-functions/alimtalk-runtime'),R=require('../snapshot-functions/alimtalk-contract');
global.fetch=()=>{throw Error('OUTBOUND_FORBIDDEN');};
function memoryDb(seed){const data=new Map(Object.entries(seed));let chain=Promise.resolve();const snap=(id,v)=>({id,exists:v!==undefined,data:()=>structuredClone(v)});const doc=path=>({get:async()=>snap(path.split('/').at(-1),data.get(path)),create:async v=>{assert(!data.has(path));data.set(path,structuredClone(v));},path});
 const query=(c,filters=[],limit=Infinity)=>({doc:id=>doc(c+'/'+id),select:()=>query(c,filters,limit),where:(k,op,v)=>query(c,[...filters,[k,op,v]],limit),limit:n=>query(c,filters,n),get:async()=>{const rows=[...data].filter(([p,v])=>p.startsWith(c+'/')&&filters.every(([k,op,x])=>op==='=='?v[k]===x:op==='array-contains'?(v[k]||[]).includes(x):op==='in'?x.includes(v[k]):false)).slice(0,limit).map(([p,v])=>snap(p.split('/').at(-1),v));return {docs:rows,size:rows.length};}});
 return {collection:c=>query(c),runTransaction:fn=>{const p=chain.then(async()=>{const writes=[];const result=await fn({get:r=>r.get(),set:(r,v)=>writes.push([r.path,v]),create:(r,v)=>{assert(!data.has(r.path));writes.push([r.path,v]);}});for(const [p,v]of writes)data.set(p,structuredClone(v));return result;});chain=p.catch(()=>{});return p;}};}
for(const [runtimeRole,changed] of [['ADMIN',false],['STAFF',false],['DESK',false],['ADMIN',true],['ADMIN','batch'],['ADMIN','offline']])test(runtimeRole+(changed?' '+changed+' after snapshot':'')+' assembled HTTP runtime: source → mapping → recorded contact → preview; verified recipient with provider-managed SMS fallback',async()=>{
 const now=Date.parse('2026-10-28T03:00:00Z'),date='2026-10-28',grid={},owners={};for(let h=8;h<=23;h++){grid[h]=[[]];owners[h]=[[]];}grid[16]=[['1:1 수학 가상T','가학생 가상중2 정규','다른학생 가상중1 정규']];const snapshot={schema:1,date,sheet:'10/28(수)',capturedAt:now,data:{headers:['1강의실'],version:'content-v1-'+'a'.repeat(64),grid},owners,rooms:{rooms:['1강의실'],rows:[]}};
 const db=memoryDb({'users/admin':{status:'ACTIVE',role:runtimeRole},'userAppAccess/admin':{apps:{deskPortal:true,liveTimetable:true}},'intranetStaffScopes/admin':{enabled:true,campusId:'banpo'},'liveTimetableSnapshotJobs/catalog':{sheets:['10/28(수)']},'students/s1':{name:'가학생',school:'가상중',grade:'2',fatherContact:'01000000002',studentContact:'01000000003',status:'ACTIVE',motherContact:'01000000001'}}),calls=[];
 let offline=false;
 const request=async(url,options)=>{calls.push([url,options.method]);if(offline&&url.includes('/macros/'))throw Error('origin offline');if(url.includes('action=version&sheet=')){
  assert.equal(new URL(url).searchParams.get('sheet'),snapshot.sheet);
  if(offline)throw Error('unavailable');
  return {ok:true,json:async()=>({ok:true,version:snapshot.data.version})};
 }if(url.endsWith('?mode=api&action=sheets')&&options.method==='GET')return {ok:true,json:async()=>({ok:true,sheets:[snapshot.sheet]})};if(url==='https://script.google.com/macros/s/mock/exec'&&options.method==='POST')return {ok:true,json:async()=>({ok:true,sheets:[snapshot.sheet],snapshots:[snapshot]})};if(url==='https://api.solapi.com/kakao/v2/templates/'+R.templateId&&options.method==='GET')return {ok:true,json:async()=>({templateId:R.templateId,channelId:R.pfId,name:R.templateName,status:'APPROVED',content:R.content})};if(url==='https://api.solapi.com/messages/v4/send-many/detail'&&options.method==='POST'){
   const {messages}=JSON.parse(options.body);assert.equal(messages.length,1);assert(['01000000001','01000000003'].includes(messages[0].to));assert.equal(messages[0].type,'ATA');assert.equal(messages[0].kakaoOptions.disableSms,false);assert.equal(messages[0].from,'0212345678');
   const replacements=messages[0].replacements;assert.equal(replacements.length,1);assert.equal(replacements[0].to,messages[0].to);assert.equal(replacements[0].type,'LMS');assert(replacements[0].text.includes('16:00 ~ 17:00'));assert(replacements[0].text.includes('https://pf.kakao.com/_KIZxin/chat'));assert(!replacements[0].text.includes('버튼'));assert(messages[0].kakaoOptions.variables['#{수업목록}'].includes('16:00–17:00'));
   return {ok:true,json:async()=>({groupInfo:{groupId:'g'},messageList:[{messageId:'m',customFields:messages[0].customFields,statusCode:'2000'}]})};
 }throw Error('UNMOCKED_OUTBOUND');};
 const handler=createRuntime({db,auth:{verifyIdToken:async(t,r)=>{assert.equal(r,true);return {uid:'admin'};}},sourceUrl:'https://script.google.com/macros/s/mock/exec',sourceSecret:'synthetic-source-secret'.repeat(2),apiKey:'synthetic-key',apiSecret:'synthetic-secret',fallbackFrom:'0212345678',request,now:()=>now});
 async function api(action,input){const res={code:200,set(){return this;},status(c){this.code=c;return this;},json(v){this.body=v;return this;},end(){}};await handler({method:'POST',headers:{origin:'https://sedubanpo.github.io','content-type':'application/json',authorization:'Bearer synthetic'},body:{action,input}},res);return res;}
 if(runtimeRole!=='ADMIN')for(const action of ['testPreview','realTestPreview','testResults','realTestResults'])assert.equal((await api(action,{date,targets:[{studentId:'s1'}],studentIds:['s1']})).body.code,'FORBIDDEN');
 const source=(await api('inspect',{date})).body;assert.equal((await api('candidates',{query:'가학생'})).body.candidates[0].id,'s1');
 assert.equal((await api('saveMapping',{date,sourceRevision:source.revision,entryIds:source.entries.filter(e=>e.sourceName==='가학생' || e.label.startsWith('가학생')).map(e=>e.id),studentId:'s1',confirmed:true})).code,200);
 const c=(await api('contactChoices',{date,studentId:'s1'})).body;assert.equal((await api('saveClearance',{...c,date,relations:['mother','student'],campusConfirmed:true,contactConfirmed:true,note:'모의 확인'})).code,200);
 const p=(await api('preview',{date,targets:[{studentId:'s1',recipientIds:['mother']}]})).body;assert.equal(p.counts.messages,1);assert.equal(p.sendEnabled,true);assert.deepEqual(p.rows[0].choices.map(r=>r.id),['mother']);assert(!JSON.stringify(p).includes('01000000001'));
 for(const id of ['student','father']){
  const held=(await api('preview',{date,targets:[{studentId:'s1',recipientIds:[id]}]})).body;
  assert.equal(held.counts.messages,0);assert.equal((await api('send',{previewId:held.previewId})).body.code,'HELD');
 }
 const storedAt=now-60000;
 const saved={...snapshot,capturedAt:storedAt};
 const core=require('../snapshot-functions/core');
 await db.runTransaction(tx=>tx.set(db.collection(core.COLLECTION).doc(core.key(snapshot.sheet,date)),{date,sheet:snapshot.sheet,capturedAt:storedAt,json:JSON.stringify(saved)}));
 const exportsBefore=calls.filter(([url,method])=>url.includes('/macros/')&&method==='POST').length;
 offline=changed==='offline';
 const sourceCalls=calls.filter(([url])=>url.includes('/macros/')).length;
 const roster=(await api('batchRoster',{date,audience:'guardian'})).body;
 assert.equal(roster.snapshotAt,storedAt);
 assert.equal(roster.rows.find(r=>r.studentId==='s1').state,'unsent');assert.equal(roster.rows.find(r=>r.name==='다른학생').studentId,null);
 const bulk=(await api('batchPreview',{date,audience:'guardian',mode:'unsent'})).body;assert.deepEqual(bulk.items.map(i=>i.relation),['모']);
 assert.equal((await api('batchSend',{date,audience:'student',mode:'unsent',previewId:bulk.previewId,tickets:bulk.items.map(i=>i.ticket),confirmed:true})).body.code,'PREVIEW_EXPIRED');
 const studentPlan=async ids=>(await api('studentPreview',{date,targets:[{studentId:'s1',recipientIds:ids}]})).body;
 const studentPreview=await studentPlan(['student']);
 assert.equal(studentPreview.snapshotAt,storedAt);
 assert.equal(bulk.snapshotAt,storedAt);
 assert.equal(calls.filter(([url,method])=>url.includes('/macros/')&&method==='POST').length,exportsBefore);
 const submit=()=>api('batchSend',{date,audience:'guardian',mode:'unsent',previewId:bulk.previewId,tickets:bulk.items.map(i=>i.ticket),confirmed:true});
 if(changed==='batch'){
  const result=await submit();assert.equal(result.body.results[0].state,'ACCEPTED');
  assert.equal(calls.filter(([u,m])=>u.includes('/macros/')&&m==='POST').length,exportsBefore);
  assert.equal(calls.filter(([u])=>u.includes('action=version')).length,0);
  assert.equal(calls.filter(([u])=>u.includes('/send-many/')).length,1);
  return;
 }
 if(changed==='offline'){
  offline=true;
  const args={date,audience:'guardian',mode:'unsent',previewId:bulk.previewId,tickets:bulk.items.map(i=>i.ticket)};
  assert.deepEqual((await api('batchCheck',args)).body,{checked:1});
  assert.equal(calls.filter(([u])=>u.includes('/send-many/')).length,0);
  assert.equal((await submit()).body.results[0].state,'ACCEPTED');
  assert.equal(calls.filter(([url])=>url.includes('/macros/')).length,sourceCalls);
  assert.equal(calls.filter(([u])=>u.includes('/send-many/')).length,1);
  return;
 }
 if(changed){
  snapshot.data.version='content-v1-'+'b'.repeat(64);
  grid[17]=structuredClone(grid[16]);
  await core.save(db,snapshot,now);
  assert.equal((await api('studentSend',{previewId:studentPreview.previewId})).body.code,'SNAPSHOT_OUTDATED');
  assert.equal((await api('batchSend',{date,audience:'guardian',mode:'unsent',previewId:bulk.previewId,tickets:bulk.items.map(i=>i.ticket),confirmed:true})).body.code,'SNAPSHOT_OUTDATED');
  assert.equal(calls.filter(([u])=>u.includes('/send-many/')).length,0);
  return;
 }
 assert.deepEqual(studentPreview.rows[0].choices.map(r=>r.id),['student']);
 assert.equal((await studentPlan(['mother'])).counts.messages,0);
 assert.equal((await api('studentSend',{previewId:p.previewId})).body.code,'PREVIEW_EXPIRED');
 assert(calls.every(([u,m])=>m==='GET'||u.includes('/macros/')));
 for(let i=0;i<2;i++)assert.equal((await api('send',{previewId:p.previewId})).body.results[0].state,'ACCEPTED');
 assert.equal(calls.filter(([u])=>u.includes('/send-many/')).length,1);
 const sent=(await api('studentSend',{previewId:studentPreview.previewId})).body;
 assert.equal(sent.results[0].masked,'010-****-0003');
 assert.equal((await api('studentResults',{date,studentIds:['s1']})).body.results.length,1);
 assert.equal((await api('results',{date,studentIds:['s1']})).body.results.length,1);
});
test('provider hard lock remains even when HTTP handler bypassed',async()=>{let calls=0;const p=templateProvider({apiKey:'synthetic',apiSecret:'synthetic',request:async()=>{calls++;}});await assert.rejects(p.sendOne({}),{code:'SENDING_DISABLED'});assert.equal(calls,0);});

test('only a bare timetable date or 직보 can be an operating tab, including older exam dates',()=>{
 const now=Date.UTC(2026,10,18),date='2026-11-19',main='11/19(목)',other=main+' 수능',draft=other+'_가안';
 assert.equal(selectSourceSheet([draft,other,main],date,now),main);
 for(const names of [[draft],[other],[]])assert.throws(()=>selectSourceSheet(names,date,now),{code:'SOURCE_SHEET_UNCONFIRMED'});
 assert.equal(selectSourceSheet(['11/20(금)','11/20(금) 가안'],'2026-11-20',now),'11/20(금)');
});

test('December 7 notices require the selected exam-prep sheet',()=>{
 const now=Date.UTC(2026,11,6),date='2026-12-07',sheet='12/07(월)_직보',original='12/07(월)_원본';
 for(const names of [[original,sheet],[sheet,original],[sheet]])assert.equal(selectSourceSheet(names,date,now),sheet);
 for(const names of [[original],[sheet+'_가안'],[]])assert.throws(()=>selectSourceSheet(names,date,now),{code:'SOURCE_SHEET_UNCONFIRMED'});
});

test('exam-prep notices use the unique weekday-matched sheet beside its source copies on any date',()=>{
 const now=Date.UTC(2026,11,7),date='2026-12-08',sheet='12/8(화)_직보',copy='12/8(화)의 원본';
 for(const names of [[sheet],[copy,sheet],[sheet,copy],['12/08(화)_원본','13/99(월)',sheet]])
  assert.equal(selectSourceSheet(names,date,now),sheet);
 for(const names of [[copy],[copy,sheet+'_가안'],[sheet,'12/08(화)_직보'],['12/8(월)_직보'],[]])
  assert.throws(()=>selectSourceSheet(names,date,now),{code:'SOURCE_SHEET_UNCONFIRMED'});
 assert.equal(selectSourceSheet(['12/09(수)_원본','12/09(수)_직보'],'2026-12-09',now),'12/09(수)_직보');
 assert.equal(selectSourceSheet(['12/9(수)'],'2026-12-09',now),'12/9(수)');
});

test('live catalog discovers new days and revalidates cached choices with each fresh export',async()=>{
 const {createNoticeReader}=require('../snapshot-functions/alimtalk-runtime');
 const date='2026-12-08',ordinary='12/8(화)',sheet=ordinary+'_직보',copy=ordinary+'의 원본';
 let names=[ordinary],gets=0,reads=[],removed=false;
 const reader=createNoticeReader('https://source.test/fixture',async()=>{
  gets++;return {ok:true,json:async()=>({ok:true,sheets:names})};
 },()=>Date.UTC(2026,11,7),async({sheet})=>{
  reads.push(sheet);
  if(removed){removed=false;throw Object.assign(Error(),{code:'SOURCE_SHEET_REMOVED'});}
  return {sheet,sourceSheets:names};
 });
 assert.equal((await reader(date)).sheet,ordinary);
 names=[sheet,copy];
 assert.equal((await reader(date)).sheet,sheet);
 assert.deepEqual(reads,[ordinary,ordinary,sheet]);
 names=[ordinary];removed=true;
 assert.equal((await reader(date)).sheet,ordinary);
 assert.equal(gets,2);
 names=[ordinary,ordinary+'_가안'];
 assert.equal((await reader(date)).sheet,ordinary);
 names=[ordinary,sheet];
 await assert.rejects(reader(date),{code:'SOURCE_SHEET_UNCONFIRMED'});
});

test('reference originals never participate in notice selection throughout the week',()=>{
 const now=Date.UTC(2026,11,7);
 for(const [i,weekday] of [...'월화수목금토일'].entries()){
  const day=7+i,date='2026-12-'+String(day).padStart(2,'0'),base='12/'+day+'('+weekday+')';
  const backups=[base+' 원본',base+'_직보의 원본',base+'(원본 보관)',base+'_원본_2'];
  for(const active of [base,base+'_직보',base+' 직보'])
   assert.equal(selectSourceSheet([...backups,active],date,now),active);
  for(const list of [backups,[...backups,base,base+'_직보']])
   assert.throws(()=>selectSourceSheet(list,date,now),{code:'SOURCE_SHEET_UNCONFIRMED'});
 }
});

test('a displayed sheet avoids a cold catalog round trip but cannot override an ambiguous signed catalog',async()=>{
 const {createNoticeReader}=require('../snapshot-functions/alimtalk-runtime');
 const date='2026-12-08',active='12/8(화)_직보',backup=active+' 원본';
 let names=[active,backup],catalogs=0,grids=0;
 const read=createNoticeReader('fixture:hint',async()=>{catalogs++;return {ok:true,json:async()=>({ok:true,sheets:names})};},()=>Date.UTC(2026,11,8),async({sheet})=>{
  grids++;assert.equal(sheet,active);return {sheet,sourceSheets:names};
 });
 assert.equal((await read(date,undefined,active)).sheet,active);assert.equal(catalogs,0);assert.equal(grids,1);
 names.push('12/8(화)');await assert.rejects(read(date,undefined,active),{code:'SOURCE_SHEET_UNCONFIRMED'});
});
test('overlapping roster source reads share work, and both success and failure release the next read',async()=>{
 const {rosterGrid}=require('../snapshot-functions/alimtalk-runtime');let count=0;
 const read=async()=>++count;
 assert.deepEqual(await Promise.all([rosterGrid('a',read),rosterGrid('a',read),rosterGrid('b',read)]),[1,1,2]);
 await assert.rejects(rosterGrid('a',async()=>{throw Error('source');}));
 assert.equal(await rosterGrid('a',read),3);
});

test('notice preparation uses only the valid saved operating sheet and refreshes on conflicts and mismatched display versions',async()=>{
 const core=require('../snapshot-functions/core'),{createNoticeReader}=require('../snapshot-functions/alimtalk-runtime');
 const now=Date.UTC(2026,11,8),date='2026-12-08',sheet='12/8(화)_직보',backup=sheet+' 원본';
 function snapshot(name,at){
  const hours=Object.fromEntries(Array.from({length:16},(_,i)=>[i+8,[[]]]));
  return {schema:1,date,sheet:name,capturedAt:at,data:{headers:['1강의실'],grid:hours,version:'v1'},rooms:{},owners:hours};
 }
 async function read(records,options={},names){
  const seed={};
  for(const record of records){
   const saved=snapshot(record.name,record.at??now);
   seed[core.COLLECTION+'/'+core.key(record.name,date)]={date,sheet:record.name,capturedAt:saved.capturedAt,json:record.json??JSON.stringify(saved)};
  }
  if(names)seed['liveTimetableSnapshotJobs/catalog']={sheets:names,capturedAt:now};
  let calls=0;
  const readNotice=createNoticeReader('https://fixture/'+Math.random(),async()=>{throw Error('unexpected catalog request');},()=>now,async()=>{
   calls++;return {...snapshot(sheet,now),sourceSheets:[sheet,backup]};
  },memoryDb(seed));
  const result=await readNotice(date,undefined,sheet,options);
  if(options.version)assert(!result.snapshotDiffers);
  return [result.noticeSnapshotAt,calls];
 }
 assert.deepEqual(await read([{name:backup},{name:sheet}]),[now,0]);
 assert.deepEqual(await read([{name:sheet}],{source:'snapshot'}),[now,1]);
 assert.deepEqual(await read([{name:sheet}],{source:'snapshot',version:'v1'}),[now,0]);
 assert.deepEqual(await read([{name:sheet}],{source:'snapshot',version:'v2'}),[now,1]);
 assert.deepEqual(await read([{name:sheet}],{source:'live'}),[undefined,1]);
 assert.deepEqual(await read([],{source:'snapshot'}),[now,1]);
 for(const rows of [[],[{name:backup}],[{name:sheet,at:now-86400001}],[{name:sheet,json:'{}'}],[{name:sheet},{name:'12/08(화)'}]])
  assert.deepEqual(await read(rows),[undefined,1]);
 assert.deepEqual(await read([{name:sheet}],{version:'v2'}),[now,1]);
 assert.deepEqual(await read([{name:sheet}],{},[sheet,'12/8(화) 가안','12/8(화)_참고용']),[now,0]);
 assert.deepEqual(await read([{name:sheet}],{},[sheet,'12/8(화)']),[undefined,1]);
});

test('live preflight re-reads the signed source and refuses a revision changed since preview',async()=>{
 const {createNoticeReader}=require('../snapshot-functions/alimtalk-runtime');
 const sheet='12/9(수)_직보',date='2026-12-09',pin={sheet,version:'first',source:'live'};
 let version='first',reads=0;
 const reader=createNoticeReader('fixture:live',()=>{throw Error('unexpected catalog');},()=>Date.UTC(2026,11,8),async()=>{
  reads++;return {sheet,data:{version},sourceSheets:[sheet]};
 });
 assert.equal((await reader(date,undefined,sheet,{source:'live',forDelivery:true})).noticeLive,true);
 assert.equal((await reader(date,undefined,undefined,undefined,pin)).data.version,version);
 version='second';await assert.rejects(reader(date,undefined,undefined,undefined,pin),{code:'LIVE_CHANGED'});
 assert.equal(reads,3);
});

function autoSnapshotFixture(){
 const core=require('../snapshot-functions/core'),{createNoticeReader,readReviewedNotice}=require('../snapshot-functions/alimtalk-runtime');
 const date='2027-01-01',sheet='1/1(금)',ref=sheet+'_지난주 참고용';
 let clock=Date.parse('2026-12-31T12:41:00Z');
 const db=memoryDb({}),record=db.collection(core.COLLECTION).doc(core.key(sheet,date));
 const state={version:'v1',names:[sheet,ref],reads:0};
 const grid=(version,at)=>({
  schema:1,sheet,date,capturedAt:at,data:{headers:['1강의실'],version,grid:Object.fromEntries(Array.from({length:16},(_,i)=>[i+8,[i===8?['수학 1:1 모의T','예시생 예시중1 정규']:[]]]))},
  owners:Object.fromEntries(Array.from({length:16},(_,i)=>[i+8,[[]]])),rooms:{rooms:['1강의실'],rows:[]}
 });
 const read=createNoticeReader('mock:'+Math.random(),async()=>({ok:true,json:async()=>({ok:true,sheets:state.names})}),()=>clock,()=>assert.fail('use signed gate'),db);
 const quality={noticeSource:async(input,withGrid)=>{
  assert.equal(input.sheet,sheet);assert.equal(input.date,date);assert.equal(withGrid,true);state.reads++;
  if(state.error)throw Object.assign(Error(),{code:state.error});
  const version=state.version,snapshot=grid(version,++clock);
  if(state.race){state.race=false;state.version='v3';await core.save(db,grid('v3',++clock),clock);}
  if(state.invalid)snapshot.data.grid[16]=[];
  return {sheet,version,held:new Set(['예시생']),grid:{...snapshot,sourceSheets:state.names}};
 }};
 const run=(preparation,expectedSnapshot)=>readReviewedNotice(read,quality,date,undefined,{sheetHint:sheet,preparation,expectedSnapshot});
 return {state,db,record,run,sheet,seed:()=>core.save(db,grid('v1',clock-1000),clock)};
}
test('signed auto refresh pins the latest version, retains holds privately, deduplicates and invalidates old tickets',async()=>{
 const {state,run,record,sheet,seed}=autoSnapshotFixture();await seed();
 const mode={source:'snapshot',version:'v1'};
 const hit=await run(mode);assert.equal(hit.snapshot.data.version,'v1');assert.equal(state.reads,0);
 state.version='v2';
 const [first,second]=await Promise.all([run({...mode,version:'v2'}),run({...mode,forDelivery:true})]);
 for(const {snapshot,held} of [first,second]){
  assert.equal(snapshot.data.version,'v2');assert(snapshot.noticeOriginChecked);assert(snapshot.noticeSnapshotAt);
  assert.deepEqual([...held],['예시생']);assert(!snapshot.snapshotDiffers);
 }
 const stored=(await record.get()).data();assert.equal(stored.history.length,2);
 assert.equal(stored.history[0].source,'notice-origin');
 assert(!/sourceSheets|noticeOrigin|held|참고용/.test(stored.json));
 const pin={sheet,version:'v2'};
 const checked=await run(undefined,pin);assert.equal(checked.snapshot.noticeSnapshotAt,stored.capturedAt);
 assert.equal((await record.get()).data().history.length,2);
 state.version='v3';
 await assert.rejects(run(undefined,pin),{code:'SNAPSHOT_OUTDATED'});
 assert.equal(JSON.parse((await record.get()).data().json).data.version,'v3');
 const fresh=await run({...mode,forDelivery:true});assert.equal(fresh.snapshot.data.version,'v3');
 assert(!fresh.snapshot.snapshotDiffers);assert.equal((await record.get()).data().history.length,3);
});
test('missing snapshot is populated on demand, explicit live stays read-only and a late writer cannot roll back a newer revision',async()=>{
 const {state,run,record}=autoSnapshotFixture();
 await run({source:'live'});assert(!(await record.get()).exists);
 const created=await run({source:'snapshot'});assert(created.snapshot.noticeSnapshotAt);
 state.race=true;state.version='v2';
 const result=await run({source:'snapshot',version:'v2'});
 assert.equal(result.snapshot.data.version,'v3');assert.equal((await record.get()).data().history.length,2);
});
test('stale source failures and ambiguous tabs leave the last good copy intact, a write outage uses pinned live data',async()=>{
 const {db,run,record,seed,state,sheet}=autoSnapshotFixture();await seed();
 state.version='v2';const mode={source:'snapshot',version:'v2'};
 state.error='SOURCE_TIMEOUT';await assert.rejects(run(mode),{code:'SOURCE_TIMEOUT'});delete state.error;
 state.names.push(sheet+'_직보');await assert.rejects(run(mode),{code:'SOURCE_SHEET_UNCONFIRMED'});state.names.pop();
 state.invalid=true;await assert.rejects(run(mode),{code:'INVALID_SNAPSHOT'});state.invalid=false;
 db.runTransaction=async()=>{throw Error('storage offline');};
 const fallback=await run(mode);assert(fallback.snapshot.noticeLive);assert.equal(fallback.snapshot.data.version,'v2');assert(!fallback.snapshot.noticeSnapshotAt);
 assert.equal(JSON.parse((await record.get()).data().json).data.version,'v1');
 state.version='v3';await assert.rejects(run(undefined,{source:'live',sheet,version:'v2'}),{code:'LIVE_CHANGED'});
});
test('staff HTTP roster, parent and pupil previews and read-only batch check follow the same fresh source without a send',async()=>{
 const core=require('../snapshot-functions/core');
 const date='2027-01-01',sheet='1/1(금)',ref=sheet+' 참고용';
 let time=Date.parse('2026-12-31T12:44:00Z'),room='1강의실',reads=0;
 const hours=()=>Object.fromEntries(Array.from({length:16},(_,i)=>[i+8,[[]]]));
 const snapshot=()=>{
  const grid=hours(),owners=hours();
  grid[16]=[['수학 1:1 가상T','가학생 가상중2 정규']];owners[16]=[['가상T']];
  return {schema:1,sheet,date,capturedAt:time,data:{headers:[room],version:'v'+room[0],grid},owners,rooms:{rooms:[room],rows:[]}};
 };
 const db=memoryDb({'users/admin':{status:'ACTIVE',role:'ADMIN'},'userAppAccess/admin':{apps:{deskPortal:true,liveTimetable:true}},'intranetStaffScopes/admin':{enabled:true,campusId:'banpo'},
  'liveTimetableSnapshotJobs/catalog':{sheets:[sheet,ref],capturedAt:time},
  'students/s1':{name:'가학생',school:'가상중',grade:'2',studentContact:'01000000003',status:'ACTIVE',motherContact:'01000000001'}});
 await core.save(db,snapshot(),time);room='2강의실';
 const request=async(url,options)=>{
  if(url.includes('/macros/')){
   const envelope=JSON.parse(options.body),args=JSON.parse(envelope.body);
   assert.equal(args.op,'gate');assert.equal(args.sheet,sheet);assert.equal(args.withGrid,true);
   reads++;
   return {ok:true,json:async()=>({ok:true,heldNames:[],version:snapshot().data.version,sheets:[ref,sheet],snapshots:[snapshot()]})};
  }
  assert.equal(options.method,'GET','no provider writes allowed');
  return {ok:true,json:async()=>({templateId:R.templateId,channelId:R.pfId,name:R.templateName,status:'APPROVED',content:R.content})};
 };
 const handler=createRuntime({db,auth:{verifyIdToken:async()=>({uid:'admin'})},sourceUrl:'https://script.google.com/macros/s/mock/exec',sourceSecret:'x'.repeat(32),apiKey:'test',apiSecret:'test',fallbackFrom:'0212345678',request,now:()=>time});
 const api=async(action,input)=>{
  time+=1000;let response;
  await handler({method:'POST',headers:{authorization:'Bearer synthetic','content-type':'application/json'},body:{action,input}}, {set(){},status(){return this;},json(v){response=v;return this;}});
  return response;
 };
 const ctx={date,audience:'guardian',mode:'unsent',sourceMode:'snapshot',sheetHint:sheet,gridVersion:'v2'};
 const roster=await api('batchRoster',ctx);assert.equal(roster.snapshotGridVersion,'v2');assert.equal(roster.snapshotDiffers,false);assert.equal(reads,1);
 assert.equal((await api('batchRoster',ctx)).snapshotAt,roster.snapshotAt);assert.equal(reads,1);
 room='3강의실';
 const bulk=await api('batchPreview',ctx);
 assert.equal(bulk.items?.length,1,JSON.stringify(bulk));assert.match(bulk.items[0].text,/3강의실/);assert(bulk.originChecked);
 const check={...ctx,gridVersion:'v3',previewId:bulk.previewId,tickets:bulk.items.map(x=>x.ticket)};
 assert.deepEqual(await api('batchCheck',check),{checked:1});
 const single=await api('studentPreview',{...ctx,targets:[{studentId:'s1',recipientIds:['student']}]});
 assert.equal(single.snapshotRef?.version,'v3');assert.match(single.rows[0].text,/3강의실/);
 assert.equal(single.snapshotAt,bulk.snapshotAt);
 room='4강의실';
 assert.equal((await api('batchCheck',check)).code,'SNAPSHOT_OUTDATED');
 const fresh=await api('batchPreview',{...ctx,audience:'student'});
 assert.equal(fresh.snapshotGridVersion,'v4');assert.match(fresh.items[0].text,/4강의실/);
 assert.equal((await core.history(db,sheet,time)).items.length,4);
});
