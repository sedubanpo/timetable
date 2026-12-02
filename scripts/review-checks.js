#!/usr/bin/env node
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
const indexPath = path.join(root, "Index.html");
const mirrorPath = path.join(root, "docs", "index.html");
const codePath = path.join(root, "Code.gs");
const index = fs.readFileSync(indexPath, "utf8");
const mirror = fs.readFileSync(mirrorPath, "utf8");
const server = fs.readFileSync(codePath, "utf8");

function extractFunction(source, name) {
  const start = source.indexOf("function " + name + "(");
  assert(start >= 0, "missing function: " + name);
  const bodyStart = source.indexOf("{", start);
  let depth = 0;
  let quote = "";
  let escaped = false;
  for (let i = bodyStart; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") depth += 1;
    if (ch === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error("unterminated function: " + name);
}

// Shared application body must match. Host adapters and the pre-existing
// inline-vs-external alert loaders are explicit, separately tested boundaries.
function sharedBody(html) {
  return html.replace(/^window\.SeduHubAdapter=\{\n[\s\S]*?^\};\n/m, "")
    .split(/\s*<script (?:type="module" src="hub-start\.mjs"|defer src='\.\/exam-review\/model\.js')/)[0];
}
// GAS loads the three classroom-guide assets from Pages; compare their paths and revisions.
const gasIndexWithRelativeGuideAssets = index.replace(
  /((?:href|src)=")https:\/\/sedubanpo\.github\.io\/timetable\/(?=(?:classroom-guide\.(?:css|js)|classroom-itinerary\.js)(?:\?|"))/g,
  "$1./"
);
assert(sharedBody(gasIndexWithRelativeGuideAssets) === sharedBody(mirror), "Shared application body differs");
assert(mirror.includes('src="hub-start.mjs"'), "Pages adapter missing");
assert(mirror.includes('src="dot-alert-sync.js?'), "Pages subscription module missing");

const inlineScripts = Array.from(index.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))
  .map((match) => match[1])
  .filter((script) => script.trim());
assert(inlineScripts.length >= 2, "expected configuration and application scripts");
inlineScripts.forEach((script, i) => new vm.Script(script, { filename: "Index.inline." + i + ".js" }));
const serverScript = new vm.Script(server, { filename: "Code.gs" });

const appScript = inlineScripts.find(script => script.includes("function runScheduleReview()"));
const sandbox = {
  window: { innerWidth: 1280, addEventListener() {} },
  document: { addEventListener() {} },
  localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
  console,
  alert() {},
  setTimeout() { return 1; },
  clearTimeout() {},
  setInterval() { return 1; },
  clearInterval() {},
  requestAnimationFrame() { return 1; },
  cancelAnimationFrame() {},
  URLSearchParams,
  Date,
  Promise,
  Set,
  Map
};
vm.createContext(sandbox);
const rulesScript = inlineScripts.slice(0, inlineScripts.indexOf(appScript))
  .find(script => script.includes("root.TimetableAlimtalk="));
assert(rulesScript, "expected shared timetable rules before the application");
vm.runInContext(rulesScript, sandbox, { filename: "Index.timetable-rules.js", timeout: 2000 });
vm.runInContext(appScript, sandbox, { filename: "Index.application.js", timeout: 2000 });
sandbox.nonStudentKeywords = new Set(["자습", "자기주도", "수학", "영어", "국어", "과학"]);

[
  "normalizeReviewNameToken",
  "isNonStudentName",
  "extractReviewStudentName",
  "buildReviewSnapshot",
  "getReviewIssueBadge",
  "getReviewSeverity",
  "addCurrentSnapshotIssues",
  "getReviewIssueLocations",
  "getReviewIssueReason",
  "renderReviewTimetableIssueCard",
  "renderReviewIssueList",
  "renderReviewCurrentTimetable"
].forEach((name) => vm.runInContext(extractFunction(appScript, name), sandbox));

const enrollment = sandbox.buildEnrollmentStatusIndex([
  { studentName: "김 학생", status: "중지" },
  { studentName: "김학생", status: "ACTIVE" },
  { studentName: "이학생", status: "보류" },
  { studentName: "박학생", status: "퇴원" },
  { studentName: "박학생", status: "중지" }
]);
assert(!enrollment.byName["김학생"], "active same-name record must suppress warning");
assert.strictEqual(enrollment.byName["이학생"][0].label, "보류");
assert.strictEqual(enrollment.byName["박학생"].length, 2);

const specialQuery = "[정규](A)+?";
assert.doesNotThrow(() => new RegExp(sandbox.escapeRegExp(specialQuery), "gi"));

const fakeElement = {
  innerHTML: "",
  dataset: {},
  classList: { add() {} }
};
sandbox.renderTableItem(fakeElement, "<img src=x onerror=alert(1)> 강남고1");
assert(!fakeElement.innerHTML.includes("<img"), "student text must not inject HTML");
assert(fakeElement.innerHTML.includes("&lt;img"), "student text should be escaped");

const highlighted = { innerHTML: "", classList: { add() {} } };
assert.doesNotThrow(() => sandbox.highlightItem(highlighted, "김[학생 강남고1", "["));
assert(highlighted.innerHTML.includes("highlight-text"), "special-character search should highlight");

