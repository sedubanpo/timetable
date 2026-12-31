const fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const secret='test-only-'.repeat(5),now=Date.parse('2026-09-28T13:00:00Z');
class Clock extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
const c={Date:Clock,console,PropertiesService:{getScriptProperties:()=>({getProperty:()=>secret})},Utilities:{
  Charset:{UTF_8:'UTF_8'},
  base64EncodeWebSafe:v=>Buffer.from(v).toString('base64url'),computeHmacSha256Signature:(s,k,charset)=>{if(s!=='snapshot-protocol:9/30(수):한글:😀')assert.equal(charset,'UTF_8','all operational HMAC must explicitly use UTF-8');return crypto.createHmac('sha256',k).update(s).digest();},
  formatDate:(date,tz,format)=>{const d=new Date(+date+9*3600000);return format==='yyyy'?String(d.getUTCFullYear()):format==='M/d'?`${d.getUTCMonth()+1}/${d.getUTCDate()}`:d.toISOString().slice(0,10);}
}};
vm.createContext(c);vm.runInContext(fs.readFileSync('Code.gs','utf8'),c);
c.jsonOutput_=v=>v;c.getSheetNames=()=>['9/28(월)','9/29(화)'];
let reads=0;c.getFixedGridData=(sheet,force)=>{assert.equal(force,true);reads++;return {headers:['1강의실'],version:'valid',capturedAt:now,grid:{13:[['개별 수학 가상T','개인학생 비밀고3','비고 상담내용']]}};};
const body=JSON.stringify({action:'snapshot_export',issuedAt:now,sheet:'',nonce:'test'});
const request=(text,signature)=>({postData:{contents:JSON.stringify({body:text,signature:signature||crypto.createHmac('sha256',secret).update(text).digest('base64url')})}});
const result=c.doPost(request(body));assert.equal(result.ok,true);assert.equal(result.snapshots.length,2);assert.equal(reads,2);
const core=require('../snapshot-functions/core');for(const item of result.snapshots)core.validate(item,now);
assert(!JSON.stringify(result.snapshots[0].rooms).includes('비밀'));assert(!JSON.stringify(result.snapshots[0].rooms).includes('개인학생'));
assert.equal(c.doPost(request(body,'bad')).ok,false);assert.equal(reads,2);
assert.equal(c.doPost(request(JSON.stringify({action:'snapshot_export',issuedAt:now-120001}))).ok,false);
const token=c.issueSnapshotLookupToken_();assert.equal(core.verifyLookup(token,secret,now).role,'LOOKUP');
c.getFixedGridData=()=>({error:'unavailable'});assert.equal(c.doPost(request(body)).ok,false);
console.log('PASS signed POST export, forced origin reads, today/tomorrow, expiry, failed export, anonymized rooms and cross-runtime lookup signature');
// A scheduled export spans two KST dates. One ambiguous day must not
// suppress the other day, or cause any read of the ambiguous sheets.
{
  let at = Date.parse('2026-12-31T23:59:59+09:00');
  class SeoulClock extends Date {
    constructor(...args) { super(...(args.length ? args : [at])); }
    static now() { return at; }
  }
  const warnings = [], opened = [];
  const gas = vm.createContext({
    Date: SeoulClock, Utilities: c.Utilities, PropertiesService: c.PropertiesService,
    console: {warn: message => warnings.push(message)}
  });
  vm.runInContext(fs.readFileSync('Code.gs', 'utf8'), gas);
  gas.jsonOutput_ = value => value;
  gas.getFixedGridData = (name, force) => {
    assert.equal(force, true);
    opened.push(name);
    return {headers:['1강의실'], grid:{}, version:'new-year', capturedAt:at};
  };
  function run(names, sheet = '') {
    opened.length = warnings.length = 0;
    gas.getSheetNames = () => names;
    const response = gas.doPost(request(JSON.stringify({action:'snapshot_export', issuedAt:at, sheet})));
    if (!response.ok) return response.error;
    assert.deepEqual(response.sheets, names.filter(gas.isOperatingSheet_), 'return operating tabs only');
    return Array.from(response.snapshots, item => core.validate(item, at).date);
  }

  const dec = '12/31(목)', jan = '1/1(금)', next = '1/2(토)';
  const names = [dec, jan, '참고용 1/1(금) 이전', next, '1/2(토) 복사', '1/10(일)', '1/2(토)_직보'];
  assert.deepEqual(run(names), ['2026-12-31', '2027-01-01']);
  assert.deepEqual(opened, [dec, jan]);
  at = Date.parse('2027-01-01T00:00:00+09:00');
  assert.deepEqual(run(names), ['2027-01-01']);
  assert.deepEqual(opened, [jan]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /AMBIGUOUS_SHEET 1\/2$/);
  assert.deepEqual(run([jan, '01/01(금)', next]), ['2027-01-02']);
  assert.deepEqual(opened, [next]);
  assert.equal(run([...names, '1/1(금) 직보']), 'AMBIGUOUS_SHEET');
  assert.deepEqual(opened, []);
  assert.equal(run([next, '1/2(토)_직보']), 'AMBIGUOUS_SHEET');
  assert.deepEqual(opened, []);
  const mixed=[jan,'1/1(금)_참고용',next,'1/2(토) 지난주복사','1/2(토) 지난주','1/2(토) 복사'];
  assert.deepEqual(run(mixed), ['2027-01-01','2027-01-02']);
  assert.deepEqual(opened,[jan,next]);
  assert.equal(run(mixed, '1/1(금)_참고용'), 'INVALID_SHEET');
  assert.equal(run(['1/1(금)_참고용','1/2(토) 지난주']), 'NO_SHEETS');
  assert.deepEqual(opened, []);
  assert.equal(run([dec]), 'NO_SHEETS');
  assert.deepEqual(run([jan, next]), ['2027-01-01', '2027-01-02']);
  assert.deepEqual(run(names, jan), ['2027-01-01']);
  assert.deepEqual(opened, [jan]);
  assert.equal(run(names, '참고용 1/1(금) 이전'), 'INVALID_SHEET');
  assert.deepEqual(opened, []);
  console.log('PASS scheduled snapshot isolation, KST year rollover, review catalog and explicit requests');
}
const base={headers:['1강의실'],version:'live',capturedAt:now-30000,grid:{13:[['개별 수학 가상T','합성 학생']]}};
const signed=c.attachSnapshotReceipt_(base,'9/28(월)');assert(signed.snapshotReceipt);assert(!base.snapshotReceipt,'receipt must not mutate shared cache');
const verified=core.verifyReceipt(signed.snapshotReceipt,secret,'9/28(월)',now);assert.equal(verified.data.version,'live');assert.equal(verified.capturedAt,now-30000,'receipt preserves read time instead of signing time');assert(!JSON.stringify(verified.rooms).includes('합성 학생'));
let authenticatedReads=0;
c.authenticateFirebaseTeacher_=()=>({isMaster:true});c.getFixedGridData=()=>{authenticatedReads++;return base;};
assert(c.getAuthenticatedSchedule('9/28(월)','',false,'token').snapshotReceipt);assert.equal(authenticatedReads,1);
c.authenticateFirebaseTeacher_=()=>({isMaster:false,teacherName:'가상'});c.getTeacherGridData=()=>({headers:base.headers,grid:{},version:'filtered'});
assert(!c.getAuthenticatedSchedule('9/28(월)','',false,'token').snapshotReceipt);
c.isApiAuthorized_=()=>true;c.jsonOutput_=v=>v;c.resolveTeacherViewAuditName_=()=>'';
c.authenticateFirebaseTeacher_=()=>({isMaster:true});
assert(c.dispatchApiRequest_({action:'grid',sheet:'9/28(월)',idToken:'token',lite:'0'}).data.snapshotReceipt);
assert(!c.dispatchApiRequest_({action:'grid',sheet:'9/28(월)',idToken:'token',lite:'0',teacher:'가상'}).data.snapshotReceipt);
assert(!c.dispatchApiRequest_({action:'grid',sheet:'9/28(월)',lite:'0'}).data.snapshotReceipt);
console.log('PASS signed live capture, no extra origin reads, cached payload immutability, native/JSONP admin-only receipt and teacher/anonymous exclusion');

