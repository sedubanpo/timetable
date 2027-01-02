// [서버 코드] Code.gs - V57 (V40 Original Logic)
var AUTH_SPREADSHEET_ID = "1ByPeH0bZZrZDvW_yPkCpQCIuk724_Gt7uudUj_Ue8Ho";
var MASTER_LOGIN_ID = "010-4232-7428";
var AUTH_CACHE_KEY = "TEACHER_AUTH_V2";
var LOOKUP_LOGIN_ID = "2371";
var LOOKUP_LOGIN_PASSWORD = "2371";
var FIREBASE_PROJECT_ID = "fir-lms-prod";
var FIREBASE_API_KEY = "AIzaSyCFM21ZxgwIYwmjRPaAOp5bL9Kprqiyppg";
var SCHEDULE_START_HOUR = 8;
var SCHEDULE_END_HOUR = 23;
var DASHBOARD_ADMIN_SESSION_PREFIX = "TEACHER_DASHBOARD_ADMIN_SESSION_V1_";
var DASHBOARD_ADMIN_SESSION_TTL_SECONDS = 86400;
var DASHBOARD_ADMIN_SESSION_CACHE_TTL_SECONDS = 21600;
var SCHEDULE_SHEET_NAMES_CACHE_KEY = "SCHEDULE_SHEET_NAMES_V2";
var SCHEDULE_SHEET_NAMES_CACHE_TTL_SECONDS = 30;

function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};
  if (String(params.mode || "").toLowerCase() === "api") {
    return handleApiRequest_(params);
  }
  return HtmlService.createTemplateFromFile('Index')
      .evaluate()
      .setTitle('에스에듀 반포관 시간표 V60')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1')
      .setFaviconUrl("https://raw.githubusercontent.com/whdtjd5294/whdtjd5294.github.io/main/sedu_logo.png");
}

// POST-only operations. Never accept a client-supplied timetable grid.
function doPost(e) {
  try {
    var envelope = JSON.parse(e.postData.contents || "{}");
    if (envelope && envelope.action === "attendance_roster") return jsonOutput_(attendanceRosterResponse_(envelope));
    var secret = PropertiesService.getScriptProperties().getProperty("TIMETABLE_SNAPSHOT_SECRET") || "";
    if (envelope.action === "quality_v1") return jsonOutput_(tqRequest_(envelope,secret));
    if (secret.length < 32 || typeof envelope.body !== "string" || envelope.body.length > 2000) throw new Error("UNAUTHORIZED");
    var expected = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(envelope.body, secret, Utilities.Charset.UTF_8)).replace(/=+$/, "");
    if (typeof envelope.signature !== "string" || expected.length !== envelope.signature.length) throw new Error("UNAUTHORIZED");
    var different = 0;
    for (var c = 0; c < expected.length; c++) different |= expected.charCodeAt(c) ^ envelope.signature.charCodeAt(c);
    if (different) throw new Error("UNAUTHORIZED");
    var request = JSON.parse(envelope.body);
    if (request.action !== "snapshot_export" || Math.abs(Date.now() - Number(request.issuedAt)) > 120000 || !isFinite(Number(request.issuedAt))) throw new Error("UNAUTHORIZED");
    var snapshots = exportScheduleSnapshots_(String(request.sheet || ""));
    return jsonOutput_({ ok:true, snapshots:snapshots, sheets:getSheetNames().filter(isOperatingSheet_), catalogCapturedAt:Date.now() });
  } catch (error) {
    var allowed=["UNAUTHORIZED","INVALID_SHEET","AMBIGUOUS_SHEET","NO_SHEETS","INCOMPLETE_GRID"];
    return jsonOutput_({ ok:false, error:allowed.indexOf(error.message)>=0?error.message:"SNAPSHOT_EXPORT_FAILED" });
  }
}

// Fixed public test vector only: no configured secret, sheet access, or personal data.
function snapshotEncodingDiagnostics_() {
  var input="snapshot-protocol:9/30(수):한글:😀", key="timetable-protocol-test-only";
  var expected="P5u_YlWJLA1uGadgXWEmodqUoN_RFEDIJx5Ean0wiMM";
  var implicit=Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(input,key)).replace(/=+$/, "");
  var explicit=Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(input,key,Utilities.Charset.UTF_8)).replace(/=+$/, "");
  return {protocol:"hmac-sha256-utf8-v1",implicitMatchesUtf8:implicit===expected,explicitMatchesUtf8:explicit===expected};
}

function issueSnapshotLookupToken_() {
  var secret = PropertiesService.getScriptProperties().getProperty("TIMETABLE_SNAPSHOT_SECRET") || "";
  if (secret.length < 32) return ""; // Existing lookup login remains usable before provisioning.
  var body = Utilities.base64EncodeWebSafe(JSON.stringify({aud:"timetable-snapshot-lookup",exp:Date.now()+21600000})).replace(/=+$/, "");
  return body + "." + Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(body,secret,Utilities.Charset.UTF_8)).replace(/=+$/, "");
}

function exportScheduleSnapshots_(requestedSheet) {
  var now = new Date(), names = getSheetNames(true).filter(isOperatingSheet_), targets = [], ambiguous = false;
  if (requestedSheet) {
    if (names.indexOf(requestedSheet) < 0) throw new Error("INVALID_SHEET");
    var parts = requestedSheet.match(/^(\d{1,2})\/(\d{1,2})/), year = Number(Utilities.formatDate(now,"Asia/Seoul","yyyy"));
    var candidates = [year-1,year,year+1].map(function(y){return new Date(Date.UTC(y,Number(parts[1])-1,Number(parts[2]),-9));});
    candidates.sort(function(a,b){return Math.abs(a-now)-Math.abs(b-now);});
    targets.push({sheet:requestedSheet,date:Utilities.formatDate(candidates[0],"Asia/Seoul","yyyy-MM-dd")});
  } else {
    for (var d=0;d<2;d++) {
      var date = new Date(now.getTime()+d*86400000), prefix=Utilities.formatDate(date,"Asia/Seoul","M/d");
      var matches = names.filter(function(name) {
        // Match the same M/d and MM/dd forms as the snapshot reader.
        var match = name.match(/^(\d{1,2})\/(\d{1,2})/);
        return match && Number(match[1]) + "/" + Number(match[2]) === prefix;
      });
      // Keep both tabs in the catalog for review, but read neither.
      if (matches.length > 1) {
        ambiguous = true;
        console.warn("snapshotDateSkipped AMBIGUOUS_SHEET " + prefix);
        continue;
      }
      if (matches.length===1) targets.push({sheet:matches[0],date:Utilities.formatDate(date,"Asia/Seoul","yyyy-MM-dd")});
    }
  }
  if (!targets.length) throw new Error(ambiguous ? "AMBIGUOUS_SHEET" : "NO_SHEETS");
  return targets.map(function(target) {
    var base=getFixedGridData(target.sheet,true);
    if (!base || base.error || !base.headers || !base.headers.length || !base.version || !base.grid) throw new Error("INCOMPLETE_GRID");
    return buildScheduleSnapshot_(base,target.sheet,target.date,base.capturedAt);
  });
}

function publicRoomLabels_(headers) {
  var guideRooms = [];
  var rooms = headers.map(function(value, index) {
    var match = String(value || '').trim().match(/^(?:(본관|[1-9]관)\s*(?:-\s*)?)?(\d+)\s*강의실$/);
    guideRooms.push(!!match);
    return match ? (match[1] ? match[1] + ' ' : '') + match[2] + '강의실' : (index + 1) + '강의실';
  });
  return {rooms: rooms, guideRooms: guideRooms};
}

function buildScheduleSnapshot_(base,sheet,date,capturedAt) {
    var owners={}, grid={}, rows=[];
    var rooms=publicRoomLabels_(base.headers).rooms;
    for (var h=8;h<=23;h++) {
      owners[h]=[];
      grid[h]=base.headers.map(function(_,i){return (base.grid[h] || [])[i] || [];});
      rows.push({hour:h,cells:grid[h].map(function(items){
        var headers=items.filter(isTeacherHeader_);
        owners[h].push(headers.map(function(item){return normalizeTeacherName_(extractTeacherName_(item));}).filter(function(value,i,list){return list.indexOf(value)===i;}));
        return {occupied:items.length>0,lessons:headers.map(function(item){return {teacher:extractTeacherName_(item),subject:getSubjectName_(item),own:false};})};
      })});
    }
    return {schema:1,sheet:sheet,date:date,capturedAt:capturedAt,data:{headers:base.headers,grid:grid,version:String(base.version)},owners:owners,rooms:{rooms:rooms,rows:rows}};
}

// Only attach to an authenticated, unfiltered administrator response. No extra sheet read.
function attachSnapshotReceipt_(base,sheet) {
  if (!isOperatingSheet_(sheet) || !base || base.error || !base.version || !isFinite(base.capturedAt)) return base;
  try {
    var secret=PropertiesService.getScriptProperties().getProperty("TIMETABLE_SNAPSHOT_SECRET") || "";
    if (secret.length<32) return base;
    var now=Date.now(), parts=sheet.match(/^(\d{1,2})\/(\d{1,2})/);
    if (!parts) return base;
    var year=Number(Utilities.formatDate(new Date(now),"Asia/Seoul","yyyy"));
    var candidates=[year-1,year,year+1].map(function(y){return new Date(Date.UTC(y,Number(parts[1])-1,Number(parts[2]),-9));});
    candidates.sort(function(a,b){return Math.abs(a-now)-Math.abs(b-now);});
    var body=JSON.stringify({aud:"timetable-snapshot-capture",snapshot:buildScheduleSnapshot_(base,sheet,Utilities.formatDate(candidates[0],"Asia/Seoul","yyyy-MM-dd"),base.capturedAt)});
    if (body.length>850000) return base;
    return Object.assign({},base,{snapshotReceipt:{body:body,signature:Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(body,secret,Utilities.Charset.UTF_8)).replace(/=+$/, ""),capturedAt:base.capturedAt}});
  } catch (error) { return base; } // Saving capability must not break a successful timetable read.
}

