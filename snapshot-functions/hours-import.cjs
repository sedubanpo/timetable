// Pure sedu-intranet import rules. Rebuild with scripts/sync-hours-adapters.cjs.
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// <stdin>
var stdin_exports = {};
__export(stdin_exports, {
  attendanceLabels: () => attendanceLabels,
  dailyLesson: () => dailyLesson,
  dailySavePayload: () => dailySavePayload,
  diagnoseAttendance: () => diagnoseAttendance,
  fingerprint: () => fingerprint,
  importChanged: () => importChanged,
  isNonStudent: () => isNonStudent,
  matchTeacher: () => matchTeacher,
  mergeCourse: () => mergeCourse,
  mergeTeacher: () => mergeTeacher,
  policy: () => policy,
  readTimesheetRows: () => readTimesheetRows,
  referenceMonth: () => referenceMonth,
  reimportTarget: () => reimportTarget,
  resolveStoredOrigins: () => resolveStoredOrigins,
  reviewIssues: () => reviewIssues,
  timeSpan: () => timeSpan
});
module.exports = __toCommonJS(stdin_exports);

// functions/lessonTime.js
function lessonClockMinutes(value, allowEndOfDay = false) {
  if (allowEndOfDay && value === "24:00") return 1440;
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}
function lessonTimeSpan(start, end) {
  const a = lessonClockMinutes(start), b = lessonClockMinutes(end, true);
  return a !== null && b !== null && b > a ? b - a : null;
}

// functions/feeMerge.js
var feeClassKey = (value) => String(value || "").trim().replace(/\s+/g, "").replace(/-?\d+(?:\.\d+)?h$/i, "").replace(/\(([^)]+)\)/g, "-$1").replace(/개별정규/g, "개별").replace(/T(?=-|$)/gi, "").replace(/--+/g, "-");
function mergeTeacher(value) {
  return String(value || "").trim().replace(/\s+/g, "").replace(/T$/i, "");
}
function mergeCourse(lesson) {
  const teacher = mergeTeacher(lesson?.teacher);
  let value = String(lesson?.className || "").trim();
  if (teacher) {
    const escaped = teacher.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    value = value.replace(new RegExp(`\\(${escaped}T?\\)`, "gi"), "").replace(new RegExp(`(?:^|[-\\s])${escaped}T?(?=[-\\s]|$)`, "gi"), "-");
  }
  const course2 = feeClassKey(value).replace(/(?:-|\s)?\d+(?:\.\d+)?시간$/i, "").replace(/[\s_]+/g, "-").replace(/--+/g, "-").replace(/^-|-$/g, "");
  return course2.replace(/^(국어|영어|수학|과학|사회)(개별|1:1|2:1|3:1)/, "$1-$2");
}

// src/attendanceNames.ts
function attendanceIdentity(status) {
  return status === "당취보충" ? "보충" : status;
}

// src/domain.ts
function fingerprint(l, identity2) {
  return JSON.stringify([
    identity2,
    l.date,
    l.className,
    l.teacher,
    l.start,
    l.end,
    attendanceIdentity(l.status),
    l.sourceMinutes
  ]);
}
function policy(kind, sourceMinutes) {
  return {
    billMinutes: ["absence", "cancelMakeup", "lateMakeup", "free"].includes(
      kind
    ) ? 0 : kind === "late" || kind === "study" ? null : sourceMinutes,
    payMinutes: ["cancel", "absence"].includes(kind) ? 0 : sourceMinutes
  };
}
function timeSpan(start, end) {
  return lessonTimeSpan(start, end);
}