const anomalyData = {
  headers: ["1강의실", "2강의실", "3강의실", "4강의실"],
  grid: {
    9: [["개별 수학 박강사T", "박학생 반포고1 정규", "최학생 반포고2 정규"], [], [], []],
    10: [
      ["개별 수학 박강사T", "박학생 반포고1 정규", "결석학생 서초고2 결석예고"],
      ["개별 영어 김강사T", "김학생 세화고1 정규"],
      ["1:1 국어 이강사T", "김학생 세화고1 보강", "김학생 다른고1 정규", "결석학생 서초고2 결석예고"],
      []
    ],
    11: [["개별 수학 박강사T", "박학생 반포고1 정규"], [], [], ["개별 과학 이강사T", "이학생 서문여고2 정규"]],
    13: [[], ["개별 영어 김강사T", "최학생 반포고2 정규"], [], ["개별 과학 이강사T", "이학생 서문여고2 정규"]]
  }
};
const anomalyIndex = sandbox.buildStudentScheduleAnomalyIndex(anomalyData);
assert.strictEqual(anomalyIndex.duplicateGroups, 1, "same name and school in one hour should form one duplicate group");
assert.strictEqual(anomalyIndex.gapStudents, 1, "non-consecutive hours should form one gap warning");
assert(sandbox.getStudentScheduleAnomalyReasons(anomalyIndex, "김학생 세화고1 정규", 10, 1).includes("동일 시간대 중복 입력"));
assert(sandbox.getStudentScheduleAnomalyReasons(anomalyIndex, "김학생 세화고1 보강", 10, 2).includes("동일 시간대 중복 입력"));
assert.deepStrictEqual(
  Array.from(sandbox.getStudentScheduleAnomalyReasons(anomalyIndex, "김학생 다른고1 정규", 10, 2)),
  [],
  "same name with a different school/grade must not be grouped"
);
assert(sandbox.getStudentScheduleAnomalyReasons(anomalyIndex, "이학생 서문여고2 정규", 11, 3).includes("수업 시간 중간 공백 확인"));
assert(sandbox.getStudentScheduleAnomalyReasons(anomalyIndex, "이학생 서문여고2 정규", 13, 3).includes("수업 시간 중간 공백 확인"));
assert.deepStrictEqual(
  Array.from(sandbox.getStudentScheduleAnomalyReasons(anomalyIndex, "박학생 반포고1 정규", 10, 0)),
  [],
  "continuous lessons must not be warned"
);
assert.deepStrictEqual(
  Array.from(sandbox.getStudentScheduleAnomalyReasons(anomalyIndex, "최학생 반포고2 정규", 13, 1)),
  [],
  "separate lessons with different teachers/subjects must not be treated as an internal gap"
);
assert.deepStrictEqual(
  Array.from(sandbox.getStudentScheduleAnomalyReasons(anomalyIndex, "결석학생 서초고2 결석예고", 10, 0)),
  [],
  "absence notices must not create schedule anomalies"
);
const anomalyClasses = [];
const anomalyElement = {
  title: "등록 상태 경고: 중지",
  classList: { add(name) { anomalyClasses.push(name); } },
  setAttribute(name, value) { this[name] = value; }
};
sandbox.applyStudentScheduleAnomalyWarning(anomalyElement, "김학생 세화고1 정규", 10, 1, anomalyIndex);
assert(anomalyClasses.includes("schedule-anomaly"), "anomaly element must receive the warning class");
assert(anomalyElement.title.includes("동일 시간대 중복 입력"), "anomaly tooltip must explain the warning");
assert(anomalyElement.title.includes("등록 상태 경고: 중지"), "schedule warning must preserve enrollment warning text");

const reviewScheduleData = {
  headers: ["1강의실", "2강의실", "3강의실", "4강의실"],
  grid: {
    14: [
      ["개별 수학 박선생T", "김학생 세화고1 정규 확인필요"],
      ["개별 영어 이선생T", "김학생 세화고1 정규"],
      ["개별 국어 최선생T", "김학생 다른고1 정규"],
      []
    ],
    16: [[], [], [], ["1:1 과학 정선생T"]],
    18: [["개별 수학 박선생T", "이학생 서초고2 정규"], [], [], []]
  }
};
const reviewSnapshot = sandbox.buildReviewSnapshot(reviewScheduleData);
const reviewIssues = [];
sandbox.addCurrentSnapshotIssues(reviewSnapshot, reviewIssues);
const checkIssue = reviewIssues.find((issue) => issue.type === "check");
assert(checkIssue, "check-needed issue must be preserved");
assert.strictEqual(checkIssue.teacher, "박선생T", "check-needed issue must include its teacher");
assert.strictEqual(checkIssue.subject, "수학", "check-needed issue must include its subject");
assert.strictEqual(checkIssue.students[0].name, "김학생", "check-needed issue must include its student");
const duplicateIssues = reviewIssues.filter((issue) => issue.type === "duplicate");
assert.strictEqual(duplicateIssues.length, 1, "same-name student at another school must not create an extra duplicate issue");
assert.deepStrictEqual(Array.from(duplicateIssues[0].rooms), ["1강의실", "2강의실"]);
const singleIssue = reviewIssues.find((issue) => issue.type === "single" && issue.studentName === "이학생");
assert(singleIssue && singleIssue.teacher === "박선생T", "one-hour issue must retain exact class context");
const reviewTimetableHtml = sandbox.renderReviewCurrentTimetable(reviewSnapshot, reviewIssues);
assert(reviewTimetableHtml.includes("aria-label='현재표 오류 시간표'"), "current errors must render as a semantic timetable");
assert(reviewTimetableHtml.includes("박선생T"), "timetable cards must show the teacher");
assert(reviewTimetableHtml.includes("수학"), "timetable cards must show the subject");
assert(reviewTimetableHtml.includes("확인필요 표시"), "timetable cards must explain the check-needed error");
assert(reviewTimetableHtml.includes("1강의실") && reviewTimetableHtml.includes("14:00"), "timetable must preserve room and time coordinates");

const enrollmentRead = vm.runInNewContext(
  extractFunction(appScript, "fetchEnrollmentStatusStudents") + "\nfetchEnrollmentStatusStudents('fixture-token')",
  { fetchTimetableCollection(collection, token, deadline) { return { collection, deadline }; } }
);
assert.deepStrictEqual(enrollmentRead, { collection: "students", deadline: 20000 }, "student directory reads must have a 20-second deadline");
assert(index.includes('{ timeoutMs: 10000, retries: 2 }'), "sheet list API must retry transient Apps Script failures without extending the current worst-case wait");
assert(index.includes("AKfycbyI3P-cTCEMrk0mqe3QTorgXQZGoaITzqs-oqCQQ3eIbsZofe8B3wj6WTruKaCfpmUIQA"), "client must use the refreshed public Apps Script deployment");
assert(index.includes("saveSheetNamesCache(names);"), "successful sheet lists must be cached for recovery");
assert(index.includes("sheetNamesLoaded?availableSheets:loadSheetNamesCache()"), "cached sheet list must render before origin timeout");
assert(index.includes("저장된 날짜 목록입니다"), "degraded sheet list recovery must be disclosed to the user");
assert(server.includes("SCHEDULE_SHEET_NAMES_CACHE_TTL_SECONDS = 300"), "sheet list server reads must be cached briefly");
assert(index.includes("isMobile !== lastResponsiveMobile"), "resize breakpoint guard missing");
assert(index.includes("escapeHtml(entry.name)"), "mobile teacher names must be escaped");
assert(index.includes("escapeHtml(parsed.name || \"학생\")"), "detailed mobile teacher names must be escaped");
assert(index.includes("absence-card-title'>\" + escapeHtml(name)"), "absence preview names must be escaped");
assert(index.includes("data-operation-memo-base-title"), "operation memo refresh must preserve schedule warning titles");
assert(index.includes('role="dialog" aria-modal="true" aria-labelledby="reviewModalTitle"'), "review modal semantics missing");
assert(index.includes("button.setAttribute('aria-selected'"), "review tabs must expose selected state");