function handleApiRequest_(params) {
  params = params || {};
  params._serverStartedAt = Date.now();
  params._stageMs = {};
  var requestId = String(params.requestId || "");
  params._requestId = /^[A-Za-z0-9_-]{1,80}$/.test(requestId) ? requestId : Utilities.getUuid();
  var action = String(params.action || "grid").toLowerCase();
  var knownActions = ["ping", "sheets", "auth", "teacher_roster", "teacher_sheets", "teacher_view_log", "teacher_view_logs", "teacher_view_month", "teacher_view_overrides", "teacher_view_override_set", "student_card_statuses", "student_card_mark", "version", "grid"];
  try {
    return dispatchApiRequest_(params);
  } finally {
    // Never log credentials, request parameters, response data, or raw errors.
    try {
      console.log(JSON.stringify({ event: "timetable_api", requestId: params._requestId,
        action: knownActions.indexOf(action) >= 0 ? action : "unknown",
        serverMs: Math.max(0, Date.now() - params._serverStartedAt), stages: params._stageMs }));
    } catch (loggingError) { /* Diagnostics must not turn a successful API call into a failure. */ }
  }
}

function measureScheduleStage_(params, stage, operation) {
  var started = Date.now();
  try { return operation(); }
  finally {
    if (["authorization", "grid", "audit"].indexOf(stage) >= 0) {
      params._stageMs = params._stageMs || {};
      params._stageMs[stage] = Math.max(0, Date.now() - started);
    }
  }
}

function dispatchApiRequest_(params) {
  try {
    if (!isApiAuthorized_(params)) {
      return jsonOutput_({ ok: false, error: "UNAUTHORIZED" }, params);
    }

    var action = String(params.action || "grid").toLowerCase();
    if (action === "ping") {
      return jsonOutput_({
        ok: true,
        snapshotEncoding:params.snapshotProtocol==="1"?snapshotEncodingDiagnostics_():undefined,
        now: new Date().toISOString(),
        tz: Session.getScriptTimeZone() || "Asia/Seoul"
      }, params);
    }

    if (action === "sheets") {
      return jsonOutput_({ ok: true, sheets: getSheetNames() }, params);
    }

    if (action === "auth") {
      var loginId = String(params.id || "").trim();
      var password = String(params.pw || "");
      var idToken = String(params.idToken || "").trim();
      if (idToken) {
        try {
          return jsonOutput_(attachDashboardAdminSession_(authenticateFirebaseTeacher_(idToken, String(params.deferRoster || "") === "1")), params);
        } catch (firebaseErr) {
          var firebaseMessage = firebaseErr && firebaseErr.message ? firebaseErr.message : String(firebaseErr || "");
          if (!loginId || !password || /^FIREBASE_BLOCKED:/.test(firebaseMessage)) {
            return jsonOutput_({ ok: false, error: firebaseMessage || "FIREBASE_AUTH_FAILED" }, params);
          }
        }
      }
      if (!loginId || !password) return jsonOutput_({ ok: false, error: "AUTH_REQUIRED" }, params);
      return jsonOutput_(attachDashboardAdminSession_(authenticateTeacher(loginId, password)), params);
    }

    if (action === "teacher_roster") {
      return jsonOutput_(getAuthenticatedTeacherRoster(String(params.idToken || "")), params);
    }

    if (action === "teacher_sheets") {
      var selectedTeacher = String(params.teacher || "").trim();
      if (params.idToken) {
        var sheetIdentity = authenticateFirebaseTeacher_(String(params.idToken), true);
        if (!sheetIdentity.isMaster) selectedTeacher = sheetIdentity.teacherName;
      }
      var teacherRefresh = String(params.refresh || "") === "1";
      if (!selectedTeacher) return jsonOutput_({ ok: false, error: "TEACHER_REQUIRED" }, params);
      return jsonOutput_({ ok: true, sheets: getTeacherSheetNames(selectedTeacher, teacherRefresh) }, params);
    }

    if (action === "teacher_view_log") {
      var logTeacher = String(params.teacher || "").trim();
      var logSheet = String(params.sheet || "").trim();
      var logLoginId = String(params.loginId || "").trim();
      if (!logTeacher || !logSheet) return jsonOutput_({ ok: false, error: "LOG_REQUIRED" }, params);
      if (!logTeacherView_(logTeacher, logSheet, logLoginId)) {
        return jsonOutput_({ ok: false, error: "LOG_SAVE_FAILED" }, params);
      }
      return jsonOutput_({ ok: true }, params);
    }

    if (action === "teacher_view_month") {
      return jsonOutput_({ok:true, data:getTeacherDashboardMonth(params.month, params.adminToken)}, params);
    }
    if (action === "teacher_view_logs") {
      var filterTeacher = String(params.teacher || "").trim();
      var limit = parseInt(String(params.limit || "120"), 10);
      return jsonOutput_({ ok: true, logs: getTeacherViewLogs_(filterTeacher, limit) }, params);
    }

    if (action === "teacher_view_overrides") {
      var overrideSessionLoginId = getDashboardAdminSessionLogin_(params.adminToken);
      if (!overrideSessionLoginId) return jsonOutput_({ ok: false, error: "DASHBOARD_ADMIN_SESSION_REQUIRED" }, params);
      return jsonOutput_({ ok: true, overrides: getTeacherViewOverrides_() }, params);
    }

    if (action === "teacher_view_override_set") {
      var overrideEditorLoginId = getDashboardAdminSessionLogin_(params.adminToken);
      if (!overrideEditorLoginId) return jsonOutput_({ ok: false, error: "DASHBOARD_ADMIN_SESSION_REQUIRED" }, params);
      var overrideTeacher = String(params.teacher || "").trim();
      var overrideSheet = String(params.sheet || "").trim();
      var overrideState = String(params.state || "").trim().toLowerCase();
      var overrideCount = parseInt(String(params.count || "0"), 10);
      if (!overrideTeacher || !overrideSheet) return jsonOutput_({ ok: false, error: "OVERRIDE_REQUIRED" }, params);
      var override = setTeacherViewOverride_(overrideSheet, overrideTeacher, overrideState, overrideCount, overrideEditorLoginId);
      if (!override) return jsonOutput_({ ok: false, error: "OVERRIDE_SAVE_FAILED" }, params);
      return jsonOutput_({ ok: true, override: override }, params);
    }

    if (action === "student_card_statuses") {
      var statusSheet = String(params.sheet || "").trim();
      if (!statusSheet) return jsonOutput_({ ok: false, error: "SHEET_REQUIRED" }, params);
      return jsonOutput_({ ok: true, statuses: getStudentCardStatuses_(statusSheet) }, params);
    }

    if (action === "student_card_mark") {
      var markSheet = String(params.sheet || "").trim();
      var markStudent = String(params.student || "").trim();
      var markLoginId = String(params.loginId || "").trim();
      var markSent = String(params.sent || "0") === "1";
      if (!markSheet || !markStudent) return jsonOutput_({ ok: false, error: "MARK_REQUIRED" }, params);
      return jsonOutput_({ ok: true, status: setStudentCardSentStatus_(markSheet, markStudent, markSent, markLoginId) }, params);
    }

    if (action === "version") {
      var targetSheet = String(params.sheet || "").trim();
      if (!targetSheet) return jsonOutput_({ ok: false, error: "SHEET_REQUIRED" }, params);
      return jsonOutput_({ ok: true, version: checkDataVersion(targetSheet, params.knownVersion) }, params);
    }

    if (action === "room_occupancy") {
      return jsonOutput_({ ok: true, data: getAuthenticatedRoomOccupancy(
        String(params.sheet || ""), String(params.refresh || "") === "1", String(params.idToken || ""), String(params.lookupRoomToken || "")
      ) }, params);
    }

    if (action === "grid") {
      var sheetName = String(params.sheet || "").trim();
      if (!sheetName) return jsonOutput_({ ok: false, error: "SHEET_REQUIRED" }, params);
      var teacherName = String(params.teacher || "").trim();
      if (params.idToken) {
        var gridIdentity = measureScheduleStage_(params, "authorization", function() {
          return authenticateFirebaseTeacher_(String(params.idToken), true);
        });
        if (!gridIdentity.isMaster) teacherName = gridIdentity.teacherName;
      }
      var auditTeacherName = String(params.auditTeacher || "").trim();
      var auditLoginId = String(params.auditLoginId || "").trim();
      var forceRefresh = String(params.refresh || "") === "1";
      var lite = String(params.lite || "1") !== "0";
      var payload = measureScheduleStage_(params, "grid", function() { return teacherName
        ? getTeacherGridData(sheetName, teacherName, forceRefresh)
        : getFixedGridData(sheetName, forceRefresh); });
      if (!payload || payload.error) return jsonOutput_({ ok: false, error: payload && payload.error ? payload.error : "GRID_ERROR" }, params);
      var viewLogged = measureScheduleStage_(params, "audit", function() {
        var canonicalAuditTeacher = resolveTeacherViewAuditName_(auditTeacherName, auditLoginId);
        return canonicalAuditTeacher ? logTeacherView_(canonicalAuditTeacher, sheetName, auditLoginId) : false;
      });
      if (gridIdentity && gridIdentity.isMaster && !teacherName && !lite) payload=attachSnapshotReceipt_(payload,sheetName);
      if (lite) payload = toLitePayload_(payload);
      return jsonOutput_({ ok: true, data: payload, viewLogged: viewLogged }, params);
    }

    return jsonOutput_({ ok: false, error: "UNKNOWN_ACTION" }, params);
  } catch (err) {
    return jsonOutput_({ ok: false, error: "API_ERR: " + err.message }, params);
  }
}

