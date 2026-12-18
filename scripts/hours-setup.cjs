'use strict';
const assert=require('node:assert/strict');
const {createHoursApi}=require('../snapshot-functions/hours-api');
const date='2026-12-12', sheet='12/12(토)_직보';
const endpoint='https://sedu-intranet-prod.web.app/api/v1';
const origin='https://sedubanpo.github.io';
const sourceUrl='https://script.google.com/macros/s/fixture/exec';
const fakeAuth='Bearer test-auth';
const staff={uid:'test',full:true,role:'ADMIN'};
const student=(name,id,school='예시고',grade='1')=>({id,name,school,grade,status:'ACTIVE'});
function fixture(){
  const f={
    instant:Date.parse(date+'T03:00:00Z'),who:staff,
    students:[student('가상학생','s1'),student('연습학생','s2'),student('신규학생','s3')],
    actor:{uid:'test',scope:{enabled:true,sendHours:true,campusId:'banpo'}},
    sheets:[sheet,'12/12(토)_원본'],stored:[],portal:[],requests:[],writes:[],changes:[],locks:new Map(),cells:{}
  };
  const now=()=>f.instant;
  const db={
    collection(name){
      assert.equal(name,'liveTimetableSnapshotJobs');
      return {doc:key=>key};
    },
    async runTransaction(fn){
      return fn({get:async id=>({data:()=>f.locks.get(id)}),set:(id,v)=>f.locks.set(id,v),delete:id=>f.locks.delete(id)});
    }
  };
  const result=(body,status=200)=>({ok:status<400,status,json:async()=>body});
  const request=async(url,options)=>{
    f.requests.push(url);
    if(url===sourceUrl) {
      assert(!options.headers.Authorization);
      const input=JSON.parse(JSON.parse(options.body).body);
      assert.equal(input.action,'snapshot_export');
      const grid={},owners={};
      for(let h=8;h<=23;h++){
        grid[h]=[0,1].map(col=>f.cells[h]?.[col]||[]);
        owners[h]=[['가상강사'],['연습강사']];
      }
      const snap={schema:1,sheet:input.sheet,date,capturedAt:now(),owners,rooms:{},data:{version:'v',headers:['1강의실','2강의실'],grid}};
      return result({ok:!f.broken,snapshots:[snap],sheets:f.sheets});
    }
    assert.equal(options.headers.Authorization,fakeAuth);
    assert.equal(options.redirect,'error');
    if(url===endpoint+'/bootstrap')return result({actor:f.actor,students:f.students,teachers:f.teachers});
    if(url.startsWith(endpoint+'/daily?month='))return result({lessons:f.stored.filter(l=>l.date.startsWith(url.split('=').pop()))});
    if(url===endpoint+'/portal-changes'){
      const body=JSON.parse(options.body);
      f.portal.push(body);
      if(f.portalFailure===body.studentId)return result({error:'unavailable'},502);
      for(const c of body.changes){
        const l=f.stored.find(l=>l.id===c.lessonId && l.studentId===body.studentId);
        if(!body.confirmed || !l || c.draftRevision!==l.draftRevision)return result({error:'conflict'},409);
        l.supabaseStatus=l.deletedAt?'removed':'sent';
      }
      return result({status:'sent'});
    }
    if(url===endpoint+'/daily-change'){
      const body=JSON.parse(options.body),{action,lesson,reason}=body;
      f.changes.push(body);
      const old=f.stored.find(l=>l.studentId===lesson.studentId && l.id===lesson.id && l.date===lesson.date);
      if(f.rejected || !old || old.deletedAt || !reason || (old.draftRevision||0)!==lesson.draftRevision)
        return result({error:'conflict'},f.rejected||409);
      assert(['edit','delete'].includes(action));
      if(action==='delete')Object.assign(old,{deletedAt:new Date(now()).toISOString(),deletionReason:reason});
      else Object.assign(old,lesson,{reason,reviewed:false,teacherReviewed:false});
      old.draftRevision=lesson.draftRevision+1;
      if(f.teachers && old.supabaseStatus==='sent')old.supabaseStatus='changed';
      if(f.lost)throw Error('response interrupted');
      return result({ok:true,lesson:old,draftRevision:old.draftRevision});
    }
    assert.equal(url,endpoint+'/daily-save');
    const {lessons}=JSON.parse(options.body);
    f.writes.push(lessons);
    if(f.rejected)return result({error:'conflict'},f.rejected);
    if(f.teachers)for(const l of lessons)Object.assign(l,{draftRevision:1,supabaseStatus:'unsent'});
    f.stored.push(...lessons);
    if(f.lost)throw Error('response interrupted');
    return result({ok:true});
  };
  const handler=createHoursApi({sourceUrl,secret:'test-only-'.repeat(6),request,db,authenticate:async()=>f.who,now});
  f.call=async(body={},options={})=>{
    const req={headers:{'content-type':'application/json',authorization:fakeAuth,origin,...options.headers},method:options.method||'POST',body:{sheet,action:'preview',...body}};
    const res={statusCode:200,headers:{},set(k,v){this.headers[k]=v;},status(n){this.statusCode=n;return this;},json(data){this.data=data;return this;},end(){return this;}};
    await handler(req,res);
    return {status:res.statusCode,...res.data};
  };
  f.send=(p,extra={})=>f.call({action:'send',proof:p.proof,expires:p.expires,...extra});
  f.cells[10]=[['개별 수학 가상강사T','가상학생 예시고1 정규']];
  return f;
}

module.exports={fixture,date,sheet,staff,sourceUrl,student,fakeAuth};
