# Live Timetable Design Tokens

## 강의실과 수업 표시 · 2026-12-24

허브에서는 날짜, 검색, 강사·강의실 필터, 출결 갱신, 스냅샷 이력, 시간표 갱신, 스냅샷 저장, 업무 도구, 보기 설정 순으로 배치한다. 오른쪽 끝에는 출결 전달함, 시간표 발송, 시수 전송을 모은다. 관리 권한과 각 기능이 여는 확인 창은 그대로 유지한다. 검색은 148px까지 줄이고 입력 길이는 제한하지 않는다. 새 출결이나 연결 오류, 저장 결과, 백업 안내가 있을 때만 보조 줄을 사용한다.

너비가 1280px 이상이면 한 줄에 배치한다. 가운데 공간이 좁으면 작은 도구의 아이콘과 이름을 위아래로 놓는다. 태블릿은 날짜와 주요 작업을 첫 줄에, 검색·필터와 나머지 도구를 다음 줄에 둔다. 휴대폰에서는 보조 메뉴를 ‘도구’로 묶고 발송과 시수 전송 순서를 유지한다.

시간 열은 50px로 고정하고 24시간제로 표시한다. 관, 강의실, 위치 아이콘은 높이 34px의 한 줄짜리 버튼으로 묶는다. 좁은 칸에서는 과목명과 수업 방식의 글자 크기와 테두리를 맞추고 과목 아이콘을 생략한다. 강사명과 T 사이에는 2px을 둔다. 강의실별로 가장 긴 학생 행에 맞춰 너비를 정한다. 학생명, 학교, 상태, 등록 경고, 첫수업 버튼을 한 줄에 놓고 공간이 부족하면 표 안에서 가로로 스크롤한다. 결석예고는 이름, 학교, 상태를 회색으로 표시하고 이름에는 취소선을 긋는다.

우측 하단의 신규생·첫수업 버튼은 기본적으로 인원만 보여 준다. 누르면 바로 위에 명단이 펼쳐지고 학생을 고르면 상세 정보를 조회한다. Esc로 명단을 접고 ×로 현재 수업일의 안내를 닫을 수 있다. 마지막 수업을 가리지 않도록 스크롤 여백을 확보한다.

신규생의 원형 책 버튼은 첫수업 정보를 열고 출결 글자는 비고를 연다. 보기 설정에서 학생과 강사 이름을 따로 가린다. 시간표 캡처에서는 선택한 이름을 기호로 대체한다. 이 설정은 원본, 발송용 자료와 조회 권한에 영향을 주지 않는다.

시간표 위의 ‘내 수업 변경’에 변동 건수와 출결·시간 변경 예시를 두 가지까지 표시한다. 결석예고와 미등원처럼 먼저 확인해야 하는 내용을 앞에 놓는다. 학생의 해당 수업 줄에는 ‘변경’ 표지를 붙인다. 좁은 화면에서는 두 버튼 아래에 요약을 놓고 학생 이름은 펼쳐야 보이게 한다.

‘변경 보기’를 누르면 안내한 수업과 현재 수업을 PC에서는 좌우로, 모바일에서는 위아래로 비교한다. 달라진 값은 글자와 바탕색으로 강조한다. 강사가 ‘확인 완료’를 눌렀을 때만 서버에 확인 시각을 기록한다. 목록을 펼치거나 이력을 읽거나 접는 동작은 확인 상태에 영향을 주지 않는다. 서버에 저장한 뒤 요약 줄에 확인 시각을 표시한다. 저장에 실패하면 변경 표시와 재시도 버튼을 유지한다.

같은 강사 계정으로 연 PC와 모바일은 수업일과 현재 변경 내용이 일치할 때만 확인 기록을 공유한다. 미확인 상태에서는 화면이 보이는 동안 15초 간격으로 확인 기록을 조회하고, 화면으로 돌아오면 다시 조회한다. 이전에 브라우저에만 보관하던 확인 표시는 계정 기록으로 옮기지 않는다.