function toLitePayload_(payload) {
  var headers = (payload && payload.headers) || [];
  var grid = (payload && payload.grid) || {};
  var rows = [];
  for (var h = SCHEDULE_START_HOUR; h <= SCHEDULE_END_HOUR; h++) {
    var line = grid[h] || [];
    for (var i = 0; i < headers.length; i++) {
      var items = line[i] || [];
      if (!items.length) continue;
      rows.push({
        hour: h,
        room: headers[i],
        items: items
      });
    }
  }
  return {
    headers: headers,
    rows: rows,
    version: payload.version || ""
  };
}

function isApiAuthorized_(params) {
  var requiredToken = "";
  try {
    requiredToken = String(PropertiesService.getScriptProperties().getProperty("SCHEDULE_API_TOKEN") || "").trim();
  } catch (e) {
    requiredToken = "";
  }
  if (!requiredToken) return true;
  return String(params.token || "").trim() === requiredToken;
}

function jsonOutput_(obj, params) {
  if (params && params._requestId) {
    obj.requestId = params._requestId;
    obj.serverMs = Math.max(0, Date.now() - params._serverStartedAt);
    obj.stageMs = params._stageMs || {};
  }
  var callback = String((params && params.callback) || "").trim();
  if (callback) {
    var safeCallback = callback.replace(/[^\w.$]/g, "");
    var body = safeCallback + "(" + JSON.stringify(obj) + ");";
    return ContentService
      .createTextOutput(body)
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function attachDashboardAdminSession_(authResult) {
  if (!authResult || !authResult.ok || !authResult.isMaster) return authResult;
  authResult.dashboardAdminToken = issueDashboardAdminSession_(authResult.loginId);
  return authResult;
}

function issueDashboardAdminSession_(loginId) {
  try {
    var normalizedLoginId = normalizeLoginId_(loginId);
    if (!normalizedLoginId) return "";
    var token = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
    var expiresAt = Date.now() + (DASHBOARD_ADMIN_SESSION_TTL_SECONDS * 1000);
    var key = DASHBOARD_ADMIN_SESSION_PREFIX + token;
    PropertiesService.getScriptProperties().setProperty(key, JSON.stringify({
      loginId: normalizedLoginId,
      expiresAt: expiresAt
    }));
    CacheService.getScriptCache().put(
      key,
      normalizedLoginId,
      DASHBOARD_ADMIN_SESSION_CACHE_TTL_SECONDS
    );
    cleanupExpiredDashboardAdminSessions_(expiresAt - (DASHBOARD_ADMIN_SESSION_TTL_SECONDS * 1000));
    return token;
  } catch (e) {
    return "";
  }
}

function getDashboardAdminSessionLogin_(token) {
  try {
    var value = String(token || "").trim();
    if (!/^[a-f0-9]{64}$/i.test(value)) return "";
    var key = DASHBOARD_ADMIN_SESSION_PREFIX + value;
    var cachedLoginId = String(CacheService.getScriptCache().get(key) || "").trim();
    if (cachedLoginId) return cachedLoginId;

    var properties = PropertiesService.getScriptProperties();
    var raw = String(properties.getProperty(key) || "").trim();
    if (!raw) return "";
    var session = JSON.parse(raw);
    var loginId = normalizeLoginId_(session && session.loginId);
    var expiresAt = Number(session && session.expiresAt);
    if (!loginId || !isFinite(expiresAt) || expiresAt <= Date.now()) {
      properties.deleteProperty(key);
      return "";
    }
    var remainingSeconds = Math.max(1, Math.min(
      DASHBOARD_ADMIN_SESSION_CACHE_TTL_SECONDS,
      Math.floor((expiresAt - Date.now()) / 1000)
    ));
    CacheService.getScriptCache().put(key, loginId, remainingSeconds);
    return loginId;
  } catch (e) {
    return "";
  }
}

function cleanupExpiredDashboardAdminSessions_(nowMs) {
  try {
    var now = Number(nowMs) || Date.now();
    var properties = PropertiesService.getScriptProperties();
    var all = properties.getProperties();
    Object.keys(all).forEach(function(key) {
      if (key.indexOf(DASHBOARD_ADMIN_SESSION_PREFIX) !== 0) return;
      try {
        var session = JSON.parse(String(all[key] || ""));
        if (!session || Number(session.expiresAt) <= now) properties.deleteProperty(key);
      } catch (e) {
        properties.deleteProperty(key);
      }
    });
  } catch (e) {}
}

function normalizeLoginId_(value) {
  var s = String(value || "").trim();
  var digits = s.replace(/\D/g, "");
  if (digits.length === 11) return digits;
  if (digits.length === 10 && digits.indexOf("10") === 0) return "0" + digits;
  if (digits.length === 8) return digits;
  return s;
}

function buildLoginKeys_(value) {
  var normalized = normalizeLoginId_(value);
  var keys = [normalized];
  var digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 11) keys.push(digits.slice(-8));
  if (digits.length === 10 && digits.indexOf("10") === 0) {
    keys.push("0" + digits);
    keys.push(digits.slice(-8));
  }
  if (digits.length === 8) keys.push("010" + digits);
  return keys.filter(function(v, idx, arr){ return v && arr.indexOf(v) === idx; });
}

// Preserve column boundaries for subjects outside the legacy vocabulary.
function sheetLessonFields_(text) {
  var fields = String(text || "").split("\t");
  if (fields.length < 3 || !fields[0].trim() ||
      !/^(개별정규|개별|정규|[1-9][0-9]*:1|특강|보강|보충|직보|상담|컨설팅|(?:줌|zoom|비대면|온라인)(?:\s*(?:개별(?:정규)?|[1-9][0-9]*:1|특강))?)$/i.test(fields[1]) ||
      !/^[가-힣A-Za-z]+\s*T$/.test(fields[2])) return null;
  return fields;
}

function isTeacherHeader_(value) {
        var text = String(value || "").trim();
        if (sheetLessonFields_(text)) return true;
        // A note mentioning a teacher is not a lesson header.
        if (!/(?:^|\s)[가-힣A-Za-z]+\s*T$/.test(text)) return false;
        var prefix = text.replace(/(?:^|\s)[가-힣A-Za-z]+\s*T$/, "").trim();
        return !prefix || prefix.split(/\s+/).every(function(token) {
          return /^(개별정규|개별|정규|[1-9][0-9]*:1|특강|보강|보충|상담|(?:줌|zoom|비대면|온라인)(?:개별(?:정규)?|[1-9][0-9]*:1|특강)?)$/i.test(token) ||
            getSubjectName_(token) === token;
        });
      }
      function getSubjectName_(text) {
        var fields = sheetLessonFields_(text);
        if (fields) return fields[0];
        var tokens = String(text || "").trim().split(/\s+/);
        var subjects = /^(수학|수II|수I|수1|수2|미적|기하|확통|과학|물리|물리학|화학|생명과학|생명|지구과학|물|화|생|지|국어|언매|화작|영어|사회|한국사|역사|사탐|생활과윤리|윤리와사상|생윤|윤사|지리|한국지리|세계지리|한지|세지|사회문화|사문|정치와법|정법|경제|동아시아사|동사|세계사|컨설팅|클리닉|면접)(?:[12ⅠⅡ])?$/;
        for (var i = 0; i < tokens.length; i++) if (subjects.test(tokens[i])) return tokens[i];
        return "";
      }

function extractTeacherName_(teacherItem) {
  var fields = sheetLessonFields_(teacherItem);
  if (fields) return fields[2].replace(/\s*T$/, "");
  var text = String(teacherItem || "");
  var withSuffix = text.match(/([가-힣A-Za-z]+)\s*T\b/);
  if (withSuffix && withSuffix[1]) return withSuffix[1].trim();
  var compact = text.match(/([가-힣A-Za-z]+)T/);
  if (compact && compact[1]) return compact[1].trim();
  var token = text.split(/\s+/).pop() || "";
  return token.replace(/T/g, "").trim();
}

function normalizeTeacherName_(value) {
  return String(value || "")
    .replace(/\u00A0/g, " ")
    .trim()
    .replace(/\s+/g, "")
    .replace(/선생님$/i, "")
    .replace(/T$/i, "")
    .replace(/[·ㆍ•]/g, "")
    .toLowerCase();
}

function sanitizePassword_(value) {
  return String(value || "").replace(/\u00A0/g, " ").trim();
}

function matchesDefaultPassword_(inputPw, loginIdRaw) {
  var input = sanitizePassword_(inputPw);
  var login = String(loginIdRaw || "").trim();
  if (!input || !login) return false;
  if (input === login) return true;

  var inputDigits = input.replace(/\D/g, "");
  var loginDigits = login.replace(/\D/g, "");
  if (!inputDigits || !loginDigits) return false;
  if (inputDigits === loginDigits) return true;
  if (loginDigits.length === 11 && inputDigits === loginDigits.slice(-8)) return true;
  if (loginDigits.length === 10 && loginDigits.indexOf("10") === 0) {
    var fixed = "0" + loginDigits;
    if (inputDigits === fixed || inputDigits === fixed.slice(-8)) return true;
  }
  return false;
}

function looksLikePhoneCredential_(value) {
  var digits = String(value || "").replace(/\D/g, "");
  return digits.length === 8 || digits.length === 10 || digits.length === 11;
}

function matchesPhoneStylePassword_(inputPw, storedPw) {
  var input = sanitizePassword_(inputPw);
  var stored = sanitizePassword_(storedPw);
  if (!input || !stored) return false;
  if (input === stored) return true;
  if (!looksLikePhoneCredential_(stored)) return false;
  return matchesDefaultPassword_(input, stored);
}

function verifyTeacherPassword_(inputPw, storedPw, loginId) {
  var input = sanitizePassword_(inputPw);
  var stored = sanitizePassword_(storedPw);
  var login = String(loginId || "").trim();
  if (!input) return false;
  if (stored && input === stored) return true;
  if (stored && matchesPhoneStylePassword_(input, stored)) return true;
  if (login && matchesDefaultPassword_(input, login)) return true;
  return false;
}

function verifyPasswordForAccount_(account, inputPw) {
  if (!account) return false;
  if (account.password) return sanitizePassword_(inputPw) === account.password;
  return matchesDefaultPassword_(inputPw, account.loginId);
}

function getTeacherAuthData_(forceRefresh) {
  var cache = CacheService.getScriptCache();
  if (!forceRefresh) {
    var cached = cache.get(AUTH_CACHE_KEY);
    if (cached) return JSON.parse(cached);
  }

  var authSS = SpreadsheetApp.openById(AUTH_SPREADSHEET_ID);
  var sheet = authSS.getSheetByName("Teachers");
  if (!sheet) sheet = authSS.getSheets()[0];
  var values = sheet.getDataRange().getDisplayValues();
  var byId = {};
  var teacherNames = [];

  for (var r = 1; r < values.length; r++) {
    var row = values[r] || [];
    var loginIdRaw = row[0] || "";
    var teacherName = (row[1] || "").trim();
    var pw = sanitizePassword_(row[6]);
    if (!loginIdRaw) continue;

    var account = {
      loginId: String(loginIdRaw).trim(),
      teacherName: teacherName,
      password: pw,
      isMaster: normalizeLoginId_(loginIdRaw) === normalizeLoginId_(MASTER_LOGIN_ID)
    };
    buildLoginKeys_(loginIdRaw).forEach(function(key) {
      byId[key] = account;
    });

    if (teacherName && teacherNames.indexOf(teacherName) === -1) teacherNames.push(teacherName);
  }

  teacherNames.sort();
  var result = { byId: byId, teacherNames: teacherNames };
  cache.put(AUTH_CACHE_KEY, JSON.stringify(result), 300);
  return result;
}

function parseFirestoreValue_(value) {
  if (!value || typeof value !== "object") return undefined;
  if (Object.prototype.hasOwnProperty.call(value, "stringValue")) return String(value.stringValue || "");
  if (Object.prototype.hasOwnProperty.call(value, "booleanValue")) return value.booleanValue === true;
  if (Object.prototype.hasOwnProperty.call(value, "integerValue")) return Number(value.integerValue || 0);
  if (Object.prototype.hasOwnProperty.call(value, "doubleValue")) return Number(value.doubleValue || 0);
  if (Object.prototype.hasOwnProperty.call(value, "timestampValue")) return String(value.timestampValue || "");
  if (Object.prototype.hasOwnProperty.call(value, "nullValue")) return null;
  if (value.arrayValue) {
    var items = (value.arrayValue && value.arrayValue.values) || [];
    return items.map(function(item) { return parseFirestoreValue_(item); });
  }
  if (value.mapValue) return parseFirestoreFields_((value.mapValue && value.mapValue.fields) || {});
  return undefined;
}

function parseFirestoreFields_(fields) {
  var result = {};
  fields = fields || {};
  Object.keys(fields).forEach(function(key) {
    result[key] = parseFirestoreValue_(fields[key]);
  });
  return result;
}

function fetchFirebaseDocument_(idToken, collection, docId) {
  if (!docId) return {};
  var url = "https://firestore.googleapis.com/v1/projects/" + encodeURIComponent(FIREBASE_PROJECT_ID) +
    "/databases/(default)/documents/" + encodeURIComponent(collection) + "/" + encodeURIComponent(docId);
  var response = UrlFetchApp.fetch(url, {
    method: "get",
    headers: { Authorization: "Bearer " + idToken },
    muteHttpExceptions: true
  });
  var code = response.getResponseCode();
  if (code === 404) return {};
  if (code < 200 || code >= 300) {
    throw new Error("FIREBASE_PROFILE_FETCH_FAILED");
  }
  var payload = JSON.parse(response.getContentText() || "{}");
  return parseFirestoreFields_(payload.fields || {});
}

function fetchFirebaseIdentityDocuments_(idToken, uid) {
  var collections = ["users", "userProfiles", "userAppAccess"];
  var requests = collections.map(function(collection) {
    return { url: "https://firestore.googleapis.com/v1/projects/" + encodeURIComponent(FIREBASE_PROJECT_ID) +
      "/databases/(default)/documents/" + collection + "/" + encodeURIComponent(uid),
      method: "get", headers: { Authorization: "Bearer " + idToken }, muteHttpExceptions: true };
  });
  var responses = UrlFetchApp.fetchAll(requests);
  if (!responses || responses.length !== requests.length) throw new Error("FIREBASE_PROFILE_FETCH_FAILED");
  return responses.map(function(response) {
    var code = response.getResponseCode();
    if (code === 404) return {};
    if (code < 200 || code >= 300) throw new Error("FIREBASE_PROFILE_FETCH_FAILED");
    return parseFirestoreFields_(JSON.parse(response.getContentText() || "{}").fields || {});
  });
}

function asString_(value) {
  return String(value == null ? "" : value).trim();
}

function asRecord_(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function readFirebaseTeacherNames_(idToken) {
  // Account management owns employment status, not the historical sheet roster.
  var response = UrlFetchApp.fetch("https://firestore.googleapis.com/v1/projects/" + FIREBASE_PROJECT_ID + "/databases/(default)/documents:runQuery", {
    method: "post", contentType: "application/json",
    headers: { Authorization: "Bearer " + idToken }, muteHttpExceptions: true,
    payload: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: "users" }],
      select: { fields: [{ fieldPath: "name" }, { fieldPath: "role" }, { fieldPath: "status" }] }
    } })
  });
  if (response.getResponseCode() !== 200) throw new Error("TEACHER_ROSTER_UNAVAILABLE");
  var names = [];
  JSON.parse(response.getContentText()).forEach(function(result) {
    var fields = result.document && result.document.fields || {};
    var name = fields.name && fields.name.stringValue || "";
    var role = String(fields.role && fields.role.stringValue || "INSTRUCTOR").toUpperCase();
    var status = String(fields.status && fields.status.stringValue || "ACTIVE").toUpperCase();
    if (name && status === "ACTIVE" && (role === "INSTRUCTOR" || role === "TEACHER" || role === "ADMIN") && names.indexOf(name) < 0) names.push(name);
  });
  return names.sort();
}

