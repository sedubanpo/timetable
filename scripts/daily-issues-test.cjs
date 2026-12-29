'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), vm=require('node:vm'), path=require('node:path'), crypto=require('node:crypto');
const {parseSnapshot}=require('../snapshot-functions/alimtalk-grid');
const {compose}=require('../snapshot-functions/alimtalk-contract');
const root=path.resolve(__dirname,'..'), gasDir=process.env.GAS_TEST_DIR;
const date='2027-01-08', sheet='1/8(금)', now=Date.parse(date+'T03:00:00Z');
const plain=v=>JSON.parse(JSON.stringify(v));
function fixture(rows) {
  const cache=new Map();
  const gas=vm.createContext({
    CacheService:{getScriptCache:()=>({get:k=>cache.get(k),put:(k,v)=>cache.set(k,v)})},
    Utilities:{DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'},
      computeDigest:(alg,v)=>Array.from(crypto.createHash(alg).update(v).digest())},
    SpreadsheetApp:{getActiveSpreadsheet:()=>({getSheetByName:()=>({getDataRange:()=>({getDisplayValues:()=>rows})})})}
  });
  for(const f of ['assets/alimtalk-contract.js','Code.gs','AttendanceRoster.gs']) {
    const filename=gasDir?path.join(gasDir,f.replace(/\.gs$/,'.js')):path.join(root,f);
    vm.runInContext(fs.readFileSync(filename,'utf8'),gas);
  }
  return gas;
}
const table=()=>[
  ['', '1관-1강의실','','','','3관 2강의실 자습실','','','','휴강 명단','','',''],
  ['오전 10:00','수학','개별','가상T'],
  ['~ 11:00','검증생','가상중2','정규','1/8(금) 10:30-11:30'],
  ['오전 11:00 ~ 오후 12:00','수학','개별','가상T'],
  ['','검증생','가상중2','정규','1/8(금) 10:30-11:30']
];
const notes=()=>[
  ['1/8(금)','등원','12:30 예시생 · 1관 2강의실','','','결석','검증생 가상중2 결석예고','','','특이사항','2관 5강의실 09:00 수학 개별 예시T'],
  ['등원 10:00','예시생','검증고2','정규','2관 5강의실'],
  ['오전 9:00','국어','개별','메모T'],
  ['','메모학생','검증중3','결석보강','첫수업']
];
function read(rows) {
  const gas=fixture(rows),data=gas.getFixedGridData(sheet,true);
  assert(!data.error,data.error);
  const snap=plain(gas.buildScheduleSnapshot_(data,sheet,date,now));
  const parsed=parseSnapshot(snap,now);
  const formatted=compose({id:'s',name:'검증생',mappingVerified:true},date,
    parsed.entries.map(e=>({...e.lesson,studentId:'s'})));
  const roster=gas.attendanceLessons_(rows,{date,teacher:'가상',uid:'test',sourceVersion:data.version,capturedAt:now});
  return plain({snap,parsed,formatted,roster,lite:gas.toLitePayload_(data)});
}
test('daily issues do not change live, lite, attendance, snapshot, Alimtalk mapping, or composed text',()=>{
  const expected=read(table());
  assert.equal(expected.parsed.entries.length,2);
  assert.equal(expected.roster.length,1);
  assert.deepEqual(expected.formatted.reasons,[]);
  assert.match(expected.formatted.text,/10:30–11:30/);
  assert.deepEqual(read([...notes(),...table()]),expected);
  const wide=[...notes(),...Array.from({length:30},()=>['','인계']),...table()].map(row=>row.concat(Array(22).fill('')));
  assert.deepEqual(read(wide),expected);
  assert.deepEqual(read([['','1강의실','2강의실','3강의실','4강의실'],...notes().slice(2),...table()]),expected);
});
test('editing only the top notes cannot signal a schedule change, including after cache expiry',()=>{
  const rows=[...notes(),...table()],gas=fixture(rows);
  const before=gas.getFixedGridData(sheet,true);
  rows[0][2]='14:00 2관 9강의실';
  rows[0][6]='가상고1 당일취소';
  rows[0][10]='가상T 3관 1강의실로 이동';
  assert.equal(gas.getFixedGridData(sheet,true).version,before.version);
  assert.equal(gas.checkDataVersion(sheet,before.version),before.version);
  for(const [i,j,edit] of [[4,1,'2관-5강의실'],[5,0,'오전 9:00'],[5,3,'다른T'],[6,3,'결석예고'],[6,4,'1/8(금) 10:15-11:30']]){
    const orig=rows[i][j];rows[i][j]=edit;
    assert.notEqual(gas.getFixedGridData(sheet,true).version,before.version);rows[i][j]=orig;
  }
});
test('blank draft with notes has no students or occupied rooms; missing axes block export',()=>{
  const rows=[...notes(),['시간','1관-1강의실','','',''],['오전 8:00','','','',''],['~9:00','',' ','',''],['오후 11:00','','','','']];
  const x=read(rows);
  assert.equal(x.parsed.entries.length,0);
  assert.equal(x.roster.length,0);
  assert.deepEqual(x.parsed.issues,[]);
  assert(x.snap.rooms.rows.every(row=>row.cells.every(cell=>!cell.occupied)));
  for(const bad of [notes(),[['','1강의실'],['등원 10:00','예시생']], [['','1관','회의'],['09:00','가상T']], [['','1강의실'],['~09:00','예시생']]]){
    const gas=fixture(bad);assert.match(gas.getFixedGridData(sheet,true).error,/INCOMPLETE_GRID/);
    assert.throws(()=>gas.parseScheduleGrid_(bad,now,'x'),/INCOMPLETE_GRID/);
  }
});
test('regular names, attendance, and times inside the lesson area still apply, even when top notes contradict them',()=>{
  const body=table();body[2][3]='결석예고';body[4][3]='결석예고';
  const parsed=read([...notes(),...body]);
  assert(parsed.parsed.entries.every(e=>e.lesson.status==='결석예고'));
  assert.equal(parsed.formatted.lessons.length,0);
  const gas=fixture([]);
  for(const [s,h] of [['오전 8:00',8],['오후 12:00',12],['오전 11:00 ~ 오후 12:00',11],['~ 오후 9:00',null],['등원 10:00',null],['09:00 결석',null],['오후 1:00',13],['21:00',21]]){
    assert.equal(gas.parseScheduleStartHour_(s),h);
  }
});