// functions/importNote.js
function noteOrigin(lesson) {
  const text = String(lesson.note || "");
  if (!/보강|보충/.test(text) && !["absenceMakeup", "cancelMakeup"].includes(lesson.kind) || uncertain(text)) return null;
  const refs = /* @__PURE__ */ new Map();
  const advance = /(?:사전|미리|선)\s*(?:보강|보충)/.test(text);
  const date = /(?<![\d:])(?:(?:(20\d\d)[./-])?(\d{1,2})\s*(?:[/월.]|-(?=\d{1,2}(?![:\d])))\s*(\d{1,2})(?![:\d])\s*일?|(\d{1,2})\s*일)(?:\s*\(([월화수목금토일])\))?/g;
  for (const m of text.matchAll(date)) {
    const after = text.slice(m.index + m[0].length), before = text.slice(0, m.index);
    const explicit = after.match(/^\s*(당일\s*취소|당취|결석(?:\s*예고)?|결예)/);
    if (!explicit && !/^\s*(?:분\s*|에\s*대한\s*)?(?:사전\s*|미리\s*)?(?:보강|보충)/.test(after) && !/(?:원수업|결석일|당취일|보강|보충)\s*[:：]?\s*$/.test(before)) continue;
    const kind = explicit ? /당/.test(explicit[1]) ? "cancel" : "absence" : void 0;
    const [baseYear, baseMonth, baseDay] = lesson.date.split("-").map(Number);
    const dayNumber = Number(m[3] || m[4]);
    let year = Number(m[1] || baseYear), month = Number(m[2] || baseMonth);
    if (!m[2] && advance && dayNumber < baseDay) {
      if (++month === 13) {
        month = 1;
        year++;
      }
    }
    if (m[2] && !m[1]) {
      const monthDelta = month - baseMonth;
      if (advance && monthDelta < 0) year++;
      else if (!advance && (kind === "absence" || lesson.kind === "absenceMakeup")) {
        if (monthDelta > 6) year--;
        if (monthDelta < -6) year++;
      } else if (!advance && (month > baseMonth || month === baseMonth && dayNumber > baseDay)) year--;
    }
    const day = [year, String(month).padStart(2, "0"), String(dayNumber).padStart(2, "0")].join("-");
    const d = /* @__PURE__ */ new Date(day + "T00:00:00Z");
    if (!Number.isFinite(+d) || d.toISOString().slice(0, 10) !== day || m[5] && "일월화수목금토"[d.getUTCDay()] !== m[5] || day > lesson.date && (kind === "cancel" || !advance && kind !== "absence" && lesson.kind !== "absenceMakeup") || advance && day < lesson.date) return null;
    refs.set(day + "|" + kind, { date: day, kind });
  }
  return refs.size === 1 ? [...refs.values()][0] : null;
}
function uncertain(text) {
  return /아님|아니|미정|예정|추후|예정일|문의|취소됨|보[강충]\s*(?:취소|없|여부)|별도\s*청구|추가\s*청구/.test(text.replace(/(?:도착|등원)\s*예정/g, ""));
}
function importMakeup(lesson, originalKinds = []) {
  if (!["regular", "late", "cancelMakeup", "absenceMakeup"].includes(lesson.kind)) return null;
  const text = lesson.note || "", status = lesson.status;
  if (uncertain(text) || /무료|지각\s*보충|프리|(?:일부|나머지|마지막|처음)\s*\d*\s*(?:분|시간)?\s*(?:보강|보충)/.test(text)) return null;
  const portion = text.match(/(\d+(?:\.\d+)?)\s*(시간|분)\s*(?:결석|당취)?\s*(?:보강|보충)|(?:결석|당취)?(?:보강|보충)\s*(\d+(?:\.\d+)?)\s*(시간|분)/);
  if (portion && Number(portion[1] || portion[3]) * ((portion[2] || portion[4]) === "시간" ? 60 : 1) !== lesson.sourceMinutes) return null;
  const ref = noteOrigin(lesson);
  if (!/보강|보충/.test(text + " " + status) && !["cancelMakeup", "absenceMakeup"].includes(lesson.kind)) return null;
  if (ref?.kind) return ref.kind === "cancel" ? "cancelMakeup" : "absenceMakeup";
  if (ref && originalKinds.length === 1) return originalKinds[0] === "cancel" ? "cancelMakeup" : "absenceMakeup";
  const words = status + " " + text;
  const cancel = /당(?:일\s*취소|취)\s*(?:보충|보강)/.test(words), absence = /결석\s*(?:보충|보강)/.test(words);
  if (cancel !== absence) return cancel ? "cancelMakeup" : "absenceMakeup";
  return null;
}

// functions/importReviewMemo.js
var rescheduledLessonMemo = (text) => /(?:기존|원래).{0,90}(?:오늘만|변경|옮[겨김]|수정)|(?:시간|일정)\s*(?:변경|이동)\s*(?:확정|하여|으로|완료)/su.test(text);
var separateLessonMemo = (text) => /(?:별도|별개|다른)\s*수업|(?:추가\s*(?:수업|진행)|(?:주간|수업)\s*추가)|미진행.{0,25}(?:보충|보강)/su.test(text);