관리자는 ‘업무 도구’ 또는 ‘강사 대시보드’에서 ‘변경 확인 현황’을 연다. 강사 미리보기에서 여는 경우 해당 강사명으로 검색한 결과를 먼저 보여 준다. 강사별 변경 건수, 확인 상태와 확인 시각(한국 시간)을 표시한다. 확인 후 수업이 바뀌면 ‘재확인 필요’로 표시하고 미확인 인원에 포함한다. ‘이전 확인’을 펼치면 과거 확인 시각과 당시 건수를 볼 수 있다. 변경이 없거나 연결된 계정이 없는 강사는 미확인으로 세지 않는다. 수업을 맡은 관리자 계정은 ‘확인 대상 제외’로 구분하고, 별도 강사 계정이 있으면 그 계정의 확인 기록을 보여 준다. 관리자에게는 대리 확인 기능이 없다.

관리자는 강사별 변경 건수를 눌러 ‘학생별 변경’에서 발송 당시, 직전 확인 당시, 현재의 출결과 수업 시간을 비교한다. 다시 바뀐 학생과 미확인 학생을 먼저 보여 주고, 각 학생의 ‘발송·변경 이력’에 확인 시각도 함께 표시한다. 현재 변경이 없어도 지난 기록이 남아 있으면 ‘이력’을 눌러 볼 수 있다. ‘강사 확인 기록’에서 확인 시각별로 당시의 변경 목록을 펼칠 수 있다. 목록에서 확인 시각을 누르면 해당 기록으로 바로 이동한다. 뒤로 가면 검색과 필터를 유지한다. 이름 가리기는 강사와 학생에 각각 적용한다.

강사 화면의 ‘상세 이력’은 PC에서 중앙 창으로, 모바일에서 하단 창으로 열린다. 학생별 ‘이력 보기’는 해당 학생부터 보여 준다. 상단에서 학생을 바꾸거나 전체 목록을 볼 수 있다. 각 학생의 최신 상태를 맨 위에 두고, 이전에 확인한 내용과 안내 발송 시각을 아래로 이어 보여 준다. 학생 이름 가리기는 필터와 이력에도 적용한다. 창을 닫으면 열었던 버튼으로 초점이 돌아간다.

## Entry resilience — 2026-09-28

Preserve the existing visual language. A visible, authorized timetable remains usable during refresh; loading overlays are for first entry or a different date only. Backup-to-live replacement preserves the viewport rather than jumping to the current hour. HOME returns authenticated users to the calendar; logout remains on that calendar. Active dates support Enter/Space. Export dependencies load only on export, not before DOM readiness or SSO. SDK failures have a bounded wait and a working retry. PC and 390px synthetic teacher flows verified login, calendar, backup, failed origin, nonblocking refresh and live recovery; no production teacher password was used.

A verified catalog saved within two hours is used without another origin lookup on login or HOME. Keep the existing inline status and list-refresh button so newly added dates remain explicitly discoverable. Older catalogs refresh in the background. Ordinary calendar entry uses the origin's revision-checked cache; manual refresh retains its forced-read behavior.

## Snapshot-first entry — 2026-09-28

Keep the existing calendar layout. Display verified saved date names immediately; refresh the original catalog without an overlay or forced navigation. Use a small polite status line and existing 40px retry button for unavailable catalogs. Teachers enter their calendar directly after verified sign-in. Day entry queries snapshots immediately, retaining the explicit backup source label until the original response succeeds. Desktop and mobile synthetic checks keep the origin pending to verify calendar interaction; this is not a production latency benchmark.

## Snapshot fallback — 2026-09-28

