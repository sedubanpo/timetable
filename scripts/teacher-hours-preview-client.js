'use strict';
// This entry is bundled only in preview/teacher-hours.html. Storage lives in this document.
globalThis.Buffer={byteLength:text=>new TextEncoder().encode(text).length};
const {demo:fixtureDemo,teacher,other,desk:deskUser}=require('./scripts/teacher-hours-fixture.cjs');
const {hash}=require('./snapshot-functions/teacher-hours-domain');
function demo(){
  const example=fixtureDemo(),date='2027-01-16';
  for(const [uid,read,createdAt] of [[teacher.uid,true,'2027-01-16T11:04:00.000Z'],[other.uid,false,'2027-01-17T01:25:00.000Z']]){
    const id=hash(['timetable-hours-request-v1',uid,date]);
    example.db.data.set('_hubInbox/'+uid+'/items/'+id,{id:'timetable:hours-request:'+date,kind:'hours-request',
      appId:'timetable',date,createdAt,read,requestRead:read,state:read?'archived':'active'});
  }
  return example;
}
const desk={...deskUser,role:'ADMIN'};
const $=id=>document.getElementById(id);
const channel='timetable-handoff';
const prefs=new Map();
window.guideMemory={getItem:k=>prefs.get(k),setItem:(k,v)=>prefs.set(k,v),removeItem:k=>prefs.delete(k)};
let data=demo(),account=teacher,frame=null,pending=null,openDate='',started=performance.now();
const base=data.now();
Date.now=()=>Math.floor(base+performance.now()-started);
function mount(next,date=''){
  pending=null;
  frame?.remove();
  account=next;
  openDate=date;
  $('empty').hidden=true;
  $('teacher').setAttribute('aria-pressed',String(next===teacher));
  $('desk').setAttribute('aria-pressed',String(next===desk));
  frame=document.createElement('iframe');
  frame.id='app';frame.title='시간표 매니저';
  frame.srcdoc=previewFrame;
  document.body.appendChild(frame);
}
function send(payload){
  frame?.contentWindow?.postMessage({channel,...payload},'*');
}
function change(next,date=''){
  if(!frame)return mount(next,date);
  const modal=frame.contentDocument?.querySelector('dialog[open]');
  if(modal){modal.focus();return;}
  pending=()=>mount(next,date);
  send({type:'close'});
}
window.addEventListener('message',async e=>{
  const m=e.data,sender=e.source;
  if(!frame||sender!==frame.contentWindow||m?.channel!==channel)return;
  if(m.type==='ready'){
    const doc=frame.contentDocument;
    // Keep the original role when the user elects to continue an unfinished draft.
    doc.addEventListener('cancel',()=>{pending=null;},true);
    doc.addEventListener('click',event=>{
      if(!event.target.closest('#keep,#discard,#attKeep,#attDiscard,#hoursDialog [value="ok"],#hoursDialog [value="discard"]'))pending=null;
    },true);
    send({type:'init',date:openDate||data.activeDate,enableTeacherHours:true,openHours:!!openDate});
    return;
  }
  if(m.type==='closed'){
    frame.remove();frame=null;
    $('empty').hidden=false;
    pending?.();return;
  }
  if(!m.id||!m.body)return;
  const who=account,active=data;
  active.setTime(Date.now());
  try{
    const result=await active.call(who,m.body);
    if(sender===frame?.contentWindow)send({id:m.id,result:{ok:true,...result}});
  }catch(e){
    if(sender===frame?.contentWindow)send({id:m.id,error:e.code||'UNAVAILABLE'});
  }
});
$('teacher').onclick=()=>change(teacher);
$('desk').onclick=()=>change(desk);
$('guide').onclick=()=>$('help').showModal();
$('reset').onclick=()=>{$('clear').returnValue='';$('clear').showModal();};
$('clear').onclose=()=>{
  if($('clear').returnValue==='ok'){
    prefs.clear();started=performance.now();data=demo();mount(teacher);
  }
};
$('reopen').onclick=()=>mount(account);
$('reminder').onclick=async()=>{
  if(hoursReminderDialog?.open)return;
  const dates=await collectHoursDue(before=>data.call(teacher,before?{action:'hoursDue',before}:{action:'hoursDue'}));
  if(!dates.length)return $('nothing').showModal();
  showHoursReminder(dates,date=>change(teacher,date));
};
mount(teacher);