assert(index.includes("function recordTeacherViewAfterSuccessfulLoad(teacherName, sheetName)"), "teacher view logging helper missing");
assert(index.includes("if (d && !d.error && !d.__teacherViewLogged) recordTeacherViewAfterSuccessfulLoad(teacherName || authState.teacherName, n);"), "successful grid loads must fall back to a separate view log when the server did not store it atomically");
assert(!index.includes("if (auditView && authState.loggedIn"), "teacher view logging must not depend on an optional route flag");
assert(index.includes("teacherViewLogKeys.delete(key);"), "failed teacher view logs must be retryable");
assert(index.includes('if (!authState.isMaster && !authState.isLookup) accessMode = "teacher";'), "non-admin login must always enter teacher mode");
assert(index.includes("auditLoginId: fixedAudit ? fixedAudit.loginId"), "full-grid requests must carry the authenticated teacher audit identity");
assert(index.includes("auditLoginId: teacherAudit ? teacherAudit.loginId"), "teacher-grid requests must carry the authenticated teacher audit identity");
assert(server.includes("resolveTeacherViewAuditName_(auditTeacherName, auditLoginId)"), "successful grid responses must resolve and store the canonical teacher view in the same server request");
assert(server.includes('var sheet = authSS.getSheetByName("Teachers");'), "teacher audit identity lookup must prefer the named authentication sheet");

vm.runInContext(extractFunction(appScript, "isTeacherViewActive"), sandbox);
vm.runInContext(extractFunction(appScript, "getActiveTeacherName"), sandbox);
vm.runInContext(`
  authState = { loggedIn: true, isMaster: false, isLookup: false, teacherName: "배유진", loginId: "teacher-1" };
  accessMode = "all";
  getAdminSelectedTeacher = function() { return ""; };
`, sandbox);
assert.strictEqual(vm.runInContext("isTeacherViewActive()", sandbox), true, "a non-admin account must remain in teacher mode even when stale UI state says all");
assert.strictEqual(vm.runInContext("getActiveTeacherName()", sandbox), "배유진", "a non-admin account must always load its authenticated teacher timetable");

vm.runInContext(`
  authState = { loggedIn: true, isMaster: false, isLookup: false, teacherName: "배유진", loginId: "teacher-1" };
  currentSheetName = "8/22(토)";
  getAdminSelectedTeacher = function() { return ""; };
  accessMode = "teacher";
`, sandbox);
assert.strictEqual(vm.runInContext("canCurrentUserSubmitAttendance()", sandbox), true, "a teacher must be able to report attendance");
vm.runInContext("authState.isMaster = true;", sandbox);
assert.strictEqual(vm.runInContext("canCurrentUserSubmitAttendance()", sandbox), true, "a permission-elevated teacher must still be able to report from their own timetable");
vm.runInContext("getAdminSelectedTeacher = function() { return '김광수'; };", sandbox);
assert.strictEqual(vm.runInContext("canCurrentUserSubmitAttendance()", sandbox), false, "an elevated teacher must not report against another teacher's timetable");
vm.runInContext(`
  authState = { loggedIn: true, isMaster: true, isLookup: false, teacherName: "안준성", loginId: "admin-1" };
  getAdminSelectedTeacher = function() { return ""; };
`, sandbox);
assert.strictEqual(vm.runInContext("canCurrentUserSubmitAttendance()", sandbox), false, "the canonical administrator must not submit teacher attendance reports");

const attendanceContext = {
  sheetName: "8/22(토)", hour: 10, room: "2강의실", studentId: "student-1"
};
assert.strictEqual(sandbox.attendanceDateKey("8/22(토)"), "2026-08-22", "attendance reports must derive a stable ISO date from the selected sheet");
assert.strictEqual(
  sandbox.attendanceReportId(attendanceContext, "teacher-1"),
  sandbox.attendanceReportId(attendanceContext, "teacher-1"),
  "the same teacher, lesson and student must update one stable report"
);
assert.notStrictEqual(
  sandbox.attendanceReportId(attendanceContext, "teacher-1"),
  sandbox.attendanceReportId(attendanceContext, "teacher-2"),
  "different teachers must never share an attendance report id"
);
const reopenedReport = sandbox.normalizeAttendanceReportSnapshot({
  id: "report-1",
  data() { return { teacherRevision: 2, deskHandledTeacherRevision: 1, deskState: "RESOLVED" }; }
});
assert.strictEqual(reopenedReport.effectiveDeskState, "NEW", "a teacher correction after desk handling must reopen the report");
assert(index.includes("attendance-refresh-recommended"), "an administrator reply must visually recommend refreshing");
assert(index.includes("데스크 답변이 도착했습니다") && index.includes("최신 상태 확인을 위해 새로고침해 주세요."), "the refresh recommendation must explain why the teacher should refresh");
assert(index.includes("markAttendanceDeskRepliesSeen"), "manual refresh must acknowledge delivered desk replies");
assert(index.includes("refreshData(false)"), "automatic refresh must not silently dismiss a desk reply recommendation");
assert(index.includes("scheduleLoadSucceeded && attendanceManualRefreshId && attendancePendingManualRefreshId === attendanceManualRefreshId"), "a desk reply recommendation must clear only after its own manual schedule refresh succeeds");
assert(index.includes("!scheduleLoadSucceeded && attendanceManualRefreshId && attendancePendingManualRefreshId === attendanceManualRefreshId"), "a failed manual schedule refresh must preserve the desk reply recommendation for another attempt");
assert(index.includes("liveTimetableAttendanceReports"), "attendance reports must use the realtime Firestore channel");
assert(index.includes("liveTimetableAttendanceNotifications"), "desk replies must use a separate per-teacher realtime notification channel");
assert(!index.includes("관리자에게 학생 권한 매핑을 요청해 주세요"), "attendance submission errors must not direct teachers to request an unnecessary student mapping");
assert(index.includes('return mode === "admin" ? query : query.where("reporterUid", "==", uid);'), "the attendance history listener must retain all desk records while keeping teacher reads reporter-scoped");
assert(index.includes('.doc(attendanceReportId(context, user.uid)).get()'), "opening a composer must directly recover an older report outside the capped realtime state query");
assert(index.includes('<option value="RESOLVED">처리 완료</option>'), "the attendance history must expose resolved records");
assert(index.includes('["ADMIN", "STAFF", "DESK"].indexOf(data.role)'), "attendance inbox access must follow current Firebase user-document desk roles instead of stale claims or spreadsheet permission");
assert(!extractFunction(appScript, "resolveLiveFirebaseIdToken").includes("return \"\";\n        });"), "Firebase login failures must not silently fall back to a stale prior identity");
assert(extractFunction(appScript, "logoutTeacher").includes("auth.signOut()"), "logging out of the timetable must also sign out Firebase");
assert(index.includes("assertLiveFirebaseIdentity(res)"), "the timetable identity must be bound to the signed-in Firebase account before realtime starts");
assert(!extractFunction(appScript, "submitTeacherAttendanceReport").includes("callServer("), "attendance submission must not pass through the spreadsheet Apps Script API");