function getLegacyTeacherNamesForAuth_(loginId) {
  var cache = CacheService.getScriptCache();
  var cacheKey = "LEGACY_TEACHER_NAMES_FOR_AUTH_V3_ALL";
  var cached = cache.get(cacheKey);
  if (cached) return JSON.parse(cached);
  var ss = SpreadsheetApp.openById(AUTH_SPREADSHEET_ID);
  var sheet = ss.getSheetByName("Teachers");
  if (!sheet) sheet = ss.getSheets()[0];
  var data = sheet.getDataRange().getValues();
  var teacherNames = [];
  for (var i = 1; i < data.length; i++) {
    var name = String(data[i][1] || "").trim();
    if (name && teacherNames.indexOf(name) === -1) teacherNames.push(name);
  }
  teacherNames.sort();
  cache.put(cacheKey, JSON.stringify(teacherNames), 300);
  return teacherNames;
}

// Fixed labels and numeric durations only: never include identity or request data.
function measureAuthStage_(stage, operation) {
  var startedAt = Date.now();
  var succeeded = false;
  try {
    var result = operation();
    succeeded = true;
    return result;
  } finally {
    try {
      var elapsed = Date.now() - startedAt;
      if ((stage === "auth_lookup" || stage === "auth_documents") &&
          isFinite(elapsed) && elapsed >= 0 && typeof console !== "undefined" &&
          typeof console.log === "function") {
        console.log(JSON.stringify({ stage: stage, durationMs: elapsed, succeeded: succeeded }));
      }
    } catch (diagnosticError) { /* Diagnostics must not affect authorization. */ }
  }
}

function authenticateFirebaseTeacher_(idToken, skipRoster) {
  var user = measureAuthStage_("auth_lookup", function() {
    var lookupUrl = "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(FIREBASE_API_KEY);
    var response = UrlFetchApp.fetch(lookupUrl, {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify({ idToken: idToken }),
      muteHttpExceptions: true
    });
    var code = response.getResponseCode();
    var body = response.getContentText() || "{}";
    if (code < 200 || code >= 300) {
      throw new Error("FIREBASE_AUTH_FAILED");
    }
    var lookup = JSON.parse(body);
    var user = lookup && lookup.users && lookup.users[0];
    if (!user || !user.localId) throw new Error("FIREBASE_AUTH_FAILED");
    if (user.disabled === true) throw new Error("FIREBASE_BLOCKED: 비활성화된 Firebase 계정입니다.");
    return user;
  });

  var uid = String(user.localId || "").trim();
  var email = String(user.email || "").trim();
  var identityDocuments = measureAuthStage_("auth_documents", function() {
    return fetchFirebaseIdentityDocuments_(idToken, uid);
  });
  var userDoc = identityDocuments[0];
  var profileDoc = identityDocuments[1];
  var accessDoc = identityDocuments[2];
  var apps = asRecord_(accessDoc.apps);
  var permissions = asRecord_(accessDoc.permissions);
  var rawRole = asString_(userDoc.role || "INSTRUCTOR").toUpperCase();
  var status = asString_(userDoc.status || "ACTIVE").toUpperCase();

  if (!Object.keys(userDoc).length || status !== "ACTIVE" || ["ADMIN", "STAFF", "DESK", "INSTRUCTOR", "TEACHER"].indexOf(rawRole) < 0) {
    throw new Error("FIREBASE_BLOCKED: 비활성화된 계정입니다.");
  }
  if (Object.prototype.hasOwnProperty.call(apps, "liveTimetable") && apps.liveTimetable === false) {
    throw new Error("FIREBASE_BLOCKED: 라이브 시간표 접근 권한이 없습니다.");
  }

  var loginId = asString_(userDoc.loginId || profileDoc.instructorId || "");
  if (!loginId && email.indexOf("@sedu-auth.local") > -1) loginId = email.split("@")[0];
  var teacherName = asString_(userDoc.name || profileDoc.displayName || accessDoc.instructorName || "");
  if (!teacherName && email) teacherName = email.split("@")[0];
  var normalizedLoginId = normalizeLoginId_(loginId);
  // A teaching account stays scoped even when generic management flags are set.
  var isMaster = rawRole === "ADMIN" || (rawRole === "STAFF" &&
    (permissions.canManageAccounts === true || permissions.canManageSchedules === true));
  var teacherNames = [];
  var teacherRosterUnavailable = false;
  if (isMaster && !skipRoster) {
    try { teacherNames = readFirebaseTeacherNames_(idToken); }
    catch (rosterError) { teacherRosterUnavailable = true; }
  }

  return {
    ok: true,
    success: true,
    authSource: "firebase",
    firebaseUid: uid,
    loginId: normalizedLoginId || uid,
    teacherName: teacherName,
    name: teacherName,
    isMaster: isMaster,
    isLookup: false,
    role: isMaster ? "ADMIN" : "TEACHER",
    teacherNames: teacherNames,
    teacherRosterUnavailable: teacherRosterUnavailable,
    teacherRosterDeferred: !!(isMaster && skipRoster)
  };
}

