// Private helpers for the Firebase-authenticated, POST-only attendance roster.
function attendanceRosterResponse_(request) {
  if (!TimetableAlimtalk.validDate(request.date)) return {ok:false,error:"INVALID_DATE"};
  if (typeof request.idToken !== "string" || !request.idToken || request.idToken.length > 8192) return {ok:false,error:"UNAUTHORIZED"};
  var identity;
  try {
    identity = authenticateFirebaseTeacher_(request.idToken, true);
  } catch (error) {
    if (/^FIREBASE_(AUTH_FAILED|BLOCKED)/.test(String(error.message))) return {ok:false,error:"UNAUTHORIZED"};
    return {ok:false,error:"SOURCE_UNAVAILABLE"};
  }
  if (!identity.firebaseUid || !normalizeTeacherName_(identity.teacherName)) return {ok:false,error:"UNAUTHORIZED"};
  try {
    var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    var capturedAt = Date.now();
    var names = spreadsheet.getSheets().map(function(sheet) { return sheet.getName(); });
    var sheetName = attendanceSheetForDate_(request.date, names, capturedAt);
    var result = {ok:true,date:request.date,uid:identity.firebaseUid,teacher:identity.teacherName,
      sheetAvailable:!!sheetName,sourceVersion:"",capturedAt:capturedAt,lessons:[]};
    if (!sheetName) return result;
    var daySheet = spreadsheet.getSheetByName(sheetName);
    var values = typeof tqRead_ === "function" ? tqRead_(daySheet) : daySheet.getDataRange().getDisplayValues();
    result.sourceVersion = scheduleContentRevision_(values);
    result.lessons = attendanceLessons_(values, result);
    return result;
  } catch (error) {
    return {ok:false,error:error.message === "AMBIGUOUS_SHEET" ? "AMBIGUOUS_SHEET" : "SOURCE_UNAVAILABLE"};
  }
}

function attendanceSheetForDate_(date, names, now) {
  var target = new Date(date + "T00:00:00+09:00");
  var year = Number(date.slice(0,4)), month = Number(date.slice(5,7)), day = Number(date.slice(8));
  // Live schedule tabs omit the year. Use the same closest-year rule as snapshot export.
  var seoulYear = Number(Utilities.formatDate(new Date(now), "Asia/Seoul", "yyyy"));
  var nearest = [seoulYear-1,seoulYear,seoulYear+1].map(function(y) {
    return new Date(Date.UTC(y,month-1,day,-9));
  }).filter(function(candidate) {
    return Utilities.formatDate(candidate,"Asia/Seoul","MM-dd") === date.slice(5);
  }).sort(function(a,b) { return Math.abs(a-now) - Math.abs(b-now); })[0];
  if (!nearest || nearest.getTime() !== target.getTime() || year < 2000) return "";
  var matches = names.filter(function(name) {
    var parts = name.trim().match(/^(\d{1,2})\/(\d{1,2})(?=\s|\(|$)/);
    return parts && Number(parts[1]) === month && Number(parts[2]) === day && !/업무|데이터|엑세스|@/.test(name);
  });
  if (matches.length > 1) throw new Error("AMBIGUOUS_SHEET");
  if (!matches.length) return "";
  var weekday = matches[0].match(/\(\s*([일월화수목금토])(?:요일)?\s*\)/);
  if (weekday && weekday[1] !== "일월화수목금토"[new Date(date+"T00:00:00Z").getUTCDay()]) return "";
  return matches[0];
}

function attendanceStudent_(text, fields) {
  var clean = text.replace("확인필요","").trim();
  var parts = clean.split(/\s+/);
  var name = TimetableAlimtalk.studentNameKey(parts[0]);
  var statusPattern = /^(?:개별정규|정규|보강|결석보강|보충|일반보충|무료보충|당취보충|자습|오늘만|신규생|첫수업|결석|결석예고|당일취소|당취|휴강|출석|지각|시간\s*변경|병결|직보|특강)$/;
  if (!/^[가-힣A-Za-z]+$/.test(name) || statusPattern.test(name) || /^(?:휴식|공강|데스크|교무실|대기|자기주도학습)$/.test(name)) return null;
  var school = "", second = parts[1] || "";
  if (TimetableAlimtalk.isRetakerLabel(second)) school = "재수생";
  else if (/[초중고]\d*$/.test(second) || TimetableAlimtalk.isKisJejuGrade(second) ||
    TimetableAlimtalk.isHomeschoolLabel(second) || TimetableAlimtalk.isEducationOfficeYear(second)) school = second;
  // A dedicated school cell may contain an unfamiliar school or include its grade after a space.
  if (fields[0] === parts[0] && fields[1] && !statusPattern.test(fields[1]) &&
      /^[가-힣A-Za-z0-9·@ -]{1,40}$/.test(fields[1]) && (school || statusPattern.test(fields[2] || ""))) {
    school = TimetableAlimtalk.isRetakerLabel(fields[1]) ? "재수생" : fields[1];
  }
  var after = clean.slice(parts[0].length).trimStart();
  if (school) {
    var schoolText = fields[0] === parts[0] && fields[1] && after.indexOf(fields[1]) === 0 ? fields[1] : second;
    after = after.slice(schoolText.length).trimStart();
  }
  var status = (after.match(/^시간\s*변경(?=\s|$)/) || after.match(/^\S+/) || [""])[0];
  if (!statusPattern.test(status)) status = "";
  // A student's own name can be the only value in the name cell.
  if (!school && !status && !(fields[0] === parts[0] && clean === parts[0])) return null;
  return {student:name,schoolGrade:school,status:status,note:after.slice(status.length).trim()};
}

function attendanceLessonId_(fields) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(fields),Utilities.Charset.UTF_8)
    .map(function(byte) { return ("0"+((byte+256)%256).toString(16)).slice(-2); }).join("");
}

