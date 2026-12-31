'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const date = '2026-12-02';
const fixed = Date.parse(date+'T02:00:00Z');
class TestDate extends Date {
  constructor(...args) { super(...(args.length ? args : [fixed])); }
  static now() { return fixed; }
}
function fixture() {
  const sheets = new Map();
  let reads = 0, auth = 0, role = 'TEACHER';
  const gas = vm.createContext({Date:TestDate,
    Utilities:{
      Charset:{UTF_8:'utf8'},DigestAlgorithm:{SHA_256:'sha256'},
      computeDigest:(alg,msg)=>Array.from(crypto.createHash(alg).update(msg).digest()),
      formatDate:(day,_tz,format)=>{const s=new Date(day.getTime()+9*3600000).toISOString();return format==='yyyy'?s.slice(0,4):s.slice(5,10);}
    },SpreadsheetApp:{getActiveSpreadsheet:()=>({
      getSheets:()=>Array.from(sheets.keys(),name=>({getName:()=>name})),
      getSheetByName:name=>({getDataRange:()=>({getDisplayValues:()=>{reads++;return sheets.get(name);}})})
    })}});
  for(const file of ['assets/alimtalk-contract.js','Code.gs','AttendanceRoster.gs']) vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),gas);
  gas.jsonOutput_=data=>JSON.parse(JSON.stringify(data));
  gas.authenticateFirebaseTeacher_=token=>{
    auth++;
    if(token!=='unit') throw Error('FIREBASE_AUTH_FAILED');
    return {firebaseUid:'own-id',teacherName:'가상강사',isMaster:role==='ADMIN'};
  };
  const read=(params={})=>gas.doPost({postData:{contents:JSON.stringify({action:'attendance_roster',idToken:'unit',date,...params})}});
  return {sheets,read,gas,reads:()=>reads,auth:()=>auth,admin:()=>{role='ADMIN';}};
}
function sample(firstRoom='1관 1강의실',note='14:30-15:30') {
  return [
    ['',firstRoom,'','','','2관 6강의실','','',''],
    ['14:00','수학','개별','가상강사T','','과학','1:1','다른강사T',''],
    ['','검증학생B','검증고2','정규',note,'별도학생','타교중1','정규',''],
    ['','검증다름','외국학교','결석예고','','','','',''],
    ['','검증취소','검증중1','당일취소','','','','',''],
    ['','수학','개별','다른강사T','','','','',''],
    ['','타강사지도','검증고2','정규','','','','',''],
    ['','수학','개별','가상강사T','','','','',''],
    ['','검증학생B','검증고2','정규',note,'','','',''],
    ['','검증귀환','KIS제주9','당취보충','','','','',''],
    ['15:00','수학','개별','가상강사T','','','','',''],
    ['','검증학생B','검증고2','정규',note,'','','',''],
    ['17:00','수학','개별','가상강사T','','','','',''],
    ['','검증학생B','검증고2','무료보충','','','','','']
  ];
}
test('POST authenticates the owner, reads one fresh sheet and retains actual teacher section boundaries',()=>{
  const f=fixture();f.sheets.set('12/2(수)',sample());
  f.admin();
  const data=f.read({teacher:'다른강사',uid:'another-id'});
  assert.equal(data.ok,true);
  assert.deepEqual([data.teacher,data.uid,data.date,data.sheetAvailable],['가상강사','own-id',date,true]);
  assert.deepEqual(data.lessons.map(x=>x.student).sort(),['검증학생b','검증학생b','검증다름','검증취소','검증귀환'].sort());
  const pupil=data.lessons.filter(x=>x.student==='검증학생b');
  assert.deepEqual(pupil.map(x=>[x.start,x.end,x.sourceStatus]),[['14:30','15:30','정규'],['17:00','18:00','무료보충']]);
  assert.equal(pupil[0].schoolGrade,'검증고2');assert.equal(pupil[0].type,'개별정규');
  assert.equal(data.lessons.find(x=>x.student==='검증다름').schoolGrade,'외국학교');
  assert.deepEqual(data.lessons.filter(x=>x.student!=='검증학생b').map(x=>x.sourceStatus).sort(),['당취보충','결석예고','당일취소'].sort());
  assert.match(pupil[0].id,/^[a-f0-9]{64}$/);assert.notEqual(pupil[0].id,pupil[1].id);
  assert(!JSON.stringify(data).includes('타강사지도'));assert(!JSON.stringify(data).includes('별도학생'));
  f.sheets.set('12/2(수)',sample('2관 3강의실','14:15-15:45'));
  const next=f.read();const changed=next.lessons.find(x=>x.student==='검증학생b');
  assert.equal(changed.id,pupil[0].id);assert.equal(changed.room,'2관 3강의실');
  assert.equal(changed.start,'14:15');assert.notEqual(data.sourceVersion,next.sourceVersion);
  assert.deepEqual([f.reads(),f.auth()],[2,2]);
});
test('dates and auth errors never scan grid rows or return another sheet year',()=>{
  const f=fixture();f.sheets.set('12/2(수)',sample());f.sheets.set('12/20(일)',sample());
  assert.equal(f.read({idToken:''}).error,'UNAUTHORIZED');assert.equal(f.read({idToken:'bad'}).error,'UNAUTHORIZED');
  assert.equal(f.read({date:'2026-02-30'}).error,'INVALID_DATE');
  assert.equal(f.read({date:'2025-12-02'}).sheetAvailable,false);
  assert.equal(f.read({date:'2026-12-03'}).sheetAvailable,false);
  f.sheets.set('12/2 (복사본)',sample());
  f.sheets.set('12/2(수)_직보',sample());assert.equal(f.read().error,'AMBIGUOUS_SHEET');
  assert.equal(f.reads(),0);
});
test('unrecognized packed teacher headers close a section, while a teacher in a student memo preserves it',()=>{
  const f=fixture();const rows=[['','1관 1강의실','','',''],['14:00','개별 수학 가상강사T','','',''],
    ['','첫학생','검증고1','정규','지난 시간 타강사T'],['','다음학생','검증고1','정규',''],
    ['','분야미정 특이수업 미확인T','','',''],['','숨길학생','검증고1','정규','']];
  f.sheets.set('12/2(수)',rows);
  assert.deepEqual(f.read().lessons.map(x=>x.student).sort(),['다음학생','첫학생'].sort());
});
test('year rollover and weekday validation use the actual Korean calendar',()=>{
  const {gas}=fixture();const now=Date.parse('2026-12-31T14:55:00Z');
  assert.equal(gas.attendanceSheetForDate_('2027-01-01',['1/1(금)_참고용','1/1(금) 지난주','1/1(금)'],now),'1/1(금)');
  assert.equal(gas.attendanceSheetForDate_('2026-01-01',['1/1(금)'],now),'');
  assert.equal(gas.attendanceSheetForDate_('2027-01-01',['1/1(화)'],now),'');
});