function authenticateTeacher(id, password, idToken, deferRoster) {
  if (idToken) return attachDashboardAdminSession_(authenticateFirebaseTeacher_(idToken, deferRoster === true));

  // 입력 아이디 정규화 (- 제거, 8자리일 경우 010 추가)
  var inputIdClean = String(id).replace(/[^0-9]/g, "");
  if (inputIdClean.length === 8) inputIdClean = "010" + inputIdClean;
  var inputPw = sanitizePassword_(password);

  if (String(id || "").trim() === LOOKUP_LOGIN_ID && inputPw === LOOKUP_LOGIN_PASSWORD) {
    return {
      ok: true,
      success: true,
      loginId: LOOKUP_LOGIN_ID,
      teacherName: "",
      name: "조회용",
      isMaster: false,
      isLookup: true,
      lookupRoomToken: issueLookupRoomToken_(),
      snapshotLookupToken: issueSnapshotLookupToken_(),
      role: "LOOKUP",
      teacherNames: []
    };
  }

  var ss = SpreadsheetApp.openById(AUTH_SPREADSHEET_ID);
  var sheet = ss.getSheetByName("Teachers");
  if (!sheet) sheet = ss.getSheets()[0];
  var data = sheet.getDataRange().getValues();
  var matchedAccount = null;
  for (var i = 1; i < data.length; i++) {
    var dbId = String(data[i][0]).replace(/[^0-9]/g, "");
    if (!dbId) continue;
    if (dbId.length === 8) dbId = "010" + dbId;

    var dbName = String(data[i][1]).trim();
    var dbPw = sanitizePassword_(data[i][6]);
    // 비밀번호 공란 시 아이디(dbId)로 대체
    if (dbPw === "") dbPw = dbId;
    // 검증 및 권한 부여
    if (!matchedAccount && inputIdClean === dbId && verifyTeacherPassword_(inputPw, dbPw, dbId)) {
      matchedAccount = {
        loginId: inputIdClean,
        teacherName: dbName
      };
    }
  }
  if (matchedAccount) {
    var isMaster = inputIdClean === "01042327428";
    return {
      ok: true,
      success: true,
      loginId: matchedAccount.loginId,
      teacherName: matchedAccount.teacherName,
      name: matchedAccount.teacherName,
      isMaster: isMaster,
      isLookup: false,
      role: isMaster ? "ADMIN" : "TEACHER",
      teacherNames: [],
      teacherRosterUnavailable: true
    };
  }
  return { ok: false, success: false, message: "아이디 또는 비밀번호가 올바르지 않습니다." };
}

function getAuthenticatedTeacherRoster(idToken) {
  if (!idToken) throw new Error("AUTH_REQUIRED");
  var identity = authenticateFirebaseTeacher_(idToken, true);
  if (!identity.isMaster) throw new Error("ADMIN_REQUIRED");
  return { ok: true, teacherNames: readFirebaseTeacherNames_(idToken) };
}

function getAuthenticatedSchedule(sheetName, teacherName, forceRefresh, idToken) {
  var identity = authenticateFirebaseTeacher_(idToken, true);
  var selected = identity.isMaster ? String(teacherName || "").trim() : identity.teacherName;
  if (!identity.isMaster && !selected) throw new Error("TEACHER_IDENTITY_REQUIRED");
  return selected ? getTeacherGridData(sheetName, selected, forceRefresh) : attachSnapshotReceipt_(getFixedGridData(sheetName, forceRefresh),sheetName);
}

function getAuthenticatedTeacherSheets(teacherName, forceRefresh, idToken) {
  var identity = authenticateFirebaseTeacher_(idToken, true);
  var selected = identity.isMaster ? String(teacherName || "").trim() : identity.teacherName;
  if (!selected) throw new Error("TEACHER_IDENTITY_REQUIRED");
  return getTeacherSheetNames(selected, forceRefresh);
}

// Separate allowlisted response: never return student rows, notes, counts or raw headers.
function issueLookupRoomToken_() {
  var token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "");
  CacheService.getScriptCache().put("LOOKUP_ROOM_V1_" + token, "2371", 21600);
  return token;
}

function getAuthenticatedRoomOccupancy(sheetName, forceRefresh, idToken, lookupRoomToken) {
  var identity;
  if (lookupRoomToken) {
    if (!/^[a-f0-9]{64}$/.test(lookupRoomToken) || CacheService.getScriptCache().get("LOOKUP_ROOM_V1_" + lookupRoomToken) !== "2371") {
      throw new Error("조회용 로그인이 만료되었습니다. 다시 로그인해 주세요.");
    }
    identity = { teacherName: "" };
  } else {
    identity = authenticateFirebaseTeacher_(idToken, true);
  }
  if (!sheetName) throw new Error("SHEET_REQUIRED");
  var base = getFixedGridData(sheetName, forceRefresh);
  if (!base || base.error) throw new Error("강의실 시간표를 불러오지 못했습니다.");
  var labels = publicRoomLabels_(base.headers || []);
  var rows = [];
  for (var hour = SCHEDULE_START_HOUR; hour <= SCHEDULE_END_HOUR; hour++) {
    var row = (base.grid || {})[hour] || [];
    rows.push({ hour: hour, cells: labels.rooms.map(function(room, index) {
      var items = Array.isArray(row[index]) ? row[index] : [];
      var headers = items.filter(function(item) { return isTeacherHeader_(item); });
      var lessons = headers.map(function(header) {
        var teacher = extractTeacherName_(header);
        return { teacher: teacher, subject: getSubjectName_(header),
          own: normalizeTeacherName_(teacher) === normalizeTeacherName_(identity.teacherName) };
      });
      return { occupied: items.some(function(item) { return String(item || "").trim() !== ""; }), lessons: lessons };
    }) });
  }
  return { rooms: labels.rooms, guideRooms: labels.guideRooms, rows: rows };
}

function getTeacherGridData(sheetName, teacherName, forceRefresh) {
  try {
    var selectedTeacherRaw = String(teacherName || "").trim();
    var selectedTeacher = normalizeTeacherName_(selectedTeacherRaw);
    if (!selectedTeacher) return getFixedGridData(sheetName, forceRefresh);

    var cache = CacheService.getScriptCache();
    var base = getFixedGridData(sheetName, forceRefresh);
    if (!base || base.error) return base;
    var cacheKey = "TEACHER_GRID_V6_" + sheetName + "_" + selectedTeacher;
    if (!forceRefresh) {
      var cached = scheduleCacheGet_(cache, cacheKey);
      if (cached) {
        try {
          var cachedTeacherGrid = JSON.parse(cached);
          if (cachedTeacherGrid.version === base.version && Array.isArray(cachedTeacherGrid.headers) && cachedTeacherGrid.grid) return cachedTeacherGrid;
        } catch (cacheError) {}
      }
    }

    var filtered = {};
    for (var h = SCHEDULE_START_HOUR; h <= SCHEDULE_END_HOUR; h++) {
      var row = base.grid[h] || [];
      filtered[h] = row.map(function(items) {
        var list = items || [];
        var teacherItem = list.find(function(item) { return isTeacherHeader_(item || ""); });
        if (!teacherItem) return [];
        var name = normalizeTeacherName_(extractTeacherName_(teacherItem));
        if (name !== selectedTeacher) return [];
        return list;
      });
    }

    var result = {
      headers: base.headers || [],
      grid: filtered,
      version: base.version
    };
    scheduleCachePut_(cache, cacheKey, JSON.stringify(result), 120);
    return result;
  } catch (e) {
    return { error: "TEACHER_GRID_ERR: " + e.message };
  }
}

function teacherGridHasItems_(payload) {
  var headers = (payload && payload.headers) || [];
  var grid = (payload && payload.grid) || {};
  for (var h = SCHEDULE_START_HOUR; h <= SCHEDULE_END_HOUR; h++) {
    var row = grid[h] || [];
    for (var i = 0; i < headers.length; i++) {
      if (row[i] && row[i].length) return true;
    }
  }
  return false;
}