const manualBody=JSON.stringify({action:'snapshot_export',issuedAt:now,sheet:'9/28(월)',nonce:'unicode'});
c.exportScheduleSnapshots_=sheet=>{assert.equal(sheet,'9/28(월)');return [verified];};
assert.equal(c.doPost(request(manualBody)).ok,true);
assert.equal(c.snapshotEncodingDiagnostics_().explicitMatchesUtf8,true);
console.log('PASS explicit UTF-8 on all production HMAC paths, Korean manual request and fixed non-secret runtime probe');

// Some existing signed snapshots projected hyphenated hall names to column numbers.
const roomHeaders=['본관 1강의실','2관-5강의실','3관 - 2 강의실','본관-9강의실','운영 메모','6강의실','교무실',''];
const publicRooms=['본관 1강의실','2관 5강의실','3관 2강의실','본관 9강의실','5강의실','6강의실','7강의실','8강의실'];
const guideRooms=[true,true,true,true,false,true,false,false];
const mixed={headers:roomHeaders,grid:{},version:'room-labels',capturedAt:now};
c.getFixedGridData=()=>mixed;
const snapshot=c.buildScheduleSnapshot_(mixed,'9/28(월)','2026-09-28',now);
const occupancy=c.getAuthenticatedRoomOccupancy('9/28(월)',false,'token');
assert.deepEqual(Array.from(occupancy.rooms),publicRooms);
assert.deepEqual(Array.from(occupancy.guideRooms),guideRooms);
assert(!/운영 메모|교무실/.test(JSON.stringify(occupancy)));
assert.deepEqual(Array.from(snapshot.rooms.rooms),publicRooms);
assert.equal(Object.hasOwn(snapshot.rooms,'guideRooms'),false);
snapshot.rooms.rooms=['본관 1강의실','2강의실','3강의실','4강의실','5강의실','6강의실','7강의실','8강의실'];
const legacyBody=JSON.stringify({aud:'timetable-snapshot-capture',snapshot});
const legacy=core.verifyReceipt({body:legacyBody,signature:crypto.createHmac('sha256',secret).update(legacyBody).digest('base64url')},secret,'9/28(월)',now);
const teacher={name:'가상',full:false};
const projected=core.project(legacy,teacher,'',true,now).data;
assert.deepEqual(projected.rooms,publicRooms);
assert.deepEqual(projected.guideRooms,guideRooms);
assert(!/운영 메모|교무실/.test(JSON.stringify(projected)));
assert.deepEqual(core.project(legacy,teacher,'',false,now).data.headers,publicRooms);
assert.deepEqual(Array.from(snapshot.data.headers),roomHeaders);
console.log('PASS live and signed legacy room overviews distinguish classroom headers from private column placeholders');
