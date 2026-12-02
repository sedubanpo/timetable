const {test}=require('node:test'),assert=require('node:assert/strict');
const {handle,identity,validate,date,empty}=require('./core');
// Firestore merge:true merges nonempty maps recursively, unlike an update of a whole field.
function mergeDocument(old, next) {
  const result = {...old};
  for (const [key, value] of Object.entries(next)) {
    const map = value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length;
    result[key] = map ? mergeDocument(result[key],value) : structuredClone(value);
  }
  return result;
}
function database() {
  const data = new Map();
  let chain = Promise.resolve();
  function ref(path) {
    return {
      id:path.split('/').at(-1), path, collection:c=>query(path+'/'+c),
      get:async()=>({exists:data.has(path), data:()=>structuredClone(data.get(path))})
    };
  }
  function query(path, field='__name__', desc=false, size=100, after=null) {
    return {
      doc:id=>ref(path+'/'+id),
      orderBy:(f,d)=>query(path,f,d==='desc',size,after),
      limit:n=>query(path,field,desc,n,after),
      startAfter:a=>query(path,field,desc,size,a),
      get:async()=>{
        const docs=[...data.keys()]
          .filter(key=>key.startsWith(path+'/')&&!key.slice(path.length+1).includes('/'))
          .map(key=>({id:key.split('/').at(-1),data:()=>structuredClone(data.get(key))}));
        const value=doc=>field==='__name__'?doc.id:doc.data()[field];
        docs.sort((a,b)=>{
          const x=value(a), y=value(b);
          return (x<y?-1:x>y?1:0)*(desc?-1:1);
        });
        return {docs:docs.filter(doc=>!after||doc.id>after).slice(0,size)};
      }
    };
  }
  function set(ref, value, options) {
    const old=data.get(ref.path);
    if (options?.mergeFields) {
      const fields=Object.fromEntries(options.mergeFields.map(key=>[key,structuredClone(value[key])]));
      data.set(ref.path,{...old,...fields});
    } else {
      data.set(ref.path,options?.merge?mergeDocument(old,value):structuredClone(value));
    }
  }
  function runTransaction(fn) {
    const result=chain.then(async()=>{
      const writes=[];
      const tx={
        get:ref=>ref.get(),
        set:(ref,value,options)=>writes.push(()=>set(ref,value,options)),
        update:(ref,value)=>writes.push(()=>set(ref,value,{mergeFields:Object.keys(value)})),
        create:(ref,value)=>{
          if(data.has(ref.path))throw Error('exists');
          writes.push(()=>set(ref,value));
        }
      };
      const out=await fn(tx);
      writes.forEach(write=>write());
      return out;
    });
    chain=result.catch(()=>{});
    return result;
  }
  return {data,collection:c=>query(c),runTransaction};
}
const teacher={uid:'teacher1',name:'합성 강사',admin:false},admin={uid:'admin1',name:'합성 관리자',admin:true};
const body=()=>({...empty(),rows:[{id:1,name:'합성 학생',start:840,end:900,type:'개별',note:'보강'}],subjects:{14:'수학'}});
const req=(action,revision=0,data=body(),operationId='operation-12345678')=>({action,date:'2026-10-01',revision,data,operationId});
test('access is active account based; no client role or owner spoofing',async()=>{assert.throws(()=>identity({role:'ADMIN',status:'DISABLED'}, {},{},'a'));assert.throws(()=>identity({role:'TEACHER',status:'ACTIVE',name:'A'},{},{apps:{liveTimetable:false}},'a'));assert.equal(identity({role:'STAFF',status:'ACTIVE',name:'A'},{},{permissions:{canManageSchedules:true}},'a').admin,true);const db=database();await assert.rejects(handle(db,teacher,{action:'list',date:'2026-10-01'}),/FORBIDDEN/);await assert.rejects(handle(db,teacher,{action:'versions',uid:'other',date:'2026-10-01'}),/FORBIDDEN/);await handle(db,teacher,{...req('saveDraft'),uid:'other'});assert([...db.data.keys()].every(k=>k.includes('/teacher1')));});
test('strict dates, rows, subjects and overlapping intervals',()=>{assert.throws(()=>date('2026-02-30'));assert.throws(()=>validate({...body(),rows:[...body().rows,...body().rows]}));assert.throws(()=>validate({...body(),subjects:{'24':'bad'}}));assert.throws(()=>validate({...body(),rows:[...body().rows,{...body().rows[0],id:2,start:850}]}),/OVERLAP/);assert.equal(validate({...body(),rows:[...body().rows,{...body().rows[0],id:2,start:900,end:960}]}).rows.length,2);assert.throws(()=>validate({...body(),rows:[{...body().rows[0],end:1441}]}));});
test('draft revisions, idempotent retry, multi-tab conflict and date isolation',async()=>{const db=database();assert.equal((await handle(db,teacher,req('saveDraft'))).revision,1);assert.equal((await handle(db,teacher,req('saveDraft'))).revision,1);await assert.rejects(handle(db,teacher,req('saveDraft',0,body(),'operation-22222222')),/CONFLICT/);await assert.rejects(handle(db,teacher,req('saveDraft',1,{...body(),subjects:{} })),/INVALID_OPERATION/);const draft=await handle(db,teacher,{action:'draft',date:'2026-10-01'});assert.equal(draft.draft.rows[0].note,'보강');assert.equal((await handle(db,teacher,{action:'draft',date:'2026-10-02'})).draft.rows.length,0);});
test('immutable submissions, duplicate submit, per-version status and latest metadata',async()=>{const db=database();let one=await handle(db,teacher,req('submit'));assert.equal(one.version.number,1);assert.equal((await handle(db,teacher,req('submit'))).version.number,1);const data=body();data.subjects[14]='영어';let two=await handle(db,teacher,req('submit',1,data,'operation-22222222'));assert.equal(two.version.number,2);let all=await handle(db,admin,{action:'versions',uid:teacher.uid,date:'2026-10-01'});assert.equal(all.versions[1].subjects[14],'수학');let status={action:'status',uid:teacher.uid,date:'2026-10-01',operationId:one.version.operationId,statusRevision:0,state:'반영 완료'};await assert.rejects(handle(db,teacher,status),/FORBIDDEN/);await handle(db,admin,status);await handle(db,admin,status);const list=await handle(db,admin,{action:'list',date:'2026-10-01'});assert.equal(list.items[0].latest.state,'미확인');assert(!JSON.stringify(list).includes('합성 학생'));await assert.rejects(handle(db,admin,{...status,state:'확인 중'}),/CONFLICT/);});
test('submit refuses empty or uncommitted forms; concurrent writer only one wins',async()=>{const db=database();await assert.rejects(handle(db,teacher,req('submit',0,empty())),/UNFINISHED_INPUT/);const d=body();d.form[0]='unfinished';await assert.rejects(handle(db,teacher,req('submit',0,d)),/UNFINISHED_INPUT/);const result=await Promise.allSettled([handle(db,teacher,req('saveDraft')),handle(db,teacher,req('saveDraft',0,body(),'operation-22222222'))]);assert.equal(result.filter(r=>r.status==='fulfilled').length,1);});
module.exports={database};

