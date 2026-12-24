# 시간표 스냅샷

## 구현

- Firebase Functions의 `timetableSnapshotEveryTwoHours`가 한국시간 00·10·12·14·16·18·20·22시 정각에 Apps Script 원본을 새로 읽어 한국시간 오늘·내일을 저장한다. 브라우저가 필요하지 않다.
- `timetableSnapshotApi`의 스냅샷 조회는 Firestore 저장본을 사용한다. 원본 시간표는 수동 저장과 발송 후 변경 대조에 사용한다.
- 날짜 화면 진입과 동시에 저장본과 원본을 병렬 조회한다. 저장본이 먼저 도착하면 즉시 표시하며 원본 성공 시 실시간 표시로 전환한다. 원본 실패 후에는 기존 60초 점검 주기에 다시 시도한다.
- 저장본은 서버가 확인한 날짜/시트로 구분한다. 2시간 이상 경과 시 경고하고 24시간 초과 또는 잘못된 형식은 제공하지 않는다. 메모·출결 전달함은 포함하지 않는다.
- 학생 정보가 있는 원본은 서버 전용 Firestore `liveTimetableSnapshots`에만 보관한다. 클라이언트 직접 읽기/쓰기 규칙을 추가하지 않는다. API에서 매 요청 Firebase ID token(폐기 여부 포함), ACTIVE 상태, 앱 접근 권한을 검증한다. 강사는 본인 이름과 단일하게 매칭된 수업 셀만 받는다. 관리자의 강사 미리보기도 필터링한다. 조회용 2371은 기존 조회 화면 권한을 유지하되, 서명된 6시간 유효 토큰으로 접근한다. 전체 강의실 응답에는 학생/비고가 없다.
- 수동 저장은 활성 ADMIN·STAFF·DESK 계정에 허용한다. 실제 화면의 학생 데이터를 업로드하지 않으며, Apps Script가 반환한 서명 요청의 결과만 저장한다.
- 전역 쓰기 임대로 자동/수동 저장 겹침을 막는다. 불완전·실패 응답과 오래된 응답은 마지막 정상본을 덮어쓰지 않는다. 저장 시점은 원본 읽기 시작 시각이다.

## 강사별 변경 확인

- `teacher_changes`는 본인 수업 변경과 확인 시각을 반환한다. 관리자가 강사를 선택해서 여는 미리보기에는 본인 확인 권한이 없다. `teacher_confirmation_read`는 본인 계정과 수업일에 맞는 확인 기록만 읽는다.
- `teacher_confirmation_mark`는 활성 강사(TEACHER, INSTRUCTOR)가 직접 확인할 때만 호출한다. 서버가 전달 완료된 시간표와 원본을 다시 대조한다. 수업일, 버전 또는 계정별 변경 내용이 다르면 화면을 갱신한 뒤 다시 확인한다. 같은 내용에 대한 동시 요청과 재시도는 최초 확인 시각을 유지한다.
- `teacher_confirmation_status`는 시간표 관리자(ADMIN 또는 계정·시간표 관리 권한이 있는 STAFF)가 조회한다. 현재 수업과 기존 발송 내역에 등장하거나 해당 날짜에 확인 기록이 있는 강사 계정을 표시한다. 관리자 목록에는 학생·수신자 정보가 없다. 시간표 열람 기록은 확인 여부 집계에 사용하지 않는다.
- Firestore의 `liveTimetableTeacherConfirmations/{수업일}/accounts/{계정별 키}`에 변경 내용의 식별값, 변경 건수, 대조·확인 시각과 서명을 보관한다. 이전 확인 시각과 당시 건수는 같은 날의 최근 49회까지 보관한다. 계정별 키는 인증된 UID와 강사명, 수업일에서 생성한다. 서버에서만 읽고 쓰며 클라이언트에 직접 권한을 부여하지 않는다. 서명 키를 교체할 때는 기존 기록의 검증과 이전을 함께 계획해야 한다.
- 격리된 검증은 `node --test snapshot-functions/teacher-confirmations.test.cjs snapshot-functions/api-test.cjs`로 실행한다. 실제 브라우저 검증은 `scripts/teacher-history-browser.cjs`에 설명된 로컬 에뮬레이터와 SDK를 준비한 뒤 `CONFIRMATIONS_ONLY=1 node scripts/teacher-history-browser.cjs`로 실행한다.