function getTeacherSheetNames(teacherName, forceRefresh) {
  try {
    var selectedTeacher = normalizeTeacherName_(teacherName);
    if (!selectedTeacher) return getSheetNames();

    var cache = CacheService.getScriptCache();
    var cacheKey = "TEACHER_SHEETS_V5_" + selectedTeacher;
    if (!forceRefresh) {
      var cached = scheduleCacheGet_(cache, cacheKey);
      if (cached) {
        try { var parsed = JSON.parse(cached); if (Array.isArray(parsed)) return parsed; } catch (cacheError) {}
      }
    }

    // Preserve the existing two-stage normalization: this function used to pass
    // selectedTeacher into getTeacherGridData, which normalizes it again.
    var gridTeacher = normalizeTeacherName_(selectedTeacher);
    var names = getSheetNames();
    if (!Array.isArray(names) || names.some(function(name) { return /^ERROR:/.test(name); })) {
      throw new Error("날짜 목록 조회 실패");
    }
    var filtered = names.filter(function(sheetName) {
      var title = String(sheetName || "").trim();
      if (title.indexOf("사본") !== -1 || !/^(?:\d{4}[-/.])?(?:0?[1-9]|1[0-2])[-/.](?:0?[1-9]|[12]\d|3[01])(?!\d)/.test(title)) return false;
      var base = getFixedGridData(sheetName, forceRefresh);
      if (!base || base.error) throw new Error("날짜별 시간표 조회 실패");
      if (!gridTeacher) return teacherGridHasItems_(base);
      return getScheduleTeacherMembership_(sheetName, base, forceRefresh).indexOf(gridTeacher) !== -1;
    });
    scheduleCachePut_(cache, cacheKey, JSON.stringify(filtered), 120);
    return filtered;
  } catch (e) {
    throw new Error("강사의 전체 수업일을 확인하지 못했습니다. 다시 조회해 주세요.");
  }
}

// Shared per-sheet membership, never a per-teacher filtered grid. Only the first
// valid teacher header in each visible room/hour participates, just as in the
// teacher view. Base version is checked even when this compact cache is warm.
function getScheduleTeacherMembership_(sheetName, base, forceRefresh) {
  var cache = CacheService.getScriptCache();
  var key = "SCHEDULE_TEACHERS_V1_" + sheetName;
  if (!forceRefresh) {
    var cached = scheduleCacheGet_(cache, key);
    if (cached) {
      try {
        var parsed = JSON.parse(cached);
        if (parsed.version === base.version && Array.isArray(parsed.teachers) &&
            parsed.teachers.every(function(name) { return typeof name === "string"; })) return parsed.teachers;
      } catch (cacheError) {}
    }
  }
  var teachers = [];
  var headers = base.headers || [];
  var grid = base.grid || {};
  for (var h = SCHEDULE_START_HOUR; h <= SCHEDULE_END_HOUR; h++) {
    var row = grid[h] || [];
    for (var i = 0; i < headers.length; i++) {
      var list = row[i] || [];
      var teacherItem = list.find(function(item) { return isTeacherHeader_(item || ""); });
      if (!teacherItem) continue;
      var name = normalizeTeacherName_(extractTeacherName_(teacherItem));
      if (teachers.indexOf(name) === -1) teachers.push(name);
    }
  }
  scheduleCachePut_(cache, key, JSON.stringify({ version: base.version, teachers: teachers }), 21600);
  return teachers;
}

function scheduleCacheGet_(cache, key) {
  try { return cache.get(key); } catch (cacheError) { return null; }
}

function scheduleCachePut_(cache, key, value, seconds) {
  // CacheService limits are best-effort optimizations, not data-read failures.
  try { cache.put(key, value, seconds); } catch (cacheError) {}
}

function getTeacherViewLogSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("강사열람로그");
  if (!sheet) {
    sheet = ss.insertSheet("강사열람로그");
    sheet.getRange(1, 1, 1, 4).setValues([["열람시각", "강사명", "일자시트", "로그인ID"]]);
    if (ss.getSheets().length > 1) sheet.hideSheet();
  }
  return sheet;
}

function resolveTeacherViewAuditName_(requestedTeacherName, loginId) {
  var requested = String(requestedTeacherName || "").trim();
  var login = String(loginId || "").trim();
  if (!login) return "";
  try {
    var authData = getTeacherAuthData_(false);
    var account = null;
    buildLoginKeys_(login).some(function(key) {
      if (authData && authData.byId && authData.byId[key]) {
        account = authData.byId[key];
        return true;
      }
      return false;
    });
    if (!account || account.isMaster) return "";
    var canonical = String(account.teacherName || "").trim();
    if (canonical) return canonical;
    return requested;
  } catch (e) {}
  return "";
}

function logTeacherView_(teacherName, sheetName, loginId) {
  try {
    var teacher = String(teacherName || "").trim();
    var sheet = String(sheetName || "").trim();
    if (!teacher || !sheet) return false;
    var logSheet = getTeacherViewLogSheet_();
    var tz = Session.getScriptTimeZone() || "Asia/Seoul";
    var timestamp = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd HH:mm:ss");
    logSheet.appendRow([timestamp, teacher, sheet, String(loginId || "").trim()]);
    return true;
  } catch (e) {
    return false;
  }
}

// Sheet labels omit the year. Resolve the lesson date nearest to the event so
// December previews of a January schedule belong to the following year.
function teacherViewMonthKey_(sheet, timestamp) {
  var target = /^(\d{1,2})\/(\d{1,2})(?:\(|\s|$)/.exec(sheet);
  var event = /^(\d{4})-(\d{2})-(\d{2})/.exec(timestamp);
  if (!target || !event) return "";
  var year = Number(event[1]), difference = Number(target[1]) - Number(event[2]);
  if (difference > 6) year--;
  if (difference < -6) year++;
  return year + "-" + String(target[1]).padStart(2, "0");
}

function getTeacherDashboardMonth(month, adminToken) {
  if (!getDashboardAdminSessionLogin_(adminToken)) throw new Error("DASHBOARD_ADMIN_SESSION_REQUIRED");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("INVALID_MONTH");
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("강사열람로그");
  var last = sheet ? sheet.getLastRow() : 0;
  var rows = last > 1 ? sheet.getRange(2, 1, last - 1, 3).getDisplayValues() : [];
  var logs = rows.filter(function(row) {
    return teacherViewMonthKey_(row[2], row[0]) === month;
  }).map(function(row) { return { viewedAt: row[0], teacherName: row[1], sheetName: row[2] }; });
  var sheets = getSheetNames();
  if (sheets.some(function(name) { return /^ERROR:/.test(name); })) throw new Error("SCHEDULE_CATALOG_UNAVAILABLE");
  return {month: month, logs: logs, overrides: getTeacherViewOverrides_(month), sheets: sheets.filter(function(name) {
    return /^\d{1,2}\/\d{1,2}/.test(name) && Number(name.split("/")[0]) === Number(month.slice(5));
  })};
}

function getTeacherViewLogs_(teacherName, limit) {
  try {
    var logSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("강사열람로그");
    if (!logSheet) return [];
    var selectedTeacher = String(teacherName || "").trim();
    var maxRows = Math.max(1, Math.min(parseInt(limit, 10) || 120, 300));
    var lastRow = logSheet.getLastRow();
    if (lastRow <= 1) return [];
    // A sparse teacher may match only old rows. Keep that scan to one service
    // call; unfiltered history can read just the requested tail.
    var count = selectedTeacher ? lastRow - 1 : Math.min(lastRow - 1, maxRows);
    var rows = logSheet.getRange(lastRow - count + 1, 1, count, 4).getDisplayValues();
    if (selectedTeacher) {
      rows = rows.filter(function(row) {
        return String((row && row[1]) || "").trim() === selectedTeacher;
      });
    }
    return rows.slice(-maxRows).reverse().map(function(row) {
      return {
        viewedAt: String((row && row[0]) || ""),
        teacherName: String((row && row[1]) || ""),
        sheetName: String((row && row[2]) || ""),
        loginId: String((row && row[3]) || "")
      };
    });
  } catch (e) {
    return [];
  }
}

function getTeacherViewOverrideSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("강사열람집계수정");
  if (!sheet) {
    sheet = ss.insertSheet("강사열람집계수정");
    sheet.getRange(1, 1, 1, 6).setValues([["일자시트", "강사명", "상태", "열람횟수", "수정시각", "수정자"]]);
    if (ss.getSheets().length > 1) sheet.hideSheet();
  }
  return sheet;
}

function normalizeTeacherViewOverrideKey_(sheetName, teacherName) {
  return String(sheetName || "").trim() + "\u0000" + normalizeTeacherName_(teacherName);
}

function sanitizeTeacherViewOverrideState_(state) {
  var value = String(state || "").trim().toLowerCase();
  return value === "viewed" || value === "missing" || value === "auto" ? value : "";
}

function getTeacherViewOverrides_(month) {
  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("강사열람집계수정");
    if (!sheet || sheet.getLastRow() <= 1) return [];
    var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 6).getDisplayValues();
    var newestByKey = {};
    rows.forEach(function(row) {
      var sheetName = String((row && row[0]) || "").trim();
      var teacherName = String((row && row[1]) || "").trim();
      var state = sanitizeTeacherViewOverrideState_((row && row[2]) || "");
      if (!sheetName || !teacherName || !state) return;
      if (month && teacherViewMonthKey_(sheetName, row[4]) !== month) return;
      var count = Math.max(0, Math.min(99, parseInt(String((row && row[3]) || "0"), 10) || 0));
      newestByKey[normalizeTeacherViewOverrideKey_(sheetName, teacherName)] = {
        sheetName: sheetName,
        teacherName: teacherName,
        state: state,
        count: state === "viewed" ? Math.max(1, count) : 0,
        updatedAt: String((row && row[4]) || "").trim(),
        updatedBy: String((row && row[5]) || "").trim()
      };
    });
    return Object.keys(newestByKey).map(function(key) { return newestByKey[key]; }).filter(function(item) {
      return item.state !== "auto";
    });
  } catch (e) {
    if (month) throw e;
    return [];
  }
}