test('active desk and staff review submitted timetables without unrelated admin rights', async () => {
  const db=database(), day='2026-10-01';
  await handle(db,teacher,req('submit'));
  const privateDraft=body();
  privateDraft.form[0]='다음 수업 초안';
  await handle(db,teacher,req('saveDraft',1,privateDraft,'draft-private-12345'));
  const ownAccount=role=>identity({role,status:'ACTIVE',name:'검토자'}, {}, {}, 'reviewer');
  for (const role of ['DESK','STAFF']) {
    const who=ownAccount(role);
    assert.equal(who.canReviewHandoffs,true);
    assert.equal(who.admin,false);
    const list=await handle(db,who,{action:'list',date:day});
    assert.equal(list.items.length,1);
    const {versions}=await handle(db,who,{action:'versions',date:day,uid:teacher.uid});
    assert.equal(versions[0].rows[0].name,'합성 학생');
    assert(!JSON.stringify({list,versions}).includes('다음 수업 초안'));
    const ownDraft=await handle(db,who,{action:'draft',date:day,uid:teacher.uid});
    assert.deepEqual(ownDraft.draft,empty());
    await assert.rejects(handle(db,who,{action:'review',date:day}),/FORBIDDEN/);
    const state=await handle(db,who,{action:'status',date:day,uid:teacher.uid,operationId:versions[0].operationId,statusRevision:versions[0].statusRevision,state:'확인 중'});
    assert.equal(state.version.state,'확인 중');
    assert.equal(state.version.statusRevision,1,'repeating the current state preserves original audit record');
  }
  for (const role of ['TEACHER','INSTRUCTOR']) {
    const who=ownAccount(role);
    assert.equal(who.canReviewHandoffs,false);
    await assert.rejects(handle(db,who,{action:'versions',date:day,uid:teacher.uid}),/FORBIDDEN/);
  }
  assert.throws(()=>identity({role:'DESK',status:'ACTIVE',name:'D'},{},{apps:{liveTimetable:false}},'desk'),/FORBIDDEN/);
  assert.throws(()=>identity({role:'STAFF',status:'DISABLED',name:'S'},{},{},'staff'),/FORBIDDEN/);
});

test('a draft replaces its complete set of subjects and reports the persisted save time', async () => {
  const db=database(), draft=()=>handle(db,teacher,{action:'draft',date:'2026-10-01'});
  assert.equal((await draft()).updatedAt,null);
  const first=body();
  first.subjects={14:'수학',15:'영어'};
  const submitted=await handle(db,teacher,req('submit',0,first));
  const changed=body();
  changed.subjects={15:'과학'};
  const request=req('saveDraft',1,changed,'new-draft-12345678');
  const saved=await handle(db,teacher,request);
  const reread=await draft();
  assert.deepEqual(reread.draft.subjects,{15:'과학'});
  assert.deepEqual(reread.latest.subjects,{14:'수학',15:'영어'});
  assert(Number.isFinite(saved.updatedAt));
  assert.equal(reread.updatedAt,saved.updatedAt);
  assert.equal((await handle(db,teacher,request)).updatedAt,saved.updatedAt);
  const retry=await handle(db,teacher,req('submit',0,first));
  assert.equal(retry.version.number,1);
  assert.equal(retry.updatedAt,submitted.version.time);
});