function attendanceLessons_(values, source) {
  var teacher = normalizeTeacherName_(source.teacher);
  var owners = new Map(), lanes = new Map(), blocks = [];
  function collect(hour, column, roomName, text, fields) {
    var position = hour+":"+column;
    var header = TimetableAlimtalk.parseLessonHeader(fields.join("\t").trimEnd()) || TimetableAlimtalk.parseLessonHeader(text);
    if (header) { owners.set(position, normalizeTeacherName_(header.teacher) === teacher ? header : null); return; }
    // An unfamiliar class header still ends the preceding teacher's section.
    if (fields[1] && /^[가-힣A-Za-z]+\s*T$/.test(fields[2] || "") && !/[초중고]\d*$/.test(fields[1])) {
      owners.delete(position); return;
    }
    var lesson = owners.get(position);
    if (!lesson) return;
    var student = attendanceStudent_(text, fields);
    if (!student) {
      if (/(?:^|\s)[가-힣A-Za-z]+\s*T(?=$|[\s,，:：])/.test(text)) owners.delete(position);
      return;
    }
    var type = /^(?:개별정규|개별|정규)$/.test(lesson.type) ? "개별정규" : lesson.type;
    var time = TimetableAlimtalk.readTimeNote(student.note,student.status,source.date,1);
    var category = /^(?:출석|지각|정규|개별정규)$/.test(student.status) ? "" : student.status;
    var lane = JSON.stringify([column,lesson.subject,type,student.student,student.schoolGrade,category]);
    var block = lanes.get(lane);
    var start = hour*60;
    if (!block || block.end < start) {
      var publicRoom = TimetableAlimtalk.parseRoomLabel(roomName) || /^(?:교무실|휴강|스터디카페|온라인|줌)$/.test(roomName);
      block = {student:student.student,schoolGrade:student.schoolGrade,subject:lesson.subject,type:type,column:column,
        room:publicRoom ? roomName : (column+1)+"번째 강의실",
        sourceStatus:student.status,start:start,end:start+60,timeRanges:[],held:false};
      lanes.set(lane,block); blocks.push(block);
    } else {
      block.end = Math.max(block.end,start+60);
      if (student.status === "지각") block.sourceStatus = "지각";
    }
    block.timeRanges.push.apply(block.timeRanges,time.ranges);
    block.held = block.held || time.held;
  }
  // Observe original row order before the display grid removes duplicates across teacher sections.
  parseScheduleGrid_(values,source.capturedAt,source.sourceVersion,collect);
  var keyCounts = new Map();
  blocks.forEach(function(block) {
    block.key = [source.uid,source.date,block.student,block.schoolGrade,block.subject,block.type,block.start];
    var key = JSON.stringify(block.key);
    keyCounts.set(key,(keyCounts.get(key)||0)+1);
  });
  function clock(minutes) { return String(Math.floor(minutes/60)).padStart(2,"0")+":"+String(minutes%60).padStart(2,"0"); }
  return blocks.map(function(block) {
    if (keyCounts.get(JSON.stringify(block.key)) > 1) block.key.push(block.column,block.room,block.sourceStatus);
    if (!block.held) TimetableAlimtalk.applyTimeNotes(block);
    return {id:attendanceLessonId_(block.key),student:block.student,schoolGrade:block.schoolGrade,subject:block.subject,
      type:block.type,room:block.room,start:clock(block.start),end:clock(block.end),sourceStatus:block.sourceStatus};
  }).sort(function(a,b) {return a.start.localeCompare(b.start) || a.student.localeCompare(b.student,"ko") || a.id.localeCompare(b.id);});
}