vm.runInContext(extractFunction(appScript, "recordTeacherViewAfterSuccessfulLoad"), sandbox);
vm.runInContext(extractFunction(appScript, "getTeacherViewAuditRequest"), sandbox);
vm.runInContext(extractFunction(appScript, "isTeacherDashboardExcludedName"), sandbox);
vm.runInContext(`
  globalThis.__teacherViewCalls = [];
  authState = { loggedIn: true, isMaster: false, isLookup: false, teacherName: "배유진", loginId: "teacher-1" };
  accessMode = "all";
  teacherViewLogKeys = new Set();
  callServer = function(method, args) {
    globalThis.__teacherViewCalls.push({ method: method, args: args });
    return Promise.resolve(true);
  };
  recordTeacherViewAfterSuccessfulLoad("배유진", "8/8(토)");
  recordTeacherViewAfterSuccessfulLoad("배유진", "8/8(토)");
  recordTeacherViewAfterSuccessfulLoad("김광수", "8/10(월)");
  authState.isMaster = true;
  recordTeacherViewAfterSuccessfulLoad("배유진", "8/9(일)");
  authState = { loggedIn: true, isMaster: false, isLookup: true, teacherName: "", loginId: "lookup-1" };
  recordTeacherViewAfterSuccessfulLoad("배유진", "8/9(일)");
  authState = { loggedIn: true, isMaster: true, isLookup: false, teacherName: "안준성", loginId: "admin-1" };
  recordTeacherViewAfterSuccessfulLoad("안준성", "8/9(일)");
  authState = { loggedIn: true, isMaster: false, isLookup: false, teacherName: "김광수", loginId: "teacher-2" };
  recordTeacherViewAfterSuccessfulLoad("김광수", "8/8(토)");
`, sandbox);
const teacherViewCalls = JSON.parse(vm.runInContext("JSON.stringify(globalThis.__teacherViewCalls)", sandbox));
assert.strictEqual(teacherViewCalls.length, 3, "each teacher identity, including permission-elevated teachers, must log its own viewed sheet once per page session");
assert.strictEqual(teacherViewCalls[0].method, "logTeacherView");
assert.deepStrictEqual(teacherViewCalls[0].args, ["배유진", "8/8(토)", "teacher-1"]);
assert.deepStrictEqual(teacherViewCalls[1].args, ["배유진", "8/9(일)", "teacher-1"], "schedule-management permission must not suppress a teacher's own view log");
assert.deepStrictEqual(teacherViewCalls[2].args, ["김광수", "8/8(토)", "teacher-2"], "view logging must not be limited to one teacher name");

vm.runInContext(`
  authState = { loggedIn: true, isMaster: true, isLookup: false, teacherName: "배유진", loginId: "1062218168" };
  teacherViewLogKeys = new Set();
`, sandbox);
const permissionElevatedAudit = JSON.parse(vm.runInContext("JSON.stringify(getTeacherViewAuditRequest('8/22(토)'))", sandbox));
assert.deepStrictEqual(permissionElevatedAudit, {
  teacherName: "배유진",
  loginId: "1062218168",
  sheetName: "8/22(토)",
  key: "1062218168::배유진::8/22(토)"
}, "permission-elevated teacher accounts must carry an audit identity even on a full-grid request");

const teacherAuditServerSandbox = {
  getTeacherAuthData_() {
    return { byId: {
      "1062218168": { teacherName: "배유진", isMaster: false },
      "01042327428": { teacherName: "안준성", isMaster: true }
    } };
  },
  buildLoginKeys_(value) { return [String(value || "")]; }
};
vm.createContext(teacherAuditServerSandbox);
vm.runInContext(extractFunction(server, "resolveTeacherViewAuditName_"), teacherAuditServerSandbox);
assert.strictEqual(teacherAuditServerSandbox.resolveTeacherViewAuditName_("", "1062218168"), "배유진", "the server must recover the canonical teacher name from the authenticated login id");
assert.strictEqual(teacherAuditServerSandbox.resolveTeacherViewAuditName_("배유진", "01042327428"), "", "the canonical administrator account must never create a teacher view log");
assert.strictEqual(teacherAuditServerSandbox.resolveTeacherViewAuditName_("배유진", "unknown"), "", "an unknown login id must not be accepted as a teacher audit identity");