// src/importSchedule.ts
var minutes = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
var clock = (n) => String(Math.floor(n / 60)).padStart(2, "0") + ":" + String(n % 60).padStart(2, "0");
function statedTimes(note, start, end, date) {
  if (separateLessonMemo(note) || rescheduledLessonMemo(note)) return null;
  const found = /* @__PURE__ */ new Map();
  const normalized2 = note.replace(/(\d{1,2})\s*시\s*(?:(\d{1,2})\s*분|(반))?/g, (_, h, m, half) => h + ":" + (half ? "30" : (m || "0").padStart(2, "0")));
  const [year, month, day] = date.split("-").map(Number);
  const clauses = normalized2.split(/[,;\n]|\s+\/\s+/).filter((clause) => !Array.from(clause.matchAll(/(?<![\d:])(?:(20\d{2})[./-])?(\d{1,2})\s*[/.월]\s*(\d{1,2})(?!\d)/g)).some((m) => m[1] && Number(m[1]) !== year || Number(m[2]) !== month || Number(m[3]) !== day));
  for (const clause of clauses) {
    if (/등원|도착|지각|퇴원|하원|예정|미정|기존|원래|지난|원수업|다음/.test(clause)) continue;
    for (const m of clause.matchAll(/(?<![\d:])(\d{1,2}):(\d{2})\s*(?:[-~–～]|부터)\s*(\d{1,2}):(\d{2})(?!\d)/g)) {
      let a = Number(m[1]), b = Number(m[3]);
      if (a < 12 && b <= 12 && minutes(start) >= 720) {
        a += 12;
        if (b < 12) b += 12;
      }
      if (a > 23 || b > 24 || +m[2] > 59 || +m[4] > 59 || b === 24 && +m[4] !== 0) continue;
      const pair = [clock(a * 60 + +m[2]), clock(b * 60 + +m[4])];
      if (pair[0] !== start && !["00", "30"].includes(m[2]) && timeSpan(...pair) !== timeSpan(start, end)) continue;
      if (pair[0] < pair[1]) found.set(pair.join("-"), pair);
    }
  }
  if (!found.size) {
    for (const clause of clauses) {
      if (/등원|도착|지각|하원|원수업|기존|예정|미정/.test(clause)) continue;
      const point = clause.match(/(?:^|\s)(\d{1,2}):([0-5]\d)\s*(?:수업\s*)?종료/);
      if (point) {
        let hour = +point[1];
        if (hour < 12 && minutes(start) >= 720) hour += 12;
        const value = clock(hour * 60 + +point[2]);
        const pair = [start, value];
        if ((timeSpan(...pair) ?? 0) > 0) found.set(pair.join("-"), pair);
      }
    }
  }
  if (found.size) return found.size === 1 ? [...found.values()][0] : null;
  if (!/등원|도착|지각|예정|미정/.test(note)) {
    const offset = clauses.join(" ").match(/(?:수업\s*)?30분\s*(연장|단축)/);
    if (offset) {
      const n = minutes(end) + (offset[1] === "연장" ? 30 : -30);
      if (n > minutes(start) && n <= 1440) return [start, clock(n)];
    }
  }
  return null;
}
function normalizeImportedRows(rows) {
  const buckets = /* @__PURE__ */ new Map(), originals = /* @__PURE__ */ new Map();
  const course2 = (r) => JSON.stringify([r.candidate, r.lesson.teacher, r.lesson.className]);
  for (const r of rows) {
    const l = r.lesson;
    if (!r.errors.length && ["cancel", "absence"].includes(l.kind)) {
      const k = course2(r) + l.date, set = originals.get(k) || /* @__PURE__ */ new Set();
      set.add(l.kind);
      originals.set(k, set);
    }
  }
  for (const r of rows) {
    const l = r.lesson, ref = noteOrigin(l);
    const kind = importMakeup(l, ref ? [...originals.get(course2(r) + ref.date) || []] : []);
    if (kind) {
      l.kind = kind;
      l.status = kind === "cancelMakeup" ? "당취보충" : "결석보강";
      if (!l.sourceMinutes) l.sourceMinutes = timeSpan(l.start, l.end) || 0;
      Object.assign(l, policy(kind, l.sourceMinutes));
    } else if (/보강|보충/.test(l.note) && ["regular", "late"].includes(l.kind)) l.warnings.push("보강 유형·원수업 확인");
    const k = course2(r) + l.date, group = buckets.get(k) || [];
    group.push(r);
    buckets.set(k, group);
  }
  const result = [];
  for (const group of buckets.values()) {
    group.sort((a, b) => a.lesson.start.localeCompare(b.lesson.start) || a.lesson.sourceRow - b.lesson.sourceRow);
    const noteSplit = /* @__PURE__ */ new Set();
    let run = [];
    const finish = () => {
      if (new Set(run.map((r) => r.lesson.note)).size > 1) for (const r of run) noteSplit.add(r);
      run = [];
    };
    for (const r of group) {
      const prior = run.at(-1)?.lesson;
      if (prior && (prior.end !== r.lesson.start || prior.kind !== r.lesson.kind || prior.status !== r.lesson.status)) finish();
      run.push(r);
    }
    finish();
    const merged = [];
    for (const r of group) {
      const prev = merged.at(-1), l = r.lesson, p = prev?.lesson;
      const contract = l.className.match(/[-\s](\d+(?:\.\d+)?)\s*(?:h|시간)$/i);
      const notes = [p?.note, l.note].filter(Boolean).join("\n");
      const previousTimes = p && statedTimes(p.note, p.start, p.end, p.date), nextTimes = statedTimes(l.note, l.start, l.end, l.date);
      if (prev && p && l.teacher && p.end === l.start && p.kind === "regular" && l.kind === "regular" && p.status === l.status && !r.errors.length && !prev.errors.length && p.sourceMinutes === timeSpan(p.start, p.end) && l.sourceMinutes === timeSpan(l.start, l.end) && noteSplit.has(r) && !(previousTimes && nextTimes && String(previousTimes) !== String(nextTimes)) && !separateLessonMemo(notes) && !rescheduledLessonMemo(notes) && !/별개|보충|보강|할인|차감|특강|회차|무료|면제|환불|별도\s*청구|단가|수강료|단축|연장|조퇴/.test(notes) && (!contract || minutes(l.end) - minutes(p.start) <= Number(contract[1]) * 60)) {
        (prev.mergedSourceRows ??= [p.sourceRow]).push(l.sourceRow);
        p.end = l.end;
        p.sourceMinutes += l.sourceMinutes;
        Object.assign(p, policy(p.kind, p.sourceMinutes));
        p.note = [...new Set([p.note, l.note].filter(Boolean))].join(" / ");
        p.warnings = [.../* @__PURE__ */ new Set([...p.warnings, ...l.warnings])];
      } else merged.push(r);
    }
    for (const r of merged) {
      const l = r.lesson, times = !r.errors.length && !uncertain(l.note) ? statedTimes(l.note, l.start, l.end, l.date) : null;
      if (times) {
        if (merged.some((other) => other !== r && other.lesson.start < times[1] && other.lesson.end > times[0])) l.warnings.push("비고 시간과 다른 수업 중복 확인");
        else {
          l.start = times[0];
          l.end = times[1];
          l.sourceMinutes = timeSpan(l.start, l.end);
          Object.assign(l, policy(l.kind, l.sourceMinutes));
        }
      }
      l.fingerprint = fingerprint(l, r.candidate);
      result.push(r);
    }
  }
  return result.sort((a, b) => a.lesson.sourceRow - b.lesson.sourceRow);
}
var referenceMonth = (row) => noteOrigin(row.lesson)?.date.slice(0, 7);
function resolveStoredOrigins(rows, ids, stored, students) {
  return rows.map((r) => {
    const l = r.lesson, ref = noteOrigin(l);
    if (!ref || ref.kind || !ids[r.candidate] || r.errors.length) return r;
    const id = ids[r.candidate], canonical = students.find((s) => s.id === id)?.canonicalId || id;
    const candidates = stored.filter((o) => [id, canonical].includes(o.studentId) && !o.deletedAt && o.date === ref.date && o.teacher === l.teacher && o.className === l.className && ["cancel", "absence"].includes(o.kind));
    if (candidates.length !== 1) return r;
    const kind = importMakeup(l, [candidates[0].kind]);
    if (!kind) return r;
    const lesson = { ...l, kind, status: kind === "cancelMakeup" ? "당취보충" : "결석보강", ...policy(kind, l.sourceMinutes), warnings: l.warnings.filter((w) => w !== "보강 유형·원수업 확인") };
    return { ...r, lesson: { ...lesson, fingerprint: fingerprint(lesson, r.candidate) } };
  });
}