## 배포 설정

1. 32자 이상의 충분히 무작위인 동일 비밀값을 Apps Script 프로젝트 속성 `TIMETABLE_SNAPSHOT_SECRET`과 Firebase Secret Manager의 같은 이름에 설정한다. Git, 프런트엔드, URL, 터미널 출력에 값을 남기지 않는다. 이 값은 서버 간 요청, 조회용 토큰 및 강사 확인 기록의 서명에 쓴다.
2. 현재 운영 Firestore 규칙에서 `liveTimetableSnapshots`, `liveTimetableSnapshotJobs`, `liveTimetableTeacherConfirmations` 및 그 하위 컬렉션이 모든 클라이언트에 대해 읽기/쓰기 거부되는지 확인한다. 공개 접근을 허용하지 않는다. Functions 실행 서비스 계정에 해당 프로젝트 Firestore/Secret Manager 접근 권한이 필요하다.
3. `snapshot-functions`에서 `npm ci`를 실행하고, 이 저장소의 `firebase.snapshots.json`으로 새 codebase만 배포한다: `firebase deploy --config firebase.snapshots.json --project fir-lms-prod --only functions:live-timetable-snapshots`. 기존 S-LMS functions/codebase/rules를 배포하거나 삭제하지 않는다. Cloud Scheduler/Functions 사용료가 발생할 수 있다.
4. Apps Script 및 GitHub Pages 변경도 함께 배포한다. 조회용 계정은 새 서명 토큰을 받기 위해 다시 로그인한다.
5. 관리자 저장 버튼으로 성공본을 생성한 뒤, 자동 스케줄의 성공과 데이터 생성시각을 확인한다. 읽기 API의 401/403, 강사 필터, 오늘/내일 날짜, 저장 실패 시 기존본 유지, 브라우저 지연 시 저장본 표시 및 복구를 운영 계정으로 확인한다.

정적 페이지 변경만으로 자동 저장이 켜지지 않는다. Secret/Functions/Scheduler 설정과 최초 저장 성공을 모두 확인한 후 활성화 완료로 보고한다. 새 로그인 자체가 Apps Script 장애로 실패하는 문제나 아직 저장하지 않은 날짜는 이 기능으로 복구하지 못한다.

## 운영 확인 · 2026-09-28

- Apps Script v239: 서명 설정 완료 후 일회성 설정 경로 제거.
- 전용 Firebase codebase의 조회 API 및 `timetableSnapshotEveryTwoHours` 배포 완료. 한국시간 짝수 시각 정각에 오늘·내일 저장.
- 운영 Firestore 규칙의 기본 거부 확인. 기존 다른 서비스 규칙·함수는 변경하지 않음.
- 최초 자동 작업 실행으로 9/28·9/29 저장 문서 생성 확인. 인증 없는 HTTPS 조회는 UNAUTHORIZED.
- 화면은 실시간 시간표 / 백업 시간표 라벨을 표시하고, 백업에는 저장 시각과 재시도 버튼을 제공함.

## 로컬 검증

### 재점검 및 내결함성 개선 · 2026-09-28

