'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const fn = process.env.RULES_FUNCTIONS || path.join(root,'snapshot-functions');
const {buildScheduleHoursRows} = require(path.join(fn,'hours-grid'));
const rules = require(path.join(fn,'alimtalk-contract'));
const {selectSourceSheet} = require(path.join(fn,'alimtalk-source'));
const core = require(path.join(fn,'core'));
const at = Date.parse('2026-12-31T23:59:59+09:00');
const date = '2027-01-04';

test('catalog, receipt and operational selection agree on Jan 1/2 and 직보',()=>{
  const gas = vm.createContext({Date});
  const src = process.env.GAS_TEST_DIR ? path.join(process.env.GAS_TEST_DIR,'Code.js') : path.join(root,'Code.gs');
  vm.runInContext(fs.readFileSync(src,'utf8'),gas);
  const m='1/1(금)',sat='1/2(토)_직보';
  const ignored=['_참고용','참고용',' 지난주','_지난주복사',' 방학 전','_직보_참고용','_직보 사본',' 임시',' 정리','_원본','가안','_특강'].map(s=>m+s);
  ignored.push('참고용 '+m,'1/2(토) 지난주','1/2(토)_참고용','업무','1/8(금) 사본','2/30(화)','1/1(금)_직보2');
  const all=[...ignored,m,sat];
  assert.deepEqual(all.filter(gas.isOperatingSheet_),[m,sat]);
  assert.deepEqual(all.filter(rules.isOperatingSheet),[m,sat]);
  for(const now of [at,at+2000]){
    assert.equal(selectSourceSheet(all,'2027-01-01',now),m);
    assert.equal(selectSourceSheet(all,'2027-01-02',now),sat);
    for(const list of [ignored,[m,m+'_직보'],[m,'01/01(금)'],['1/1(토)']])
      assert.throws(()=>selectSourceSheet(list,'2027-01-01',now),{code:'SOURCE_SHEET_UNCONFIRMED'});
  }
  for(const title of ['1/1','01/01(금)','1/1(금)직보','1/1(금) 직보','1/1(금)_직보']){
    assert(gas.isOperatingSheet_(title));
    assert.equal(selectSourceSheet([title,...ignored],'2027-01-01',at),title);
  }
  assert.equal(core.dateForSheet(sat,at),'2027-01-02');
});
function hours(notes,day=date,intranet=true){
 const grid={};
 notes.forEach((note,j)=>grid[13+j]=[['영어 개별 가상강사T','예시생 가상중2 정규 '+note]]);
 const source={headers:['3관 1강의실'],grid};
 const copy=structuredClone(source);
 const result=buildScheduleHoursRows(source,'1/4(월)',intranet,day);
 assert.deepEqual(source,copy);
 assert.equal(result.length,1);
 return result[0];
}
test('last week times are removed before merging and original memo remains available for staff',()=>{
 const old='12/28(월)확정 1:30-3:30';
 for(const isIntranet of [true,false]){
   const row=hours([old,old,old],date,isIntranet);
   assert.deepEqual([row.시작,row.종료,row.시간],['오후 1:00','오후 4:00',3]);
   if(isIntranet)assert.deepEqual(row.sourceNotes,[old]);
 }
 const fromLastYear=hours(Array(3).fill('2026-12-28 확정 13:30~15:30'));
 assert.equal(fromLastYear.시간,3);
 const other=hours(['12/28(월)확정, 13시30분-15시 수업','', '12/28 지각, 당일취소']);
 assert.equal(other.시간,3);
 assert.equal(other.출결,'출석');
 assert.doesNotMatch(other.참고,/지각|취소/);
});
test('current, undated, effective and multi-entry notes stay in scope across New Year',()=>{
 for(const memo of ['1/4(월)확정 1:30-3:30','13시30분-15시30분','12/28(월)부터 13:30~15:30','1/7까지 13:30~15:30','12/28(월) 13:00-15:00; 1/4(월) 13:30-15:30','12/28 13:00-16:00\n1/4 13:30-15:30']){
  const row=hours([memo,memo,memo]);
  assert.deepEqual([row.시작,row.종료,row.시간],['오후 1:30','오후 3:30',2],memo);
  assert.deepEqual(row.sourceNotes,[memo]);
 }
 assert.equal(hours(['12/28 오늘만 13:30-15:30','1/11(월) 13:30-15:30','']).시간,3);
 assert.equal(hours(['12/28(월) 확정 1:30-3:30','',''],'2026-12-28').시간,2);
});
test('a reference-only sheet and an ambiguous active pair cannot be imported',()=>{
 const {sourceRows}=require(path.join(fn,'hours-plan'));
 const main='1/4(월)',backup=main+'_참고용';
 assert.throws(()=>sourceRows({sheet:backup,date,sourceSheets:[backup]},'',at),{code:'ORIGINAL_HIDDEN'});
 assert.throws(()=>sourceRows({sheet:main,date,sourceSheets:[main,main+'_직보']},'',at),{code:'PLAN_CHANGED'});
});

test('a makeup status or extra label cannot mask last week’s dated time range',()=>{
 const memo='12/31(목) 확정 3:30-5:30 1/1 결석예고에 대한';
 for(const status of ['결석보강','결석보강 별도표기']){
   const grid={};
   for(const h of [15,16,17])grid[h]=[['수학 개별 가상강사T','예시생 가상중3 '+status+' '+memo]];
   const [row]=buildScheduleHoursRows({headers:['9강의실'],grid},'1/7(목)',true,'2027-01-07');
   assert.deepEqual([row.출결,row.시작,row.종료,row.시간],['결석보강','오후 3:00','오후 6:00',3]);
   assert(row.sourceNotes[0].includes(memo));
   assert.doesNotMatch(row.참고,/3:30/);
 }
});

test('the intranet receives explicit absence makeup, independent of an old date or cancellation in a note',()=>{
 const {readTimesheetRows}=require(path.join(fn,'hours-import.cjs'));
 for(const [status,note,kind] of [
    ['결석보강','12/26(토) 확정 당취보충 3:30-5:30','absenceMakeup'],
    ['결석보강','', 'absenceMakeup'],
    ['정규','12/26(토) 결석보강 3:30-5:30','regular'],
    ['보충','12/26(토) 결석보강 3:30-5:30','cancelMakeup'],
    ['보강','12/26(토) 결석보강','regular']
 ]){
   const grid={};
   for(const h of [15,16,17])grid[h]=[['영어 개별 검증T','예시생 가상중3 '+status+' '+note]];
   const [row]=buildScheduleHoursRows({headers:['1강의실'],grid},'1/2(토)',true,'2027-01-02');
   const [parsed]=readTimesheetRows(1,(i,k)=>k==='수업일'?'2027-01-02':row[k],'test.xlsx',2027,'1/2(토)',()=>row.review).rows;
   assert.equal(parsed.lesson.kind,kind,status);
   assert.equal(parsed.lesson.sourceMinutes,180);
   if(status==='보강')assert.equal(parsed.lesson.status,'보강');
   if(status==='결석보강')assert.equal(parsed.lesson.status,'결석보강');
 }
});