// src/importMatching.ts
var isNonStudent = (name) => /^(자기주도(?:학습)?|자습|자율학습|합계|총계|소계)$/.test(
  name.replace(/\s/g, "")
);

// src/importer.ts
var str = (v) => {
  if (v == null) return "";
  if (typeof v === "object") {
    const o = v;
    if (o instanceof Date) return o.toISOString();
    if ("result" in o) return str(o.result);
    if (o.richText) return o.richText.map((x) => x.text).join("");
    if (o.text) return o.text;
  }
  return String(v).trim();
};
function parseTime(v, allowEndOfDay = false) {
  if (v && typeof v === "object" && "result" in v)
    return parseTime(v.result, allowEndOfDay);
  if (v instanceof Date)
    return `${String(v.getUTCHours()).padStart(2, "0")}:${String(v.getUTCMinutes()).padStart(2, "0")}`;
  if (typeof v === "number") {
    const n = Math.round(v % 1 * 1440);
    return `${String(Math.floor(n / 60) % 24).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
  }
  const s = str(v);
  const m = s.match(
    /^(오전|오후|AM|PM)?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i
  );
  if (!m) return "";
  let h = Number(m[2]), min = Number(m[3]);
  const ap = (m[1] || m[5] || "").toUpperCase();
  if (ap) {
    if (h < 1 || h > 12) return "";
    h = h % 12 + (["오후", "PM"].includes(ap) ? 12 : 0);
  }
  if (allowEndOfDay && !ap && h === 24 && min === 0 && Number(m[4] || 0) === 0) return "24:00";
  if (h > 23 || min > 59) return "";
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}
function parseDate(v, year) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "number")
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5).toISOString().slice(0, 10);
  const s = str(v);
  const m = s.match(
    /^(?:(\d{4})[-/.년]\s*)?(\d{1,2})[-/.월]\s*(\d{1,2})(?:일)?(?:\s*\([월화수목금토일]\))?$/
  );
  if (!m) return "";
  const y = Number(m[1] || year), mo = Number(m[2]), d = Number(m[3]);
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d ? `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}` : "";
}
var required = [
  "이름",
  "학교",
  "반명",
  "출결",
  "TR",
  "시작",
  "종료",
  "시간",
  "수업일",
  "참고"
];
function readTimesheetRows(count, cell, source, year, sheetName, sourceIssue) {
  if (!Number.isInteger(year) || year < 2e3 || year > 2100)
    throw new Error("수업 연도는 2000~2100 사이로 입력하세요.");
  if (!Number.isInteger(count) || count < 0 || count > 9999)
    throw new Error("한 번에 10,000행 이하의 시수표를 가져오세요.");
  let blankRows = 0;
  const rows = [];
  for (let i = 2; i <= count + 1; i++) {
    const get = (key) => cell(i - 2, key);
    const vals = required.map(get);
    if (vals.every((v) => str(v) === "")) {
      blankRows++;
      continue;
    }
    const name = str(get("이름")), school = str(get("학교")), className = str(get("반명")), status = str(get("출결")), teacher = str(get("TR")), start = parseTime(get("시작")), parsedEnd = parseTime(get("종료"), true), end = parsedEnd === "00:00" && start > "00:00" ? "24:00" : parsedEnd, date = parseDate(get("수업일"), year), note = str(get("참고"));
    if (isNonStudent(name) || /^(자습|자기주도(?:학습)?|자율학습)(?:$|[-\s(])/.test(className)) continue;
    const hours = str(get("시간"));
    const sourceMinutes = hours !== "" ? Math.round(Number(hours) * 60) : NaN;
    const issue = sourceIssue?.(i - 2);
    const errors = issue ? [issue] : [];
    const warnings = [];
    if (!name) errors.push("학생 이름 누락");
    if (!className) errors.push("반명 누락");
    if (!date) errors.push("수업일 오류");
    if (!start || !end) errors.push("시작·종료 시간 오류");
    if (!Number.isFinite(sourceMinutes) || sourceMinutes < 0)
      errors.push("시수 오류");
    const span = timeSpan(start, end);
    if (span === null)
      errors.push("종료가 시작보다 늦어야 합니다. 종료는 24:00까지 입력하세요.");
    else if (span !== sourceMinutes)
      warnings.push("시작·종료와 원본 시수 불일치");
    if (status !== "출석")
      warnings.push(`출결 ${status || "누락"}: 청구 기준 확인`);
    if (note) warnings.push("특이사항 확인");
    if (!school || school.length > 12 || school === name)
      warnings.push("학교 정보 확인");
    if (isNonStudent(name) || name.length < 2)
      warnings.push("학생 여부 확인");
    if (className.startsWith("자습")) warnings.push("자습 청구 여부 확인");
    let kind = ["보충", "당취보충"].includes(status) ? "cancelMakeup" : status === "프리" ? "free" : status === "결석보강" || status === "결석예고 · 실제 대체수업" ? "absenceMakeup" : status === "당일취소" ? "cancel" : status === "결석예고" ? "absence" : status === "지각" ? "late" : className.startsWith("자습") ? "study" : "regular";
    const candidate = JSON.stringify([name, school]);
    const lessonMinutes = sourceMinutes === 0 && span !== null && ["cancelMakeup", "absenceMakeup"].includes(kind) ? span : sourceMinutes;
    const lesson = {
      id: crypto.randomUUID(),
      date,
      className,
      teacher,
      status,
      start,
      end,
      sourceMinutes: lessonMinutes,
      kind,
      ...policy(kind, lessonMinutes),
      rate: null,
      reviewed: false,
      note,
      reason: "",
      source,
      sourceRow: i,
      warnings,
      fingerprint: ""
    };
    lesson.fingerprint = fingerprint(lesson, candidate);
    rows.push({ name, school, candidate, errors, lesson });
  }
  if (!rows.length) throw new Error("가져올 수업 행이 없습니다.");
  const schools = /* @__PURE__ */ new Map();
  for (const r of rows) {
    const set = schools.get(r.name) || /* @__PURE__ */ new Set();
    set.add(r.school);
    schools.set(r.name, set);
  }
  for (const r of rows)
    if ((schools.get(r.name)?.size || 0) > 1)
      r.lesson.warnings.push("같은 이름의 학교 값이 다릅니다. 학생 연결 확인");
  return { rows: normalizeImportedRows(rows), sheet: sheetName, blankRows };
}

// src/reimport.ts
var course = mergeCourse;
function reimportTarget(incoming, existing, batch) {
  const same = (l) => l.studentId === incoming.studentId && l.date === incoming.date && mergeTeacher(l.teacher) === mergeTeacher(incoming.teacher) && course(l) === course(incoming);
  const subject = (l) => l.className.split(/[-(]/)[0].replace(/\s/g, "");
  const teacher = (l) => l.teacher.trim().replace(/T$/i, "").replace(/\s/g, "");
  const type = (l) => (course(l).split("-")[1] || "").replace(/^개별정규$/, "개별");
  const typeConflict = (l) => !l.deletedAt && l.studentId === incoming.studentId && l.date === incoming.date && teacher(l) === teacher(incoming) && subject(l) === subject(incoming) && type(l) !== type(incoming) && l.start < incoming.end && l.end > incoming.start;
  if (existing.some(typeConflict) || batch.some(typeConflict)) return "ambiguous";
  const candidates = existing.filter((l) => !l.deletedAt && same(l));
  const exact = candidates.filter((l) => l.start === incoming.start && l.end === incoming.end);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return "ambiguous";
  const overlaps2 = candidates.filter((l) => l.start < incoming.end && l.end > incoming.start);
  if (overlaps2.length === 1 && batch.filter((l) => same(l) && l.start < overlaps2[0].end && l.end > overlaps2[0].start).length === 1) return overlaps2[0];
  if (overlaps2.length) return "ambiguous";
  return void 0;
}
var importChanged = (a, b) => course(a) !== course(b) || ["status", "kind", "start", "end", "sourceMinutes", "note"].some((k) => k === "status" ? attendanceIdentity(a.status) !== attendanceIdentity(b.status) : a[k] !== b[k]);

// src/daily.ts
function dailySavePayload(l, canonicalId) {
  const { feeAllocation: _allocation, feeScopeIsolation: _isolation, scopedFee: _scoped, billingDecision: _decision, studentDiscount: _discount, feeProjection, feeGroupId: _feeGroupId, autoBill, ...base } = l;
  const { sourceType: _sourceType, ...originalFee } = feeProjection || {};
  return {
    ...base,
    ...originalFee,
    billMinutes: autoBill ? null : l.billMinutes,
    studentId: canonicalId
  };
}

// src/attendanceFilters.ts
var attendanceLabels = { regular: "출석", special: "특강", late: "지각", cancel: "당일취소", absence: "결석예고", cancelMakeup: "당취보충", absenceMakeup: "결석보강", lateMakeup: "지각보충", free: "무료보충", study: "자습" };
var attendanceOrder = Object.keys(attendanceLabels);

// functions/singleIndividual.js
function singleIndividualMinutes(l) {
  const minutes2 = (t) => Number(String(t).slice(0, 2)) * 60 + Number(String(t).slice(3));
  const actual = minutes2(l.end) - minutes2(l.start);
  return !l.deletedAt && ["regular", "late", "cancelMakeup", "absenceMakeup", "lateMakeup"].includes(l.kind) && /개별/.test(l.className) && !/\d+\s*:\s*\d+|특강|수행평가|자습/.test(l.className) && [120, 180].includes(actual) && l.sourceMinutes === actual ? actual + 60 : null;
}
function singleIndividualBillMinutes(l) {
  const booked = singleIndividualMinutes(l);
  return booked === null ? null : ["cancelMakeup", "lateMakeup"].includes(l.kind) ? 0 : booked;
}
function validSingleIndividual(l) {
  const expected = singleIndividualMinutes(l);
  return !!l.singleIndividual && expected !== null && l.singleIndividual.bookedMinutes === expected && l.billMinutes === singleIndividualBillMinutes(l) && l.payMinutes === expected && ["perHour", "perClass"].includes(l.rateUnit);
}

// src/bulkReview.ts
function reviewIssues(l) {
  const issues = [];
  const minutes2 = (t) => /^\d{2}:\d{2}$/.test(t) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : NaN;
  const elapsed = minutes2(l.end) - minutes2(l.start);
  if (!Number.isFinite(elapsed) || elapsed <= 0 || elapsed !== l.sourceMinutes) issues.push("시작·종료와 기록 시간 불일치");
  const n = l.payMinutes;
  if (!Number.isSafeInteger(n) || n < 0 || n > l.sourceMinutes && !validSingleIndividual(l) || (["cancel", "absence"].includes(l.kind) ? n !== 0 : n === 0) || l.kind === "study") issues.push("출결·인정시간 확인 필요");
  if (!(l.teacherReviewed || l.reviewed)) {
    const late = l.status === "지각";
    const warnings = (l.warnings || []).filter((w) => w !== "특이사항 확인" && !/^출결 (지각|당일취소|결석예고): 청구 기준 확인$/.test(w));
    if (warnings.length) issues.push(...warnings.map((w) => "시수표 확인: " + w));
    if (!["cancel", "absence"].includes(l.kind)) {
      const note = (l.note || "").replace(/\d{1,4}[/.]\d{1,2}(?:[/.]\d{1,2})?\s*[-~–]\s*(?:\d{1,4}[/.])?\d{1,2}(?:[/.]\d{1,2})?/g, "").replace(/\d{1,2}월\s*\d{1,2}일\s*[-~–]\s*(?:\d{1,2}월\s*)?\d{1,2}일/g, "");
      const ranges = [...note.matchAll(/(\d{1,2})(?::(\d{2}))?\s*(?:시)?\s*[-~–]\s*(\d{1,2})(?::(\d{2}))?\s*(?:시)?/g)];
      const range = ranges.at(-1);
      if (range) {
        const normalize = (h, m, reference) => h < 12 && reference >= 12 * 60 ? h * 60 + m + 12 * 60 : h * 60 + m;
        const start = normalize(+range[1], +(range[2] || 0), minutes2(l.start));
        const end = normalize(+range[3], +(range[4] || 0), minutes2(l.end));
        const added = note.slice((range.index || 0) + range[0].length).match(/(\d+)\s*시간\s*추가/);
        const duration = end - start + (added ? +added[1] * 60 : 0);
        if (start < 0 || end > 24 * 60 || duration <= 0) issues.push("비고의 수업 시간 확인 필요");
        else if (duration !== n) issues.push("비고 기준 " + displayMinutes(duration) + " · 강사 인정 " + displayMinutes(n) + " — 인정시간 조정 필요");
      } else if (!late && /확인\s*중/.test(note)) issues.push("비고의 미확정 내용 확인 필요");
    }
  }
  return issues;
}
function displayMinutes(value) {
  if (value == null || !Number.isFinite(value)) return "미입력";
  const hours = Math.floor(value / 60), minutes2 = value % 60;
  return hours ? `${hours}시간${minutes2 ? ` ${minutes2}분` : ""}` : `${minutes2}분`;
}

// src/accountMatching.ts
var normalized = (value) => (value || "").normalize("NFC").trim().replace(/\s+/g, "");
function matchTeacher(name, accounts) {
  const matches = normalized(name) ? accounts.filter((a) => normalized(a.name) === normalized(name)) : [];
  return matches.length === 1 ? { id: matches[0].uid, reason: "강사 이름 일치" } : { id: "", reason: matches.length ? "같은 이름의 강사 계정이 여러 개입니다. 직접 선택하세요." : "이름이 일치하는 강사 계정이 없습니다. 직접 선택하세요." };
}

// src/presentation.ts
function classLabel(name, teacher = "") {
  let value = name.trim();
  const person = teacher.trim().replace(/T$/i, "");
  if (!person) return value;
  const escaped = person.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  value = value.replace(new RegExp(`\\(${escaped}T?\\)`, "g"), `-${person}T`);
  value = value.replace(
    new RegExp(`-${escaped}(?:T)?(?=-|$)`, "g"),
    `-${person}T`
  );
  if (!value.includes(`${person}T`)) {
    value = /-\d+(?:\.\d+)?h$/i.test(value) ? value.replace(/(-\d+(?:\.\d+)?h)$/i, `-${person}T$1`) : `${value}-${person}T`;
  }
  return value.replace(/T(?=\d+(?:\.\d+)?h$)/i, "T-").replace(/--+/g, "-");
}

// src/fees.ts
var feeClassKey2 = (value) => value.trim().replace(/\s+/g, "").replace(/-?\d+(?:\.\d+)?h$/i, "").replace(/\(([^)]+)\)/g, "-$1").replace(/개별정규/g, "개별").replace(/T(?=-|$)/gi, "").replace(/--+/g, "-");

// src/attendanceDiagnosticRules.ts
var absentKinds = /* @__PURE__ */ new Set(["cancel", "absence"]);
var firstLesson = (lesson) => /첫\s*수업/.test(lesson.note || "");
var normalizedTeacher = (teacher) => teacher.trim().replace(/T$/i, "").replace(/\s+/g, "");
var courseKey = (lesson) => feeClassKey2(classLabel(lesson.className, normalizedTeacher(lesson.teacher)));
var weekday = (date) => (/* @__PURE__ */ new Date(`${date}T12:00:00Z`)).getUTCDay();
var regularAttendance = (lesson) => active(lesson) && lesson.status.trim() === "출석";
var oneToOne = (lesson) => /(^|[\s\-(])1:1(?=$|[\s\)\-(])/.test(lesson.className);
var clockMinutes = (value) => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value || "");
  if (!match) return null;
  const hour = Number(match[1]), minute = Number(match[2]);
  return hour < 24 && minute < 60 ? hour * 60 + minute : null;
};
var lessonKey = (lesson) => `${lesson.studentId}|${lesson.id}`;
var identity = (lesson, canonical) => canonical?.(lesson.studentId) || lesson.studentId;
var active = (lesson) => !lesson.deletedAt && !absentKinds.has(lesson.kind);
var overlaps = (a, b) => {
  const aStart = clockMinutes(a.start), aEnd = clockMinutes(a.end);
  const bStart = clockMinutes(b.start), bEnd = clockMinutes(b.end);
  return aStart !== null && aEnd !== null && bStart !== null && bEnd !== null && aStart < aEnd && bStart < bEnd && aStart < bEnd && aEnd > bStart;
};
var median = (values) => {
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
};
var dayBefore = (date, days) => {
  const [year, month, day] = date.split("-").map(Number);
  const stamp = new Date(Date.UTC(year, month - 1, day - days));
  return stamp.toISOString().slice(0, 10);
};
var distinctHistory = (rows, canonical) => {
  const unique = /* @__PURE__ */ new Map();
  for (const row of rows) unique.set(`${identity(row, canonical)}|${row.id}`, row);
  return [...unique.values()];
};
function recurringLessonDays(lesson, history, canonical) {
  return [...new Set(history.filter(
    (row) => regularAttendance(row) && row.date < lesson.date && row.date >= dayBefore(lesson.date, 56) && identity(row, canonical) === identity(lesson, canonical) && normalizedTeacher(row.teacher) === normalizedTeacher(lesson.teacher) && courseKey(row) === courseKey(lesson) && weekday(row.date) === weekday(lesson.date) && row.sourceMinutes === lesson.sourceMinutes && clockMinutes(row.start) !== null && clockMinutes(row.end) !== null && clockMinutes(row.end) - clockMinutes(row.start) === row.sourceMinutes
  ).map((row) => row.date))].sort().reverse();
}
function diagnoseAttendance({
  selected,
  history,
  selectedDate,
  canonicalStudentId
}) {
  const findings = [];
  const activeRows = selected.filter(active);
  const windowStart = dayBefore(selectedDate, 56);
  const historical = distinctHistory(
    history.filter((lesson) => active(lesson) && lesson.date < selectedDate && lesson.date >= windowStart),
    canonicalStudentId
  );
  const add = (finding) => findings.push(finding);
  for (const lesson of activeRows) {
    const start = clockMinutes(lesson.start), end = clockMinutes(lesson.end);
    const actual = start !== null && end !== null ? end - start : null;
    if (start === null || end === null || actual === null || actual <= 0 || lesson.sourceMinutes <= 0 || actual !== lesson.sourceMinutes) {
      add({ id: `invalid:${lessonKey(lesson)}`, kind: "invalid-duration", severity: "priority", title: "시간 입력을 확인하세요", detail: "시작·종료 시간, 입력된 수업 시간, 시수표가 서로 맞는지 확인하세요.", lessons: [lesson] });
    } else if ((lesson.sourceMinutes <= 60 || lesson.sourceMinutes > 240) && recurringLessonDays(lesson, historical, canonicalStudentId).length < 3) {
      add({ id: `duration:${lessonKey(lesson)}`, kind: "invalid-duration", severity: "review", title: lesson.sourceMinutes <= 60 ? "1시간 이하 수업" : "4시간 초과 수업", detail: "최근 8주에 같은 요일·과목·강사·시간 길이의 출석 기록이 3일 미만입니다.", lessons: [lesson] });
    }
  }
  const pairSeen = /* @__PURE__ */ new Set();
  for (let index = 0; index < activeRows.length; index += 1) {
    for (let otherIndex = index + 1; otherIndex < activeRows.length; otherIndex += 1) {
      const a = activeRows[index], b = activeRows[otherIndex];
      if (!overlaps(a, b)) continue;
      const aStudent = identity(a, canonicalStudentId), bStudent = identity(b, canonicalStudentId);
      const pairId = [lessonKey(a), lessonKey(b)].sort().join("~");
      if (aStudent === bStudent && !pairSeen.has(`student:${pairId}`)) {
        pairSeen.add(`student:${pairId}`);
        add({ id: `student-overlap:${pairId}`, kind: "overlap", severity: "priority", title: "같은 학생의 수업 시간이 겹칩니다", detail: "동시에 참여할 수 없는 두 수업입니다. 결석예고·당일취소는 비교에서 제외했습니다.", lessons: [a, b] });
      }
      const sameTeacher = normalizedTeacher(a.teacher) && normalizedTeacher(a.teacher) === normalizedTeacher(b.teacher);
      const attendedOneToOne = oneToOne(a) && regularAttendance(a) || oneToOne(b) && regularAttendance(b);
      if (sameTeacher && aStudent !== bStudent && attendedOneToOne && !pairSeen.has(`one:${pairId}`)) {
        pairSeen.add(`one:${pairId}`);
        add({ id: `one-to-one:${pairId}`, kind: "one-to-one-overlap", severity: "priority", title: "1:1 수업의 동시 참여 가능성", detail: "같은 강사의 1:1 출석 시간에 다른 학생 수업이 겹칩니다. 수업 유형과 실제 참여를 확인하세요.", lessons: [a, b] });
      }
    }
  }
  const limited = /* @__PURE__ */ new Set();
  for (const lesson of activeRows) {
    if (firstLesson(lesson)) continue;
    const studentId = identity(lesson, canonicalStudentId);
    const prior = historical.filter((row) => identity(row, canonicalStudentId) === studentId);
    if (prior.length < 3) {
      limited.add(studentId);
      continue;
    }
    if (normalizedTeacher(lesson.teacher) && !prior.some((row) => normalizedTeacher(row.teacher) === normalizedTeacher(lesson.teacher))) {
      const priorTeachers = [...new Set(prior.map((row) => row.teacher.trim()).filter(Boolean))].slice(0, 6);
      add({
        id: `teacher:${lessonKey(lesson)}`,
        kind: "unfamiliar-teacher",
        severity: "review",
        title: "평소와 다른 강사",
        detail: `최근 8주간 진행 수업 ${prior.length}건에서 같은 강사 기록을 찾지 못했습니다. 이전 강사: ${priorTeachers.join(", ") || "기록 없음"}.`,
        lessons: [lesson],
        evidence: { priorTeachers }
      });
    }
    const sameCourse = prior.filter((row) => courseKey(row) === courseKey(lesson) && normalizedTeacher(row.teacher) === normalizedTeacher(lesson.teacher));
    const sameWeekdayCourse = sameCourse.filter((row) => weekday(row.date) === weekday(lesson.date));
    if (sameWeekdayCourse.length < 3) {
      limited.add(studentId);
      continue;
    }
    const start = clockMinutes(lesson.start);
    const sameDuration = sameWeekdayCourse.filter((row) => regularAttendance(row) && row.sourceMinutes === lesson.sourceMinutes);
    const knownTimeDays = new Set(sameDuration.filter((row) => clockMinutes(row.start) === start && clockMinutes(row.end) - clockMinutes(row.start) === row.sourceMinutes).map((row) => row.date));
    if (knownTimeDays.size >= 3) continue;
    const comparison = new Set(sameDuration.map((row) => row.date)).size >= 3 ? sameDuration : sameWeekdayCourse;
    const usablePrior = comparison.filter((row) => clockMinutes(row.start) !== null);
    const typicalStarts = usablePrior.map((row) => clockMinutes(row.start)).filter((value) => value !== null);
    if (start !== null && typicalStarts.length >= 3 && Math.abs(start - median(typicalStarts)) > 90) {
      const priorTimes = usablePrior.map((row) => ({ date: row.date, start: row.start })).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
      add({
        id: `time:${lessonKey(lesson)}`,
        kind: "unusual-time",
        severity: "review",
        title: "평소와 다른 시작 시간",
        detail: `같은 요일·수업의 최근 시작 시각 중앙값과 90분을 초과해 차이 납니다. 기준 기록: ${priorTimes.map((row) => `${row.date} ${row.start}`).join(", ")}.`,
        lessons: [lesson],
        evidence: { priorTimes }
      });
    }
  }
  return { findings, limitedStudents: [...limited], inspected: activeRows.length };
}

// functions/daily.js
function dailyLesson(l, allowHistorical = false) {
  const bad = () => {
    throw Object.assign(Error("수업 날짜·학생·반명·시간을 확인하세요."), {
      status: 400
    });
  };
  if (l?.singleIndividual) bad();
  if (!l || typeof l.id !== "string" || !l.id || l.id.length > 180 || typeof l.studentId !== "string" || !l.studentId || l.studentId.includes("/") || l.studentId.length > 180 || !/^20\d{2}-\d{2}-\d{2}$/.test(l.date) || isNaN(Date.parse(l.date)) || new Date(l.date).toISOString().slice(0, 10) !== l.date || !allowHistorical && (["teacher-portal-history", "access-history"].includes(l.source) || l.id.startsWith("history-")))
    bad();
  for (const key of ["className", "teacher"])
    if (typeof l[key] !== "string" || !l[key].trim() && !(key === "teacher" && l.kind === "study") || l[key].length > 160)
      bad();
  if (lessonTimeSpan(l.start, l.end) === null || !Number.isInteger(l.sourceMinutes) || l.sourceMinutes < 0 || l.sourceMinutes > 1440)
    bad();
  if (![
    "regular",
    "special",
    "late",
    "cancel",
    "absence",
    "cancelMakeup",
    "absenceMakeup",
    "lateMakeup",
    "free",
    "study"
  ].includes(l.kind))
    bad();
  for (const key of ["billMinutes", "payMinutes"])
    if (l[key] !== null && (!Number.isInteger(l[key]) || l[key] < 0 || l[key] > 1440))
      bad();
  if (l.rate !== null && (!Number.isInteger(l.rate) || l.rate < 0 || l.rate > 1e7))
    bad();
  if (l.rateOverride !== void 0 && (!Number.isInteger(l.rateOverride) || l.rateOverride < 0 || l.rateOverride > 1e7)) bad();
  if (l.rateOverrideAgainst !== void 0 && (typeof l.rateOverrideAgainst !== "string" || l.rateOverrideAgainst.length > 100)) bad();
  if (l.rateUnit !== void 0 && !["perHour", "perClass"].includes(l.rateUnit)) bad();
  if (JSON.stringify(l).length > 16e3) bad();
  if (l.teacherReviewed !== void 0 && typeof l.teacherReviewed !== "boolean")
    bad();
  if (l.teacherReviewed && (l.payMinutes === null || l.payMinutes > l.sourceMinutes && !validSingleIndividual(l) || (["cancel", "absence"].includes(l.kind) ? l.payMinutes !== 0 : l.payMinutes === 0) || l.kind === "study"))
    bad();
  if (typeof l.reviewed !== "boolean" || typeof l.reason !== "string" || typeof l.note !== "string")
    bad();
  const {
    deletedAt,
    deletedBy,
    deletionReason,
    inputBy,
    inputAt,
    draftRevision,
    draftUpdatedAt,
    dailyDirty,
    feeAllocation,
    feeScopeIsolation,
    scopedFee,
    billingDecision,
    feeProjection,
    feeGroupId,
    automaticFeeApplied,
    automaticFeeConflict,
    feeConfirmed,
    autoBill,
    medicalAbsence,
    singleIndividual,
    ...clean
  } = l;
  return clean;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  attendanceLabels,
  dailyLesson,
  dailySavePayload,
  diagnoseAttendance,
  fingerprint,
  importChanged,
  isNonStudent,
  matchTeacher,
  mergeCourse,
  mergeTeacher,
  policy,
  readTimesheetRows,
  referenceMonth,
  reimportTarget,
  resolveStoredOrigins,
  reviewIssues,
  timeSpan
});
