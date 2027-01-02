'use strict';
// Synthetic teachers, students, snapshots and isolated storage. Never calls a remote service.
const {service,TEACHERS,INBOX,receiptKey}=require('../snapshot-functions/teacher-hours');
const {makeSource}=require('../snapshot-functions/teacher-hours-source');
const {withDayLock}=require('../snapshot-functions/hours-api');
const domain=require('../snapshot-functions/teacher-hours-domain');
const core=require('../snapshot-functions/core');
const handoff=require('../handoff-functions/core');
const {attendanceLabels}=require('../snapshot-functions/hours-import.cjs');

function memoryDb(){
  const data=new Map();
  let next=Promise.resolve();
  function snapshot(path){
    const value=structuredClone(data.get(path));
    return {id:path.split('/').at(-1),exists:value!==undefined,data:()=>structuredClone(value)};
  }
  function doc(path){
    if(!path||path.split('/').length%2)throw Error('Expected document path');
    return {id:path.split('/').at(-1),path,get:async()=>snapshot(path),collection:name=>query(path+'/'+name)};
  }
  const matches=(a,op,b)=>{
    switch(op){
      case '==':return a===b;
      case 'in':return b.includes(a);
      case '>=':return a>=b;
      case '<=':return a<=b;
      case '<':return a<b;
      default:throw Error('Unsupported operator '+op);
    }
  };
  function query(path,terms=[],sort='__name__',desc=false,limit=Infinity,cursor,fields){
    const by=d=>sort==='__name__'?d.id:d.data()[sort];
    return {
      doc:id=>doc(path+'/'+id),
      where:(field,op,value)=>query(path,[...terms,[field,op,value]],sort,desc,limit,cursor,fields),
      orderBy:(field,direction)=>query(path,terms,field,direction==='desc',limit,cursor,fields),
      limit:count=>query(path,terms,sort,desc,count,cursor,fields),
      startAfter:key=>query(path,terms,sort,desc,limit,key,fields),
      select:(...mask)=>query(path,terms,sort,desc,limit,cursor,mask),
      async get(){
        const docs=[...data.keys()].filter(p=>p.startsWith(path+'/')&&!p.slice(path.length+1).includes('/'))
          .map(snapshot).filter(d=>terms.every(([field,op,v])=>matches(field.split('.').reduce((obj,k)=>obj?.[k],d.data()),op,v)))
          .filter(d=>cursor==null||(desc?by(d)<cursor:by(d)>cursor))
          .sort((a,b)=>(by(a)<by(b)?-1:by(a)>by(b)?1:0)*(desc?-1:1)).slice(0,limit);
        if(fields)for(const d of docs){
          const obj=d.data();
          d.data=()=>Object.fromEntries(fields.map(key=>key.split('.')[0]).filter(k=>Object.hasOwn(obj,k)).map(k=>[k,structuredClone(obj[k])]));
        }
        return {docs,size:docs.length,empty:!docs.length};
      }
    };
  }
  async function runTransaction(fn){
    const result=next.then(async()=>{
      const pending=[];
      const tx={
        getAll:(...refs)=>Promise.all(refs.filter(r=>r.path).map(r=>tx.get(r))),
        get:ref=>{if(pending.length)throw Error('A read followed a write');return ref.get();},
        set:(ref,value,opts)=>pending.push([ref.path,opts?.mergeFields||opts?.merge?{...data.get(ref.path),...value}:value]),
        update:(ref,value)=>pending.push([ref.path,{...data.get(ref.path),...value}]),
        delete:ref=>pending.push([ref.path,undefined]),
        create:(ref,value)=>{if(data.has(ref.path))throw Error('Duplicate document');pending.push([ref.path,value]);}
      };
      const result=await fn(tx);
      for(const [key,value] of pending)if(value===undefined)data.delete(key);else data.set(key,structuredClone(value));
      return result;
    });
    next=result.catch(()=>{});
    return result;
  }
  return {data,doc,collection:query,runTransaction,getAll:(...refs)=>Promise.all(refs.filter(r=>r.path).map(r=>r.get()))};
}
const teacher={uid:'teacher-demo',role:'INSTRUCTOR',name:'윤가람',full:false};
const other={uid:'teacher-demo-2',role:'TEACHER',name:'장하람',full:false};
const desk={uid:'desk-demo',role:'STAFF',name:'데스크',full:true,intranetHours:true};
const secret='synthetic-issuer-only-no-external-access';
const initialDay='2027-01-02';
const dayLabel=date=>Number(date.slice(5,7))+'/'+Number(date.slice(8))+'('+'일월화수목금토'[new Date(date+'T00:00:00Z').getUTCDay()]+')';
const student=(name,id,school='가온고',grade='1')=>({name,id,school,grade,status:'ACTIVE',campusId:'banpo'});
const students=[
  student('강하늘','demo-1'),student('이별하','demo-2','새봄중','3'),student('윤다온','demo-3','늘봄고','2'),
  student('문가람','demo-4','가온고','2'),student('한여름','demo-5','아람중','3'),student('서이든','demo-6','누리고','2'),
  student('서이든','demo-7','초록중','1'),student('고라온','demo-8','새봄중','2'),student('유푸름','demo-9','가온고','1')
];
function snapshot(date,blocks,sheet=dayLabel(date),time=Date.parse(date+'T03:00:00Z')){
  const grid={},owners={};
  for(let h=8;h<=23;h++){grid[h]=[[],[],[]];owners[h]=[[],[],[]];}
  for(const [start,end,col,teacherName,subject,names,type='개별'] of blocks){
    for(let h=start;h<end;h++){
      owners[h][col]=teacherName?[teacherName]:[];
      grid[h][col]=[teacherName?type+' '+subject+' '+teacherName+'T':subject,...names];
    }
  }
  const data={headers:['1관-1강의실','1관-2강의실','2관-1강의실'],grid,version:'demo-'+time};
  return {schema:1,date,sheet,capturedAt:time,data,owners,rooms:{rows:[]}};
}
const assigned=[
  [10,12,0,teacher.name,'수학',['강하늘 가온고1 정규','이별하 새봄중3 정규']],
  [13,15,1,teacher.name,'수학',['윤다온 늘봄고2 결석예고']],
  [16,18,1,teacher.name,'수학',['문가람 가온고2 정규'],'1:1'],
  [16,18,2,other.name,'영어',['유푸름 가온고1 정규']],
  [12,13,0,'','식사',['강하늘 가온고1 자습']]
];
function seedSnapshot(db,snap){
  db.data.set(core.COLLECTION+'/'+core.key(snap.sheet,snap.date),
    {sheet:snap.sheet,date:snap.date,capturedAt:snap.capturedAt,json:JSON.stringify(snap)});
}
function row(index,kind='regular',start='14:00',end='16:00',originalDate='',account=teacher){
  const s=students[index];
  const option=domain.studentOptions([s],account.uid,secret).get(s.name)[0];
  return {name:option.name,schoolGrade:option.schoolGrade,token:option.token,subject:'수학',type:'개별',
    start,end,kind,note:'',originalDate};
}
function fixture(){
  const db=memoryDb(),stored=[],saves=[],calls=[];
  let instant=Date.parse(initialDay+'T03:40:00Z');
  const now=()=>instant;
  const people=[teacher,other,desk];
  people.forEach(p=>{
    db.data.set('users/'+p.uid,{role:p.role,name:p.name,status:'ACTIVE'});
    db.data.set('userAppAccess/'+p.uid,{apps:{liveTimetable:true},permissions:{canManageSchedules:p.full}});
  });
  students.forEach(s=>db.data.set('students/'+s.id,{...s}));
  const client={
    async roster(uid){
      calls.push(['roster',uid]);
      if(uid!==desk.uid)domain.fail('INTRANET_DENIED');
      return {students:[...db.data].filter(([k])=>k.startsWith('students/')).map(([,s])=>s),
        teachers:people.filter(p=>!p.full).map(p=>({name:p.name,uid:p.uid}))};
    },
    async month(month){calls.push(['month',month]);return structuredClone(stored.filter(l=>l.date.startsWith(month)));},
    async makeupMonth(month){
      const lessons=await this.month(month);
      const links=stored.filter(l=>!l.deletedAt&&l.makeupOriginalId).map(l=>({
        makeupId:l.id,makeup:structuredClone(l),studentId:l.studentId,originalId:l.makeupOriginalId
      }));
      return {lessons,links};
    },
    async save(lessons){
      if(lessons.some(l=>stored.some(s=>s.id===l.id&&s.studentId===l.studentId)))domain.fail('ROW_CONFLICT');
      calls.push(['save',lessons.length]);saves.push(structuredClone(lessons));
      stored.push(...lessons.map(l=>({...l,draftRevision:1})));
    }
  };
  const source=makeSource(db,secret,now);
  const handle=service({db,now,source,client,secret,withDayLock});
  const loadAttendanceRoster=(account,date)=>({
    ok:true,date,uid:account.uid,teacher:account.name,sourceVersion:'demo',capturedAt:now(),sheetAvailable:true,
    lessons:account.uid===teacher.uid&&db.data.has(core.COLLECTION+'/'+core.key(dayLabel(date),date))?assigned.filter(b=>b[3]===account.name).flatMap(([start,end,col,,subject,names,type])=>
      names.map(raw=>{
        const [student,schoolGrade,sourceStatus]=raw.split(' ');
        return {id:domain.hash([student,start]),student,schoolGrade,sourceStatus,subject,type:type||'개별',
          room:'1관 '+(col+1)+'강의실',start:start+':00',end:end+':00'};
      })):[]
  });
  const call=async(account,body)=>{
    if(body.action.startsWith('hours'))return handle(account,body);
    const who={uid:account.uid,name:account.name,admin:account.full,canReviewHandoffs:account.full};
    return handoff.handle(db,who,body,{loadAttendanceRoster:date=>loadAttendanceRoster(account,date)});
  };
  return {db,stored,client,source,saves,now,calls,call,handle,setTime:n=>{instant=n;}};
}
function example(db,date,account,state,rows,feedback=''){
  const uid=account.uid,versionId='demo-version-'+date;
  const ref=TEACHERS+'/'+uid+'/days/'+date;
  const updatedAt=Date.parse(date+'T12:08:00Z');
  const submittedAt=updatedAt-120000;
  const record={uid,teacher:account.name,date,state,revision:2,updatedAt,submittedAt,rows,number:1,
    versionId,stats:domain.totals(rows),feedback};
  db.data.set(ref,record);
  db.data.set(ref+'/versions/'+versionId,{...record,state:'submitted',feedback:''});
  const key=receiptKey(uid,date);
  const {rows:omit,...summary}=record;
  db.data.set(INBOX+'/'+key,{...summary,month:date.slice(0,7),key});
}
function demo(){
  const f=fixture();
  // A mid-month simulation exercises all seven categories and the year boundary.
  f.setTime(Date.parse('2027-01-18T04:10:00Z'));
  const activeDate='2027-01-18';
  for(const day of ['2026-12-29','2027-01-02','2027-01-14','2027-01-16','2027-01-17',activeDate])seedSnapshot(f.db,snapshot(day,assigned));
  const add=(date,kind,index,extra={})=>f.stored.push({
    id:'prior-'+date+'-'+index,date,studentId:students[index].id,start:'14:00',end:'16:00',sourceMinutes:120,
    teacher:teacher.name,className:'수학-개별-'+teacher.name,kind,status:attendanceLabels[kind],...extra
  });
  add('2026-12-27','absence',0);add('2026-12-28','cancel',1);add('2026-12-29','absence',2);
  const days=['03','04','05','06','07','08','09','10','11','12','13','14'];
  days.forEach((d,i)=>{
    const date='2027-01-'+d;
    const rows=[row(0),row(1,'regular','16:00','17:30'),row(2,'regular','18:00','20:00')];
    if(i===2||i===4)rows[0]=row(0,'absence');
    if(i===4)rows[1]=row(1,'cancel','16:00','18:00');
    if(i===6)rows[0]=row(0,'absenceMakeup','14:00','16:00','2026-12-27');
    if(i===7)rows[1]=row(1,'cancelMakeup','16:00','17:30','2026-12-28');
    if(i===8)rows[2]=row(2,'free','18:00','19:00');
    if(i===9||i===10)rows[2]=row(2,'special','18:00','20:00');
    example(f.db,date,teacher,i<10?'applied':'submitted',rows);
    if(i<10){
      const plan=domain.makePlan({uid:teacher.uid,teacher:teacher.name,date,rows},students,[teacher],f.stored,secret);
      if(plan.held||plan.ready.length!==rows.length)throw Error('Invalid preview data');
      f.stored.push(...plan.ready);
    }
  });
  example(f.db,'2027-01-16',teacher,'returned',[row(0,'regular','10:00','12:00'),row(1,'regular','10:00','12:00')],
    '오후 수업도 확인한 뒤 출결을 추가해 주세요.');
  example(f.db,'2027-01-15',other,'submitted',[{...row(8,'regular','16:00','18:00','',other),subject:'영어'}]);
  f.db.data.set('liveTimetableAttendanceTeachers/'+teacher.uid+'/days/2027-01-17/lessons/'+domain.hash(['이별하',10]),{
    lesson:{name:'이별하',schoolGrade:'새봄중3',subject:'수학',type:'개별',start:'10:00',end:'12:00'},
    status:'출석',note:'단원 평가 완료',revision:1
  });
  return {...f,activeDate};
}
module.exports={fixture,demo,teacher,other,desk,students,student,secret,snapshot,assigned,seedSnapshot,row,initialDay,memoryDb};