- 이전 운영 실패 두 건은 14:32 UTC(28.10초), 14:35 UTC(36.60초)에 일반 `UNAVAILABLE`만 남겼다. 원본 요청 제한 75초보다 짧으며, 당시 로그로는 전송 오류·JSON 변환 오류·Firestore 오류를 확정할 수 없다. 타임아웃으로 단정하지 않는다. 14:41 UTC 실행은 HTTP 200, 16.09초에 완료됐다.
- 9/29 00:00 KST 구 버전 작업에서 실패가 재현됐다. `snapshotSourceFormat`에 HTTP 200 / `text/html; charset=utf-8`이 기록되어 Apps Script 원본 경로가 JSON 대신 HTML을 반환했음을 확인했다. 이 재현의 실패 지점은 확정됐지만, 앞선 두 실행도 같은 내부 원인이었는지는 소급 확정할 수 없다. 00:03 KST 새 버전 실행은 15.39초에 정상 완료되어 9/29·9/30 두 건 저장을 확인했다. HTML 본문은 저장하지 않고 실행 제한/요청 제한/인증 페이지/Google 오류 페이지 등의 고정 분류만 기록하도록 보강했다.
- 00:08 및 00:09 KST 재현에서는 원본 `script` 경로의 HTML이 `RATE_LIMIT`으로 분류됐다. 이는 요청 제한 문구 탐지 결과이며 Google의 구체적인 할당량 종류/수치는 확인하지 못했다. 00:09 실행은 첫 실패 후 약 60초 뒤 자동 재시도가 실제로 이루어진 기록이다. 원본 호출 압력을 줄이기 위해 2시간 이내의 인증된 날짜 목록이 있으면 로그인/HOME에서 원본 목록을 다시 조회하지 않는다. 새 날짜는 목록 새로고침 버튼으로 조회할 수 있다. 일반 캘린더 날짜 진입·백업 복구 점검은 원본의 버전 확인 캐시를 사용하며, 사용자가 누른 새로고침과 스냅샷 저장은 원본 강제 읽기를 유지한다.
- 자동 저장은 기존 2시간 주기를 유지하고 실패 시 60~120초 간격으로 최대 두 번 재시도한다. 최대 재시도 기간은 0으로 설정해 횟수 제한을 정확히 적용한다. 수동 저장과 겹치는 자동 작업도 조용히 건너뛰지 않고 재시도한다. [Cloud Scheduler 재시도 설정](https://docs.cloud.google.com/scheduler/docs/configuring/retry-jobs)
- 9/29 00:11:45 KST 시작한 두 번째 자동 재시도는 00:12:18에 HTTP 200으로 완료됐다(32.41초, 저장 2건). 수동 개입 없이 재시도로 복구되는 것을 운영 로그에서 확인했다.
- 실행 ID, 단계(임대/원본/검증/저장/목록/임대 해제), 안전한 오류 분류, 소요 시간만 기록한다. 개인정보·비밀값·원본 본문·원시 오류 메시지는 기록하지 않는다. 실패해도 마지막 정상 백업은 유지된다.
- 엑셀 및 이미지 출력 라이브러리의 초기 `defer` 스크립트를 제거하고 내보내기를 누를 때 로드한다. 기존에는 이 스크립트가 `DOMContentLoaded`와 로그인/SSO 초기화를 지연시킬 수 있었다. 인증 SDK 로딩에는 20초 제한과 실패 후 새 요청으로 재시도하는 경로를 추가했다.
- 같은 날짜의 유효한 화면이 있으면 갱신 중 오버레이를 표시하지 않는다. 늦게 온 백업이 이미 표시 중인 원본 결과를 덮지 않으며, 원본 도착 시 스크롤을 보존한다. 권한 거부는 백업뿐 아니라 원본 메모리 캐시도 비운다.
- HOME은 로그인한 사용자를 캘린더로 돌려보낸다. 캘린더에 로그아웃을 표시하고 날짜를 Enter/Space로 선택할 수 있다.
- 합성 CDN 지연 2초 시험: 기존 DOM 준비 2,050ms → 변경 후 17ms. 실제 Firebase 로그인 전체 시간이나 현장 기기 성능 수치가 아니다.
- `scripts/entry-flow-ui-fixture.cjs`: 실제 페이지 UI에 합성 인증/시간표를 제공하고 원본 응답을 멈춘 채 PC와 390×844 모바일 흐름 검증. 모바일 문서 폭 390px, 백업 갱신 중 오버레이 없음, 실시간 라벨 복구 및 HOME 복귀 확인. 경고/오류 콘솔 없음. 자동 디자인 검사는 기존 전체 화면의 경고를 포함하므로 전체 디자인 무결성을 의미하지 않는다.
- 추가 테스트: `node scripts/entry-resilience-test.cjs`, `node scripts/fast-entry-test.cjs`, `node scripts/snapshot-lifecycle-test.cjs`, 서버 12개 테스트(HTTP 200 HTML 거부·기존 백업 보존·복구 포함) 및 기존 17개 성능/기능 회귀 테스트 통과.

### 빠른 진입 개선 · 2026-09-28 배포

- Firebase 로그인 직후 `bootstrap`으로 ID 토큰 폐기 여부·ACTIVE 상태·앱 권한을 검증하고 날짜 메타데이터를 함께 받는다. 이 경로는 Apps Script를 호출하지 않는다. API의 401/403은 즉시 차단하고, 통신 장애에만 기존 인증 경로를 사용한다.
- 자동·수동 저장 시 전체 날짜 목록 메타데이터도 갱신한다. 학생 데이터는 포함하지 않으며 서버 전용 문서에 저장한다. 목록이 아직 없으면 24시간 이내 백업이 존재하는 날짜를 제공한다.
- 강사 직접 로그인은 모드 선택을 생략한다. 허브 로그인도 원본 날짜 목록을 기다리지 않는다. 날짜 목록은 먼저 표시하고 원본 목록을 백그라운드에서 갱신한다. 계정 변경 후 늦게 도착한 응답은 무시한다.
- 첫 진입 시 전체 시트의 강사 수업을 강제로 순회하지 않는다. 날짜별 실제 수업은 해당 날짜를 열어 확인한다. 백업이 없는 날짜는 원본 조회가 필요하다.
- `node scripts/fast-entry-test.cjs`: 원본 응답을 미완료 상태로 유지한 채 캘린더 표시, 지연 응답의 화면 이동 방지, 권한 거부·통신 실패 분기 및 즉시 스냅샷 조회 검증.
- 합성 타이밍 기준: 스냅샷 조회 전 고정 대기 8,000ms → 0ms. 실제 운영 계정의 전체 로그인 시간 측정은 배포 후 확인이 필요하다.
- Apps Script v240 및 전용 Firebase 함수 업데이트 완료. 운영 bootstrap API에서 무인증 401, 서명 인증 날짜 목록 200 응답을 확인했다. 이는 실제 강사 계정의 전체 로그인 시간 측정과는 별개다.

`node --test snapshot-functions/test.cjs`

`node scripts/snapshot-server-test.cjs`

`node scripts/snapshot-client-test.cjs`

`node scripts/snapshot-lifecycle-test.cjs`

`node --test snapshot-functions/api-test.cjs`

`node scripts/firebase-card-verification.cjs`

실제 운영 서버 지연을 재현한 시험이 아니라 합성 데이터 기반 테스트다. 브라우저 UI 검증도 개인정보 없는 로컬 fixture를 사용한다.

## 2026-09-30: 수동 저장 개선 및 저장 이력

### 운영 관찰

- 9/30 06:32:27~06:32:53 KST의 수동 저장 4회는 모두 `source / SOURCE_UNAVAILABLE`로 실패했다(약 1.7~2초). 이 구간에 HTTP/비JSON/전송 오류 분류는 없었다. 기존 원본 JSON 실패 응답은 사유를 하나로 뭉뚱그려 반환하므로 구체적인 원인은 소급 확정할 수 없다. 과거 `RATE_LIMIT` 재현과 이번 네 건을 동일 원인으로 단정하지 않는다.
- 같은 날 00:00, 02:00, 04:00, 06:00 KST 자동 작업은 `snapshotSyncComplete`가 기록됐다. 로그의 안전한 이벤트명·오류 분류·시간만 확인했다. 재현을 위한 반복 원본 조회/저장은 하지 않았다.

### 구현

- 인증된 관리자 전체 시간표 조회에서 원본 서버가 이미 읽은 데이터로 서명된 저장용 응답을 만든다. 추가 시트 읽기는 없다. 강사 필터 조회/익명 응답에는 첨부하지 않는다.
- 수동 저장 시 같은 계정·같은 날짜의 정상 실시간 조회본이 있고 조회 후 2시간 이내이면 이를 Firebase로 보낸다. Firebase가 현재 ADMIN·STAFF·DESK 권한, 서명, 용도, 날짜, 시간, 스키마, 크기를 확인하고 저장한다. 화면에서 변경한 데이터나 백업 화면 자체를 신뢰하지 않는다.
- 조회본이 없거나 오래됐으면 기존 원본 재조회 저장을 유지한다. 서명 검증 실패 시 원본 재호출로 자동 우회하지 않는다. 같은 조회본 재전송은 이력을 중복 생성하지 않으며 더 최신 백업을 덮지 않는다.
- 실제 저장 시각과 원본 조회 기준 시각은 분리한다. 화면 저장 직전의 스프레드시트 수정까지 포함한다고 보장하지 않는다. 최신 수정이 필요하면 먼저 명시적으로 새로고침한다.
- 최신 백업과 최근 50건의 성공 저장 메타데이터를 하나의 Firestore 트랜잭션으로 기록한다. 변경 건은 직전 백업 대비 시간·강의실 칸 수, 최초 저장은 별도 표시, 변경 없는 새 조회본 저장은 0건이다. 입력자는 서버에서 확인한 계정 이름(자동 작업은 `자동 저장`)이며 시트 실제 수정자는 아니다.
- 이력 조회는 활성 ADMIN·STAFF·DESK 계정에서 가능하고 원본 Apps Script를 호출하지 않는다. 기존 서버 전용 컬렉션을 이용하므로 새 Firestore 허용 규칙이나 인덱스가 필요 없다. 학생 데이터/서명/비밀값은 이력 응답에 포함하지 않는다.
- 이력은 복원 가능한 과거 원본 전체가 아닌 저장 메타데이터다. 기존 저장본은 유지하며 도입 전 변경 수/입력자는 복원하지 않는다. 실패 시도는 성공 이력에 포함하지 않는다.
- 저장 후 날짜 목록 갱신이나 잠금 해제에 실패해도 이미 완료한 저장을 실패로 표시하지 않는다. 잠금은 기존 3분 만료를 유지한다. 원본 요청 제한과 허용된 export 실패 분류를 구분하되 원문/개인정보는 로그에 남기지 않는다.
- 실시간/백업 표시 옆 40px 조회 아이콘 → native dialog. 데스크톱은 표, 390px 모바일은 이름표가 붙은 행으로 표시한다. 조회 중/오류/빈 이력/도입 전 백업/다시 조회, Esc·닫기·포커스 복귀, 로그아웃·날짜 전환·늦은 응답 처리를 포함한다.

### 대안 판단

1. **현재 적용 후보:** 서명된 정상 조회본 저장. 추가 원본 요청을 없애 수동 저장의 독립 실패 경로를 줄인다. 브라우저를 열지 않는 자동 저장에는 이점이 없다.
2. **자동 저장도 분리해야 할 때:** Firebase가 Sheets API로 대상 탭 범위의 `FORMATTED_VALUE`를 직접 읽고 기존 파서와 같은 JSON을 생성하는 방식이 적합하다. 원본 시트를 서버 계정에 읽기 권한으로 공유하고 파서 동등성 검증이 필요하다. 권한 변경 및 새 경로는 이번에 적용하지 않았다.
3. **xlsx:** 비상 수동 반입용으로는 가능하지만 자동 기본 경로로는 권장하지 않는다. 내보내기·업로드·해석 단계가 추가되고 날짜/버전/수식 표시값/권한 검증이 별도로 필요하다. Google Drive `files.export`는 문서 전체를 MIME 형식으로 내보내며 개별 탭 선택 인자가 없다. Sheets API는 탭/범위를 지정해 읽을 수 있으므로 이 앱의 JSON 백업에는 더 직접적인 경로다.

공식 문서(2026-09-30 확인):
- https://developers.google.com/workspace/drive/api/reference/rest/v3/files/export
- https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/get
- https://developers.google.com/apps-script/guides/services/quotas

### 검증 및 배포 경계

서명 위변조·만료·다른 날짜·권한 거부·계정 전환·늦은 응답·기존 백업 보존·중복 이력 방지·50건 제한·부가 기록 실패 격리의 합성 테스트를 추가했다. PC 1440×900 / 모바일 390×844 로컬 합성 팝업 검증이며 운영 성능 수치가 아니다.

`node --test snapshot-functions/test.cjs snapshot-functions/api-test.cjs`, `node scripts/snapshot-server-test.cjs`, `node scripts/snapshot-client-test.cjs`, `node scripts/snapshot-history-test.cjs`, `node scripts/snapshot-lifecycle-test.cjs`, `node scripts/fast-entry-test.cjs`, `node scripts/entry-resilience-test.cjs`, `node scripts/firebase-card-verification.cjs`.

운영 적용 순서: 전용 `live-timetable-snapshots` Functions → 기존 Apps Script deployment의 새 버전 → GitHub Pages 두 HTML 변경 반영. 다른 S-LMS 함수/규칙은 배포하지 않는다. 구 화면은 계속 원본 저장 경로를 이용하므로 운영 반영 뒤 재접속이 필요하다. 운영 확인은 저장 이력과 분류 로그로 제한한다.

## 2026-09-30: 자동 저장 휴식 시간

- 사용자 요청에 따라 한국시간 01:00 이상 09:00 미만은 자동 저장 휴식 시간이다. 2시간 간격을 유지하므로 실행 시각은 00·10·12·14·16·18·20·22시 정각이다(09시 추가 실행 없음).
- 스케줄뿐 아니라 실제 실행 시각에도 휴식 시간을 검사해 지연된 실행/재시도가 원본을 호출하지 않도록 한다. 수동 저장·조회는 계속 가능하다.
- 한국시간 경계와 휴식 중 자동 실행 생략/수동 저장 허용을 합성 테스트로 검증한다.

배포 확인: 전용 Firebase 함수 두 개 업데이트 완료. Cloud Scheduler 설정은 `0 0,10-22/2 * * *`, `Asia/Seoul`, `ENABLED`이며 다음 실행은 2026-09-30 10:00 KST로 확인됐다. Apps Script 운영 버전은 243이다. 스케줄 검증을 위해 수동 강제 실행하지 않았다.

## 2026-09-30 07:06 KST: 한글 서명 인코딩 오류 수정 (Apps Script v244)

- 배포 후 07:01:57 수동 원본 저장에서 `snapshotSourceRejected / UNAUTHORIZED`, 07:02:01·07:02:29 조회본 저장에서 `INVALID_RECEIPT`가 확인됐다. 두 Firebase 함수는 동일 Secret Manager 버전 1을 참조했다. 비밀값 내용은 조회하거나 변경하지 않았다.
- Apps Script HMAC 호출에 문자 인코딩을 명시하지 않은 것이 원인이었다. 한글 날짜명이 없는 자동 요청과 달리 수동 요청/조회본에는 한글이 포함된다. 실제 Apps Script의 공개 고정 테스트 벡터에서 기본 인코딩 서명은 Node UTF-8 기대값과 불일치(`implicitMatchesUtf8:false`), 명시적 UTF-8 서명은 일치(`explicitMatchesUtf8:true`)했다. 어떤 특정 기본 문자셋인지까지 추측하지 않는다.
- `doPost` 검증, 조회본 서명, 조회 토큰 서명에서 `Utilities.Charset.UTF_8`를 명시했다. 이전 테스트는 Apps Script HMAC을 Node UTF-8로 대체해 환경 차이를 감추고 있었다. 모든 운영 HMAC에 명시적 UTF-8이 전달되는지 검사하고, 한글 수동 요청과 고정 벡터 검사를 추가했다.
- `ping&snapshotProtocol=1`은 공개 고정 문자열/테스트 전용 키만 사용한 인코딩 검증이다. 실제 비밀값·시트 접근·개인정보 없이 일치 여부만 반환한다. 기본 ping에서는 검사하지 않는다.
- Apps Script 버전 244 배포 후 실제 관리자 Chrome 화면에서 원본 조회 1회 및 저장 1회로 검증했다. 9/30 시간표의 조회 기준은 07:06:27, 저장 시각은 07:06:40 KST였다. 저장 완료 안내와 최근 이력 1건(변경 없음)을 확인했다. 학생 데이터 전체·토큰·서명 원문은 출력하지 않았다. 저장 완료 영역만 캡처했다.
- 기존 원본 요청 제한(`RATE_LIMIT`) 문제는 별개이며 완전히 해소됐다고 주장하지 않는다. 자동 저장 휴식 시간과 기존 백업 보존은 변경하지 않았다.
- 검증: snapshot 서버 테스트, Functions 18개 테스트, 기존 17개 성능/기능 회귀 묶음 통과. 운영 인코딩 고정 벡터와 실제 저장/이력 결과 확인.
