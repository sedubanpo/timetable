// Staff timetable review. Only the authenticated Banpo service can sign requests.
// Rendered values are never written back into an occupied lesson or a memo.
var TQ_TEMPLATE_ = "_시간표표준";
function tqCol_(column) {
  var s="";
  for(var n=column+1;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;
  return s;
}
function tqKey_(v){return TimetableAlimtalk.studentNameKey(String(v||"").trim());}
function tqDigest_(v){
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(v),Utilities.Charset.UTF_8)).slice(0,24);
}
function tqDayName_(date) {
  var d = new Date(date+"T00:00:00Z");
  return (d.getUTCMonth()+1)+"/"+d.getUTCDate()+"("+"일월화수목금토"[d.getUTCDay()]+")";
}
function tqProp_(sheet){return "TTQ_TIME_"+sheet.getSheetId();}
function tqOverrides_(sheet){
  return JSON.parse(PropertiesService.getScriptProperties().getProperty(tqProp_(sheet))||"{}");
}
function tqPosition_(v,top,r,c) {
  return tqDigest_([v[1][c],v[top][0],[v[top][c]||"",v[top][c+1]||"",v[top][c+2]||"",v[top][c+3]||""],[v[r][c]||"",v[r][c+1]||"",v[r][c+2]||"",v[r][c+3]||""]]);
}
function tqTime_(start,end,hour) {
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(start)||!/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/.test(end))return false;
  var m=function(t){return +t.slice(0,2)*60 + +t.slice(3);};
  return m(start)>=480&&m(start)%30===0&&m(end)%30===0&&m(start)<m(end)&&m(start)<(hour+1)*60&&m(end)>hour*60;
}
// Rules are pinned to the exact row, lesson header, school, status and memo.
// Editing or moving any of them invalidates the old rule, even on a copied tab.
function tqApply_(values,overrides) {
  var stale=[],pending=[],copy=values.slice(),custom={};
  Object.keys(overrides).forEach(function(a1){
    var o=overrides[a1],r=o.r,c=o.c,h=o.h;
    if(!values[r]||!values[h]||!values[1]||tqCol_(c)+(r+1)!==a1 ||
       tqPosition_(values,h,r,c)!==o.key || tqHourRow_(values,r)!==h) {stale.push(a1);return;}
    if(o.state!=="확정"){pending.push(a1);return;}
    if(!o.start&&!o.end)return;
    if(!tqTime_(o.start,o.end,parseScheduleStartHour_(values[h][0]))) {stale.push(a1);return;}
    if(copy[r]===values[r])copy[r]=values[r].slice();
    // The explicit range replaces only the virtual time field. Keep unrelated note text.
    var old=String(values[r][c+3]||"").trim();
    if(!tqSimpleNote_(old)){stale.push(a1);return;}
    var note=old.replace(/\d{1,2}:\d\d\s*(?:[-~～–]\s*\d{1,2}:\d\d)?/g,"").trim();
    copy[r][c+3]=o.start+"-"+o.end+(note?"; "+note:"");
    custom[a1]=true;
  });
  return {values:copy,stale:stale,pending:pending,custom:custom};
}
function tqSimpleNote_(v) {
  return !/\d\s*시|[0-9]\s*분|[0-9]\s*반|부터|까지|등원|이동|변경|오늘만/.test(v) &&
    (!/\d{1,2}\s*:\s*\d/.test(v)||/^\s*(?:\d{1,2}\/\d{1,2}(?:\([월화수목금토일]\))?\s*)?(?:확정\s*)?\d{1,2}:\d\d\s*(?:[-~～–]\s*\d{1,2}:\d\d)?\s*$/.test(v));
}
function tqRead_(sheet){
  var v=sheet.getDataRange().getDisplayValues();
  return tqApply_(v,tqOverrides_(sheet)).values;
}
function tqHourRow_(v,r){
  for(var i=r-1;i>=2;i--)if(parseScheduleStartHour_(v[i][0])!==null)return i;
  return -1;
}
function tqStudentSpace_(sheet,row,column) {
  if(row<4||column<2||(column-2)%4||!/^\d{1,2}\/\d{1,2}\([월화수목금토일]\)$/.test(sheet.getName()))return false;
  var room=String(sheet.getRange(2,column).getDisplayValue()).replace(/[\s-]/g,"");
  return /^(?:(?:본관|[1-9]관))?(?:\d+강의실(?:자습실)?|원장실|교무실|스터디카페|자습실|온라인|줌|휴강(?:명단)?)$/.test(room)&&
    parseScheduleStartHour_(sheet.getRange(row,1).getDisplayValue())===null;
}
// Repair only a user-edited single name slot. Never rewrite a manual grade,
// an unrelated formula, a pasted block or a memo.
function onEdit(e){
  var source=e&&e.range;
  if(!source||source.getNumRows()!==1||source.getNumColumns()!==1||
     String(e.oldValue||"").trim()===String(e.value||"").trim())return;
  var sheet=source.getSheet(),r=source.getRow(),c=source.getColumn();
  if(!tqStudentSpace_(sheet,r,c)||source.isPartOfMerge())return;
  var tab=sheet.getName(),newTemplate=sheet.getMaxRows()===146&&sheet.getMaxColumns()===73;
  if(!newTemplate&&["12/29(화)","12/30(수)","12/31(목)","1/1(금)"].indexOf(tab)<0)return;
  var right=sheet.getRange(r,c+1),ref=tqCol_(c-1)+r,formula=right.getFormula();
  var canonical=formula.replace(/[\s$']/g,"").toUpperCase();
  var legacy=new RegExp("^=IFERROR\\(VLOOKUP\\("+ref+",업무!F3:G[0-9]+,2,FALSE\\),\"\"\\)$");
  var wrapped=new RegExp("^=IF\\("+ref+"=\"\",\"\",IFERROR\\(VLOOKUP\\("+ref+",업무!F3:G[0-9]+,2,FALSE\\),\"\"\\)\\)$");
  var missing=!formula&&newTemplate&&!!e.value&&right.isBlank()&&
    c+2<=sheet.getMaxColumns()&&sheet.getRange(r,c+2).getDataValidation()!==null;
  if(!(missing||legacy.test(canonical)||wrapped.test(canonical))||right.isPartOfMerge()||
     source.getDisplayValue()!==String(e.value||"")||right.getFormula()!==formula||(!formula&&!right.isBlank()))return;
  right.setFormula('=IF(TRIM('+ref+')="","",IFERROR(TT_SCHOOL('+ref+',$X$1),""))');
}
/**
 * 신규 입력 칸에서만 현재 행의 왼쪽 학생명을 조회합니다.
 * @param {string} name 왼쪽의 학생명
 * @param {string} revision 해당 날짜의 조회 갱신 표시
 * @return {string} 재원생 1명과 정확히 일치하는 학교·학년
 * @customfunction
 */
function TT_SCHOOL(name,revision){
  var key=tqKey_(name);
  if(!/^[가-힣A-Za-z]{2,25}$/.test(key))return "";
  var active=SpreadsheetApp.getActiveRange();
  if(!active||active.getNumRows()!==1||active.getNumColumns()!==1)return "";
  var sheet=active.getSheet(),r=active.getRow(),c=active.getColumn(),ref=tqCol_(c-2)+r;
  if(!tqStudentSpace_(sheet,r,c-1)||
     active.getFormula().replace(/\s/g,"").toUpperCase().indexOf("TT_SCHOOL("+ref+",$X$1)")<0||
     tqKey_(sheet.getRange(r,c-1).getDisplayValue())!==key)return "";
  var cache=CacheService.getScriptCache(),ck="TQ_LOOKUP_"+tqDigest_([key,revision||"",sheet.getSheetId()]);
  var result=cache.get(ck);
  if(result!==null)return result;
  var secret=PropertiesService.getScriptProperties().getProperty("TIMETABLE_SNAPSHOT_SECRET")||"";
  if(secret.length<32)return "";
  var body=JSON.stringify({name:key,at:Date.now(),nonce:Utilities.getUuid()});
  var signature=Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature("school-v1\n"+body,secret,Utilities.Charset.UTF_8)).replace(/=+$/,"");
  var options={
    method:"post",contentType:"application/json",muteHttpExceptions:true,followRedirects:false,
    payload:JSON.stringify({action:"sheetSchool",body:body,signature:signature})
  };
  // Retry only a transient read failure. Never cache a transport error as a missing name.
  for(var attempt=0;attempt<2;attempt++){
    var response;
    try{response=UrlFetchApp.fetch("https://asia-northeast3-fir-lms-prod.cloudfunctions.net/timetableAlimtalkApi",options);}
    catch(err){if(attempt)throw Error("SCHOOL_UNAVAILABLE");Utilities.sleep(350);continue;}
    var code=response.getResponseCode();
    if(code===200)break;
    if(attempt||!(code===408||code===429||code>=500))throw Error("SCHOOL_UNAVAILABLE");
    Utilities.sleep(350);
  }
  var out=JSON.parse(response.getContentText());
  if(typeof out.grade!=="string"||!/^[가-힣A-Za-z0-9·-]{0,42}$/.test(out.grade))return "";
  cache.put(ck,out.grade,out.grade?1800:120);
  return out.grade;
}
function tqNewDay_(book,date,names) {
  var d=new Date(date+"T00:00:00+09:00");
  if(d.getTime()<Date.now()-86400000||d.getTime()>Date.now()+100*86400000)throw Error("INVALID_DATE");
  var title=tqDayName_(date), parts=title.split("(")[0].split("/");
  if(names.some(function(n){var m=n.match(/^(\d{1,2})\/(\d{1,2})(?!\d)/);return m&&+m[1]===+parts[0]&&+m[2]===+parts[1];}))throw Error("DAY_EXISTS");
  var tpl=book.getSheetByName(TQ_TEMPLATE_);
  if(!tpl||tpl.getMaxRows()!==146||tpl.getMaxColumns()!==73)throw Error("TEMPLATE_INVALID");
  var a=tpl.getRange(1,1,146,73),v=a.getDisplayValues(),f=a.getFormulas(),dv=a.getDataValidations();
  if(v.length!==146||v[0][1]!=="등원"||v[0][5]!=="결석"||v[0][9]!=="특이사항"||
     v[0].some(function(x,c){return x&&[0,1,5,9,17].indexOf(c)<0;})||
     a.getNotes().some(function(row){return row.some(Boolean);}))throw Error("TEMPLATE_INVALID");
  for(var r=2;r<146;r++){
    var head=(r-2)%9===0;
    if(head&&parseScheduleStartHour_(v[r][0])!==8+(r-2)/9)throw Error("TEMPLATE_INVALID");
    for(var c=1;c<73;c++){
      if(String(v[r][c]).trim())throw Error("TEMPLATE_INVALID");
      if(!head&&c%4===2){
        if(f[r][c].indexOf("TT_SCHOOL("+tqCol_(c-1)+(r+1)+",$X$1)")<0||!dv[r][c+1])throw Error("TEMPLATE_INVALID");
      }else if(f[r][c])throw Error("TEMPLATE_INVALID");
    }
  }
  var index=names.findIndex(function(n){return /^\d{1,2}\/\d{1,2}\(/.test(n);});
  var newDay=book.insertSheet(title,Math.max(0,index),{template:tpl});
  newDay.getRange("A1").setValue(title);
  newDay.getRange("R1").setValue(date.slice(0,4)+"년 반포관 시간표");
  newDay.setFrozenRows(2).setFrozenColumns(1).showSheet();
  CacheService.getScriptCache().remove(SCHEDULE_SHEET_NAMES_CACHE_KEY);
  return {ok:true,sheet:title,gid:newDay.getSheetId(),book:book.getId(),date:date};
}
function tqAudit_(date,v,f,dv,overrides,unused,legacy,previous) {
  var issues=[],slots=[],seen={},classes={},pupils={},teachers={},unique={},top=-1,hour=null;
  var add=function(cell,title,level,context,peer){
    var key=cell+"|"+title;
    if(!unique[key]){unique[key]=true;issues.push({cell:cell,title:title,level:level||"check",context:context||"",peer:peer||""});}
  };
  var applied=tqApply_(v,overrides),head=v[1]||[],table=scheduleTableRows_(v);
  if(!table.length||table[0]!==head)add("B2","강의실 제목과 첫 시간 행을 확인하세요.","hold");
  if(!v[0]||v[0][1]!=="등원"||v[0][5]!=="결석"||!/^특이사항/.test(v[0][9]))add("B1","상단 기록 칸의 위치를 확인하세요.","info");
  var columns=[];
  for(var x=1;x<head.length;x++){
    if(!String(head[x]).trim())continue;
    var room=String(head[x]).trim(),id=room.replace(/[\s-]/g,"").replace(/^(본관|1관)/,"").replace(/자습실$/,"")||room;
    if(!/휴강/.test(room)){
      if(seen[id])add(tqCol_(x)+"2","같은 강의실 제목이 두 번 있습니다.","check",room,seen[id]);
      else seen[id]=tqCol_(x)+"2";
    }
    if((x-1)%4||x+3>=head.length)add(tqCol_(x)+"2","강의실은 네 열씩 배치하세요.","check",room);
    columns.push({c:x,id:id,room:room,closed:/휴강/.test(room)});
  }
  var dates=date.split("-"), thisDay=+dates[1]+"/"+(+dates[2]), hours={};
  var prior={};
  (previous||[]).slice(2).forEach(function(row){columns.forEach(function(col){
    var c=col.c;
    if(row[c]&&row[c+3])prior[JSON.stringify([row[c],row[c+2],row[c+3]])]=true;
  });});
  function conflict(map,k,cell,context,title,identity){
    if(map[k]&&map[k].identity!==identity)add(cell,title,"check",context,map[k].cell);
    else if(!map[k])map[k]={cell:cell,identity:identity};
  }
  for(var r=2;r<v.length;r++){
    var row=v[r],n=r+1,hh=parseScheduleStartHour_(row[0]);
    if(hh!==null){
      top=r;hour=hh;
      if(hh<8||hh>23)add("A"+n,"오전 8시부터 자정까지의 표시 범위를 벗어납니다.","info");
      if(hours[hh])add("A"+n,"같은 시간대가 두 번 있습니다.","check","",hours[hh]);
      hours[hh]="A"+n;
      classes={};
    }
    if(top===-1)continue;
    columns.forEach(function(col){
      var c=col.c,addr=function(j){return tqCol_(c+j)+n;},ctx=hour+"시 · "+col.room;
      if(c+3>=row.length)return;
      var a=row.slice(c,c+4).map(function(v){return String(v||"").trim();});
      if(top===r){
        var t=a[2]||a[3],on=a.some(Boolean);
        classes[c]={subject:a[0],type:a[1],teacher:t};
        if(col.closed||!on||/자습/.test(a.join("")))return;
        if(!a[0])add(addr(0),"과목 확인","check",ctx);
        if(!a[1])add(addr(1),"수업 방식 확인","check",ctx);
        if(!t)add(addr(2),"강사 확인","check",ctx);
        if(t&&/T(\(.\))?$/.test(t))conflict(teachers,hour+"|"+t,addr(a[2]?2:3),ctx,"같은 시간에 강사가 다른 강의실에도 배정됐습니다.",col.id);
        return;
      }
      var name=tqKey_(a[0]),school=a[1],att=a[2],note=a[3],cell=addr(0),form=f[r][c+1]||"",cls=classes[c];
      var closed=col.closed||/^(결석|결석예고|휴강|당일취소|당취|병결)$/.test(att);
      var normal=date>="2027-01-01"&&v.length===146&&head.length===73;
      if(normal||name||form){
        var tt=form.indexOf("TT_SCHOOL("+cell+",$X$1)")>=0;
        var legacyFormula=new RegExp("VLOOKUP\\(\\s*(?:TRIM\\(\\s*)?\\$?"+tqCol_(c)+"\\$?"+n+"\\s*\\)?\\s*,","i").test(form)&&/업무'?!/.test(form);
        if(!tt&&!legacyFormula)add(addr(1),school&&!form?"학교·학년이 직접 입력되어 있습니다.":"학교·학년 수식과 왼쪽 참조 확인",school&&!form?"info":"check",ctx);
        if(!dv[r][c+2])add(addr(2),"출결 드롭다운 누락","check",ctx);
      }
      if(!name){
        if(att||school||note)add(cell,"학생명 없이 남은 입력값 확인","check",ctx,addr(note?3:att?2:1));
        return;
      }
      if(name[0]==="/")return;
      var key=tqPosition_(v,top,r,c),setting=overrides[cell],valid=setting&&setting.key===key&&setting.h===top;
      var details=ctx+" · "+a[0],old=legacy[name];
      slots.push({cell:cell,name:name,school:school,schoolCell:addr(1),schoolSource:tt?"intranet":legacyFormula?"legacy":school&&!form?"manual":"missing",context:details,key:key,state:valid?setting.state:"",start:valid?setting.start:"",end:valid?setting.end:"",hour:hour,excluded:closed,clock:tqSimpleNote_(note)});
      if(valid&&setting.state!=="확정")add(cell,"개별 수업 "+setting.state,"hold",details);
      if(!att&&!col.closed)add(addr(2),"출결 확인","check",details);
      if(!school||/^#/.test(school))add(addr(1),"학교·학년 누락 또는 수식 오류","check",details);
      if(old&&old.duplicate&&!tt)add(addr(1),"업무 탭에 같은 이름이 여러 건 있습니다.","check",details);
      if(!closed){
        if(!cls.subject)add(tqCol_(c)+(top+1),"학생이 있는 수업의 과목 누락","check",ctx,cell);
        if(!cls.type&&!/자습/.test(cls.subject))add(tqCol_(c+1)+(top+1),"학생이 있는 수업의 방식 누락","check",ctx,cell);
        if(!cls.teacher&&!/자습/.test(cls.subject))add(tqCol_(c+2)+(top+1),"학생이 있는 수업의 강사 누락","check",ctx,cell);
        conflict(pupils,hour+"|"+name,cell,details,"같은 학생의 시간 중복 확인",cell);
        conflict(seen,"room|"+hour+"|"+col.id,cell,ctx,"같은 강의실이 여러 열에서 사용됩니다.",c);
      }
      if(valid&&setting.state==="확정")return;
      if(/확인\s*필요|미확정|미확인/.test(note))add(addr(3),"비고에 확인 요청이 있습니다.","check",details);
      var ds=[],re=/(?:^|[^\d])(?:(20\d{2})[-/.년]\s*)?(\d{1,2})[\/월-]\s*(\d{1,2})(?!\d)/g,m;
      while((m=re.exec(note)))if(+m[2]<=12&&+m[3]<=31&&+m[2]>0&&+m[3]>0)ds.push((m[1]&&m[1]!==dates[0]?m[1]+"/":"")+(+m[2])+"/"+(+m[3]));
      if(ds.length&&ds.indexOf(thisDay)<0){
        var repeated=prior[JSON.stringify([row[c],row[c+2],row[c+3]])];
        add(addr(3),repeated?"전주와 같은 비고 · 날짜 확인":/확정/.test(note)?"다른 날짜의 확정 표시":"비고에 다른 날짜가 있습니다.",repeated||/확정/.test(note)?"check":"info",details);
      }
      if(/^\d{1,2}\s*:\s*\d\d(?:\s*[-~～–]\s*\d{1,2}\s*:\s*\d\d)?$/.test(note)||TimetableAlimtalk.readTimeNote(note,att,date).held)
        add(addr(3),"수업 시각 확인","check",details);
    });
  }
  applied.stale.forEach(function(cell){add(cell,"원본 변경 · 기존 검수 설정을 다시 확인하세요.","hold");});
  return {issues:issues,slots:slots,invalidTable:!table.length||table[0]!==head,
    heldStudents:tqHeldStudents_(v,overrides,applied).length};
}
// A pending time correction belongs to one pupil, never the entire date.
// Ignore a vacated row or a different pupil who has taken over the same slot.
function tqHeldStudents_(v,rules,applied){
  var held=Object.create(null);
  applied.pending.concat(applied.stale).forEach(function(cell){
    var rule=rules[cell],r=rule.r,c=rule.c,row=v[r];
    if(!row||!v[1]||!v[1][c]||/휴강/.test(v[1][c])||r<3||c<1||
       parseScheduleStartHour_(row[0])!==null||tqHourRow_(v,r)<2||
       TimetableAlimtalk.exclusion({status:String(row[c+2]||"").trim()}))return;
    var key=tqKey_(row[c]);
    if(key&&(!rule.pupil||rule.pupil===tqDigest_(key)))held[key]=true;
  });
  return Object.keys(held);
}
// Use one sheet read for the version, lesson review and optional live export.
// Review metadata is returned only to the signed staff service.
function tqNoticeSource_(date,title,names,v,rules,applied,version,withGrid){
  if(!scheduleTableRows_(v).length)return {ok:false,error:"SOURCE_INCOMPLETE"};
  var out={ok:true,version:version,heldNames:tqHeldStudents_(v,rules,applied)};
  if(withGrid){
    var at=Date.now(),grid=parseScheduleGrid_(applied.values,at,version);
    out.snapshots=[buildScheduleSnapshot_(grid,title,date,at)];
    out.sheets=names.filter(function(n){return /^\d{1,2}\/\d{1,2}(?:\(|\s|$)/.test(n);});
  }
  return out;
}
// A staff review already has the current tab list. Share only timetable titles
// so the two date pickers can discard a renamed copy without another sheet read.
function tqCalendarSheets_(names){
  return names.filter(function(n){
    return /^\d{1,2}\/\d{1,2}(?=$|\([일월화수목금토]\)|[ _-]|의 원본)/.test(n) &&
      !/-엑세스|업무|데이터|@|정리|상담|조사|학교\s*일정|현황|집계|명단|통계/.test(n);
  });
}
function tqRequest_(e,secret){
  if(secret.length<32||typeof e.body!=="string"||e.body.length>150000||typeof e.signature!=="string")throw Error("UNAUTHORIZED");
  var sig=Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature("quality-v1\n"+e.body,secret,Utilities.Charset.UTF_8)).replace(/=+$/,"");
  var diff=e.signature.length^sig.length;
  for(var j=0;j<sig.length;j++)diff|=sig.charCodeAt(j)^e.signature.charCodeAt(j);
  if(diff)throw Error("UNAUTHORIZED");
  var a=JSON.parse(e.body);
  if(!Number.isFinite(a.at)||Math.abs(Date.now()-a.at)>90000||!TimetableAlimtalk.validDate(a.date)||
    !/^[a-z0-9-]{36}$/.test(a.nonce)||["gate","review","sync","new","set"].indexOf(a.op)<0)throw Error("UNAUTHORIZED");
  var locked=a.op==="sync"||a.op==="new"||a.op==="set",lock=LockService.getScriptLock();
  if(locked&&!lock.tryLock(6000))return {ok:false,error:"BUSY"};
  try{
    var book=SpreadsheetApp.getActiveSpreadsheet(),names=book.getSheets().map(function(s){return s.getName();});
    if(locked){
      var cache=CacheService.getScriptCache();
      if(cache.get("TQ_"+a.nonce))throw Error("UNAUTHORIZED");
      cache.put("TQ_"+a.nonce,"1",200);
    }
    if(a.op==="new")return tqNewDay_(book,a.date,names);
    var sheet=book.getSheetByName(a.sheet),matched=names.filter(function(n){return !/원본|사본|가안|초안/.test(n);});
    if(!sheet||!a.sheet||a.sheet!==attendanceSheetForDate_(a.date,matched,Date.now()))throw Error("INVALID_SHEET");
    var p=PropertiesService.getScriptProperties();
    if(a.op==="sync"&&a.force&&a.date>="2026-12-29"){
      var marker=sheet.getRange("X1");
      if(!marker.isPartOfMerge()&&!marker.getFormula()&&(marker.getValue()===""||/^조회 \d{2}:\d{2}:\d{2}$/.test(marker.getDisplayValue()))){
        marker.setValue("조회 "+Utilities.formatDate(new Date(),"Asia/Seoul","HH:mm:ss"));
        SpreadsheetApp.flush();
      }
    }
    var range=sheet.getDataRange(),v=range.getDisplayValues(),rules=tqOverrides_(sheet);
    if(a.op!=="gate"&&v[1]){
      var width=v[1].reduce(function(w,x,i){return i&&x?Math.max(w,i+4):w;},v[1].length);
      if(width>v[1].length&&width<=sheet.getMaxColumns()){range=sheet.getRange(1,1,v.length,width);v=range.getDisplayValues();}
    }
    var applied=tqApply_(v,rules),rev=scheduleContentRevision_(applied.values);
    if(a.op==="gate"){
      var out=tqNoticeSource_(a.date,a.sheet,names,v,rules,applied,rev,a.withGrid===true);
      // Older function revisions understand only a single hold flag during rollout.
      if(out.ok&&a.scope!=="lessons"){out.state="기존 양식";out.blocked=out.heldNames.length>0;}
      return out;
    }
    if(a.op==="set"){
      if(a.gid!==sheet.getSheetId()||rev!==a.revision||tqDigest_(rules)!==a.etag)throw Error("ROW_CHANGED");
      var loc=/^([A-Z]{1,3})([1-9]\d{0,3})$/.exec(a.cell);
      if(!loc)throw Error("INVALID_ROW");
      var c=loc[1].split("").reduce(function(n,ch){return n*26+ch.charCodeAt(0)-64;},0)-1,r=+loc[2]-1;
      if(a.state===""){
        if(!rules[a.cell])throw Error("INVALID_ROW");
        delete rules[a.cell];
      }else{
        var top=tqHourRow_(v,Math.min(r,v.length));
        if(!v[r]||top<2||!(v[1][c]&&v[r][c])||parseScheduleStartHour_(v[r][0])!==null||
          tqPosition_(v,top,r,c)!==a.key||["확정","미확정","확인 필요"].indexOf(a.state)<0)throw Error("ROW_CHANGED");
        if((a.start||a.end)&&(a.state!=="확정"||!tqSimpleNote_(String(v[r][c+3]||"").trim())||
          !tqTime_(a.start,a.end,parseScheduleStartHour_(v[top][0]))))throw Error("INVALID_TIME");
        rules[a.cell]={r:r,c:c,h:top,key:a.key,pupil:tqDigest_(tqKey_(v[r][c])),state:a.state,start:a.start||"",end:a.end||""};
      }
      var str=JSON.stringify(rules);
      if(Utilities.newBlob(str).getBytes().length>8900)throw Error("ROW_LIMIT");
      p.setProperty(tqProp_(sheet),str);
      CacheService.getScriptCache().removeAll([scheduleRevisionCacheKey_(a.sheet),scheduleGridCacheKey_(a.sheet)]);
      rev=scheduleContentRevision_(tqApply_(v,rules).values);
    }
    var old=Object.create(null),work=book.getSheetByName("업무");
    if(work)work.getRange("F3:G"+work.getMaxRows()).getDisplayValues().forEach(function(row){
      var k=tqKey_(row[0]);if(k)old[k]={duplicate:!!old[k]};
    });
    var previousTitle=tqDayName_(new Date(Date.parse(a.date+"T00:00:00Z")-604800000).toISOString().slice(0,10));
    var last=book.getSheetByName(previousTitle);
    var result=tqAudit_(a.date,v,range.getFormulas(),range.getDataValidations(),rules,null,old,last&&last.getDataRange().getDisplayValues());
    result.ok=true;result.date=a.date;result.sheet=a.sheet;result.book=book.getId();result.gid=sheet.getSheetId();
    result.calendarSheets=tqCalendarSheets_(names);
    result.stale=tqApply_(v,rules).stale;result.revision=rev;result.etag=tqDigest_(rules);result.synced=0;
    return result;
  }catch(err){
    var message=String(err.message);
    return {ok:false,error:/^(INVALID_DATE|INVALID_SHEET|DIRECTORY_INVALID|DIRECTORY_INCOMPLETE|DAY_EXISTS|AMBIGUOUS_SHEET|TEMPLATE_INVALID|ROW_CHANGED|INVALID_ROW|INVALID_TIME|ROW_LIMIT)$/.test(message)?message:"REVIEW_FAILED"};
  }finally{if(locked)lock.releaseLock();}
}
