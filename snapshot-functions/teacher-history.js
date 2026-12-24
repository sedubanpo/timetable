'use strict';
// Project the existing delivery ledger. This path never writes a snapshot, an
// acknowledgement or a delivery. Firestore refs always come from the day query.
const rules=require('./alimtalk-contract');
const MAX_RECORDS=100, MAX_EVENTS=20, MAX_STEPS=40;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

async function readObservations(records) {
  const changed=records.filter(r=>r.scheduleObservedAt && r.ref)
    .sort((a,b)=>b.scheduleObservedAt-a.scheduleObservedAt);
  const observations=new Map();
  let partial=changed.length>MAX_RECORDS, next=0;
  const deadline=Date.now()+5000;
  async function worker() {
    while(next<Math.min(MAX_RECORDS,changed.length)) {
      const record=changed[next++];
      if(Date.now()>=deadline) { partial=true;return; }
      let timer;
      try {
        const query=record.ref.collection('scheduleChanges').orderBy('capturedAt','desc')
          .select('capturedAt','previous','current').limit(MAX_EVENTS+1);
        const result=await Promise.race([query.get(),new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(Error('TIMEOUT')),Math.max(1,deadline-Date.now()));
        })]);
        if(result.docs.length>MAX_EVENTS) partial=true;
        observations.set(record,result.docs.slice(0,MAX_EVENTS).map(d=>d.data()));
      } catch { partial=true; }
      finally { clearTimeout(timer); }
    }
  }
  await Promise.all(Array.from({length:Math.min(6,changed.length)},worker));
  return {observations,partial};
}

// A removed lesson in a rendered message says nothing about the reason for
// absence. Never infer an attendance status or return any of the surrounding text.
function extract(text,name,date) {
  if(typeof text!=='string'||text.length>12000) return null;
  const body=text.replace(/\r\n/g,'\n');
  const [prefix,suffix]=rules.content.split('#{수업목록}');
  if(!body.endsWith(suffix)) return null;
  const start=body.slice(0,-suffix.length);
  const [heading,label]=prefix.split('#{등원시각}');
  const expected=heading.replace('#{학생명}',name).replace('#{수업일}',date);
  if(!start.startsWith(expected)) return null;
  const pos=start.indexOf(label,expected.length);
  if(pos<0 || pos-expected.length>40 || start.slice(expected.length,pos).includes('\n')) return null;
  return start.slice(pos+label.length).trim();
}

function historyFor(records,source,owner,changes,ledger,project,changeTitle) {
  const groups=new Map(), identities=new Map(), schools=new Map();
  let partial=ledger.partial;
  const active=new Map(changes.map(c=>[c.name,c]));
  for(const r of records) {
    const name=rules.studentNameKey(r.variables?.['#{학생명}']);
    if (!/^[가-힣A-Za-z]{1,30}$/.test(name)) continue;
    if(!groups.has(r.studentId)) groups.set(r.studentId,[]);
    groups.get(r.studentId).push(r);
    if(!identities.has(name)) identities.set(name,new Set());
    identities.get(name).add(r.studentId);
  }
  for(const row of source.entries) {
    if(!row.sourceSchool) continue;
    if(!schools.has(row.sourceName)) schools.set(row.sourceName,new Set());
    schools.get(row.sourceName).add(row.sourceSchool);
  }
  const history=[];
  for (const rows of groups.values()) {
    rows.sort((a,b)=>Number(a.createdAt)-Number(b.createdAt));
    const name=rules.studentNameKey(rows.at(-1).variables['#{학생명}']);
    if(identities.get(name).size!==1 || schools.get(name)?.size>1 || active.get(name)?.review) continue;
    const events=[];
    // A guardian, another guardian and the student can all receive the
    // same lesson list. Each receipt may have its own (different) event log.
    // Merge those logs until a different lesson list is actually delivered.
    const batches=[];
    for (const r of rows) {
      const at=Number(r.createdAt);
      if(rules.studentNameKey(r.variables['#{학생명}'])!==name) continue;
      const sent=project(r.variables['#{수업목록}'],owner);
      if(!sent) {partial=true;continue;}
      if(!same(sent,batches.at(-1)?.sent)) batches.push({sent,at,observed:[]});
      // Retain both ends of the group. The current comparison uses the
      // latest receipt, even when the lesson itself has not changed.
      else if(at>batches.at(-1).at)batches.at(-1).latestAt=at;
      for(const event of ledger.observations.get(r)||[]) {
        if(event.capturedAt>=at) batches.at(-1).observed.push({event,r});
      }
    }
    let baseline=null,last=null,hasTransition=false;
    for(const [i,batch] of batches.entries()) {
      const {sent,at,observed,latestAt}=batch;
      const points=latestAt?{at,latestAt}:{at};
      if(!baseline) {
        baseline=last=sent;
        if(sent.length) events.push({kind:'sent',...points,after:sent});
      } else if(!same(sent,baseline)) {
        if(sent.length||baseline.length) {
          events.push({kind:'resent',...points,before:baseline,after:sent,
            title:sent.length?changeTitle(baseline,sent):'재안내에서 제외'});
          hasTransition=true;
        }
        baseline=last=sent;
      }
      const end=batches[i+1]?.at??Infinity;
      observed.sort((a,b)=>a.event.capturedAt-b.event.capturedAt);
      for (const {event,r} of observed) {
        const at=event.capturedAt;
        if(!Number.isSafeInteger(at)||at>=end||at>source.capturedAt) continue;
        const unpack=text=>{
          const chunk=extract(text,r.variables['#{학생명}'],source.date);
          return chunk===null?null:chunk===''?[]:project(chunk,owner);
        };
        const before=unpack(event.previous),after=unpack(event.current);
        if(!before || !after) {partial=true;continue;}
        if(same(before,after) || (events.at(-1)?.kind==='observed' && same(last,after))) continue;
        events.push({kind:'observed',at,before,after,title:after.length?changeTitle(before,after):'안내 목록에서 제외'});
        last=after;
        hasTransition=true;
      }
    }
    if(!hasTransition && !active.has(name)) continue;
    if(!events.length) continue;
    if(events.length>MAX_STEPS) partial=true;
    history.push({name,current:active.get(name)?.after??baseline,events:events.slice(-MAX_STEPS)});
  }
  history.sort((a,b)=>b.events.at(-1).at-a.events.at(-1).at||a.name.localeCompare(b.name,'ko'));
  return {history,historyPartial:!!partial};
}
module.exports={readObservations,historyFor,extract};