function setTeacherViewOverride_(sheetName, teacherName, state, count, editorLoginId) {
  var targetSheetName = String(sheetName || "").trim();
  var targetTeacherName = String(teacherName || "").trim();
  var targetState = sanitizeTeacherViewOverrideState_(state);
  var targetCount = Math.max(0, Math.min(99, parseInt(count, 10) || 0));
  if (!targetSheetName || !targetTeacherName || !targetState) return null;
  if (targetState === "viewed" && targetCount < 1) return null;
  if (targetState !== "viewed") targetCount = 0;

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(5000);
    var sheet = getTeacherViewOverrideSheet_();
    var lastRow = sheet.getLastRow();
    var targetKey = normalizeTeacherViewOverrideKey_(targetSheetName, targetTeacherName);
    var writeRow = 0;
    if (lastRow > 1) {
      var rows = sheet.getRange(2, 1, lastRow - 1, 2).getDisplayValues();
      for (var i = rows.length - 1; i >= 0; i--) {
        if (normalizeTeacherViewOverrideKey_(rows[i][0], rows[i][1]) === targetKey) {
          writeRow = i + 2;
          break;
        }
      }
    }
    if (!writeRow) writeRow = lastRow + 1;
    var tz = Session.getScriptTimeZone() || "Asia/Seoul";
    var updatedAt = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd HH:mm:ss");
    var editor = normalizeLoginId_(editorLoginId);
    sheet.getRange(writeRow, 1, 1, 6).setValues([[targetSheetName, targetTeacherName, targetState, targetCount, updatedAt, editor]]);
    SpreadsheetApp.flush();
    return {
      sheetName: targetSheetName,
      teacherName: targetTeacherName,
      state: targetState,
      count: targetCount,
      updatedAt: updatedAt,
      updatedBy: editor
    };
  } catch (e) {
    return null;
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function getStudentCardStatusSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("학생카드발송로그");
  if (!sheet) {
    sheet = ss.insertSheet("학생카드발송로그");
    sheet.getRange(1, 1, 1, 6).setValues([["일자시트", "학생명", "발송여부", "수정시각", "수정자", "상태키"]]);
    if (ss.getSheets().length > 1) sheet.hideSheet();
  }
  return sheet;
}

function buildStudentCardStatusKey_(sheetName, studentName) {
  return String(sheetName || "").trim() + "||" + String(studentName || "").trim();
}

function findStudentCardRows_(sheet, lastRow, column, text) {
  if (lastRow <= 1) return [];
  // Literal substring search is a candidate superset of trimmed equality,
  // retaining legacy padded cells. Validate exact identities after reading.
  return sheet.getRange(2, column, lastRow - 1, 1).createTextFinder(text)
    .matchCase(true).matchEntireCell(false).useRegularExpression(false)
    .matchFormulaText(false).findAll().map(function(cell) { return cell.getRow(); });
}

function readStudentCardRows_(sheet, rowNumbers, width) {
  var ordered = rowNumbers.sort(function(a, b) { return a - b; }).filter(function(row, i, rows) {
    return i === 0 || row !== rows[i - 1];
  });
  var runs = 0;
  ordered.forEach(function(row, i) { if (i === 0 || row !== ordered[i - 1] + 1) runs++; });
  // Scattered historical candidates must not cause one RPC per row. A bounded
  // span is a safe superset; callers still validate every row's exact identity.
  if (runs > 3) {
    var first = ordered[0];
    return sheet.getRange(first, 1, ordered[ordered.length - 1] - first + 1, width)
      .getDisplayValues().map(function(values, i) { return { row: first + i, values: values }; });
  }
  var result = [];
  for (var i = 0; i < ordered.length;) {
    var start = ordered[i];
    var end = i + 1;
    while (end < ordered.length && ordered[end] === ordered[end - 1] + 1) end++;
    var values = sheet.getRange(start, 1, end - i, width).getDisplayValues();
    for (var j = 0; j < values.length; j++) result.push({ row: start + j, values: values[j] });
    i = end;
  }
  return result;
}

// google.script.run cannot call underscore-suffixed private functions.
function getStudentCardStatuses(sheetName) {
  return getStudentCardStatuses_(sheetName);
}

function setStudentCardSentStatus(sheetName, studentName, sent, loginId) {
  return setStudentCardSentStatus_(sheetName, studentName, sent, loginId);
}

function getStudentCardStatuses_(sheetName) {
  try {
    var targetSheet = String(sheetName || "").trim();
    if (!targetSheet) return {};
    var logSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("학생카드발송로그");
    if (!logSheet) return {};
    var lastRow = logSheet.getLastRow();
    if (lastRow <= 1) return {};
    var matches = findStudentCardRows_(logSheet, lastRow, 1, targetSheet);
    var values = readStudentCardRows_(logSheet, matches, 5);
    var statuses = {};
    values.forEach(function(entry) {
      var row = entry.values;
      var rowSheet = String((row && row[0]) || "").trim();
      var student = String((row && row[1]) || "").trim();
      if (!rowSheet || !student || rowSheet !== targetSheet) return;
      statuses[student] = {
        studentName: student,
        sent: String((row && row[2]) || "") === "1",
        updatedAt: String((row && row[3]) || ""),
        updatedBy: String((row && row[4]) || "")
      };
    });
    return statuses;
  } catch (e) {
    throw new Error("학생카드 발송 기록을 읽지 못했습니다: " + (e && e.message ? e.message : e));
  }
}

function setStudentCardSentStatus_(sheetName, studentName, sent, loginId) {
  // Retire every legacy write entry point, including already-open clients.
  // The original sheet remains a read-only archive; Firebase owns new writes.
  var error = new Error("CARD_STORAGE_MOVED: 발송 기록 저장소가 Firebase로 변경되었습니다. 시간표를 새로고침한 뒤 다시 시도해 주세요.");
  error.code = "CARD_STORAGE_MOVED";
  throw error;
}

// Same grammar as the staff/notice contract. A reference alone is never a timetable.
function isOperatingSheet_(name){
  var m = String(name || "").match(/^(\d{1,2})\/(\d{1,2})(?:\([일월화수목금토](?:요일)?\))?(?:[ _-]*직보)?\s*$/);
  if (!m) return false;
  var month = Number(m[1]), day = Number(m[2]);
  return month >= 1 && month <= 12 && day >= 1 && day <= new Date(2000,month,0).getDate();
}

function getSheetNames(fresh) {
  try {
    var cache = CacheService.getScriptCache();
    var cached = !fresh && scheduleCacheGet_(cache, SCHEDULE_SHEET_NAMES_CACHE_KEY);
    if (cached) {
      try {
        var parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length) return parsed;
      } catch (cacheError) {}
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var names = ss.getSheets()
      .map(function(s) { return s.getName(); })
      .filter(function(n) { 
        if (/^\s*\d{1,2}\/\d{1,2}/.test(n)) return isOperatingSheet_(n);
        return !n.includes("-엑세스") && !n.includes("업무") && !n.includes("데이터") && !n.includes("@") && (n.match(/\d/) !== null); 
      });
    if (names.length) scheduleCachePut_(cache, SCHEDULE_SHEET_NAMES_CACHE_KEY, JSON.stringify(names), SCHEDULE_SHEET_NAMES_CACHE_TTL_SECONDS);
    return names;
  } catch (e) { return ["ERROR: " + e.message]; }
}

function scheduleRevisionCacheKey_(sheetName) {
  return "SCHEDULE_REVISION_V3_" + sheetName;
}

function scheduleContentRevision_(values) {
  // The day memo can widen getDataRange(). Neither that padding nor the memo
  // should invalidate a checked Alimtalk recipient or a saved schedule.
  var rows = scheduleTableRows_(values).map(function(row) {
    var end = row.length;
    while (end && row[end - 1] === "") end--;
    return end === row.length ? row : row.slice(0, end);
  });
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, "grid-v70\n" + JSON.stringify(rows), Utilities.Charset.UTF_8);
  return "content-v1-" + bytes.map(function(value) {
    return ("0" + ((value + 256) % 256).toString(16)).slice(-2);
  }).join("");
}

function scheduleRevisionSnapshot_(sheetName) {
  try {
    var cache = CacheService.getScriptCache();
    var key = scheduleRevisionCacheKey_(sheetName);
    var cached = scheduleCacheGet_(cache, key);
    if (cached) return { version: cached };
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = sheetName ? ss.getSheetByName(sheetName) : null;
    if (!sheet) return { version: "ERROR" };
    var capturedAt = Date.now();
    var values = typeof tqRead_ === "function" ? tqRead_(sheet) : sheet.getDataRange().getDisplayValues();
    var revision = scheduleContentRevision_(values);
    // Share one short-lived scan across viewers while detecting ordinary cell edits.
    scheduleCachePut_(cache, key, revision, 15);
    return { version: revision, values: values, capturedAt: capturedAt };
  } catch (e) { return { version: "ERROR" }; }
}

function scheduleGridCacheKey_(sheetName) {
  return "SHEET_DATA_V70_" + sheetName;
}

function checkDataVersion(sheetName, knownVersion) {
  var snapshot = scheduleRevisionSnapshot_(sheetName);
  if (snapshot.values && snapshot.values.length && /^content-v1-[0-9a-f]{64}$/.test(knownVersion) && knownVersion !== snapshot.version) {
    // A changed source was just read. The following authorized grid request can reuse it.
    try {
      var grid = parseScheduleGrid_(snapshot.values, snapshot.capturedAt, snapshot.version);
      scheduleCachePut_(CacheService.getScriptCache(), scheduleGridCacheKey_(sheetName), JSON.stringify(grid), 21600);
    } catch (cacheError) {} // A normal grid request still reads the source when warming fails.
  }
  return snapshot.version;
}

function parseScheduleStartHour_(timeText) {
  var text = String(timeText || "").trim();
  // Only the time axis can open an hour. Ignore end times and prose such
  // as "등원 10:00" even when it contains a clock.
  var match = text.match(/^(?:(오전|오후)\s*)?(\d{1,2})\s*:\s*[0-5]\d(?:\s*:\s*[0-5]\d)?(?:\s*[~～〜–—-]\s*(?:오전|오후)?\s*\d{1,2}\s*:\s*[0-5]\d)?$/);
  if (!match) return null;
  var rawHour = Number(match[2]);
  if (rawHour > 23 || (match[1] && (rawHour < 1 || rawHour > 12))) return null;
  if (match[1] === "오후" && rawHour < 12) rawHour += 12;
  if (match[1] === "오전" && rawHour === 12) rawHour = 0;
  return rawHour;
}

