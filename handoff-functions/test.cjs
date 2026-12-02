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
        return {docs:docs.filter(doc=>after==null||(desc?value(doc)<after:value(doc)>after)).slice(0,size)};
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
        delete:ref=>writes.push(()=>data.delete(ref.path)),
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

test('school and grade roundtrip with seven-field clients and pre-upgrade operation fingerprints',async()=>{
 const db=database(), original=body(), legacy=req('submit');
 const baseline=require('node:crypto').createHash('sha256').update(JSON.stringify({action:'submit',payload:original})).digest('hex');
 const first=await handle(db,teacher,legacy);
 assert.equal(first.version.fingerprint,baseline);
 const enhanced=body();
 enhanced.rows[0].schoolGrade='검증중 2학년';
 enhanced.formSchoolGrade='다음 학년';
 enhanced.form[0]='작성 중';
 await handle(db,teacher,req('saveDraft',1,enhanced,'new-fields-operation'));
 const draft=()=>handle(db,teacher,{action:'draft',date:legacy.date});
 assert.equal((await draft()).draft.formSchoolGrade,'다음 학년');
 // An older tab reads seven positional fields and, when editing a row, omits the grade.
 const oldTab=body();oldTab.rows[0].end=915;oldTab.form[0]='작성 중';
 await handle(db,teacher,req('saveDraft',2,oldTab,'old-client-edit-op'));
 assert.equal((await draft()).draft.rows[0].schoolGrade,'검증중 2학년');
 assert.equal((await draft()).draft.formSchoolGrade,'다음 학년');
 await handle(db,teacher,req('submit',3,body(),'old-client-submit-op'));
 assert.equal((await draft()).latest.rows[0].schoolGrade,'검증중 2학년');
 const cleared=body();cleared.rows[0].schoolGrade='';
 const submitted=await handle(db,teacher,req('submit',4,cleared,'clear-school-submit'));
 assert.equal(submitted.version.rows[0].schoolGrade,'');
 const gradeOnly=body();gradeOnly.formSchoolGrade='미완료';
 await assert.rejects(handle(db,teacher,req('submit',5,gradeOnly,'grade-only-submit')),/UNFINISHED_INPUT/);
 assert.throws(()=>validate({...original,rows:[{...original.rows[0],schoolGrade:'가'.repeat(61)}]}),/INVALID_DATA/);
 assert.equal((await handle(db,teacher,legacy)).version.number,1);
});

test('history records schedule diffs atomically, skips form typing, and isolates writers and days',async()=>{
 const db=database(), data=body(), date='2026-10-01';
 const history=(opts={})=>handle(db,teacher,{action:'history',date,...opts});
 const form=empty();form.formSchoolGrade='검증초';
 await handle(db,teacher,req('saveDraft',0,form,'typing-only-event'));
 assert.deepEqual((await history()).items,[]);
 data.rows[0].schoolGrade='검증초 6학년';
 const first=req('saveDraft',1,data,'first-record-op-001');
 await Promise.all([handle(db,teacher,first),handle(db,teacher,first)]);
 const edited=structuredClone(data);Object.assign(edited.rows[0],{type:'1:1',schoolGrade:'검증중1',end:930,note:''});edited.subjects[14]='영어';
 await handle(db,teacher,req('saveDraft',2,edited,'edit-record-op-002'));
 const submission=req('submit',3,edited,'submit-record-op-003');
 await Promise.all([handle(db,teacher,submission),handle(db,teacher,submission)]);
 await handle(db,teacher,req('saveDraft',4,empty(),'delete-record-op-004'));
 const events=(await history()).items;
 assert.deepEqual(events.map(e=>e.revision),[5,4,3,2]);
 assert.equal(events[0].changes[0].after,null);
 assert.equal(events[1].number,1);assert.deepEqual(events[1].changes,[]);
 assert.deepEqual(events[2].changes,[{kind:'row',before:data.rows[0],after:edited.rows[0]},{kind:'subject',hour:14,before:'수학',after:'영어'}]);
 assert.deepEqual(events[3].changes[0],{kind:'row',before:null,after:data.rows[0]});
 assert.deepEqual((await history({date:'2026-10-02'})).items,[]);
 assert.deepEqual((await handle(db,admin,{action:'history',date})).items,[]);
 await assert.rejects(handle(db,admin,{action:'history',date,uid:teacher.uid}),/FORBIDDEN/);
 await assert.rejects(handle(db,teacher,req('saveDraft',1,edited,'outdated-record-0001')),/CONFLICT/);
 assert.equal((await history()).items.length,4);
});

test('history and prior submissions can be paged without re-reading newer edits', async()=>{
 const db=database(), date='2026-10-01', data=body();
 for(let i=0;i<53;i++){
  data.rows[0].end=900+i;
  await handle(db,teacher,req('submit',i,data,'paging-operation-'+String(i).padStart(3,'0')));
 }
 for(const [action,field,size] of [['history','revision',15],['versions','number',50]]){
  const page=cursor=>handle(db,teacher,{action,date,cursor});
  const unpack=p=>p.items||p.versions;
  const first=await page(null);
  assert.equal(unpack(first).length,size);
  let cursor=first.cursor;
  const numbers=unpack(first).map(x=>x[field]);
  while(cursor){const next=await page(cursor);numbers.push(...unpack(next).map(x=>x[field]));cursor=next.cursor;}
  assert.deepEqual(numbers,Array.from({length:53},(_,i)=>53-i));
  await assert.rejects(page('bad'),/INVALID_DATA/);
 }
});