Preserve the operational toolbar and table. The ADMIN-only snapshot save button uses the existing icon-above-small-label control. A separate wrapping status strip beneath the toolbar identifies a saved copy with its Korean-time capture timestamp, warns after 2 hours, and retains a 40px retry control. Use a quiet warm surface (#fff7ed), dark readable text (#7c2d12), and a bottom separator (#fed7aa), never a decorative side stripe or modal. Announce changes through a polite status region; keep saved-view disclosure visible until a live response succeeds. No new animation or raster assets. Desktop and 390px mobile synthetic fixtures verified the status strip and save/failure/retry states.

Current no-scroll toolbar spacing: 3px gaps, 52px countdown, 2px horizontal clock/countdown margins, 4px action padding. Search retains DOM order before attendance messages at tablet widths as well as desktop/mobile. Earlier dated receipts below describe superseded arrangements where they conflict with the latest refinement.

## Toolbar arrangement — 2026-09-16

Preserve existing button colors, 6px radii and 40px targets. Put frequent actions (hours export, timetable card, memo, teacher dashboard) after top-row navigation. A full-width flex break starts the second row: search aligned under Home, then remaining actions; icon-only fullscreen is last at right. Keep direct-child search and Home for visitor-mode compatibility. Countdown width is one third of the former 250px (83.33px), with compact mm:ss text and full accessible description. Empty-room button is omitted. No timetable-cell redesign.

## Dense timetable refresh — 2026-09-12

The user's original screenshot is the layout authority. Restore inline type badge, subject badge and teacher name; restore inline student name, school/grade and status. Teacher names use .7rem, badges .58rem and students .75rem. Status is horizontal colored text with no border, background, shadow or minimum height. Its note-opening action and keyboard focus remain. Do not introduce vertical text or stacked student identities.

One-to-one lessons use a 2px inset gold boundary (`#b58a2e`), with teacher color `#654b16`. Their CSS fallback surface is `#fff9e9`; rendered lessons retain the inline teacher-hash pastel background, so the gold boundary does not imply a uniform gold surface. Selected student rows instead use a 3px strong-blue outline (`#0755b3`, offset -2px) over `#dbeafe`, plus a blue identity region with white name/school text and an underlined name. Red cancellation/status labels remain distinct (`#fee2e2` / `#991b1b` when selected). NEW rows retain a separate 1px accent border and small NEW text. Neither selection nor export changes source attendance; selection continues to use school-qualified student identity.

Preserve dense desktop comparison with an 1800px table minimum to keep inline fields inside columns; narrower screens scroll the timetable, not the toolbar. Existing mobile sizing remains. Toolbar actions wrap while labels stay intact. Student rows do not wrap. Note bubbles retain their 220px reading width. Calendar controls remain Monday-first and unchanged.

The login gate keeps the form immediately visible on a solid navy canvas (`#0b1637`) with a `#14254b` panel, 16px corners and `0 24px 64px rgba(0,0,0,.28)` shadow; no backdrop blur. The panel is at most 440px wide with 40px viewport clearance, 40px padding (28px at widths up to 480px), and top alignment in viewports no taller than 650px. Inputs use `#0b1938`, `#415477` boundaries, white text, 8px corners and a 48px minimum height. Primary buttons pair `#dbeafe` with `#14254b`; visible focus uses `#93c5fd`. Supporting copy uses `#becce6`, labels `#d6e1f4`, and placeholders `#acbddc`.

Login feedback is indeterminate: a 4px track with a moving `#93c5fd` segment and factual pending text, never an invented percentage or simulated success. Pending disables the submit button and exposes `aria-busy`; completion/retry text follows the actual result. Reduced motion replaces segment travel with a static subdued fill while retaining busy feedback. Authentication deadlines, retries and permissions remain unchanged.

## Teacher search and narrow toolbar — 2026-09-08

Keep the compact operations toolbar. The admin teacher picker reuses the navy primary, accent focus ring, white/bg surfaces, 6px control radius and 8px spacing. The popover has 8px padding/radius, a 280px preferred width clamped inside the viewport, and a 240px scrolling option region. Its input and options have 44px targets. No animation. Native select remains a hidden state adapter; keyboard-operable buttons own selection, Escape returns focus. At narrow widths the main search occupies its own row; border-box sizing prevents padding from spilling outside its container. Toolbar actions wrap independently of the two-dimensional timetable.

## Annex direction images — 2026-09-08

For lookup lessons in 2관 and 3관, show the user-supplied PNG unchanged instead of the main-building SVG. The image scales to panel width with its original aspect ratio and no crop; a labelled original-image link permits full-size inspection in a separate tab. Keep the assigned classroom title and destination address as HTML text even if the image cannot load. Addresses are supplied by the approved images: 2관 반포쇼핑타운 2동 5층; 3관 반포쇼핑타운 3동 4층. Reuse existing primary/SEDU blue and spacing. No new animation, dependency, authentication or timetable data changes.

## Visitor wayfinding — 2026-09-08

The supplied academy plan is authoritative for main-building room topology: office and room 9 at left; desk above the origin; rooms 1–4 above the corridor; rooms 8,7,6 below it; room 5 at right; entrance below the desk. Use an authored SVG diagram, not a raster image edit. Preserve the existing Pretendard stack and navy palette. Map tokens scoped to `.visitor-floorplan`: wall `--primary`, room surface `--bg`, selected room and route `--sedu-blue`, on-selected white, empty-room surface #f0fdf4 and text #166534 (existing study palette). Walls use 3 SVG units; route uses 5 units, room type 20 units, map captions 15 units. ViewBox 1000×470 follows the approved geometry, with origin (330,230) directly in front of the desk. Minimum diagram width 560px preserves readable room names; only the labelled map region scrolls on narrower screens.

Selected destination uses fill plus a textual destination label, not color alone. One 700ms path reveal runs on destination change; reduced motion displays the complete route immediately. No perpetual pulse, no layout animation, no route before selection, no invented inter-building path. A static arrow and plain-language desk-to-door instruction remain after animation. Repeated rendering with unchanged map content preserves the SVG and scroll position.

## 1. Atmosphere / signature

Live Timetable is a dense operations board. Information stays compact and calm, while a condition that requires a desk operator to stop and act is marked with one decisive rose-red warning treatment. Do not introduce decorative gradients, cards, or new visual families for operational warnings.

## 2. Color

| Token | Value | Role |
| --- | --- | --- |
| `--primary` | `#0f1746` | Primary navigation and headers |
| `--secondary` | `#004d40` | Secondary navigation |
| `--accent` | `#3b82f6` | Informational action accent |
| `--bg` | `#f8f9fa` | Application canvas |
| `--border` | `#e5e7eb` | Standard boundary |
| `--sedu-blue` | `#024C9B` | Product blue |
| `--status-alert-bg` | `#fff1f2` | Inactive enrollment warning surface |
| `--status-alert-border` | `#fb7185` | Inactive enrollment warning boundary |
| `--status-alert-text` | `#9f1239` | Inactive enrollment warning text |
| `--status-alert-badge` | `#be123c` | Inactive enrollment warning label |
| `--status-alert-on-badge` | `#ffffff` | Warning badge text |

The warning text and border colors are deliberately darker than the surface and meet the compact-control contrast requirement against their paired backgrounds.

## 3. Typography

Use the existing `Pretendard, sans-serif` operational stack. Standard student row: `0.85rem / 500 / 1.3 / 0`. Warning label: `0.64rem / 800 / 1.2 / 0`. Do not add a display typeface.

Apply antialiased font smoothing to the application shell. Time, countdown, and other changing numeric values use tabular figures so their width does not shift while updating. Headings may balance their line wraps, but compact table labels must retain their existing single-line behavior.

## 4. Spacing

Base unit: `4px`. Existing timetable row spacing is retained. Warning badge uses `--space-1` (`4px`) horizontal separation and `--space-half` (`2px`) vertical optical padding. No new layout spacing is introduced.

## 5. Components

`Enrollment alert`: existing student row, plus a `1px` solid `--status-alert-border`, `--status-alert-bg`, and a compact status label with `--status-alert-badge`. The label is factual only: `중지`, `보류`, `퇴원`, or `등록 상태 확인`. Hover keeps the current row elevation. In compact mobile teacher views, use the same border/surface with the status label alongside existing status chips.

## 6. Motion

No new motion is used for enrollment alerts. Existing hover transitions remain transform/opacity/shadow only. Reduced motion therefore needs no additional exception.

Primary compact controls use a `--press-scale` value of `0.96` for pointer press feedback. Login controls use 160ms feedback and gate controls use 180ms feedback. The existing teacher-view switch retains its 200ms explicit-property transition. The interaction is disabled for controls that are loading or disabled, and transition properties remain explicit.

## 7. Depth

The timetable uses compact borders as its primary depth system. Enrollment alerts use border and tonal contrast only, with no glow or new shadow.

## 8. Tomorrow review dashboard

## Toolbar attendance delta — 2026-09-17

Latest refinement (supersedes the earlier toolbar sizing and placement below): all right-hand commands sit in first-row groups, with 9px labels below 18px icons and 48px minimum-width/44px-height targets. Second row contains search and received-message strip only, plus an attendance-only refresh control. Teacher name is a distinct rounded navy-tinted label within each bubble. Search border is 2px primary navy. Refresh reuses the existing attendance query, not schedule refresh; loading disables the control and result remains accessible/visible. The first row has no horizontal scrolling: compact M/D(weekday) clock date, hidden role badge and home-only logout reserve desktop width. Date navigation is one pale navy segmented group with 40×44px controls, 11px labels above 16px SVG icons, 12px outer/8px inner rounding, and a navy Today control. At narrow widths controls wrap without clipping or shrinking hit areas. On phone widths the search and message strip stack to preserve usable widths.

Preserve the navy identity and timetable. First-row switches use 10px labels above 36×20px switches in 44px-tall hit areas. Four 40px icon actions (hours/card/memo/review) follow refresh; dashboard joins second-row actions. Search uses a 1px muted navy border (#94a3b8), pale navy surface (#f4f6fb), 14px radius, 44px height, 700 weight and an authored SVG search icon. Focus uses the primary navy outline. Second row contains search, one 44px-tall message strip, and remaining actions. Only today's actual received reports appear, newest first, with no hour lanes or empty-hour placeholders. Message bubbles use a soft #eef2f8 surface, 18px rounding, 40px hit targets and no accent stripe. Horizontal overflow keeps all messages reachable. Narrow layouts wrap the strip to full width; table scrolling remains independent. Current-time marker and 1:1 gold/student selection are unchanged.

The review modal is a dense operational surface, not a separate visual product. Its primary region is an error timetable with the same time × room mental model as the live timetable. Navy headers retain the existing navigation authority; rose surfaces identify immediate errors and amber surfaces identify review-level warnings. Table boundaries remain `1px` dividers because they encode coordinates. Nested issue cards use low-opacity ring and depth shadows rather than another hard container border.

The hierarchy is fixed: summary metrics → current-error timetable → next review stages and source status. Error cards always expose issue type, class type/subject, teacher, affected student, and a corrective reason. At narrow widths the modal and secondary dashboard stack vertically, while the two-dimensional error timetable keeps sticky time/room headers and scrolls inside its named region. Interactive tabs and close controls keep at least a `40px` hit area and use the existing `0.96` press scale.
# Account-managed subject icons (2026-09-17)

Subject badges use ACTIVE SUBJECT records from fir-lms-prod sharedIconAssets. Exact normalized names and configured aliases precede subject-family fallbacks; transparent variants take priority. The existing dense navy badge uses a 16px image rather than expanding the timetable to the account manager's suggested 20–28px size. Subject text is retained. Missing, failed, or unavailable images preserve the existing emoji. Reads run independently of timetable loading, once per authenticated account session, with manual refresh and account-change invalidation; no added polling. Both deployment surfaces use the same helper.

## Teacher dashboard — 2026-09-30

This direction applies only to the teacher dashboard. Treat it as a compact navy operational ledger: missing confirmations lead, row alignment carries comparison, and secondary statistics stay folded. The existing timetable and other product surfaces retain their own documented treatment. Implementation source: `Index.html` and `scripts/teacher-dashboard.css`; behavior and QA receipt: `docs/teacher-dashboard.md`.

The full-screen native dialog keeps its navy header, tabs and search/actions outside the scrolling content pane. The white inner surface is capped at 1440px, uses square outer corners and has no card shadow. The header is deep navy (#172b49), primary text dark slate (#172236), supporting text muted slate (#536176), and table headers pale slate (#f3f5f8). Fine row separators and a stronger table top rule define the ledger. Preserve the existing font stack; dashboard title is 24px/750, section headings 17px/750, table text 14px, and supporting text 12–13px. Counts and timestamps use tabular figures.

Keep the summary as four unboxed metrics. The current-schedule table places unviewed teachers first and offers a textual status filter; unread rust (#a23b26) and confirmed green (#316351) always accompany explicit labels. Show one selected date's history at a time. Average and highest/lowest view rankings belong in a collapsed disclosure. Administrator count/status controls remain an explicit edit mode with save and restore-original actions. Classroom assignment is a complete teacher table with expandable room details, building filter, sorting and search.

At 700px and below, use 18px horizontal gutters, a 20px title, two-column metrics and a full-width search field. Classroom columns preserve a 450px minimum and scroll horizontally inside their table region, with teacher names pinned at the left. Other dashboard content fits the viewport. Controls have visible blue focus (#2856a7); buttons retain 40px minimum height. Re-rendered selects preserve keyboard focus through stable IDs. Respect reduced motion; the dashboard adds no decorative motion.

## 시간표 전달 — 2026-10-01

승인된 시간표 전달 화면(`docs/handoff.html`)에 한정한 방향이다. 네이비(#203754)와 흰색의 운영 보드를 사용한다. 수업은 배경 상자 없이 흰색 행 위에 배치하고 얇은 구분선으로 시간대를 구분한다. 입력·버튼은 작은 반경(4–5px)의 직사각형이며 알약 배지와 장식용 왼쪽 색 띠를 추가하지 않는다. 시스템 한글 글꼴을 유지하며 제목(26px), 과목(16px), 학생(14px), 최대 동시 인원(26px)의 크기로 위계를 만든다.

학생명·시작 시/분·종료 시/분·유형·선택 비고를 상단 가로 입력에 배치하고 작은 화면에서는 두 줄로 접는다. 시/분 입력은 포커스 시 전체 선택, Tab 및 시 입력란의 콜론 이동, 화살표 증감과 두 자리 정리를 지원한다. 비고는 학생 추가 후 비우고 시간·유형은 유지한다. 과목은 해당 시간대의 텍스트 버튼과 대화상자에서 자유롭게 입력한다.

수업이 있는 시간대만 표시한다. 각 행 오른쪽에는 최대 동시 인원과 공통 눈금에 맞춘 막대 하나를 두며, 시간 중간의 인원 변화는 펼치기로 확인한다. 빈 보드는 선생님에게 첫 수업 입력을 안내하고 관리자에게는 날짜·검색·제출 선택을 안내한다. 600px 이하에서는 16px 좌우 여백, 21px 제목, 14px 과목, 13px 학생과 23px 인원 숫자를 사용한다. 관리자 수신함은 모바일에서 보드 위로 이동한다.

초안 자동 저장과 명시적 전송을 별개 상태로 표시한다. 서버 응답 전에는 저장·전송 완료를 표시하지 않으며, 실패·충돌 안내와 재시도·서버 초안 다시 불러오기 경로를 유지한다. 관리자 제출은 읽기 전용으로 보여 주고 버전별 처리 상태만 변경한다. 운영 시간표 수동 반영 안내를 화면에 유지한다. 입력과 버튼은 파란 포커스 표시(#3269b1)를 제공하고 reduced motion 설정을 존중한다. 구현·검증·릴리스 상태는 `docs/handoff.md`를 따른다.

## 등록·임시 연락처 — 2026-11-14

학생 명단의 `등록·임시 연락처` 동작은 기존 알림톡 패널 안에 날짜별 확인 폼을 연다. 기존의 조밀한 네이비 운영 화면과 글꼴을 유지한다. 폼은 최대 640px 너비이며, 관계 이름과 연락처 정보를 얇은 구분선으로 나눈다. 입력은 흰 배경, 6px 모서리, 44px 최소 높이와 14px 글자를 사용한다. 저장 버튼은 네이비(#183755), 키보드 포커스는 파란 외곽선(#0755b3)으로 표시한다. 480px 이하에서는 관계별 행을 한 열로 접고 폼 버튼을 전체 너비로 펼친다. 새 이미지나 장식 애니메이션은 추가하지 않는다.

날짜의 수업 목록은 접힌 펼침 영역에서 확인한다. 학생 선택에는 등록 여부와 `중지 · 임시 참여` 상태를 글자로 표시하고, 학교·학년이 일치하지 않는 후보는 선택할 수 없게 한다. 등록 번호는 마스킹하여 우선 사용하며, 입력 가능한 관계에만 임시 번호란을 제공한다. 기존 임시 번호 유지와 학생·수신자 관계 확인은 명시적인 체크박스로 받는다. **날짜별 저장 원칙:** 임시 연락처는 해당 수업일에만 적용하며 등록 관리 번호와 중지 상태를 유지한다. 저장 중에는 입력을 잠그고 상태를 알리며, 완료 후에도 아직 알림톡을 보내지 않았음을 표시하고 별도의 `발송 준비 확인` 동작으로 연결한다.

구현 근거는 `assets/alimtalk-notice-contacts-ui.js`, `assets/alimtalk.css`와 `Index.html`의 명단 진입 동작이다. 시각 검토는 합성 컴포넌트 하네스의 데스크톱·모바일 화면(`.impeccable/review/desktop.png`, `.impeccable/review/mobile.png`)에 한정해 통과했다. 전체 앱이나 실제 운영 발송 검증을 뜻하지 않는다.

## 로그인·수업일 선택·직원용 도구 모음 — 2026-12-12

이 세 영역에서는 아래 배치 기준이 이전 지침에 우선한다. 로그인과 수업일 선택 화면은 왼쪽 네이비 배경에 흰색 학원 로고와 탁상달력·시계 이미지를 두고, 오른쪽 흰 영역에 로그인 폼 또는 월간 달력을 배치한다. 760px 이하에서는 로고와 이미지를 상단으로 옮긴다. 달력에서 시간표가 있는 날은 연한 파란색 바탕으로, 오늘은 파란 테두리로 구분한다.

직원용 시간표 상단은 공지·시계, 날짜 이동·검색·업무 버튼, 출결·갱신 상태 순으로 나눈다. 권한이 있는 직원은 연한 파란색 `출결 전달함`과 네이비 `시간표 발송` 버튼을 메뉴를 열지 않고 바로 누를 수 있다. 768px 이하에서도 검색 옆에 두 버튼을 유지하고, 강사·강의실 선택과 `업무 도구`·`보기 설정`은 `도구`를 눌러 펼친다.

## 라이브 시간표의 12월 장식

한국 시간 12월에는 실무자·강사·2371 조회 화면에 같은 장식을 표시한다. 눈 내리는 풍경은 도구 모음 위의 전용 영역 안에만 두고 가로로 긴 휴대폰에서는 높이를 34px로 줄인다. 25일까지는 크리스마스 인사, 26일부터 연말까지는 연말 인사를 표시한다. 실제 날짜를 기준으로 전환하며 수업일을 변경해도 유지된다.

눈 내리기는 동작 줄이기 설정을 따르며 우측 버튼으로 멈추거나 다시 시작할 수 있다. 정지 선택은 해당 브라우저에만 저장한다. 인쇄와 수업 이미지 저장에는 장식을 포함하지 않는다.