assert(index.includes('action: "teacher_view_override_set"'), "admin override save API call is missing");
assert(index.includes("function buildEffectiveTeacherViewLogs(logs, overrides)"), "effective dashboard count helper is missing");
assert(index.includes("실제 로그로 복원"), "admin dashboard must provide a safe restore action");
assert(server.includes('DASHBOARD_ADMIN_SESSION_REQUIRED'), "admin override API must reject a missing admin session");
assert(server.includes('attachDashboardAdminSession_'), "admin login must issue a dashboard edit session");
assert(server.includes('PropertiesService.getScriptProperties().setProperty(key'), "admin sessions must have a durable server-side source of truth");
assert(server.includes('var raw = String(properties.getProperty(key)'), "admin sessions must recover after best-effort cache eviction");
assert(index.includes('function refreshDashboardAdminSession()'), "expired admin dashboard sessions must be refreshable from the live Firebase login");
assert(index.includes('function withDashboardAdminSession(operation)'), "dashboard reads and writes must share one session-retry path");
assert(/withDashboardAdminSession\(function\(token\)\s*\{\s*return callServer\('getTeacherDashboardMonth',\s*\[month,\s*token\]\)/.test(index), "dashboard opening must retry with a refreshed admin session");
assert(index.includes("return callServer('setTeacherViewOverride', [teacherName, sheetName, state, state === 'viewed' ? count : 0, token]);"), "dashboard edits must retry with a refreshed admin session");

const durableSessionProperties = {};
const durableSessionCache = {};
let durableUuidCounter = 0;
const durableSessionSandbox = {
  DASHBOARD_ADMIN_SESSION_PREFIX: "TEACHER_DASHBOARD_ADMIN_SESSION_V1_",
  DASHBOARD_ADMIN_SESSION_TTL_SECONDS: 86400,
  DASHBOARD_ADMIN_SESSION_CACHE_TTL_SECONDS: 21600,
  Date,
  JSON,
  Object,
  Math,
  isFinite,
  normalizeLoginId_(value) { return String(value || "").replace(/\D/g, ""); },
  Utilities: { getUuid() { durableUuidCounter += 1; return String(durableUuidCounter).padStart(32, "a"); } },
  CacheService: { getScriptCache() { return {
    put(key, value) { durableSessionCache[key] = value; },
    get(key) { return durableSessionCache[key] || null; }
  }; } },
  PropertiesService: { getScriptProperties() { return {
    setProperty(key, value) { durableSessionProperties[key] = value; },
    getProperty(key) { return durableSessionProperties[key] || null; },
    getProperties() { return Object.assign({}, durableSessionProperties); },
    deleteProperty(key) { delete durableSessionProperties[key]; }
  }; } }
};
vm.createContext(durableSessionSandbox);
vm.runInContext(extractFunction(server, "cleanupExpiredDashboardAdminSessions_"), durableSessionSandbox);
vm.runInContext(extractFunction(server, "issueDashboardAdminSession_"), durableSessionSandbox);
vm.runInContext(extractFunction(server, "getDashboardAdminSessionLogin_"), durableSessionSandbox);
const durableToken = durableSessionSandbox.issueDashboardAdminSession_("010-4232-7428");
assert.strictEqual(durableToken.length, 64, "admin session token shape must remain unchanged");
Object.keys(durableSessionCache).forEach((key) => { delete durableSessionCache[key]; });
assert.strictEqual(durableSessionSandbox.getDashboardAdminSessionLogin_(durableToken), "01042327428", "admin session must survive CacheService eviction via ScriptProperties");

const sourceLogs = [
  { viewedAt: "2026-08-08 09:00:00", teacherName: "배유진", sheetName: "8/8(토)", loginId: "teacher-1" },
  { viewedAt: "2026-08-08 09:10:00", teacherName: "배유진", sheetName: "8/8(토)", loginId: "teacher-1" },
  { viewedAt: "2026-08-08 09:20:00", teacherName: "김광수", sheetName: "8/8(토)", loginId: "teacher-2" }
];
const effectiveLogs = sandbox.buildEffectiveTeacherViewLogs(sourceLogs, [
  { teacherName: "배유진T", sheetName: "8/8(토)", state: "viewed", count: 3, updatedAt: "2026-08-08 12:00:00", updatedBy: "admin" },
  { teacherName: "김광수", sheetName: "8/8(토)", state: "missing", count: 0, updatedAt: "2026-08-08 12:00:00", updatedBy: "admin" }
]);
assert.strictEqual(effectiveLogs.filter((item) => item.teacherName === "배유진" && item.sheetName === "8/8(토)").length, 3, "manual viewed count must replace raw count exactly");
assert.strictEqual(effectiveLogs.filter((item) => item.teacherName === "김광수" && item.sheetName === "8/8(토)").length, 0, "manual missing state must remove the effective view count");
assert(effectiveLogs.filter((item) => item.teacherName === "배유진").every((item) => item.isManualOverride), "manual count must remain distinguishable from raw logs");

vm.runInContext(`
  currentSheetName = "8/8(토)";
  teacherDashboardSelectedDate="2026-08-08"; teacherDashboardHistoryDate=currentSheetName;
  teacherDashboardEditMode = true;
  authState = { loggedIn: true, isMaster: true, isLookup: false, teacherName: "", loginId: "admin", dashboardAdminToken: "session-token" };
  teacherViewOverridesCache = [{ teacherName: "배유진", sheetName: "8/8(토)", state: "missing", count: 0, updatedAt: "2026-08-08 12:00:00", updatedBy: "admin" }];
`, sandbox);
const dashboardDay = {sheets:{"2026-08-08":"8/8(토)"},rosters:{"2026-08-08":{"배유진":{subjects:{"국어":1}}}},counts:{},subjects:{},failed:new Set()};
const adminDashboardCard = sandbox.renderReadDay(dashboardDay,"");
assert(adminDashboardCard.includes("관리자 조정"), "manual state must be visible to administrators");
assert(adminDashboardCard.includes("teacher-log-adjust-panel"), "admin dashboard must expose direct adjustment controls");
assert(adminDashboardCard.includes("실제 로그로 복원"), "admin dashboard must make rollback explicit");
vm.runInContext("authState.isMaster = false;", sandbox);
const teacherDashboardCard = sandbox.renderReadDay(dashboardDay,"");
assert(!teacherDashboardCard.includes("teacher-log-adjust-panel"), "non-admin dashboards must not render adjustment controls");

assert(server.includes('if (!logTeacherView_(logTeacher, logSheet, logLoginId))'), "server must expose a failed log write to the client");
const logApiSandbox = {
  isApiAuthorized_() { return true; },
  jsonOutput_(payload) { return payload; },
  logTeacherView_() { return false; }
};
vm.createContext(logApiSandbox);
logApiSandbox.Utilities = { getUuid: () => 'fixture-request' };
logApiSandbox.console = { log() {} };
vm.runInContext(extractFunction(server, "dispatchApiRequest_"), logApiSandbox);
vm.runInContext(extractFunction(server, "measureScheduleStage_"), logApiSandbox);
vm.runInContext(extractFunction(server, "handleApiRequest_"), logApiSandbox);
const failedLogResponse = JSON.parse(JSON.stringify(logApiSandbox.handleApiRequest_({
  action: "teacher_view_log", teacher: "배유진", sheet: "8/8(토)", loginId: "teacher-1"
})));
assert.deepStrictEqual(failedLogResponse, { ok: false, error: "LOG_SAVE_FAILED" }, "a failed write must make the client retryable");
logApiSandbox.logTeacherView_ = function() { return true; };
const savedLogResponse = JSON.parse(JSON.stringify(logApiSandbox.handleApiRequest_({
  action: "teacher_view_log", teacher: "배유진", sheet: "8/8(토)", loginId: "teacher-1"
})));
assert.deepStrictEqual(savedLogResponse, { ok: true }, "a successful write must preserve the normal response");

let atomicGridLog = null;
logApiSandbox.getFixedGridData = function(sheetName) {
  return { headers: ["1강의실"], grid: {}, version: "test" };
};
logApiSandbox.resolveTeacherViewAuditName_ = function(requestedTeacher, loginId) {
  return loginId === "1062218168" ? "배유진" : "";
};
logApiSandbox.logTeacherView_ = function(teacherName, sheetName, loginId) {
  atomicGridLog = { teacherName, sheetName, loginId };
  return true;
};
const atomicGridResponse = JSON.parse(JSON.stringify(logApiSandbox.handleApiRequest_({
  action: "grid", sheet: "8/22(토)", lite: "0", auditLoginId: "1062218168"
})));
assert.strictEqual(atomicGridResponse.ok, true, "the timetable grid must still load while recording its view");
assert.strictEqual(atomicGridResponse.viewLogged, true, "the grid response must confirm the durable log write");
assert.deepStrictEqual(atomicGridLog, {
  teacherName: "배유진",
  sheetName: "8/22(토)",
  loginId: "1062218168"
}, "the same successful grid request must persist the canonical teacher view");

logApiSandbox.getDashboardAdminSessionLogin_ = function() { return ""; };
const deniedOverrideResponse = JSON.parse(JSON.stringify(logApiSandbox.handleApiRequest_({
  action: "teacher_view_override_set", teacher: "배유진", sheet: "8/8(토)", state: "viewed", count: "2", adminToken: "invalid"
})));
assert.deepStrictEqual(deniedOverrideResponse, { ok: false, error: "DASHBOARD_ADMIN_SESSION_REQUIRED" }, "override writes must require a server-validated admin session");
logApiSandbox.getDashboardAdminSessionLogin_ = function() { return "admin"; };
logApiSandbox.setTeacherViewOverride_ = function(sheetName, teacherName, state, count, editor) {
  return { sheetName, teacherName, state, count, updatedBy: editor };
};
const savedOverrideResponse = JSON.parse(JSON.stringify(logApiSandbox.handleApiRequest_({
  action: "teacher_view_override_set", teacher: "배유진", sheet: "8/8(토)", state: "viewed", count: "2", adminToken: "valid"
})));
assert.deepStrictEqual(savedOverrideResponse, {
  ok: true,
  override: { sheetName: "8/8(토)", teacherName: "배유진", state: "viewed", count: 2, updatedBy: "admin" }
}, "server must persist a validated admin adjustment");

const legacyNames = extractFunction(server, "getLegacyTeacherNamesForAuth_");
assert(!/\bbreak\s*;/.test(legacyNames), "teacher list must scan every row");
assert(legacyNames.includes("teacherNames.sort()"), "teacher list must be stable");
const legacyAuth = extractFunction(server, "authenticateTeacher");
assert(legacyAuth.includes("matchedAccount"), "authentication must defer return until all names are collected");

const boundaryGrid = {
  headers: ["1강의실"],
  grid: {
    8: [["개별 수학 박선생T", "아침학생 세화고1 정규"]],
    9: [["개별 수학 박선생T", "아침학생 세화고1 정규"]],
    22: [["1:1 영어 이선생T", "야간학생 반포고2 정규"]],
    23: [["1:1 영어 이선생T", "야간학생 반포고2 정규"]]
  }
};
sandbox.boundaryGrid = boundaryGrid;
vm.runInContext("lastData = boundaryGrid; currentSheetName = '8/5(수)'; buildStudentImageMap();", sandbox);
const morningCard = vm.runInContext("buildStudentCardViewModel('아침학생')", sandbox);
const lateCard = vm.runInContext("buildStudentCardViewModel('야간학생')", sandbox);
assert.strictEqual(morningCard.timelineRows[0].start, 8, "student card must start an early class at 08:00");
assert.strictEqual(morningCard.timelineRows[0].end, 10, "student card must merge the 08:00-10:00 class");
assert.strictEqual(lateCard.timelineRows[0].start, 22, "student card must start a late class at 22:00");
assert.strictEqual(lateCard.timelineRows[0].end, 24, "student card must include the 23:00-24:00 slot");
assert.strictEqual(vm.runInContext("formatTime(24)", sandbox), "오전 12:00", "midnight export label must be correct");
assert.strictEqual(vm.runInContext("hasVisibleScheduleStudentsAtHour(boundaryGrid, 9)", sandbox), true, "a real 09:00 class must override the summary-row hide toggle");

const automaticMemos = sandbox.buildSlmsOperationMemoItems([
  { __id: "common", date: "2026-08-18", target: "용강중 공통", eventName: "개학식", eventType: "기타 일정" },
  { __id: "grade", startDate: "2026-08-18", endDate: "2026-08-19", targetSchool: "서울고", targetGrade: "2학년", title: "개학식" },
  { __id: "outside", date: "2026-08-20", school: "서초고", grade: "전체", eventName: "개학식" },
  { __id: "duplicate", date: "2026-08-18", school: "용강중", grade: "전학년", eventName: "개학식", eventType: "기타 일정" },
  { __id: "edited", date: "2026-08-13", isoDate: "2026-08-18", endDate: "2026-08-13", endIsoDate: "", school: "수도여고", grade: "공통", eventName: "여름방학", eventType: "개학식", title: "개학식", note: "" },
  { __id: "vacation", date: "2026-07-21", isoDate: "2026-07-21", endDate: "2026-08-21", endIsoDate: "2026-08-21", target: "수도여고", eventName: "여름방학", eventType: "여름방학", title: "여름방학", note: "8/21(금) 등교" }
], "2026-08-18");
assert.strictEqual(automaticMemos.length, 3, "same-date S-LMS school events must be included and duplicates removed");
assert.strictEqual(automaticMemos[0].target_school, "용강중", "automatic memo must retain its school");
assert.strictEqual(automaticMemos[0].target_grade, "", "common school events must apply to every grade");
assert.strictEqual(automaticMemos[0].read_only, true, "S-LMS memos must be read-only");
assert.strictEqual(automaticMemos[1].target_grade, "2", "grade-specific events must retain their numeric grade");
assert.strictEqual(automaticMemos[2].date_key, "2026-08-18", "S-LMS isoDate must override a stale legacy date");
assert.strictEqual(automaticMemos[2].message, "개학식", "S-LMS eventType must override a stale legacy eventName");
assert.strictEqual(sandbox.buildSlmsOperationMemoItems([{ date: "2026-08-13", isoDate: "2026-08-18", school: "수도여고", eventName: "여름방학", eventType: "개학식" }], "2026-08-13").length, 0, "an edited S-LMS event must not appear on its stale legacy date");
assert.strictEqual(sandbox.buildSlmsOperationMemoItems([{ date: "2026-07-21", isoDate: "2026-07-21", endDate: "2026-08-21", endIsoDate: "2026-08-21", target: "수도여고", eventName: "여름방학", eventType: "여름방학" }], "2026-08-13").length, 0, "a ranged S-LMS vacation must not repeat as a warning on every day in the range");
const retainedAutomatic = sandbox.resolveOperationMemoSourceItems({ items: [], error: new Error("temporary") }, automaticMemos, true);
assert.strictEqual(retainedAutomatic.length, 3, "a same-date source failure must retain the last successful automatic items");
assert.strictEqual(sandbox.resolveOperationMemoSourceItems({ items: [], error: new Error("temporary") }, automaticMemos, false).length, 0, "a new date must not leak stale automatic items");
assert(index.includes("S-LMS 자동") && index.includes("읽기 전용") && index.includes("전학년"), "automatic memo source and coverage labels must remain visible");
assert(index.includes('id="operationMemoSchoolWarningToggle"') && index.includes("학교 일정 경고"), "operation memo modal must expose the school warning toggle");
assert(index.includes("aria-pressed=\"true\"") && index.includes('button.setAttribute(\'aria-label\', "학교 일정 경고 "'), "school warning toggle must expose its state and action accessibly");

const preferenceStorage = new Map();
sandbox.localStorage = {
  getItem(key) { return preferenceStorage.has(key) ? preferenceStorage.get(key) : null; },
  setItem(key, value) { preferenceStorage.set(key, String(value)); },
  removeItem(key) { preferenceStorage.delete(key); }
};
sandbox.saveSheetNamesCache(["8/18(화)", "8/19(수)"]);
assert.deepStrictEqual(Array.from(sandbox.loadSheetNamesCache()), ["8/18(화)", "8/19(수)"], "a recent successful sheet list must be recoverable");
preferenceStorage.set("sedu_sheet_names_cache_v1", JSON.stringify({
  savedAt: Date.now() - (8 * 24 * 60 * 60 * 1000),
  names: ["오래된 목록"]
}));
assert.strictEqual(sandbox.loadSheetNamesCache().length, 0, "an expired sheet list must not be used as current navigation data");
preferenceStorage.set("sedu_sheet_names_cache_v1", "not-json");
assert.strictEqual(sandbox.loadSheetNamesCache().length, 0, "a corrupt sheet list cache must fail closed");
sandbox.testOperationMemoItems = automaticMemos.concat([
  { id: "manual-school", type: "school", target_school: "서울고", target_grade: "2", message: "수기 확인", active: true }
]);
vm.runInContext("operationMemoState.items = testOperationMemoItems", sandbox);
assert.strictEqual(sandbox.areOperationMemoSchoolWarningsVisible(), true, "school warnings must default to visible");
assert.strictEqual(sandbox.getVisibleOperationMemoItems().length, 4, "default view must include automatic and manual memos");
preferenceStorage.set("sedu_operation_memo_school_warnings_visible_v1", "false");
assert.strictEqual(sandbox.areOperationMemoSchoolWarningsVisible(), false, "stored off preference must remain off after state reads");
assert.strictEqual(sandbox.getVisibleOperationMemoItems().length, 1, "off preference must hide only automatic school events");
assert.strictEqual(sandbox.getVisibleOperationMemoItems()[0].id, "manual-school", "manual operation memos must remain visible when school warnings are off");

let exportedRows = null;
sandbox.XLSX = {
  utils: {
    json_to_sheet(rows) { exportedRows = rows; return { "!ref": "A1:J3" }; },
    book_new() { return {}; },
    book_append_sheet() {}
  },
  writeFile() {}
};
// Fresh server-read orchestration is covered by export-freshness-test.cjs.
vm.runInContext("writeScheduleToExcel(lastData, currentSheetName)", sandbox);
assert(exportedRows.some((row) => row["이름"] === "아침학생" && row["시작"] === "오전 8:00" && row["종료"] === "오전 10:00" && row["시간"] === 2), "timesheet must include and merge 08:00-10:00");
assert(exportedRows.some((row) => row["이름"] === "야간학생" && row["시작"] === "오후 10:00" && row["종료"] === "오전 12:00" && row["시간"] === 2), "timesheet must include and merge 22:00-24:00");

const serverSandbox = {
  Utilities: {
    DigestAlgorithm: { SHA_256: "sha256" }, Charset: { UTF_8: "utf8" },
    computeDigest(algorithm, value) { return Array.from(require("crypto").createHash(algorithm).update(value).digest()); }
  },
  CacheService: { getScriptCache() { return { get() { return null; }, put() {} }; } },
  SpreadsheetApp: {
    getActiveSpreadsheet() {
      return {
        getSheetByName() {
          const values = [
            ["", "1강의실"],
            ["오전 8:00", "개별 수학 박선생T"],
            ["~ 9:00", "아침학생 세화고1 정규"],
            ["오전 9:00", "개별 영어 최선생T"],
            ["~ 10:00", "오전학생 세화고2 정규"],
            ["오전 11:00 ~ 오후 12:00", "개별 국어 김선생T"],
            ["", "낮학생 반포고1 정규"],
            ["오후 8:00", "개별 과학 정선생T"],
            ["~ 9:00", "저녁학생 서초고2 정규"],
            ["오후 11:00 ~ 오전 12:00", "1:1 영어 이선생T"],
            ["", "야간학생 반포고2 정규"]
          ];
          return {
            getDataRange() { return { getDisplayValues() { return values; } }; },
            getLastRow() { return values.length; },
            getLastColumn() { return values[0].length; },
            getRange() { return { getDisplayValue() { return ""; } }; }
          };
        }
      };
    }
  }
};
vm.createContext(serverSandbox);
serverScript.runInContext(serverSandbox, { timeout: 2000 });
const parsedBoundary = serverSandbox.getFixedGridData("8/5(수)", true);
assert(parsedBoundary.grid[8][0].some((item) => item.includes("아침학생")), "server parser must retain the 08:00 block");
assert(parsedBoundary.grid[9][0].some((item) => item.includes("오전학생")), "server parser must retain the 09:00 block");
assert(!parsedBoundary.grid[9][0].some((item) => item.includes("저녁학생")), "an evening range end must not move students into the morning slot");
assert(parsedBoundary.grid[11][0].some((item) => item.includes("낮학생")), "server parser must use the first meridiem in a mixed AM/PM range");
assert(parsedBoundary.grid[20][0].some((item) => item.includes("저녁학생")), "server parser must keep evening students with their evening teacher");
assert(parsedBoundary.grid[23][0].some((item) => item.includes("야간학생")), "server parser must retain the 23:00 block");
const liteBoundary = serverSandbox.toLitePayload_(parsedBoundary);
assert(liteBoundary.rows.some((row) => row.hour === 8), "lite API must include 08:00 rows");
assert(liteBoundary.rows.some((row) => row.hour === 23), "lite API must include 23:00 rows");

assert(!/for\s*\(var\s+(?:h|hour|hh|sh|t|time)\s*=\s*9\s*;[^\n]*<=\s*23/.test(index), "client schedule consumers must not retain the old 09:00-23:00 range");
assert(!/for\s*\(var\s+h\s*=\s*9\s*;[^\n]*<=\s*23/.test(server), "server schedule consumers must not retain the old 09:00-23:00 range");

assert(index.includes('id="attendanceInboxRefresh"') && /function refreshAttendanceInbox\(button(?:, resultOverride)?\)/.test(index), "attendance inbox must provide a scoped manual refresh");
assert(index.includes('value="RESOLVED">처리 완료') && index.includes("전체 기록"), "attendance inbox must retain and expose completed records");
assert(index.includes('title.textContent = isDesk ? "출결 전달함 · 데스크" : "내 출결 전달함"'), "attendance inbox must adapt to desk and teacher roles");
assert(index.includes('["ADMIN", "STAFF", "DESK"].indexOf(data.role)'), "desk and staff roles must receive attendance processing mode");
assert(index.includes("if (attendanceInboxBtn) attendanceInboxBtn.style.display = '';"), "signed-in teachers must be able to open their sent attendance records");
assert(index.includes('id="absenceNoticeBtn"') && index.includes("setToolbarButtonDisplay(absenceNoticeBtn, 'none')"), "teacher accounts must hide the absence notice toolbar action");
assert(index.includes('id="attendanceReportBtn"') && index.includes("setToolbarButtonDisplay(attendanceReportBtn, 'none')"), "teacher accounts must hide the attendance summary toolbar action");
assert(index.includes('id="attendanceInboxChatTab"') && index.includes('id="attendanceInboxDatabaseTab"'), "desk inbox must provide chat and database subviews");
assert(index.includes('attendanceInboxView === "database"') && index.includes("renderAttendanceInboxDatabase(visible)"), "database subview must render only through the desk-aware inbox path");
assert(index.includes("attendance-chat-message is-teacher") && index.includes("attendance-chat-message is-desk"), "attendance records must render as two-sided conversations");
assert(index.includes("attendanceTeacherLabelHtml(report)") && index.includes("attendanceTeacherTone(label)"), "teacher names must use stable distinct labels");
assert(index.includes('id="attendanceInboxDateNav"') && index.includes("function renderAttendanceInboxDateNav(reports)"), "attendance inbox must provide a shared horizontal date navigator");
assert(index.includes('attendanceInboxSelectedDateKey = attendanceLocalDateKey(new Date())') && index.includes('nav.scrollLeft = todayButton ? todayButton.offsetLeft : 0'), "date navigator must open with today at the left edge while retaining past dates before it");
assert(!extractFunction(index, "selectAttendanceInboxDate").includes('scrollIntoView') && !extractFunction(index, "selectAttendanceInboxDate").includes('scrollTo'), "date selection must preserve the user's scroll position, without moving the document");
assert(index.includes('return (date.getMonth() + 1) + "/" + date.getDate() + "(" + weekdays[date.getDay()] + ")"'), "date navigator must render M/D(day) labels");
assert(index.includes('var dateReports = reports.filter(function(report) { return attendanceReportDateKey(report) === attendanceInboxSelectedDateKey; })'), "both attendance views must filter records by selected lesson date");
assert(index.includes(".attendance-db-table .attendance-teacher-label, .attendance-db-table .attendance-status-badge") && index.includes("table-layout:fixed"), "database labels must fit rectangular fixed-layout cells");
assert(index.includes("attendance-teacher-name") && index.includes("text-overflow:ellipsis"), "long teacher names must remain inside their label cell");
["강사명", "학생명", "학교·학년", "전달 내용", "처리 상태", "수업 시간", "전달 시각"].forEach((heading) => {
  assert(index.includes("<th>" + heading + "</th>"), "attendance database missing heading: " + heading);
});
["present", "late", "absent", "planned", "change", "other"].forEach((statusClass) => {
  assert(index.includes("attendance-status-" + statusClass), "missing attendance status treatment: " + statusClass);
});
assert(index.includes("attendanceStatusBadgeHtml(report.status)"), "stored attendance records must retain status icons and colors");

console.log("review checks passed");
