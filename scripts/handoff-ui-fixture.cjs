const http=require('node:http'),fs=require('node:fs');
const core=require('../handoff-functions/core'),{database}=require('../handoff-functions/test.cjs');const db=database();
const {createHash}=require('node:crypto');
const fixtureUser={uid:'fixture',name:'합성 강사',admin:true};
const fixtureLessons=[
  ['윤하늘','예시중2','14:00','15:30','수학','개별','1관 3강의실','정규'],
  ['정가람','예시고1','14:00','16:00','수학','개별','1관 3강의실','정규'],
  ['최여름','예시고2','16:00','17:00','영어','1:1','2관 6강의실','결석예고']
];
function loadAttendanceRoster(date){
  const lessons=fixtureLessons.map(([student,schoolGrade,start,end,subject,type,room,sourceStatus])=>({
    id:createHash('sha256').update(JSON.stringify([date,student,start])).digest('hex'),
    student,schoolGrade,start,end,subject,type,room,sourceStatus
  }));
  return {ok:true,uid:fixtureUser.uid,teacher:fixtureUser.name,date,sheetAvailable:true,lessons,capturedAt:Date.now(),sourceVersion:'fixture'};
}
const server=http.createServer(async(req,res)=>{res.setHeader('Cache-Control','no-store');const pathname=new URL(req.url,'http://127.0.0.1').pathname;
  const assets={'/manager-visuals.js':'text/javascript','/manager-visuals.css':'text/css','/handoff.html':'text/html','/timetable-manager.css':'text/css','/attendance-manager.css':'text/css','/attendance-manager.js':'text/javascript','/teacher-hours.js':'text/javascript','/teacher-hours.css':'text/css'};
  if(Object.hasOwn(assets,pathname)){
    res.setHeader('Content-Type',assets[pathname]+';charset=utf-8');
    return res.end(fs.readFileSync('docs'+pathname));
  }
  if(req.url==='/api'){let raw='';for await(const part of req)raw+=part;try{const b=JSON.parse(raw);return res.end(JSON.stringify({ok:true,...await core.handle(db,fixtureUser,b,{loadAttendanceRoster})}));}catch(e){return res.end(JSON.stringify({ok:false,error:e.code||'UNAVAILABLE'}));}}res.setHeader('Content-Type','text/html;charset=utf-8');res.end(`<!doctype html><html lang="ko"><meta charset="utf-8"><style>body{margin:0}iframe{width:100%;height:calc(100dvh - 40px);border:0}header{height:40px;display:flex;align-items:center;gap:12px;font:13px sans-serif;padding:0 16px;background:#eff2f6}</style><header>합성 검증 · 운영 요청 없음 <button id="network">연결 끊기</button><button id="reopen">다시 열기</button><span id="closed"></span></header><iframe id="frame" src="/handoff.html"></iframe><script>let offline=false;network.onclick=()=>{offline=!offline;network.textContent=offline?'연결 복구':'연결 끊기'};reopen.onclick=()=>{frame.src='/handoff.html';frame.hidden=false;closed.textContent=''};addEventListener('message',async e=>{if(e.source!==frame.contentWindow||e.origin!==location.origin)return;const m=e.data;if(m.type==='ready'){frame.contentWindow.postMessage({channel:'timetable-handoff',type:'init'},location.origin);return;}if(m.type==='closed'){frame.hidden=true;document.querySelector('#closed').textContent='창 닫힘';return;}try{if(offline)throw Error('UNAVAILABLE');const r=await fetch('/api',{method:'POST',body:JSON.stringify(m.body)}).then(r=>r.json());frame.contentWindow.postMessage({channel:'timetable-handoff',id:m.id,...(r.ok?{result:r}:{error:r.error})},location.origin);}catch{frame.contentWindow.postMessage({channel:'timetable-handoff',id:m.id,error:'UNAVAILABLE'},location.origin);}});</script></html>`);});
server.listen(Number(process.env.HANDOFF_FIXTURE_PORT || 4194),'127.0.0.1',()=>console.log('Handoff synthetic fixture http://127.0.0.1:'+server.address().port));