// Identify a complete room axis immediately above the time axis, never a
// substring in an arrival, absence or special-note cell. Older sheets may
// have a single room, compact columns, or a different number of title rows.
function scheduleTableRows_(values) {
  var room = /^(?:(?:본관|[1-9]관)\s*-?\s*)?(?:\d+\s*강의실(?:\s*자습실)?|원장실|교무실|스터디카페|자습실|온라인|줌|휴강(?:\s*명단)?)$/;
  // Work up from the bottom: even a copied room/time example above the
  // actual timetable must not be joined to the day's lessons.
  for (var i = values.length - 2; i >= 0; i--) {
    var row = values[i];
    if (!/^(?:시간|시간대|일자)?$/.test(String(row[0] || "").trim())) continue;
    var first = String(row[1] || "").trim();
    if (!room.test(first) || /^휴강/.test(first)) continue;
    if (!row.slice(2).every(function(field) {
      var label = String(field || "").trim();
      return !label || room.test(label);
    })) continue;
    var next = i + 1;
    while (next < values.length && !values[next].join("").trim()) next++;
    if (next === values.length || parseScheduleStartHour_(values[next][0]) === null) continue;
    return [row].concat(values.slice(next));
  }
  return [];
}

function getFixedGridData(sheetName, forceRefresh) {
  try {
    var cache = CacheService.getScriptCache();
    var cacheKey = scheduleGridCacheKey_(sheetName);
    var snapshot = null;

    if (!forceRefresh) {
      var cachedJSON = scheduleCacheGet_(cache, cacheKey);
      if (cachedJSON) {
        try {
          var cachedGrid = JSON.parse(cachedJSON);
          if (cachedGrid && Array.isArray(cachedGrid.headers) && cachedGrid.grid &&
              typeof cachedGrid.grid === "object" && !Array.isArray(cachedGrid.grid) &&
              typeof cachedGrid.version === "string") {
            snapshot = scheduleRevisionSnapshot_(sheetName);
            if (cachedGrid.version === snapshot.version && Number.isFinite(cachedGrid.capturedAt)) {
              // A fresh identical scan can advance capture time; a version-cache hit cannot.
              if (snapshot.values && Number.isFinite(snapshot.capturedAt)) {
                cachedGrid.capturedAt=snapshot.capturedAt;
                scheduleCachePut_(cache,cacheKey,JSON.stringify(cachedGrid),21600);
              }
              return cachedGrid;
            }
          }
        } catch (cacheError) {}
      }
    }

    // V40 로직 그대로 사용 (getDisplayValues 사용)
    var values = snapshot && snapshot.values;
    var capturedAt = snapshot && snapshot.capturedAt;
    if (!values) {
      var ss = SpreadsheetApp.getActiveSpreadsheet();
      var sheet = sheetName ? ss.getSheetByName(sheetName) : null;
      if (!sheet) return { error: "시트를 찾을 수 없습니다." };
      capturedAt = Date.now();
      values = typeof tqRead_ === "function" ? tqRead_(sheet) : sheet.getDataRange().getDisplayValues();
    }
    if (!values || values.length === 0) return { headers: [], grid: {}, version: 0 };
    var version = snapshot && snapshot.values ? snapshot.version : scheduleContentRevision_(values);
    var result = parseScheduleGrid_(values, capturedAt, version);
    if (!snapshot || !snapshot.values) scheduleCachePut_(cache, scheduleRevisionCacheKey_(sheetName), version, 15);
    scheduleCachePut_(cache, cacheKey, JSON.stringify(result), 21600);
    return result;
  } catch (e) { return { error: "SERVER_ERR: " + e.message }; }
}

// Only a dedicated heading can designate a teacherless period. A student
// memo, an attendance dropdown or a partially filled class is not a heading.
function scheduleActivitySubject_(fields) {
  if (!fields[0]) return "";
  var match = fields.join(" ").trim().match(/^(클리닉|식사|자습|자기주도(?:\s*학습)?|자율\s*학습)(?:\s+자습(?:\s+(?:자습|자기주도(?:\s*학습)?|자율\s*학습))?)?$/);
  if (!match) return "";
  return /^(클리닉|식사)$/.test(match[1]) ? match[1] : "자기주도학습";
}

function parseScheduleGrid_(values, capturedAt, version, visitSourceRow) {
    values = scheduleTableRows_(values);
    if (!values.length) throw new Error("INCOMPLETE_GRID");
    var headerRow = values[0];
    var classrooms = []; 
    for (var col = 1; col < headerRow.length; col++) {
      var cellText = headerRow[col].trim();
      if (cellText !== "") {
        if (classrooms.length > 0 && classrooms[classrooms.length - 1].name === cellText) {
        } else {
           if (classrooms.length > 0) classrooms[classrooms.length - 1].endCol = col - 1;
           classrooms.push({ name: cellText, startCol: col, endCol: col });
        }
      }
    }
    if (classrooms.length > 0) classrooms[classrooms.length - 1].endCol = headerRow.length - 1;

    var gridData = {}; 
    for (var h = SCHEDULE_START_HOUR; h <= SCHEDULE_END_HOUR; h++) gridData[h] = classrooms.map(function() { return []; });

    var currentHour = -1; 
    var skipKeywords = ["개학시간표","개학","필드","주말","질문","클리닉","휴식","직전"];
    var moveNoticePattern = /(시간|반|자리|교실)\s*이동|이동\s*(예정|완료|요청)/;
    var datePattern = /\d+\/\d+/; 
    var attendanceCell = /^(?:정규|보강|결석보강|보충|일반보충|당취보충|자습|오늘만|신규생|첫수업|결석|결석예고|당일취소|당취|휴강|지각|병결|직보|특강)$/;
    var lessonClock = /\d{1,2}\s*:\s*\d{2}|\d{1,2}\s*시(?!간)/;

    for (var i = 1; i < values.length; i++) {
      var row = values[i];
      var timeText = row[0] ? row[0].trim() : "";
      var rawHour = parseScheduleStartHour_(timeText);
      if (rawHour !== null) {
        currentHour = rawHour >= SCHEDULE_START_HOUR && rawHour <= SCHEDULE_END_HOUR ? rawHour : -1;
      }
      if (currentHour >= SCHEDULE_START_HOUR && currentHour <= SCHEDULE_END_HOUR) {
        classrooms.forEach(function(room, roomIndex) {
          // 이름·학교가 비어 있고 출결 드롭다운만 남은 줄은 학생 행이 아니다.
          if (room.endCol >= room.startCol + 2 &&
              !String(row[room.startCol] || "").trim() && !String(row[room.startCol + 1] || "").trim() &&
              attendanceCell.test(String(row[room.startCol + 2] || "").trim())) return;
          var rawFields = row.slice(room.startCol, room.endCol + 1).map(function(field) {
            return String(field || "").trim().replace(/\t/g, " ");
          });
          var header = rawFields.join("\t").trimEnd();
          var activity = rawHour !== null && scheduleActivitySubject_(rawFields);
          // Keep the merged heading before filtering notes containing "클리닉".
          // Preserve a staffed clinic as an ordinary lesson with its own type.
          if (activity) header = activity;
          if (activity || (rawHour !== null && header.includes("클리닉") && isTeacherHeader_(header)) ||
              (sheetLessonFields_(header) && getSubjectName_(rawFields[0]) !== rawFields[0])) {
            if (visitSourceRow) visitSourceRow(currentHour, roomIndex, room.name, header, rawFields);
            if (!gridData[currentHour][roomIndex].includes(header)) gridData[currentHour][roomIndex].push(header);
            return;
          }
          var parts = [];
          var firstNonEmptyCol = -1;
          for (var c = room.startCol; c <= room.endCol; c++) {
            var val = row[c] ? row[c].trim() : "";
            if (!val || val.startsWith("/")) continue; 
            if (firstNonEmptyCol === -1) firstNonEmptyCol = c;
            var isHolidayCol = room.name.includes("휴강");
            if (!isHolidayCol) {
               if (datePattern.test(val)) {
                 var hasImportant = /(결석|지각|보강|보충|병결|당일취소|휴강|확인|확정|첫수업|신규|오늘만|특강|직보|자습|등원|분|지각예정)/.test(val);
                 // A student's dated time note must reach the lesson parser, including ambiguous times for review.
                 if (!hasImportant && !(parts.length && lessonClock.test(val))) continue;
               }
               if (skipKeywords.some(function(k) { 
                 return val.includes(k) 
                   && !val.includes("확인필요") 
                   && !val.includes("결석예고")
                   && !val.includes("첫수업")
                   && !val.includes("신규")
                   && !val.includes("당일취소");
               })) continue;
               if (moveNoticePattern.test(val)
                 && !val.includes("확인필요")
                 && !val.includes("결석예고")
                 && !val.includes("첫수업")
                 && !val.includes("신규")
                 && !val.includes("당일취소")) continue;
            }
            parts.push(val);
            if (!isHolidayCol && parts.length >= 5) {
              break;
            }
          }
          // 병합 폭이 넓은 헤더에서 인접 강의실 값이 뒤쪽 컬럼으로 섞이는 경우를 방지한다.
          // 실제 해당 강의실 데이터는 보통 시작 컬럼 부근에서 바로 시작한다.
          if (firstNonEmptyCol !== -1 && (firstNonEmptyCol - room.startCol) > 2) {
            return;
          }
          if (parts.length > 0) {
            var combinedText = parts.join(" ");
            if (scheduleActivitySubject_([combinedText])) return;
            if (visitSourceRow) visitSourceRow(currentHour, roomIndex, room.name, combinedText, rawFields);
            if (!gridData[currentHour][roomIndex].includes(combinedText)) {
              gridData[currentHour][roomIndex].push(combinedText);
            }
          }
        });
      }
    }
    return {
      headers: classrooms.map(function(c) { return c.name; }),
      grid: gridData,
      capturedAt: capturedAt,
      version: version
    };
}
