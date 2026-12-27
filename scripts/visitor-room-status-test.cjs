const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
for(const file of ['Index.html','docs/index.html']){
const source=fs.readFileSync(file,'utf8');for(const m of source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g))if(m[1].trim())new vm.Script(m[1]);
const ctx={lastData:{headers:['1강의실'],grid:{12:[['수학 A 1:1','학생1 정규','학생2 결석예고']],13:[[]],14:[[]],15:[['영어 B 개별','학생3 정규']]}},SCHEDULE_END_HOUR:23,isTeacherHeader:s=>/수학|영어/.test(s),parseStudentRawText:s=>({name:s.split(' ')[0],school:'중1',status:s.split(' ')[1]}),shouldHideStatus:s=>s==='휴강'||s==='당일취소',isAbsenceNoticeStatus:s=>s==='결석예고',Date:class extends Date{static now(){return Date.parse('2026-12-27T12:00:00+09:00')}},escapeHtml:s=>s,extractTeacherName:s=>s.split(' ')[1],detectClassType:s=>s.split(' ')[2]};ctx.window=ctx;
ctx.URL=URL;
ctx.isLookupHiddenSheetName=name=>/사본|임시|테스트|검토용|원본/.test(name);
ctx.document={currentScript:{src:'https://timetable.test/visitor-kiosk.js'},addEventListener(){}};
ctx.addEventListener=()=>{};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync('docs/visitor-kiosk.js','utf8'),ctx);
for(const name of ['visitorTeacherKey','visitorRoomState','visitorRoomNotice','visitorStudyUntil']){const a=source.indexOf('      function '+name+'('),b=source.indexOf('\n      function ',a+1);vm.runInContext(source.slice(a,b),ctx);}
const {daySheet,korea,roomLabel,matches}=ctx.VisitorKiosk;
const monday=korea(Date.parse('2026-12-27T15:00:00Z'));
assert.equal(monday.date,'2026-12-28');
assert.equal(korea(Date.parse('2028-02-28T15:00:00Z')).date,'2028-02-29');
assert.equal(daySheet(['12/28(월요일)_직보','12/28(월)의 사본'],monday).sheet,'12/28(월요일)_직보');
assert(daySheet(['12/28(월)','12/28(월)_직보'],monday).ambiguous);
for(const invalid of ['12/28(월) 취소','12/28(일)','12/28(월)_원본','12/28(월)_검수','12/28 수업임시','12/27(일)','12/28(월)_수납 명단'])
  assert.equal(daySheet([invalid],monday).sheet,'');
assert.equal(roomLabel('3관 2강의실 자습실'),'3관 2강의실');
assert.equal(roomLabel('2관-9강의실'),'2관 9강의실');
assert.equal(roomLabel('휴강 명단'),'');
assert.equal(matches([{key:'김하늘'}],'RLAGKSMF').length,1);
assert.equal(matches([{key:'김하늘'}],'김하').length,0);
assert.equal(ctx.visitorRoomState('1강의실',12).count,1);
assert.equal(ctx.visitorStudyUntil('1강의실',13).hour,15);
assert.equal(ctx.visitorStudyUntil('1강의실',13).known,true);
assert.match(ctx.visitorRoomNotice({room:'1강의실',hour:15,teacher:'B'}),/입실 전 대기/);
assert.match(ctx.visitorRoomNotice({room:'1강의실',hour:15,teacher:'A'}),/입실 전 대기/);
assert.match(ctx.visitorRoomNotice({room:'1강의실',hour:12,teacher:'A'}),/입실 전 선생님/);
assert.equal(ctx.visitorStudyUntil('1강의실',15).known,false);
ctx.lastData={headers:['1강의실','본관 1강의실','2강의실'],grid:{12:[[],['학생1 정규']],13:[[],[],['학생1 병결']]}};
assert.equal(ctx.visitorRoomState('1강의실',12).busy,true);
assert.equal(ctx.visitorRoomState('2강의실',12),null);
assert.equal(ctx.visitorRoomState('2강의실',13).busy,false);
ctx.lastData=null;assert.equal(ctx.visitorRoomState('1강의실',12),null);
console.log(file+': occupancy exclusions, preceding class, same-teacher class, next lesson and missing data passed');
}
