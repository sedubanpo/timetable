const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync('Code.gs','utf8');
function serverFunction(name){const start=source.indexOf('function '+name+'(');const end=source.indexOf('\nfunction ',start+1);return source.slice(start,end<0?undefined:end);}
const raw={headers:['1강의실','2관 1강의실','학생비밀'],grid:{13:[['개별 수학 가상T','개인정보학생 비밀고3','비고: 상담내용'],[],['자기주도 비밀학생']]},version:'private'};
let authorized=false, reads=0;
const c={SCHEDULE_START_HOUR:8,SCHEDULE_END_HOUR:23,authenticateFirebaseTeacher_(token){if(token!=='valid')throw Error('UNAUTHORIZED');authorized=true;return {teacherName:'가상'};},getFixedGridData(){assert(authorized);reads++;return raw;}};
vm.createContext(c);
for(const name of ['sheetLessonFields_','getSubjectName_','isTeacherHeader_','extractTeacherName_','normalizeTeacherName_','publicRoomLabels_','getAuthenticatedRoomOccupancy'])vm.runInContext(serverFunction(name),c);
assert.throws(()=>c.getAuthenticatedRoomOccupancy('9/26',false,''),/UNAUTHORIZED/);assert.equal(reads,0);
const result=c.getAuthenticatedRoomOccupancy('9/26',false,'valid');const json=JSON.stringify(result);
const tokens=new Map();
c.Utilities={getUuid:()=> '12345678-1234-1234-1234-123456789abc'};
c.CacheService={getScriptCache:()=>({put(key,value,ttl){assert.equal(ttl,21600);tokens.set(key,value);},get:key=>tokens.get(key)})};
vm.runInContext(serverFunction('issueLookupRoomToken_'),c);
const capability=c.issueLookupRoomToken_();
assert.match(capability,/^[a-f0-9]{64}$/);
const lookup=c.getAuthenticatedRoomOccupancy('9/26',false,'',capability);
assert.equal(lookup.rows.find(r=>r.hour===13).cells[0].lessons[0].own,false);
assert(!JSON.stringify(lookup).includes('비밀'));
const beforeRejected=reads;
assert.throws(()=>c.getAuthenticatedRoomOccupancy('9/26',false,'','forged'),/로그인/);
tokens.clear();
assert.throws(()=>c.getAuthenticatedRoomOccupancy('9/26',false,'',capability),/로그인/);
assert.equal(reads,beforeRejected);
for(const secret of ['개인정보학생','비밀고3','상담내용','비밀학생','학생비밀','private','student','count'])assert(!json.includes(secret),secret+' must be absent');
const row=result.rows.find(r=>r.hour===13);assert(row.cells[0].occupied);assert(row.cells[0].lessons[0].own);assert.equal(row.cells[0].lessons[0].subject,'수학');assert(!row.cells[1].occupied);assert(row.cells[2].occupied);assert.equal(row.cells[2].lessons.length,0);
const {extract}=require('./toolbar-attendance-test.cjs');
const html=fs.readFileSync('Index.html','utf8'),mirror=fs.readFileSync('docs/index.html','utf8');
for(const name of ['openRoomOverview','closeRoomOverview','loadRoomOverview','roomOverviewRoomBuilding','selectRoomOverviewBuilding','renderRoomOverview','callServer'])assert(mirror.includes(extract(name)),name+' mirror parity');
assert(html.includes('<i></i><i></i><i></i><i></i><i></i>'));assert(html.includes('실제 학생 수가 아닙니다'));
assert(html.includes("roomButton.style.display = authState.loggedIn ? '' : 'none'"));
assert(!extract('openRoomOverview').includes('authState.isLookup'));
assert(html.includes('.visitor-lookup-mode .toolbar-first-row > #roomOverviewBtn { display:flex !important;'));
assert(extract('callServer').includes('lookupRoomToken:authState.isLookup ? authState.lookupRoomToken'));
assert(extract('loadRoomOverview').includes('request !== roomOverviewRequest'));assert(extract('closeRoomOverview').includes('roomOverviewData = null'));
console.log('PASS: authenticated projection, no student/notes/count leakage, real occupancy, own class, fixed placeholders, request isolation, mirror parity');
function checkCombinedRooms() {
  const lesson=(teacher,subject,own=false)=>({teacher,subject,own});
  const data={rooms:['3관-1강의실','3관 1강의실','본관-4강의실','4강의실','1강의실','5강의실','5강의실','9관-1강의실','9관 1강의실'],
    guideRooms:[true,true,true,true,false,false,true,true,true],
    rows:[{hour:16,cells:[
      {occupied:true,lessons:[lesson('가','수학'),lesson('가','국어')]},
      {occupied:true,lessons:[lesson('가','수학',true),lesson('나','수학')]},
      {occupied:false},{occupied:true,lessons:[]},{occupied:true},{occupied:false},
      {occupied:false},{occupied:false},{occupied:true,lessons:[lesson('다','영어')]}
    ]}]};
  const input=JSON.stringify(data), elements={};
  const el=id=>elements[id]??={innerHTML:'',style:{setProperty(k,v){this[k]=v;}},buttons:[],
    replaceChildren(){this.buttons=[];},appendChild(button){this.buttons.push(button);}};
  const ui={roomOverviewData:data,roomOverviewBuilding:'전체',roomOverviewSheet:'12/2(수)',classroomGuideStartDate:'2026-12-02',
    TimetableAlimtalk:require('../assets/alimtalk-contract'), attendanceDateKey:()=> '2026-12-02',escapeHtml:v=>String(v),
    classroomGuideButton:target=>'<button>'+target.hall+' '+target.room+'</button>',
    document:{getElementById:el,createElement:()=>({setAttribute(k,v){this[k]=v;}}),querySelector:()=>null}};
  vm.createContext(ui);
  for(const name of ['roomOverviewRoomBuilding','roomOverviewColumns','roomOverviewCell','classroomGuideTarget','selectRoomOverviewBuilding','renderRoomOverview']) {
    assert(mirror.includes(extract(name)),name+' mirror parity');vm.runInContext(extract(name),ui);
  }
  ui.renderRoomOverview();
  assert.equal(el('roomOverviewTable').style['--room-count'],6);
  assert.equal((el('roomOverviewTable').innerHTML.match(/>3관 1강의실<\/button>/g)||[]).length,1);
  ui.selectRoomOverviewBuilding('3관');
  let markup=el('roomOverviewTable').innerHTML;
  assert.equal(el('roomOverviewTable').style['--room-count'],1);
  assert.equal((markup.match(/class="room-lesson/g)||[]).length,3);
  assert.equal((markup.match(/is-own/g)||[]).length,1);
  for (const content of ['가T','나T','수학','국어','16:00']) assert(markup.includes(content));
  ui.selectRoomOverviewBuilding('기타 공간');
  markup=el('roomOverviewTable').innerHTML;
  assert.equal(el('roomOverviewTable').style['--room-count'],2);
  assert(!markup.includes('<button>')&&!markup.includes('강의실</th>'));
  assert(markup.includes('사용 중')&&markup.includes('기타 공간 1')&&markup.includes('기타 공간 2'));
  ui.selectRoomOverviewBuilding('9관');assert(el('roomOverviewTable').innerHTML.includes('다T'));
  assert.equal(JSON.stringify(data),input,'the saved/source occupancy is not mutated');
  ui.roomOverviewData={rooms:['3관-1강의실','3관 1강의실'],rows:data.rows};ui.selectRoomOverviewBuilding('전체');
  assert.equal(el('roomOverviewTable').style['--room-count'],1,'legacy projection accepts alternate spellings');
  assert(el('roomOverviewTable').innerHTML.includes('<button>3관 1강의실</button>'));
  ui.roomOverviewData={rooms:['본관-1강의실','1강의실'],rows:data.rows};ui.renderRoomOverview();
  assert.equal(el('roomOverviewTable').style['--room-count'],2,'a bare legacy label with unknown provenance stays independent');
  console.log('PASS: combined physical rooms, distinct lessons and ownership, guide links, anonymous spaces, legacy rooms and filters');
}
checkCombinedRooms();
async function lifecycle(){
  const elements={};
  for(const id of ['roomOverviewPage','roomOverviewStatus','roomOverviewRefresh','roomOverviewTable','roomOverviewBuildings','mainPage','roomOverviewBtn']) elements[id]={hidden:false,textContent:'',innerHTML:'',focus(){},disabled:false};
  let resolveRead,fail=false,rendered=0;
  const client={roomOverviewRequest:0,roomOverviewData:null,roomOverviewSheet:'9/26',authState:{loggedIn:true,loginId:'teacher'},
    document:{getElementById:id=>elements[id],querySelector:()=>null},
    callServer:()=>fail?Promise.reject(Error('offline')):new Promise(resolve=>resolveRead=resolve),
    withScheduleSnapshot:live=>live,
    renderRoomOverview(){rendered++;}
  };
  vm.createContext(client);vm.runInContext(extract('loadRoomOverview')+'\n'+extract('closeRoomOverview'),client);
  let pending=client.loadRoomOverview(false);client.closeRoomOverview(false);resolveRead(result);await pending;
  assert.equal(rendered,0);assert.equal(client.roomOverviewData,null);
  elements.roomOverviewPage.hidden=false;pending=client.loadRoomOverview(false);client.authState.loginId='other';resolveRead(result);await pending;assert.equal(rendered,0);
  fail=true;await client.loadRoomOverview(true);assert.match(elements.roomOverviewStatus.textContent,/못했습니다/);assert.equal(elements.roomOverviewRefresh.disabled,false);
  fail=false;pending=client.loadRoomOverview(true);resolveRead(result);await pending;assert.equal(rendered,1);
  const fragment=fs.readFileSync('scripts/snapshot-client.fragment.js','utf8');
  vm.runInContext(fragment,client);
  Object.assign(client,{setTimeout,clearTimeout,snapshotRequest:async()=>({sheet:client.roomOverviewSheet,savedAt:Date.now(),data:result})});
  for (const invalid of [{error:'SOURCE_UNAVAILABLE'},{rooms:[],rows:[null]}]) {
    pending=client.loadRoomOverview(true);resolveRead(invalid);await pending;
    assert.equal(client.roomOverviewData,result,'a malformed live reply uses the valid saved occupancy');
    assert.match(elements.roomOverviewStatus.textContent,/저장본 표시 중/);
  }
  console.log('PASS: close during load, account switch isolation, failure/retry, button restoration');
}
lifecycle().catch(e=>{console.error(e);process.exitCode=1;});
async function roleTransport(){
  for(const role of ['LOOKUP','ADMIN','STAFF','DESK','TEACHER']) {
    let params,authCalls=0;
    const client={authState:{loggedIn:true,isLookup:role==='LOOKUP',lookupRoomToken:'cap'},
      getLiveFirebaseAuth:async()=>{authCalls++;return {currentUser:{getIdToken:async()=> 'firebase'}};},
      hasGasRunner:()=>false,apiJsonp:async p=>{params=p;return {ok:true,data:{rooms:[],rows:[]}};}};
    vm.createContext(client);vm.runInContext(extract('callServer'),client);
    await client.callServer('getAuthenticatedRoomOccupancy',['9/26',true]);
    assert.equal(params.lookupRoomToken,role==='LOOKUP'?'cap':'');
    assert.equal(params.idToken,role==='LOOKUP'?'':'firebase');
    assert.equal(authCalls,role==='LOOKUP'?0:1);
    client.authState.loggedIn=false;
    await assert.rejects(client.callServer('getAuthenticatedRoomOccupancy',[]),/로그인/);
  }
  console.log('PASS: lookup/admin/staff/desk/teacher authenticated transport and logged-out rejection');
}
roleTransport().catch(e=>{console.error(e);process.exitCode=1;});
