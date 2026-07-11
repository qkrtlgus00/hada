# PROGRESS.md

이 문서는 "내 계정 관심 프로필 순위" (X Ranker) 확장 프로그램의 **목적, 현재 기능, 진행 이력**을 한눈에 파악하기 위한 개요입니다. 아키텍처/개발 방법 상세는 [CLAUDE.md](CLAUDE.md)를 참고하세요.

## 목적

X(트위터)에서 **내 트윗에 반응(좋아요/리트윗/인용/멘션)한 계정들을 자동/수동으로 수집**하고, 반응 빈도 기준으로 "나에게 관심 있는 프로필" 랭킹을 만들어 화면에 위젯으로 보여주는 크롬 확장. 부가적으로 메모/할일/스티커/배너 등 개인화 위젯 기능을 함께 제공한다.

## 현재 버전 상태

- `manifest.json` 기준 배포 버전: **v0.5.3**
- `content.js`/`background.js`/`styles.css` 헤더 주석, `popup.html` 버전 표시(과거 `v0.4.0`으로 방치돼 있었음) 모두 `v0.5.3`으로 통일 완료 (2026-07-04).

## 핵심 기능

### 1. 인터랙션 수집
- **수동(passive) 수집**: 사용자가 X에서 좋아요/리트윗/인용/멘션 목록 페이지(또는 모달)를 열람할 때, `content.js`가 현재 페이지 유형을 감지(`getPageInfo()`)해 화면에 보이는 사용자 카드를 스크래핑.
- **자동(auto) 수집**: 팝업/위젯에서 "자동 수집" 실행 시 `background.js`가 화면 안(비활성) 팝업 창을 하나 띄워, 지정한 사용자명의 프로필 → 최근 트윗 N개의 좋아요/리트윗/인용 → 멘션 알림까지 순회하며 자동 스크롤로 전체 목록을 긁어옴.
- 자기 자신 계정은 결과에서 자동 제외, 동일 (트윗, 반응유형, 유저) 조합은 중복 집계하지 않음.
- 반응별 이벤트에는 타임스탬프가 기록되어 기간별(일/주/월/전체) 랭킹 필터가 가능함.

### 2. 랭킹 위젯 (온페이지 UI)
- 종합/좋아요/리트윗/인용/멘션 5개 카테고리 랭킹, 기간 필터(일별/주간/월간/전체).
- 다크/라이트 포함 9종 테마 + 커스텀 테마(글자색·배경색·투명도·배경이미지) + 테마 프리셋 저장/불러오기.
- 위젯 드래그 이동, 리사이즈, 접기/펼치기, 최소화(별도 복원 아이콘으로 전환).
- 배너 이미지(줌/오프셋 조정) + 최대 5개의 말풍선(다중 텍스트, 색상/투명도/폰트크기 개별 설정, 드래그/리사이즈).
- 메모장(리치텍스트 서식 툴바), 할일 목록(자정 자동 정리), "인기글" 사이드 패널(트윗별 반응 수 통계).
- 데이터 내보내기/가져오기(export/import), 전체 초기화.

### 3. 팝업 (toolbar popup)
- 읽기 전용 요약: 수집된 사용자 수, 트윗 통계 수, X 사용 시간(누적 활동 시간 트래킹 기반).

### 4. 다중 탭 협조
- 여러 X 탭을 동시에 열어도 하나만 "primary" 탭으로 동작하도록 heartbeat 방식으로 조율 (`setupExclusiveHeartbeat`).

## 진행 이력 (알려진 범위)

코드에 남아있는 변경 이력은 아래 두 출처뿐이며, 그 이전 버전들의 세부 변경 내용은 코드/문서에 남아 있지 않음:

- **v0.5.1 (content.js 헤더 주석 기준)**: 배너 이미지 object-fit 처리 및 줌(10~400%), 서식 도구 색상 통합, 배경 이미지 시 accent 배경 50% 불투명 처리, 새 창 뜨는 것을 막는 최소화 팝업/탭그룹 전략 도입, 랭킹 프로필 이미지 fallback 렌더링, 스티커 z-index/비율 유지 리사이즈, 최소화 복원 아이콘 개선, 다중 말풍선(최대 5개) 도입, 테마 프리셋 저장/불러오기, observer 디바운스를 통한 성능 개선, 인기글 유니크 카운트 집계.
- **v0.5.3 (README.md 기준, 최신)**: 트위터 사용 중 확장으로 인한 **멈춤(freezing) 현상**을 성능 최적화로 해결.
  - DOM 전체를 감시하던 `MutationObserver` 2개 → 1개로 통합 + 콜백을 초경량화하고 실제 수집은 DOM 변경이 멎은 뒤 600ms에 1번만 실행하도록 디바운스.
  - URL 변경 감지를 옵저버 기반에서 700ms 주기 폴링으로 전환.
  - 사용 시간 추적용 mousemove/scroll/wheel 리스너에 500ms 쓰로틀 적용.
  - README에 명시된 회귀 점검 결과: 문법/CSS/중괄호 검사 통과, 옵저버 통합 확인, 무거운 DOM 순회는 자동수집 워커 탭에만 존재함을 확인, 기존 기능(저장 방어/병합, 화면 밖 창 방지, 누적 수집, 할일 자정 정리, 스티커 동기화, 인기글 랭킹) 전부 유지 확인.

## 진행 이력 (계속)

- **2026-07-04 (인장/투두/구조 개선)**: 사전 점검 보고서(빈 인장 저장·재렌더 깜빡임·투두 IME 중복·레거시 완료 투두 소멸·탭 간 리셋 미전파·버전 불일치)를 바탕으로 기존 기능/스키마를 바꾸지 않는 선에서 보강.
  - `content.js` `scheduleAvatarBackfill()`: 1회성 1200ms 백필 → 800/1800/3500ms 다단계 재시도 + 같은 스코프 재스캔(username 매칭)으로 보강 범위 확대.
  - `content.js` `render()`: 랭킹 리스트를 매번 `innerHTML`로 통째 재생성하던 것을 `renderRankingList()`/`updateAvatarImg()`로 교체 — `data-uid` 기준 DOM 재사용, `<img>`는 `src`가 동일하면 건드리지 않아 재렌더 시 인장 깜빡임/재로딩 제거.
  - 투두 입력 `keydown`에 `isComposing`/`keyCode 229` 가드 추가 → 한글 등 IME 조합 확정 Enter로 인한 중복/오입력 방지.
  - `loadAll()`에 레거시 마이그레이션 추가: `done:true`인데 `doneDate` 없는 구버전 완료 항목은 오늘 완료로 간주해 `doneDate` 채움 → 자정 정리 로직이 즉시 삭제하지 않도록 보존.
  - `saveTodos()`에 `saveTodosInFlight` 가드 추가(설정/interactions와 동일 패턴) → 저장 탭 자신에게 오는 `storage.onChanged`로 인한 이중 렌더 제거.
  - `refreshCollect()`/`resetAllData()`가 `resetSignal` 타임스탬프를 함께 저장 → 다른 탭도 "진짜 리셋"임을 인지해 메모리를 비우도록 전파(기존엔 빈 `interactions` 저장을 다른 탭이 보호 로직 때문에 무시했음).
  - 완료 토글 버튼 라벨을 상태 설명 → 동작 설명으로 변경("완료 표시/숨김" → "완료 숨기기/보이기").
  - 자정 정리에 60초 폴링과 별개로 자정 정각 즉시 트리거(`scheduleNextMidnightCleanup`) 추가로 최대 60초 지연 제거.
  - 버전 문자열 4곳(`content.js`/`background.js`/`styles.css`/`popup.html`) `v0.5.3`으로 통일.
- **2026-07-04 (인기 게시물 새 탭 위젯/테마 문제 수정)**: "인기 게시물 Top 10" 패널의 트윗 링크(`target="_blank"`)로 새 탭이 열리면 그 탭에도 위젯이 완전히 새로 생성되어 테마를 포함한 설정을 다시 읽고, 결과적으로 원래 탭의 테마가 새로고침 시 예전 값으로 되돌아가는 문제가 있었음.
  - `content.js` 최상단에 `detectSkipWidgetMode()`/`SKIP_WIDGET` 추가 — `AUTO_MODE`(자동수집 워커 탭 감지)와 동일한 해시(`#xr-view=1`)+쿼리(`?xr_view=1`) 이중 감지 패턴을 그대로 재사용.
  - 이 마커가 붙은 탭에서는 `initWidget()`을 아예 호출하지 않음 → 위젯이 뜨지 않고, `settings`를 읽거나 저장하는 코드 경로 자체가 실행되지 않으므로 원래 탭의 테마도 더 이상 영향받지 않음.
  - `renderSidePanel()`의 인기 게시물 링크 href에 `?xr_view=1#xr-view=1` 마커 추가.
- **2026-07-04 (프리셋/테마/스티커 복원 문제 수정)**: 프리셋 내보내기→가져오기→적용 흐름에서 테마가 부분만 적용되고 인기글에 즉시 반영되지 않으며 스티커 위치가 깨지는 문제를 코드 흐름 추적으로 규명해 수정. (근본원인 4건, 사용자 결정: 전부 수정 / 스티커는 페이지 고정 거동 유지)
  - **문제 1 (인기글·스티커 레이어 테마 미적용, 근본원인)**: `initWidget()`이 `createWidget()`(내부에서 `applyState()` 호출) → `createSidePanel()` → `createStickersLayer()` 순으로 실행돼, 테마 적용 시점에 `sidePanel`/`stickersLayer`가 아직 `null`이라 테마 클래스·커스텀 변수가 사이드패널에 한 번도 적용되지 않았음(테마 재선택해야 적용되던 원인). → `createSidePanel()`/`createStickersLayer()` 생성 **후** `applyState()`를 한 번 더 호출하도록 순서 보정.
  - **문제 2 (크로스버전 프리셋 부분 적용)**: `mergeDefaults`가 배열 내부(`themePresets[].customTheme`)를 백필하지 않아, 예전 프리셋에 `opacity` 등이 없으면 `hexToRgba(bg, NaN)`로 배경이 깨졌음. → 프리셋 적용부를 `{ ...DEFAULTS.customTheme, ...p.customTheme }` 병합으로 변경 + 투명도 % 라벨 동기화.
  - **문제 3 (export/import 정규화·버전)**: `exportData()`의 `version` 하드코딩(`0.5.1`)을 `chrome.runtime.getManifest().version`으로 대체. `importData()`가 저장 전 `mergeDefaults(DEFAULTS, data.settings)`로 정규화 + 백업 버전 콘솔 로그.
  - **문제 4 (스티커 좌표, 결정: 페이지 고정 거동 유지)**: import된 비부착 스티커가 예전 세션 스크롤이 섞인 절대 좌표라 화면 밖에 배치되던 것을, `clampImportedStickers()` 헬퍼로 **import 시점에만** 현재 뷰포트 안으로 보정. 좌표계·드래그 수식·CSS position은 불변(스크롤 시 함께 이동하는 기존 거동 유지).
- **2026-07-04 (전체 리셋을 실제 전체 초기화로 수정)**: 점검 결과 `resetAllData()`가 이름과 달리 `interactions`/`tweetStats`(랭킹)만 지우고 `settings`(배경 이미지 `customTheme.bgImage`·배너·테마·위젯 위치 등)/`todos`/`memoHtml`/`usageSec`/`stickers`는 그대로 둬서, **전체 리셋 후에도 배경 이미지가 남는** 문제를 확인. 사용자 결정: 이름대로 진짜 전체 초기화.
  - `resetAllData()`([content.js:2566](content.js:2566))를 `chrome.storage.local.clear()` → `location.reload()`로 변경 → 모든 저장 키(레거시 `memo`, heartbeat 포함)가 제거되고 reload 시 `loadAll`이 DEFAULTS로 깨끗하게 재초기화.
  - 확인 문구를 실제 삭제 범위(배경·배너·스티커·테마·위젯 위치·투두·메모·사용시간·랭킹)와 "되돌릴 수 없음"을 명시하도록 변경([content.js:1596](content.js:1596)).
  - 참고: 다른 열린 탭은 새로고침 시 완전 반영(storage.onChanged로 일부만 즉시 갱신).
- **2026-07-04 (자동 수집 "인원 2명만 뜸" — 수집 완전성 수정)**: `분석할 최근 트윗 수=200`으로 수집해도 랭킹에 2명만 뜨는 문제. 표시/필터/중복제거 로직은 정상 확인. 근본 원인은 **포커스 없는(background) 워커 창을 Chrome이 throttle**해서 프로필 타임라인이 스크롤로드되지 않아 본인 트윗을 몇 개밖에 못 모으는 것(코드 주석에 "Shift 디버그는 되고 일반은 안 되던 원인이 정확히 이것"으로 이미 명시됨). 목록 페이지엔 포커스 보조가 있었으나 프로필 단계엔 없었음.
  - `background.js` `startAutoCollect`: 프로필 `navigateAndWait("profile")` 동안만 워커 창을 포커스했다가 완료 후 사용자 창으로 복귀(디버그 모드는 이미 포커스 상태라 제외). 프로필은 1회 네비게이션이라 포커스 뺏김 최소.
  - `content.js` `autoScrollAndCollect` 프로필 분기: 스크롤 반복 12→25회, 조기 종료 정체 3→5회, 스텝당 대기 350→450ms + 스크롤 직후 재수집 1회 추가 → 트윗을 `tweetLimit`에 근접하게 충분히 수집.
  - 랭킹 계산/필터/`maxDisplay`/성능/다른 수집 단계는 불변.
- **2026-07-04 (자동 수집 후 "아무것도 안 뜸" — 집계 반영 pull 안전망)**: 워커 창은 뜨고 백그라운드 수집은 도는데 위젯에 진행/완료 메시지·랭킹이 전혀 안 뜨는 문제. 위젯 반영이 전적으로 push(`chrome.tabs.sendMessage` 진행/완료 + `chrome.storage.onChanged`)에 의존해, 수집 중 워커로 포커스가 이동하거나 리스너 미발화/`saveIntInFlight` 가드로 push 링크가 끊기면 백그라운드는 수집해도 위젯은 텅 빈 채 남는 것이 원인. 집계 계산/중복/필터 자체는 정상(원인 아님).
  - `content.js`에 `startAutoPoll()`/`stopAutoPoll()`([content.js:2534](content.js:2534)) 추가: 자동 수집 중 **2초마다 `chrome.storage.local`을 직접 읽어(pull)** in-memory 병합 후 `render()`+`renderSidePanel()` → push가 끊겨도 랭킹이 채워지는 안전망. 병합 규칙은 `saveInteractions`와 동일(내 최신값 우선).
  - `startAuto`에서 시작, `stopAuto`/`autoComplete`/시작 실패 분기에서 정지([content.js:1120](content.js:1120), [content.js:2507](content.js:2507), [content.js:2530](content.js:2530)).
  - 완료/오류 메시지 유지: 오류(✗)는 15초로 더 오래 노출해 원인 확인 가능.
  - 인장/이름은 기존 `renderRankingList`/`updateAvatarImg`로 함께 표시(인장 없으면 이니셜+이름). 집계 계산·필터·성능·수동 수집·UI는 불변.
  - ⚠ 미검증: 브라우저 실행 테스트 필요. `[BG] … 저장된 총 인원 M명`이 0이면 수집 소스(로그인/DOM/throttle) 문제로 별도 진단 필요.
- **2026-07-04 ("프로필 로드 실패" 회귀 수정 — 타임아웃 상향)**: 자동 수집 시 "✗ 프로필 로드 실패 - 워커 탭 로그인 확인 필요 (프로필단계)"가 뜨는 문제. 로그인 문제가 아니라, 직전의 프로필 스크롤 강화(12→25회, ~11초)가 백그라운드 프로필 타임아웃(12초)을 초과시켜 발생한 회귀. content가 12초 내 결과를 못 보내 `navigateAndWait`가 timeout→재시도 초과→`catch`에서 해당 메시지 표시.
  - `background.js`: 프로필 `navigateAndWait` 타임아웃 **12000→30000**([background.js:134](background.js:134)) — 실제 완료 시간(~13~17초)보다 넉넉히 잡아 타임아웃 자체를 없앰.
  - `background.js`: 목록(likes/retweets/quotes) 타임아웃도 빠듯(≈17~18초 vs 20초)해 **20000→25000**([background.js:164](background.js:164))로 재발 방지.
  - 워커 포커스 로직·스크롤 25회·집계 폴링·UI는 불변.
- **2026-07-04 (자동 수집 인원 누락 개선 — 점진 스크롤 + 관찰 수집 + 커버리지)**: 수동은 정확한데 자동은 일부 누락되던 문제. 원인은 목록 수집이 `scrollTop=scrollHeight`로 크게 점프해 가상 스크롤이 중간 밴드를 렌더 전에 제거 → 누락. (throttle·조기종료·스크롤러 오탐이 가중.)
  - `content.js` `autoScrollAndCollect` 목록 분기 재작성: **뷰포트 0.8배씩 점진 스크롤**(겹치게 이동)+매 스텝 수집으로 밴드 누락 제거. **스코프 MutationObserver**(워커 전용)로 렌더 즉시 수집. 종료 조건을 **바닥 도달+정체 / 오랜 정체 / 시간예산(14s)**로 정교화, 반복 상한 25→시간기반. UserCell 모드만 인장 보강 tail 수행(quotes/mentions는 생략).
  - **커버리지 저장**: content가 "완전수집(바닥도달) 여부"를 `reachedEnd`로 보고 → `sendAutoResult` extra → `handleAutoResult`→`updateTweetStat(t.id, action, count, reachedEnd)`가 `tweetStats[id].{like,retweet,quote}_complete` 저장.
  - **모니터링 UI**: 인기글 패널에 미완 트윗 `⚠ 일부` 배지, 콘솔 `xrAudit()`로 완전수집 못한 트윗 나열.
  - **타임아웃 정합**: 스크롤 예산(14s)+시작대기+인장대기 총합을 커버하도록 목록 25000→30000, 멘션 9000→20000.
  - ⚠ **의도적으로 구현하지 않고 개선안으로 남긴 충돌 4건**(아래 "알려진 이슈" 참조): 지속 워커 포커스, 정확 카운트 교차검증, 수동/자동 하비스터 완전 통합, 자동 재수집.
  - ⚠ 미검증: 브라우저 실행 테스트 필요(스크래핑 로직이라 정적 검증만 함).
- **2026-07-04 (API 기반 자동 수집 도입 — 창 뒤로 + 전원 수집)**: DOM 스크래핑은 워커 창이 활성 렌더여야 X가 목록을 로드해 "창 뒤로"와 "전원 수집"이 상충(6명만 수집됨). 사용자 결정: **A) X 내부 GraphQL을 세션으로 fetch**해 스크롤·포커스 없이 전원 수집.
  - `content.js` API 모듈 추가: `getApiContext`(ct0 csrf + 번들에서 bearer/queryId 런타임 발견), `xGraphQL`, `apiCollectReactors`(Favoriters/Retweeters 커서 페이지네이션 전원), `apiGetUserId`/`apiGetOwnTweetIds`(UserByScreenName/UserTweets), `apiSearchAuthors`(인용=`quoted_tweet_id:`, 멘션=`(@user)`), `runApiMode`(오케스트레이션+스트리밍 보고+프로브). `xr_auto=api` 모드로 진입.
  - `background.js`: `startAutoCollect`가 **API 우선 시도**(`runApiCollect` — 워커 탭 1개를 x.com/{user}?xr_auto=api로 열고 트리거, apiUsers 스트리밍을 `saveUsers`로 저장, 45s 무진행 워치독). 실패/불가(`api_unavailable`) 시 **기존 DOM 네비게이션으로 폴백**. `handleApiUsers`/`handleApiResult` 추가, `finishAuto` 공통 정리.
  - **포커스 조작 전면 제거**("새 창은 뒤로"): 프로필 포커스·좋아요/RT 900ms 포커스 삭제. 워커 창은 생성 즉시 사용자 창으로 포커스 복귀되어 뒤에 머묾.
  - **커버리지**: API는 커서 소진=전원이므로 `_complete=true`로 저장.
  - ⚠⚠ **강한 미검증 경고**: X GraphQL 쿼리ID/스키마/CORS(번들 fetch)/features 요구는 X에 따라 달라 **API가 실제로 동작할지 브라우저 테스트 전에는 불확실**. 동작 안 하면 프로브가 감지해 **DOM 폴백**(기존 동작, 단 포커스 없어 수집 적음). 실패 시 service worker 콘솔 `[X Ranker API] ctx …`/`프로브 실패`, `[BG] API 수집 불가` 로그로 원인(쿼리ID 미발견/CORS/HTTP코드) 확인 후 조정 필요.
- **2026-07-04 (완료 창[진단 포함] + API 견고화 + 정밀 수집 토글)**: 여전히 6명 → API가 안 붙는 것으로 추정(원인이 콘솔에만 있어 안 보임). 완료 창이 진단까지 표시하도록 설계해 두 요청을 함께 해결.
  - **완료 창(Part A)**: 집계 완료 시 **위젯 모달**(`showCompletionModal`, styles.css `#xr-complete-modal`) + **시스템 알림**(`chrome.notifications`, manifest `notifications` 권한). 표시: 방식(API/DOM), **폴백 사유**(csrf 없음/쿼리ID 미발견/프로브 실패/HTTP…), 추가 건수, 총 인원, **미완 트윗 수**. `sendComplete(msg, detail)`가 구조화 detail 전송.
  - **API 견고화(Part B-1)**: 번들 fetch가 content에서 CORS로 막히던 것을, `manifest`에 `abs.twimg.com` 호스트 권한 추가 + **background `discoverApiCtxFromScripts`가 대신 fetch·정규식 추출**(CORS 우회) → content `getApiContext`가 `discoverApiCtx` 메시지로 위임받음. `HARDCODED_QUERY_IDS`(현재 비어둠, 필요 시 갱신) 폴백.
  - **정밀 수집 토글(Part B-5)**: `DEFAULTS.precisionCollect`(기본 off) + 설정 체크박스. **API 실패로 DOM 폴백일 때만** 워커 창 잠깐 포커스(프로필/목록) → 누락↓(창이 잠깐 뜸). 기본은 창 뒤로 유지. `startAuto`→`autoState.precision` 조건부.
  - ⚠ 미검증: 브라우저 실행 필요. **첫 실행의 완료 창 내용이 다음 스텝을 결정**(예: "DOM 폴백 · 사유=쿼리ID 미발견(Favoriters,…)" → 발견 정규식/하드코딩 보강).

- **2026-07-04 (API 쿼리ID 워밍업 — Favoriters lazy 청크 해결)**: 완료 창 진단 "쿼리ID 미발견(Favoriters)"로 원인 확정 — Favoriters/Retweeters/SearchTimeline은 프로필 페이지엔 없는 **지연 로딩 청크**라 background 번들 스캔이 못 찾음(UserTweets/UserByScreenName은 메인 번들이라 발견됨).
  - `background.js` `runApiCollect` 다단계 워밍업으로 재작성: ①프로필(scan)에서 메인 쿼리ID+지문 → ②content가 주입 쿼리ID로 트윗ID 확보(`apiGetTweetIds`) → ③워커를 `status/{id}/likes`·`/retweets`·`search`(scan)로 잠깐 이동해 **lazy 청크 로드 → 쿼리ID 누적**(`warmupDiscover`) → ④완전한 쿼리ID+트윗ID를 content에 **주입해 runApiMode 실행**(직접 API 전원 수집). 헬퍼 `navWorker`/`askWorker` 추가. 쿼리ID를 번들 지문 키로 `apiQueryCache`에 캐싱(2회차 워밍업 생략).
  - `content.js`: `scan` 모드(위젯·수집 안 함, `getScripts`만 응답) 추가, `apiGetTweetIds` 핸들러 추가, `runApiMode(username, tweetLimit, injected)`가 주입 ctx/트윗ID 우선 사용(self-discovery 생략). api 모드 URL 자체시작 제거(주입 없는 실행 방지).
  - 안전망 불변: 워밍업으로도 Favoriters 못 찾으면 DOM 폴백 + 완료 창에 사유.
  - ⚠ 미검증: 브라우저 필요. 완료 창이 "API(전원 수집) · 수백 건"이면 성공. "쿼리ID 미발견(Favoriters) - 워밍업 후에도"면 lazy 청크가 scan 페이지에서 안 뜬 것 → 다음: MAIN-world 훅.
- **2026-07-04 (MAIN-world 훅으로 Favoriters 쿼리ID 캡처 — A+B)**: 스크립트 스캔 워밍업이 "쿼리ID 미발견(Favoriters) - 워밍업 후에도"로 실패(비포커스 워커에서 lazy 청크가 제때 로드 안 됨). 단 그때까지 `apiGetTweetIds` 성공 = 인증·API 정상 → Favoriters 쿼리ID만 필요. 해결: X가 실제 부르는 GraphQL URL에서 queryId를 직접 캡처.
  - **신규 `xr_hook.js`(MAIN-world content script)**: `fetch`/`XHR`를 읽기 전용 래핑 → `/i/api/graphql/{qid}/{Op}`에서 op·qid를 `postMessage`. `manifest`에 `world:"MAIN"` content_scripts 항목 추가(document_start).
  - **content.js**: 훅 postMessage 수신 → `apiCapturedQueryIds`에 병합 저장(인메모리 가드). 모든 x.com 탭에서 동작 → **패시브 학습**(사용자가 좋아요/RT 목록 열면 자동 캡처).
  - **background.js**: `runApiCollect`가 ①`mergeCaptured`로 캡처 캐시 우선 병합(창 조작 0) → ②그래도 Favoriters 없으면 `focusedWarmup`(워커 창 **1회 잠깐 포커스**하고 likes/retweets/search 방문 → X가 호출 → 훅 캡처). 스크립트 스캔 `warmupDiscover` 제거.
  - 안전망: 캡처 실패 시 DOM 폴백 + 완료 창 "좋아요 목록을 한 번 열어보세요" 안내.
  - ⚠ 미검증: 브라우저 필요. **좋아요 목록 1회 열고 [시작]** → 완료 창 "API(전원 수집) · 수백 건"이면 성공. 콘솔 `[X Ranker HOOK] captured Favoriters=…` 확인.
- **2026-07-04 (API가 method=API인데 0명 — 응답 파서 스키마 수정)**: 완료 창 "API(전원 수집) · 0건 · 0명" = 훅/쿼리ID/트윗ID/프로브 전부 성공, 최종 API도 실행됐으나 **반응자 추출 0**. 원인: `xUsersFromTimeline`이 `legacy.screen_name`만 읽는데 **X가 User 스키마를 legacy→core로 이동**(screen_name/name=`result.core.*`, 인장=`result.avatar.image_url`). 그래서 좋아요/RT/인용/멘션 전부 0. (앞 단계는 rest_id/트윗 legacy.full_text 써서 정상이었음.)
  - `content.js` `xUsersFromTimeline` 재작성: `result.core`→`result.legacy`→`result.avatar` fallback으로 username·name·인장 추출(신·구 스키마 모두). 좋아요/RT/검색(인용·멘션) 한 번에 수혜.
  - 진단 로그 추가: `xGraphQL`이 HTTP 400 본문·GraphQL `errors` 노출, `apiCollectReactors`가 페이지별 추출 인원 로그(`[X Ranker API] Favoriters #… : 총 N명`).
  - ⚠ 미검증: 브라우저 필요. 완료 창 "API · 수백 건" + 랭킹에 인장/이름 뜨면 성공. 0이면 콘솔 `errors`/`총 0명` 로그로 파서·피처 재보정.

- **2026-07-04 (개발자 리뷰 반영 — API 정확도/안정성 개선)**: API 경로 코드 리뷰에서 찾은 결함 수정.
  - **#1 검색 과다 수집 수정**: `apiSearchAuthors`가 `xUsersFromTimeline`(응답 내 모든 유저)을 써서 인용/멘션 트윗의 **원본 작성자·멘션된 사람까지 오집계**하던 것을, 신규 `xAuthorsFromSearch`(각 결과 트윗의 **최상위 작성자만**)로 교체. 파서 공용부는 `userFromResult`로 리팩터.
  - **#2 레이트리밋 안전장치**: `apiCollectReactors`/`apiSearchAuthors` 429 시 **지수 backoff(2s→…30s)**, `__xrCancelled` 확인.
  - **#3 스키마 하드닝**: `apiGetOwnTweetIds` 작성자 판별에 `core.user_results.result.rest_id` fallback(트윗 author id 이동 대비).
  - **#6 커서 관용**: 빈 페이지 1회로 즉시 종료하던 것을 `stale>=3`로 완화(중간 빈 페이지에도 뒤쪽 수집).
  - **#5/#7 완료 창 안내**: DOM 폴백이면 "정밀 수집 켜기/좋아요 목록 한 번 열기" 안내, API인데 0명이면 "추출 0 - 콘솔 로그 확인" 힌트.
  - 보류: #4(죽은 코드 정리 — 리스크 대비 이득 적어 유지), #8(문서/워커 최소화 — 선택).
  - ⚠ 미검증: 브라우저 필요. 특히 인용/멘션 명단에 엉뚱한 계정 없어야(#1), 대량 계정에서 정체 없어야(#2).

- **2026-07-04 (스크래핑 원칙 적용 — DOM 수집 결측 진단 + 이름 하이브리드)**: "특정 필드만 공백"(파싱 계약 부분 유효)을 근본 예방하기 위해 확장 DOM 경로에 적용.
  - **B 이름 하이브리드**(`extractUser` [content.js:787](content.js:787)): 표시명을 `[data-testid="User-Name"]` 의미 기반 셀렉터 우선 → span 휴리스틱 폴백 → username. 반환에 `_blank`(name/avatar 결측·nameSrc) 표식 추가(스토리지엔 미저장 — `collect`/`saveUsers`가 명시 필드만 사용).
  - **A 결측 진단**(`collect`): username/name/avatar 필드별 blank 집계, 이름 결측 >50%면 **"이름 셀렉터 깨짐 의심" 콘솔 경고**(조용한 공백 방지). `lastFieldStats`에 저장 → `xrDebug()`가 필드별 결측률 + 첫 요소 필드 표본 출력.
  - 보류: C(`extractTweetInfo` 날짜/카운트 — 확장에 소비처 없어 dead data라 생략), D(명시적 대기 — 패시브는 이미 MutationObserver 디바운스로 부합).
  - 성능 원칙(디바운스/워커 한정)·기존 수집·랭킹·API 경로 불변. ⚠ 브라우저 미검증.

- **2026-07-04 (중지 시 워커 창 즉시 제거 + 취소 가드)**: [중지] 시 생성 중이던 워커 창이 최대 수~십수 초 남던 문제(원인: `stopAuto`가 `cancelled`만 세팅, 창 제거는 flow가 `finishAuto` 도달해야 → navWorker/워밍업/45s 워치독에 지연) + createWorker 도중 Stop 레이스.
  - `background.js` `stopAuto`: 즉시 `cleanupWorker`(창 제거, 디버그 제외) + `apiResolve`/`pendingReject` 즉시 해제로 flow 빠른 unwind. sendComplete는 안 함(중복 방지).
  - `startAutoCollect`: `createWorker` 직후 `cancelled`면 `finishAuto` 후 종료(레이스). API 결과 수신 후 `cancelled`면 데이터 일부 있어도 항상 "✗ 사용자 중지"로 마감.
  - `navWorker`/`askWorker`/`focusedWarmup`: 앞단 `cancelled`/worker null 가드(닫힌 창 조작·TypeError 방지, 빠른 종료).
  - `content.js` `startAutoPoll`: 8분 하드 타임아웃(백그라운드가 완료 못 보내도 폴링 무한 방지).
  - ⚠ 렌더링 실테스트는 샌드박스(확장 런타임·X 로그인 없음)라 불가 → 정적 추적. 브라우저에서 시작 직후/워밍업 중/수집 중 중지 시 창 즉시 제거·"중지" 1회·콘솔 에러 없음 확인 필요.

- **2026-07-04 ([시작] 중간 멈춤 개선)**: API 수집 중 진행이 멈춘 듯 보이는 현상(실제론 대기+진행표시 미갱신) 개선.
  - **A fetch 타임아웃**(`xGraphQL`): AbortController 15s → 네트워크 스톨 시 무한 대기 제거(에러로 던져 재시도/backoff).
  - **B 진행 세분화**(`apiCollectReactors`/`apiSearchAuthors`): 페이지·누적 인원 진행(`3/10 좋아요 · 320명 (p4)`) + 429 시 **대기 카운트다운**(`레이트리밋 대기 8s…`) → "멈춤 오인" 제거 + 하트비트 잦아져 워치독 오탐 방지.
  - **C 레이트리밋**: backoff 상한 30s→15s, 전역 `apiRl429` 카운터. 완료 메시지에 "(레이트리밋 N회)" 표기.
  - **D 상한/예산**: per-tweet 페이지 60→30, **전체 시간 예산 5분**(`apiOverBudget`) 초과 시 부분 저장 종료 + 완료 창 "시간 예산 초과로 일부만" 표기. `note`를 handleApiResult→완료 창까지 연결.
  - ⚠ 미검증(브라우저): 진행바가 페이지/인원 단위로 계속 갱신·429 카운트다운·예산 종료·회귀 없음 확인 필요.

- **2026-07-04 (정적 리뷰 — 중지 후 상태 늦게 풀림 버그 수정)**: 렌더 실행은 샌드박스라 불가 → 정밀 정적 리뷰. `askWorker`([background.js:330]) 재시도 루프가 `autoState.cancelled`를 안 봐서, 워밍업 중 [중지] 시 닫힌 탭에 재전송하다 타임아웃(~20s)까지 대기 → 그동안 [시작] 재실행이 "이미 실행 중" 오탐. → 재시도 가드에 `cancelled` 추가 + 6회 실패/취소 시 즉시 `done(null)`(타임아웃 대기 제거). 나머지 최근 변경(타임아웃/429/진행/중지/파서)은 리뷰 통과.

- **2026-07-04 (레이트리밋 대기 단축)**: 429 시 맹목적 지수 backoff(2s→최대 15s)로 과대 대기하던 것을 개선.
  - `xGraphQL`이 429일 때 `x-rate-limit-reset`·`remaining` 헤더를 에러에 첨부.
  - 신규 헬퍼 `rlWaitMs`(reset 기반 대기, 0.8~6s 클램프; 헤더 없으면 지수 폴백 상한 6s)·`rlWaitCountdown`(카운트다운 표시). `apiCollectReactors`/`apiSearchAuthors`가 사용.
  - 초기 backoff 2s→**1s**, 상한 15s→**6s**. 연속 429 6회면 해당 항목 중단(부분 저장) → 하드 리밋에 무한 매달림 방지.
  - ⚠ 미검증(브라우저): 429 대기가 대개 수 초(헤더 기반)로 짧아지고 6초 넘지 않는지, 연속 429 시 조기 종료되는지 확인.

- **2026-07-04 (레이트리밋 churn 제거 — 하이브리드)**: 6초 캡이 창 리셋 전 반복 재시도(churn)를 유발해 "대기가 너무 많이 옴". 근본은 X 15분 창 소진.
  - **churn 제거**: 429 시 `rlDecide`로 판단 — 리셋이 짧으면(≤75s) `rlWaitCountdown`으로 **딱 한 번 분:초 카운트다운 대기**(반복 없음), 리셋이 멀면(>75s)/연속429 8회면 **조기 종료 + 부분 저장** + 완료 창 "약 N분 후 다시 [시작]하면 이어서 수집"(`apiRlStopped`/`apiRlStopMins`).
  - **선제 페이싱**(`rlPace`): `xGraphQL`이 응답마다 `x-rate-limit-remaining`/`reset` 기록 → 남은 요청 적으면 미리 짧게 감속 → 429 자체↓.
  - **요청량↓**: per-op 페이지 상한 좋아요/RT 30→**20**, 검색 20→**15**. 트윗 루프도 `apiRlStopped` 시 조기 종료.
  - 인용/멘션은 기존대로 켜둠(사용자 선택). `rlWaitMs`/`RL_CAP_MS`/exponential backoff 제거.
  - ⚠ 미검증(브라우저): 반복 6초 대기 화면 사라지고, 짧은 리셋만 1회 카운트다운·먼 리셋은 "N분 후 재시작" 안내로 종료되는지.

- **2026-07-05 ("14분 대기" 단축 — 요청량 최대 감축 + 엔드포인트별 리밋)**: 완료 창의 "약 14분 후 다시" = X 서버가 정한 창 리셋 시각이라 시간 자체는 못 줄임 → **애초에 한도에 안 걸리게** 요청량을 크게 낮추고, 하나 막혀도 나머지는 계속 수집하도록 개선.
  - **요청량 최대 감축**: `apiCollectReactors` cap **20→3**(트윗당 최대 300명), `apiSearchAuthors` 페이지 **15→3**. 트윗당 요청 ~1/6 → 15분 창 한도에 사실상 안 걸림. 트레이드오프: 반응 300+ 인기글은 상위 300명까지만(랭킹 목적엔 충분).
  - **엔드포인트별 리밋 처리**: 전역 `apiRlStopped`(bool) → **op별 맵 `apiRlStop{}`**. Favoriters/Retweeters/SearchTimeline은 각각 별도 창이므로, 좋아요가 막혀도 **리트윗·인용·멘션은 각자 quota로 계속**. 트윗 루프는 op별 `!apiRlStop[op]` 가드, 3종 모두 막혔을 때만 조기 종료.
  - **완료 안내 구체화**: 막힌 op만 한글로 표기(예: "좋아요 항목만 레이트리밋 · 약 N분 후 다시 [시작]"). `note` 조건도 `apiRlStop` 맵 기반.
  - 변경 파일: `content.js` 단독(background/xr_hook 무변경). 정적 검증: `apiRlStopped` 잔존 0, 중괄호 균형 OK.
  - ⚠ 미검증(브라우저): 대량 계정 [시작] 시 14분 메시지가 거의 안 뜨는지, 떠도 해당 op만 표기되고 나머지는 계속 수집되는지, 랭킹이 여전히 충분히 채워지는지, 중지/정상완료/수동수집 회귀 없는지.

- **2026-07-05 (오류코드·"마음만 뜸"·기간 수집·기간별 4선 그래프)**: 4개 요청을 한 번에 처리. 조사 결과 오류코드와 "마음만 뜸"은 같은 뿌리(엔드포인트별 피처플래그).
  - **[작업1] 엔드포인트별 features → 400/404·"마음만" 해결**: `X_FEATURES` 하나를 모든 op에 공용 쓰던 것이 `Retweeters`/`SearchTimeline` 400을 유발해 Favoriters(마음)만 성공하던 문제.
    - `xr_hook.js`가 GET URL의 `&features=`도 캡처 → op별 실제 features를 학습해 storage(`apiCapturedFeatures`)에 저장, `content.js`가 로드/즉시반영(`_xrCapturedFeatures`).
    - `xGraphQL`이 op별 features 사용(캡처 > 정적 `FEATURES_BY_OP`(=X_FEATURES+`X_FEATURES_EXTRA`) > 공통). **400 자가치유**: 본문의 "features cannot be null: …" 누락 플래그를 파싱(`xParseMissingFeatures`)해 `true`로 채워 1회 재시도 + 캐시(X 사양 변경에 강함).
    - op별 오류 표식 `apiOpError` 추가 → 완료 노트에 "알티/인용 수집 실패(X 사양 변경 가능) · 콘솔 확인" 구체 안내.
  - **[작업2] 200개→기간 수집**: `apiGetOwnTweetIds(ctx,userId,limit,cutoffMs)` — `legacy.created_at`로 기간 밖 트윗 제외, 페이지 전체가 창 밖이면 종료(안전 상한 800/30p). `cutoffMs`를 startAuto→background(`startAutoCollect`/`runApiCollect`)→워커(`apiGetTweetIds`)·`runAutoNow`로 전달. 설정 "최근 트윗 수"는 **안전 상한(1~800, 기본 200)**으로 재정의, 수집 범위는 기간 탭이 결정.
  - **[작업3] 기간 필터 통합**: `PERIODS`를 **이번주(7d)/한달(30d)/6개월(182d)/1년(365d)**로 교체(일별/전체 제거). 수집·랭킹·그래프 공용. 구버전 저장값 `normalizePeriod`로 보정(day→week, all→year), `DEFAULTS.period` all→month.
  - **[작업4] 기간별 반응유형 4선 꺾은선 그래프**: 인기글 패널 상단에 SVG 라인차트(`#xr-graph`). 마음·알티·인용·멘션 4선을 선택 기간 버킷(주7·달10·6개월13·1년12)으로 집계(`computeGraphSeries`/`renderGraph`). 별도 영속 상태 없이 `interactions` 이벤트에서 매번 파생 → **새로고침 시 그래프 집계 초기화, 원본 데이터 유지**. 기간 탭 전환 시 재집계.
  - 변경 파일: `content.js`·`background.js`·`xr_hook.js`·`styles.css`. 정적 검증: 중괄호·대괄호 균형 OK, 백틱 짝수.
  - ⚠ 이벤트 타임스탬프가 "수집 시각"이라 4선 그래프는 이번 세션 수집 활동 위주로 그려짐(새로고침 리셋 설계와 정합). 실제 반응 발생시각 기반이 필요하면 별도 논의.
  - ⚠ 미검증(브라우저): 400/`GraphQL errors` 로그가 사라지고 알티·인용·멘션이 실제 저장/표시되는지, 기간 탭이 수집·랭킹·그래프에 함께 적용되는지, 4선 그래프가 뜨고 새로고침 시 그래프만 비는지, 회귀 없는지.

- **2026-07-05 (라벨/설정 정리 · "마음만 집계" 근본해결 · 보호계정 멘션)**: 여전히 마음만 집계된다는 보고 → 근본원인이 **Retweeters/SearchTimeline 쿼리ID 미확보 시 조용한 스킵**임을 규명하고 개선.
  - **[A] UI**: PERIODS 라벨 `이번주→일주일`·`한달→1개월`. 설정의 숫자입력 → **수집 기간 `<select>`**(상단 탭과 `settings.period` 공유, 저장 시 `render()`+`renderSidePanel()`). 인기글 제목 → **"인기글 Top 10 및 그래프"**.
  - **[B] "마음만" 근본해결**: ① `apiQueryCache` 재사용을 **5개 op(Favoriters·Retweeters·SearchTimeline·UserTweets·UserByScreenName) 완비 시에만**([background.js:404](background.js:404)) → 불완전 캐시가 번들 재발견을 막던 문제 제거. ② `focusedWarmup`이 **트윗 1개→앞쪽 5개 순회**([background.js:360](background.js:360))(반응 0 트윗은 op 미발화로 캡처 실패하던 것 보완). ③ 선택 op 쿼리ID 미확보 시 **조용한 스킵 금지 → `apiOpError[op]="no_qid"`로 표기**([content.js runApiMode]), 완료 노트에 "인용/멘션(쿼리ID 미확보) · X에서 해당 목록 1회 열기". ④ **op별 결과 요약 로그**(좋아요/알티/인용/멘션 수).
  - **[C] 보호(비밀)계정 멘션**: 멘션을 검색 대신 **알림 REST(`/i/api/2/notifications/mentions.json`) 우선**(`apiCollectMentions`) → globalObjects에서 나를 멘션한 트윗 작성자 추출(보호계정 포착). 실패 시 검색 폴백. 좋아요/알티는 원래 작성자에게 보호계정도 노출되어 포착됨. **인용은 X 정책상 팔로우 안 한 보호계정은 접근 불가(한계)**.
  - **[D] 버그점검**: 저장 버튼(`settings-save`)이 select 반영 확인, 잔존 참조(옛 숫자입력/제목/warmup 호출) 0, 중괄호·대괄호 균형 OK·백틱 짝수.
  - 변경 파일: `content.js`·`background.js`·`USAGE.md`. 
  - ⚠ 미검증(브라우저): 완료 로그 op별 요약에서 알티·인용·멘션>0인지, Retweeters/SearchTimeline 쿼리ID가 5개-완비 캐시/워밍업으로 확보되는지, 설정 select↔상단탭 동기화·라벨·제목, 보호계정 멘션이 알림 기반으로 포함되는지, 회귀 없는지. (알림 REST 엔드포인트 스키마 변경 시 검색 폴백 동작)

- **2026-07-05 (빈상태 문구 제거 · GraphQL errors 로그 정리 · 그래프 하루단위)**:
  - **[#1] 빈 상태 문구**: 랭킹 빈 화면의 "지금 탭/기간을 '종합'·'전체'로 바꿔보세요" 문장 제거([content.js:3148] tip은 "총 N명 · 데이터 위치"만). 설정 기간 안내 목록도 `일별/주간/월간/전체`→`일주일/1개월/6개월/1년`.
  - **[#2] GraphQL errors 로그**: 200-errors를 `xClassifyGqlErrors`로 분류 — 무해 패턴(`GQL_BENIGN`: authorization/protected/unavailable/suspended/not found/deleted/blocked 등)은 `console.debug`(오류 추적 미노출), 실제 문제만 `console.warn`(문자열만, 객체 덤프 제거로 스택형 항목 방지). 객체 인자 노출로 추적에 남던 문제 해결.
  - **[#3] 그래프 하루단위·게시일 배치**: 이벤트 타임스탬프=수집시각이라 한 점에 몰리던 문제 → `apiGetOwnTweetIds`가 트윗 `ts`(=`Date.parse(created_at)`) 반환, preview 보고→`saveTweetPreviews`가 `tweetStats[id].created_at` 저장. `computeGraphSeries`를 **하루 버킷**(`nB=round(ms/DAY)`, `bMs=DAY`)으로 재작성하고, 각 반응을 **키의 tweetId로 찾은 게시일**에 배치(없으면 수집시각 폴백). 트윗 게시일 분포로 여러 날에 분산되어 그려짐.
  - 변경 파일: `content.js`·`background.js`. 정적 검증: 중괄호·대괄호 균형 OK, 백틱 짝수, 잔존 옛문구 0.
  - ⚠ 미검증(브라우저): 빈상태 문구/설정 라벨, 무해 GraphQL errors가 debug로만 뜨는지, 그래프가 게시일에 따라 하루단위로 분산되는지(수집시각 스파이크 해소), 기간 전환 재집계, 회귀 없음.

- **2026-07-05 ("마음만" 신뢰성 · 인기글 · 표시제한 제거 · 그래프 대시보드)**:
  - **[A] "마음만" 근본 2건**: ① **인용 검색 버그** — X에 없는 `quoted_tweet_id:` 연산자라 항상 0건 → **트윗 URL 검색**(`https://x.com/{user}/status/{id}`)으로 교체(인용 트윗 작성자 수집). ② **DOM 보완 폴백** — content 최종 결과에 `counts{like,retweet,quote,mention}`+`missing[]`(queryID 미확보 op) 실어 보고 → background가 **알티/인용/멘션 중 '미확보 또는 0건'인 op만** 워커 DOM 스크레이프로 보완(`domSupplement`, 기존 `navigateAndWait`/`saveUsers`/`updateTweetStat` 재사용, 좋아요는 API로 이미 됨). 완료창에 유형별 수집 수·DOM보완 표기.
  - **[B] 인기글**: 대부분 A 파생(알티/인용 0). A로 카운트 채워짐. `saveTweetPreviews`가 게시일도 저장.
  - **[C] 표시 인원 제한 제거**: `render()`가 `maxDisplay>0`이면 slice, **0이면 전체**. 설정 입력 `min=0`, "0=제한 없음", `DEFAULTS.maxDisplay=0`.
  - **[D] 그래프 대시보드 별도 패널**: 툴바 **[그래프]** 토글 → `#x-ranker-graph-panel`(약 560px, 드래그·위치저장 `graphPanel*`). 레이아웃: 좌상단 **일별(최근2주) 4색선**, 좌하단 **일주일/1개월/6개월/1년 4미니 4색선**(2×2), 우측 **종합 4막대**(유형별 총합). `computeGraphSeries(spanMs)` 인자화 + `computeTotals`·`svgLineChart`·`svgBarChart` 추가. 인기글 패널의 그래프 제거·제목 "인기글 Top 10" 환원. 테마(applyState/커스텀) 대상에 graphPanel 포함, 열렸을 때만 렌더(폴링 비용↓).
  - 변경 파일: `content.js`·`background.js`·`styles.css`. 정적 검증: 중괄호·대괄호 균형 OK, 백틱 짝수, 옛 그래프 참조 0, `computeGraphSeries`는 항상 spanMs 인자.
  - ⚠ 미검증(브라우저): 완료창 유형별 수집 수에서 알티·인용·멘션>0(또는 DOM보완으로 채워짐), 인기글 알티/인용 카운트 표시, 표시 0=전체, [그래프] 패널의 종합막대/일별/4기간 렌더·테마·게시일 분포, 회귀 없음.

- **2026-07-05 (비계(보호계정) 단일 누적 · 완료창 실제집계 · HTTP 로그)**:
  - **[A] 비계(#1·#2)**: 닉/아이디 못 가져오는 보호·이용불가 계정을 드롭하던 것 → **단일 "비계" 항목으로 합쳐 누적**. `userFromResult`가 screen_name 없으면 `{id:"__protected__", username:"비계", protected:true, sourceId:rest_id||랜덤}` 반환, 알림 멘션 경로도 동일. `saveUsers`가 `protected` 보존 + **eventKey에 sourceId를 섞어**(`${tweetId}:${sourceId}:${type}`) 서로 다른 비계를 각각 합산(getCount는 `:type` 접미사만 매칭 → 그대로 동작). 랭킹 표시: 핸들 "비계"(@·링크 없음)·이름 "비밀 계정"·아바타 "비".
  - **[B] "마음 누락" 재점검(#3)**: 비계 복구로 드롭되던 반응 살아남음. 완료창 진단을 **실제 저장값 기준**으로(`countByType()`가 interactions에서 유형별 이벤트 수 집계) → DOM 보완분까지 반영해 "정말 마음만인지" 확인 가능(API·DOM 완료 양쪽 detail.counts 실제값).
  - **[C] HTTP 오류 로그(#4)**: `xGraphQL`·반응자 수집·op 캐치의 **403/404(삭제·보호·이용불가)는 `console.debug`**(오류 추적 미노출), 그 외만 경고. `xNoteOpError` 헬퍼로 통일 — 무해 http는 op 실패 표식(apiOpError)도 안 남겨 완료창 오표기 방지.
  - 변경 파일: `content.js`·`background.js`. 정적 검증: 중괄호·대괄호 균형 OK, 백틱 짝수, 배선 확인.
  - ⚠ 미검증(브라우저): 보호계정 섞인 계정에서 "비계" 한 줄 누적(이중계상 없이), 완료창 실제 유형별 수치, 403/404 로그가 debug로만, 일반 계정/그래프 회귀 없음.

- **2026-07-05 (잠금계정 알티·인용 자동스킵 · 보완 대기단축 · 그래프 편의)**:
  - **[A] 잠금 본인계정 → 알티·인용 자동 스킵(#3·#4·#1 핵심)**: 잠금(보호) 계정은 X 특성상 인용 불가·리트윗 제한 → 알티·인용이 구조적 0 = "마음만"의 유력 원인. `apiIsProtected(ctx,username)` 신설(UserByScreenName의 `legacy/privacy.protected`) → `runApiMode` 시작 1회 감지. 잠금이면 트윗 루프에서 **Retweeters·SearchTimeline(인용) 스킵**(좋아요·멘션만), 완료 note `🔒 잠금 계정: 알티·인용은 X 특성상 수집 불가`. content가 `locked:true` 보고 → background `domSupplement`에서도 알티·인용 보완 제외(헛도는 순회 제거).
  - **[B] 보완 수집 대기 단축(#1)**: `domSupplement` 타임아웃 **30s→16s**·멘션 **20s→16s**, 보완 트윗 **40→15**, **연속 5건 0이면 조기 종료**. 잠금 스킵과 합쳐 대기 대폭↓.
  - **[C] 그래프 편의(#2)**: 6분할 → **큰 차트 1개 + 헤더 기간버튼**[일별/일주일/1개월/6개월/1년](`settings.graphPeriod`) + 우측 종합막대. 각 버킷 **투명원 `<title>` 툴팁**(날짜·유형별 수치)·축 날짜 눈금. 패널 **리사이즈**(CSS `resize:both`+ResizeObserver→`graphPanelSize` 저장). `svgLineChart(spanMs,title,big)`로 확장.
  - **[D] 점검**: 잠금 감지 스키마 3경로, 조기종료 경계, 탭 활성상태(헤더 유지), 노트 우선순위(잠금>레이트리밋>오류), 중괄호/대괄호 균형 OK·백틱 짝수.
  - 변경 파일: `content.js`·`background.js`·`styles.css`.
  - ⚠ 미검증(브라우저): 잠금 계정에서 알티·인용 스킵+안내+대기 짧음, 비잠금 보완 대기 단축, 그래프 기간버튼·툴팁·리사이즈, 회귀 없음.

- **2026-07-05 (보완 무한로딩 · 마음만 · 잠금계정 RT/인용 수집 · 중복필터 제거)**:
  - **[A] 무한로딩=마음만(#1·#2)**: DOM 보완이 per-call 타임아웃만 있고 전체 예산이 없어 리포트 못 하는 페이지에서 수 분간 돌며 완료가 안 오던 문제 → `domSupplement`에 **전체 예산 60s**(초과 시 즉시 종료) + 트윗 15→10. 보완 트리거를 **API가 아예 못 한 op(queryID 미확보/오류)만**으로 정밀화(content가 `needDom[]` 계산·전달, 0건만으론 DOM 안 돎). → 완료 반드시 도착.
  - **[B] 잠금계정 RT/인용 수집(#3)**: 직전 "잠금이면 알티·인용 스킵"이 과했음 → **스킵 제거**, 잠금이어도 API로 RT/인용 항상 시도(있으면 수집). `apiIsProtected`는 정보 note로만("🔒 잠금 계정은 인용/알티가 제한될 수 있음", RT·인용 0일 때만·우선순위 낮게).
  - **[C] 중복 기간필터 제거(#4)**: 설정의 `#xr-collect-period` select 제거(위젯 상단 탭과 중복) + `saveSettingsFromForm` 읽기 제거. 수집은 `settings.period`(위젯 탭) 그대로.
  - **[D] 점검**: 완료가 모든 경로 도착, 잔존 참조(missing/locked/select) 0, 중괄호·대괄호 균형 OK·백틱 짝수.
  - 변경 파일: `content.js`·`background.js`.
  - ⚠ 미검증(브라우저): 무한 로딩 없이 완료창 뜸, 알티·인용·멘션 실제 수치, 잠금계정 RT/인용 수집·안내, 설정 드롭다운 제거·위젯 탭 동작, 회귀 없음.

- **2026-07-05 (비계 붕괴 대량누락 · 배경이미지 조절 · 그래프 툴팁)**:
  - **[A] 대량 누락 = 비계 붕괴(#3·#4 핵심)**: 모든 보호계정이 `id="__protected__"`라 수집/파싱의 중복제거가 **보호계정 반응자 전원을 1명으로 붕괴**(실제 264→15). `xDedupKey(u)=protected?("p:"+sourceId):u.id` 헬퍼로 **4곳**(`xUsersFromTimeline`·`xAuthorsFromSearch`·`apiCollectReactors`·`apiSearchAuthors`) 중복판정 교체 → 보호계정 전원 생존, `saveUsers`가 sourceId로 누적해 "비계" 한 줄에 정확 합산.
  - **[B] 배경 이미지 조절(#1)**: `customTheme`에 `bgZoom/bgOffsetX/bgOffsetY` 추가, `applyCustomTheme`이 `background-size(줌)`·`background-position(오프셋)` 적용. 테마 피커 "배경 이미지"에 **[조절]** 버튼 → 작은 드래그 팝업 `#xr-bg-adjust`(확대 +/- , 상하좌우, 초기화). 배너 조절 패턴 계승.
  - **[C] 그래프 툴팁(#2)**: 점에만 있던 투명원 → **버킷별 차트 전체높이 투명 세로 밴드 `<rect><title>`**로 교체 → 열 어디에 올려도 날짜·유형별 수치 표시. 값 점(작게)도 표시.
  - **[D] 점검**: dedup 공개유저 회귀 없음, customTheme 필드 mergeDefaults 백필, 팝업 열림/드래그/저장, 중괄호·대괄호 균형 OK·백틱 짝수.
  - 변경 파일: `content.js`·`styles.css`.
  - ⚠ 미검증(브라우저): 보호계정 많은 트윗에서 실제 수치 근접·비계 한 줄 합산, 배경 줌/이동 팝업, 그래프 열 툴팁, 회귀 없음.

- **2026-07-05 (누적 대량누락 · 비계 미표시 · 배경 안뜸)**:
  - **[A] 배경 이미지 안 뜸(#3)**: 배경이 `applyCustomTheme`에서만 적용돼 프리셋 테마에선 미표시였음 → **`applyBgImage()` 신설, `applyState`에서 테마 무관 항상 적용**. `clearCustomTheme`이 배경 지우던 것 제거, 픽 핸들러의 `theme="custom"` 강제 제거, 조절 팝업도 `applyBgImage` 사용.
  - **[B] 누적 훨씬 적음(#1)**: 비계 붕괴 아님(__protected__ 없음) → 원천 수집 부족. `apiCollectReactors` `cap` **3→8**(트윗당 800명)으로 인기 트윗 잘림 완화. DOM 목록 스크롤 정체임계 `10→16`(예산 내 더 수집). **완료창 진단 강화**: op별 queryID 확보여부(`qids` O/X) 표기 → "훨씬 적음"이 상한 때문인지 queryID 미확보(→DOM 저수집)인지 즉시 판별.
  - **[C] 비계 미표시(#2)**: 본인 트윗 반응자는 보호계정도 핸들이 보여 정상 수집 → 진짜 비계(핸들없음)는 드물어 정상일 수 있음. 누적 인원은 `realPeopleCount()`로 **비계를 sourceId distinct까지** 세어 실제 인원 반영.
  - **[D] 점검**: 배경 분리 후 테마전환/리셋 회귀 없음(backgroundImage는 applyBgImage만 관리), 완료창 detail 정합, 균형 OK.
  - 변경 파일: `content.js`·`background.js`.
  - ⚠ 미검증(브라우저): 프리셋/커스텀 모두 배경 표시, cap↑로 인기 트윗 누적↑, 완료창 qids로 원인 판별, 회귀 없음. **#1이 여전하면 완료창 'API 확보' O/X와 '수집방식'을 알려주면 원인 확정 가능.**

- **2026-07-05 (그래프 툴팁·인기글 멘션/숫자·배경 레이어·상한제거·진단)**:
  - **[A] 그래프 툴팁(#1)**: 불안정한 네이티브 `<title>` → **JS 커스텀 툴팁**. 밴드 `<rect>`에 `data-tip`, `attachGraphTooltip`이 큰 차트 svg `mousemove`로 `#xr-gp-tip` HTML 툴팁 표시. 값 점은 `pointer-events:none`.
  - **[B] 인기글(#2·#3)**: 패널 상단 **"나를 멘션한 사람 N명"** 요약(`mentionPeopleCount`, 멘션은 트윗별 귀속 없어 총합). 좋아요/알티/인용 숫자 누락은 수집분(tweetStats)이라 D로 개선.
  - **[C] 배경 이미지(#4)**: 콘텐츠에 가려 안 보이던 것 → **전용 레이어 `#xr-bg-layer`**(위젯 첫 자식, absolute inset:0, z-index:-1, pointer-events:none)에 이미지·줌·오프셋 적용. `applyBgImage`가 레이어 생성/관리.
  - **[D] 상한 제거(#5)**: `apiCollectReactors` cap **8→50**(≈5000/트윗, 사실상 무제한). 실질 상한은 시간예산·레이트리밋.
  - **[E] 진단(#6·#7)**: 완료창 **자동 닫힘 제거**(성공도 [확인] 누를 때까지 유지) → API 확보 O/X·수집방식·유형별 실제수를 읽어 누락 원인(queryID미확보→DOM vs X 목록제한) 확정 가능.
  - 변경 파일: `content.js`·`styles.css`.
  - ⚠ 미검증(브라우저): 툴팁 표시, 멘션 요약, 배경 레이어 뚜렷이 보임, 상한 제거로 누적↑, 완료창 미자동닫힘. **#6·#7 누락이 여전하면 완료창 'API 확보(O/X)'·'수집 방식' 값 공유 필요 — 원인 확정용.**

- **2026-07-05 (API 항상 DOM 폴백 "트윗ID 확보 실패" 근본 해결)**:
  - **원인 확정(완료창 진단)**: 수집방식=DOM, 사유="트윗ID 확보 실패: 무응답" → `apiGetOwnTweetIds`가 빈 배열 반환 → runApiCollect가 API 포기 → DOM 저수집(48건/33명). 이것이 그동안의 누락·비계 미표시·그래프 몰림 근원.
  - **수정**:
    - `apiGetOwnTweetIds` `catch(e){break}` → **첫 페이지 오류는 throw**(UserTweets http_404 등 원인 노출), 이후 페이지 오류만 중단. 작성자 매칭 경로 보강(`author.rest_id`/`author_id_str` 추가).
    - `apiGetTweetIds` 핸들러 + `runApiMode` 비주입: **기간 내 트윗 0개면 cutoff 없이 최근 60개로 폴백** → 최근 트윗이 기간 밖이어도 API가 트윗 확보 → **API 경로 정상화**. 폴백 후에도 0이면 "본인 트윗 0개(무트윗/매칭 실패)"로 사유 명확화("무응답" 제거).
    - `askWorker("apiGetTweetIds")` 타임아웃 20s→**45s**.
  - 효과: API가 실제로 돌아 cap=50(무제한 수준)으로 전원 수집 → 인원↑·비계·그래프 분산 함께 해소.
  - 변경 파일: `content.js`·`background.js`. 균형 OK.
  - ⚠ 미검증(브라우저): 완료창 **수집방식=API**로 전환·인원 대폭↑. 여전히 DOM이면 사유가 구체 원인(UserTweets http_404 등)으로 표시 → 다음 조치 확정.

- **2026-07-05 (X 로드 시 1회 멈춤 = 확장 리로드 레이스 방어)**:
  - 증상: 확장 추가/리로드 직후 X 켤 때 1회 멈춤, 새로고침으로 해결(1회성). 원인: 옛 콘텐츠 스크립트가 컨텍스트 무효화된 채 인터벌·옵저버를 계속 돌려 `chrome.*` 반복 실패로 잠깐 멈춤.
  - 수정: `extAlive()`(=`chrome.runtime?.id`) + **`safeInterval`**(무효화 시 자기 `clearInterval`)로 모든 `setInterval` 교체(활동추적·checkPrimary·username·todo·usage·URL폴링·수집폴백·autoPoll). MutationObserver 콜백도 무효화 시 `disconnect`. → 옛 스크립트가 조용히 멈춤(예외·부하 제거).
  - #2 초기 부하 분산·#3 훅 쓰로틀은 회귀 위험 대비 보류(핵심 가드로 충분).
  - 변경 파일: `content.js`. 균형 OK, 남은 setInterval은 safeInterval 내부 1개만.
  - ⚠ 미검증(브라우저): x.com 탭 연 채 확장 리로드 → 멈춤/컨텍스트 에러 반복 없이 조용, 새로고침 정상, 기능 회귀 없음.

- **2026-07-05 (배경 backdrop-filter 숨김 · API per-tweet 페이지네이션)**:
  - **[A] 배경 안 뜸(#1)**: 위젯 `backdrop-filter: blur(8px)`가 지난 `#xr-bg-layer`의 `z-index:-1` 자식을 숨겨(Chrome 특성) 안 보였음 → **레이어 폐기, 위젯 자신의 배경에 직접 적용**(backdrop-filter는 자기 배경 안 가림) + 배경 있을 때 위젯 backdrop-blur 끔. `#xr-bg-layer` CSS 제거.
  - **[B] API per-tweet 누락(#2)**: 수집=API 전환 확인됨. 그런데도 트윗당 ~20에서 멈추던 원인 = `xBottomCursor`가 첫 매치에서 멈춰(`!cursor`) 다음 페이지 커서를 놓쳐 1페이지에서 페이징 종료 → **트리 전체 탐색 + 커서엔트리 우선**으로 견고화. `stale` 3→5로 관용↑. **완료창 진단 "최다 반응 트윗(수집) N명"**(`apiMaxReactors`) 추가 → 페이지네이션 정상(예: 264 근처)인지 X 목록제한(~20)인지 판별.
  - 변경 파일: `content.js`·`background.js`·`styles.css`. 균형 OK.
  - ⚠ 미검증(브라우저): 배경이 프리셋/커스텀 모두 뚜렷이 표시, 완료창 "최다 반응 트윗 N명"이 실제 근처로 커짐(페이징 정상), 회귀 없음.

- **2026-07-05 (인용 SearchTimeline 레이트리밋 · 배경 [조절] 버튼 누락)**:
  - **[A] 인용 레이트리밋(#1·#3)**: 인용이 트윗마다 SearchTimeline 검색(3p)을 돌려 60~150 트윗에서 한도(~50/15분) 소진 → 인용=0(비계 인용 포함)·"8분" 조기종료. → 인용 검색을 **앞쪽 20트윗만·1페이지**(`apiSearchAuthors(...,1)` + `i<=20` 가드)로 제한. 멘션은 이미 알림 REST(SearchTimeline 미사용). → 한도 미도달 → 인용(비계 포함) 수집·8분 메시지 소멸. (8분 자체는 X 서버 리셋이라 회피가 유일한 단축.)
  - **[B] 배경 [조절] 창 안 뜸(#2)**: `renderThemePicker`가 픽 후 pick 텍스트·[제거]만 갱신하고 **[조절] 버튼을 동적 추가 안 함** → 세션 중 픽하면 [조절] 없어 팝업 못 엶(템플릿은 최초 로드 bgImage 있을 때만 렌더). → renderThemePicker가 [조절]·[제거]를 모두 동적 추가/제거하도록 수정.
  - 변경 파일: `content.js`. 균형 OK.
  - ⚠ 미검증(브라우저): 완료창 "인용/멘션 레이트리밋 8분" 안 뜨고 인용>0·비계 인용 집계, 이미지 픽 직후 [조절] 나타나 팝업 동작. (Retweeters 미확보=소규모 계정 워밍업 한계, DOM보완이 알티 커버 — 후속.)

- **2026-07-05 (배경 오버레이 · 편의 3종 · 인기글 멘션 답글귀속)**:
  - **[A] 배너/배경(#1)**: 배너 유지 + 배경에 **가독성 오버레이**(`linear-gradient(ov,ov), url(img)`, 테마 밝기 기반 `isLightColor`) → 은은하게, 배너와 안 겹침, 글자 가독성↑.
  - **[B] 편의 3종(#2)**: 완료창 **[이어서 수집]** 버튼(레이트리밋/부분수집 후 원클릭 재개), 랭킹 항목 **클릭→프로필 새 탭**(`.clickable`, 비계 제외, 위임 1회 바인딩), `setProgress`가 'N/M'→**퍼센트** 접두(예: "40% · 3/10 알티").
  - **[C] 인기글 멘션(#3·#4)**: `apiCollectMentions(...,myTweetIds)`가 멘션 트윗 `in_reply_to`가 내 트윗이면 그 트윗에 귀속(`context_tweet_id`) → runApiMode가 트윗별 그룹 보고 → background `handleApiUsers`/`updateTweetStat`가 **`mention_count` 저장**(mention→mentions 추가). 인기글 줄에 **`좋아요·알티·인용·멘션`** 4수치, score에 멘션 포함. 단독 멘션은 상단 총계 유지.
  - **[D] 마음 제외 누락(#5)**: 완료창 유형별 실제 수치로 확인(소규모 계정=수치 작음). 알티는 DOM보완, 인용은 20트윗 제한으로 레이트리밋 회피. Retweeters API확보는 후속.
  - 변경 파일: `content.js`·`background.js`·`styles.css`. 균형 OK.
  - ⚠ 미검증(브라우저): 배경 오버레이 가독성, [이어서 수집]·프로필 열기·진행률%, 인기글 멘션 수치·답글 귀속.

- **2026-07-05 (배경 조절 큰 창 · [이어서 수집] 조건부)**:
  - **[A] 배경 조절 큰 창(#1)**: `openBgAdjust`를 버튼 팝업 → **큰 창**으로 재작성 — **미리보기 박스 드래그로 위치 이동**(1:1 위젯 px, 미리보기엔 비율 축소 반영) + **줌 슬라이더**(100~400) + [초기화]. 위젯 배경 실시간 반영(`applyBgImage`), 창 닫힘 시 window mousemove/up 리스너 정리. CSS 큰 창·미리보기·슬라이더로 갱신.
  - **[B] [이어서 수집] 조건부(#2)**: `runApiMode`가 `resumable = stopped.length>0 || partial`(레이트리밋 조기종료·시간예산 초과) 계산 → `handleApiResult`→완료 detail로 전달. `showCompletionModal`이 **`d.resumable`일 때만** [이어서 수집] 렌더(정상완료·DOM폴백엔 미표시).
  - 변경 파일: `content.js`·`background.js`·`styles.css`. 균형 OK.
  - ⚠ 미검증(브라우저): 조절 큰 창 드래그·슬라이더·초기화 실시간, [이어서 수집]이 레이트리밋/부분수집에만 표시.

- **2026-07-05 (그래프 숫자누락 · 랭킹 인용 · 인기글 비계 카운트)**:
  - **[A] 그래프 숫자 누락(#1)**: `computeGraphSeries`가 반응을 트윗 게시일에 배치하며 **기간 밖(오래된 트윗) 반응을 드롭**(`when<start` continue)해 랭킹보다 적게 보였음 → **드롭 대신 가장자리 버킷 클램프**. 그래프 총합=실제 총합.
  - **[B] 랭킹 인용 미표시(#3)**: 인용을 불안정한 URL 검색(SearchTimeline)으로 시도해 0건이던 것 → **API 인용 검색 제거, `needDom`에 quotes 상시 포함** → background `domSupplement`가 `/status/id/quotes`로 신뢰성 있게 수집. SearchTimeline 미확보 표기도 제거(인용은 DOM). SearchTimeline 부하↓.
  - **[C] 인기글/그래프 비계 카운트(#2)**: DOM 경로(`autoScrollAndCollect`·`collect`)의 유저셀에서 `extractUser`가 핸들 못 뽑으면 `null` 대신 **`makeBigyeUser()`(비계)** 반환(유저셀 모드 한정, sourceId 랜덤으로 개별 카운트·collapse 방지). → 알티(DOM보완) 등 DOM 유형도 비계 개수 포함. `collect`의 interactions에 `protected` 보존.
  - 변경 파일: `content.js`. 균형 OK.
  - ⚠ 미검증(브라우저): 그래프 총합이 랭킹과 일치, 랭킹 인용 탭·인기글 인용 채워짐, 인기글 카운트에 비계 포함, 회귀 없음.

- **2026-07-05 (둥근모꼴 글꼴 번들 · 가져오기 후 위젯 사라짐)**:
  - **[글꼴 #2]**: 사용자가 준 **둥근모꼴(DungGeunMo.ttf)** 을 `fonts/`에 번들, `manifest`에 `web_accessible_resources` 추가, `styles.css`/`popup.html`에 `@font-face` + 폰트 스택을 **`"DungGeunMo","Fixedsys","Galmuri11","Malgun Gothic",monospace`** 로 교체(픽셀체 DotGothic16 제거). 설정에 "글꼴: 둥근모꼴 + Fixedsys 사용" 표기.
  - **[위젯 #3]**: 가져오기→reload 후 위젯이 사라지고 여러 번 새로고침해야 뜨던 것 = primary 하트비트 레이스(옛 인스턴스 하트비트가 8초 stale 될 때까지 `!isPrimary`로 숨김). → `checkPrimary`에 **`|| visible`**(활성 탭 즉시 primary) + `setupExclusiveHeartbeat` 진입 시 visible이면 동기 확보 → 리로드 직후 위젯 즉시 표시.
  - **[집계 #1]**: #3로 위젯이 안 떠 완료창 진단을 못 보던 것 해소 → [시작] 후 유형별 실제 수치 확인. (오래된 백업 '가져오기'로 덮지 말고 새 수집 권장. 인용=DOM /quotes, 멘션=알림 REST는 직전 반영.)
  - 변경 파일: `manifest.json`·`styles.css`·`popup.html`·`content.js`. 폰트 `fonts/DungGeunMo.ttf`(7.3MB) 번들. 균형 OK.
  - ⚠ 미검증(브라우저): 둥근모꼴 적용(확장 리로드 필요), 가져오기/새로고침 후 위젯 즉시 표시, 완료창 유형별 수치.

- **2026-07-05 (인용·멘션 비계 집계 + 위젯 펼침 + 로그/표기 정리)**:
  - **인용·멘션 비계 집계**: `autoScrollAndCollect`/`collect`의 비계 폴백이 usercell 모드에만 걸려 있어 article(트윗) 기반 수집인 인용(`/quotes`)·멘션(`/notifications`)의 이용불가·보호 계정이 누락되던 것을 → 두 수집기 모두 `extractUser` 실패 시 usercell/article 구분 없이 `makeBigyeUser()`로 비계 생성하도록 통일. dedup은 기존 `protected ? sourceId : id`라 비계 개별 카운트 유지.
  - **멘션 비계 소스 확보**: API 검색 폴백은 보호계정을 제외하고 `notifications.json`은 404라 비계 멘션 소스가 없어, `background.js`의 멘션 DOM 보완을 `needMention = true`로 항상 실행(예산 가드로 초과 시 skip) → `/notifications/mentions` article 수집으로 비계 멘션 포착. 인용이 이미 항상 DOM인 것과 일관.
  - **멘션 알림 HTTP 로그**: `notifications/mentions.json` 404/403의 `console.warn`을 `console.debug(무해)`로 강등 — 검색/DOM 폴백이 동작하는 정상 상황이라 확장 오류 스택 추적을 오염시키지 않도록.
  - **위젯 간략화 후 안 펼쳐짐(여러 번 클릭)**: 랭킹 프로필을 새 탭으로 열면 그 탭이 primary를 가져가, 원래 탭으로 돌아와 접기/펼치기를 누르면 `applyState`의 `hidden = ... || !isPrimary`에 막히던 문제 → 위젯 `mousedown`(캡처) 시 보이는 탭인데 primary가 아니면 즉시 primary 회수하도록 추가. 첫 클릭에 회수되어 한 번에 펼쳐짐.
  - **설정 글꼴 출처 표기 제거**: 설정창의 "글꼴: 둥근모꼴 + Fixedsys 사용" 표기(`content.js`)와 대응 CSS(`.xr-settings > .xr-note`, `styles.css`) 삭제.

- **2026-07-05 (비계 인용·멘션 집계 + 이어서 수집 중복 해소)**:
  - **원인 1 — tombstone 미수집**: 인용(`/quotes`)·멘션(`/notifications`) 수집이 `findTweetArticles`로 `article[data-testid="tweet"]`만 봐서, 보호(비밀)계정 인용/이용불가 항목이 렌더되는 **tombstone 행**(article 없는 `cellInnerDiv`)을 아예 못 봤음 → 비계 미표시. 좋아요/알티는 `UserCell`로 남아 비계가 잘 떴던 것과 대비. 수정: article 모드를 **행(cellInnerDiv) 단위 순회**(`findListRows`)로 바꾸고, article 있으면 `extractUser`, 없고 tombstone 시그니처(`isTombstoneRow`)면 비계로 집계. `autoScrollAndCollect`·`collect` 공통 적용. 좋아요/알티(usercell)는 그대로.
  - **원인 2 — 비계 sourceId 랜덤 → 재수집 중복**: `makeBigyeUser()`가 매 호출 랜덤 sourceId를 만들어, 같은 비계를 재스캔(패스 내 반복·MutationObserver·[이어서 수집]=`startAuto()` 재실행·재[시작])할 때마다 새 이벤트키가 생겨 **비계 카운트가 부풀려짐**. 일반(핸들) 사용자는 `tweetId:type`로 dedup되어 무관 → **이어서 수집 중복 위험은 비계에 한정**임을 확인. 수정: `makeBigyeUser(sid)` + `makeBigyeAssigner()`(요소별 WeakMap 재사용 + 컨텍스트별 순번 `b0,b1…`)로 **결정론 sourceId** 발급 → 같은 목록 재실행 시 동일 키 집합 → dedup으로 중복 제거. API 멘션 비계(`sourceId=uid`)는 이미 안정이라 유지.
  - `xrDebug()`에 인용/멘션 페이지의 article 수 / tombstone(비계 후보) 수 진단 추가.
  - 참고: `extractAllUsers`는 미사용(dead code)로 확인 — 수집은 `autoScrollAndCollect`(워커)·`collect`(수동) 경로.

- **2026-07-05 (비계 인용 미표시 — 카운트 갭 합성으로 모델 정정)**:
  - **모델 정정**: 인용·멘션의 보호(비밀)계정은 X가 목록에서 **아예 숨기고 총 카운트만 노출**함(tombstone 아님). 따라서 DOM 스크레이프로는 못 잡고, **X 실제 카운트 − 식별한 계정 수 = 숨은 비계 수**로 역산해야 함.
  - **인용 비계 합성**: `apiGetOwnTweetIds`가 버리던 트윗 `legacy`의 `quote_count`(+reply/favorite/retweet)를 캡처 → background `reconcileHidden`이 트윗별 `quote_count − 식별 인용자 − 기존 비계 = hidden`을 계산해 `__protected__`에 결정론 키 `${tid}:xb${i}:quote`로 합성(매 실행 삭제→재계산이라 이어서 수집·재시작에도 누적 없음).
  - **인용 귀속 변경**: 인용 이벤트를 인용트윗 자체 id가 아닌 **인용당한 내 트윗**에 귀속(saveUsers defaultTweetId) → 갭 계산 가능. ⚠ 이 변경 전 수집분은 옛 키(`${인용트윗id}:quote`)로 남아 있어, **정확한 인용 비계 수치는 전체 리셋 후 재수집을 권장**(기존 데이터와 섞이면 실제 인용자가 중복 카운트될 수 있음).
  - **멘션은 제외**: `reply_count`는 일반 답글까지 포함하고 멘션 수집이 트윗별로 완전하지 않아 갭이 과대집계됨 → 부정확한 대량 비계 생성을 피하려 이번엔 인용만 합성. 멘션 비계는 트윗별 답글 완전수집이라는 별도 방식이 필요(후속).
  - `hasContent` 게이트가 전량 tombstone 페이지를 스킵하던 부수 버그도 보정.

- **2026-07-05 (배경 이미지 크기 조절 멈춤 해결)**: [조절] 창의 확대 슬라이더/위치 드래그가 연속 이벤트마다 ①`applyBgImage`로 대용량 data URL `background-image`를 재지정(재디코드) ②미리보기도 재지정 ③전체 settings(큰 data URL 포함)를 매번 `saveSettings`로 저장 → 프리징. 수정: 이미지 URL 지정과 크기/위치 갱신을 분리(`updateBgTransform`, 미리보기도 URL은 열 때 1회만), 연속 조작 중엔 크기/위치만 갱신하고 저장은 슬라이더 `change`/드래그 `mouseup`에서 1회로 디바운스.

- **2026-07-05 (레이트리밋 종료 · 이어서수집 이중카운트 · 멘션 비계)**:
  - **레이트리밋(집계 종료)**: 트윗ID 확보에서 `UserTweets` rate_limited → API 포기 → DOM 폴백도 0개 → "사용자명/로그인 확인"이라는 엉뚱한 오류로 끝나고 [이어서 수집]도 안 떴음. 수정: ①트윗ID를 `apiTweetIdCache`(TTL 10분, 계정·기간 일치)로 캐시해 재수집/[이어서 수집]이 `UserTweets`를 다시 호출하지 않게 함(레이트리밋 예방, 레이트리밋 시엔 만료 캐시로도 진행) ②rate_limited면 무의미한 DOM 폴백을 건너뛰고 "X 레이트리밋 · 잠시 후 [이어서 수집]"로 정확히 마감 + `resumable=true` ③완료창이 **오류여도 복구 가능하면 [이어서 수집]**을 노출하도록 조건 변경.
  - **이어서 수집 이중카운트(재확인 결과)**: 좋아요/알티는 `${tid}:${type}` dedup, 비계는 결정론 sourceId+reconcile이라 무증가. 실제 증가 원인은 **인용/멘션의 귀속 키 불일치** — 인용은 옛 `${인용트윗id}:quote`, 멘션은 알림 경로의 `${멘션트윗id}:mention`이 새 키(`${내트윗}:...`)와 공존해 같은 사람이 중복 카운트. 수정: 로드 시 `migrateQuoteAttribution()`이 tweetStats(내 트윗)에 없는 2조각 `:quote`/`:mention` 옛 키를 1회 정리(`unknown:mention`·`legacy_*`·비계 합성키는 보존).
  - **멘션 비계 구현**: 게시물의 멘션 숫자 = 트윗 `reply_count`. 알림 페이지 1회 수집(키 불일치·분모 불가) 대신 **트윗별 답글 작성자 수집**(`/status/{id}` `replies` 모드, 원문 작성자=나 제외, 내 트윗에 귀속)으로 바꿔 분모를 완전 수집 → `reconcileHidden`의 `pairs`에 `["mention","reply_count"]` 추가해 `reply_count − 실제 답글자 − 기존비계 = 숨은 비계`를 인용과 동일한 결정론 키 `${tid}:xb${i}:mention`로 합성(재수집 무증가).

- **2026-07-05 (인용·멘션이 "비계만" 뜨는 오류)**: 갭 합성(`hidden = X카운트 − 실제 인원 − 기존 비계`)에서 **실제 인원 수집이 0이면 카운트 전체가 비계로 둔갑**하던 문제.
  - **원인 1 — 실제 인원 수집이 빔**: article 순회를 검증된 `findTweetArticles()`에서 `findListRows()`(`cellInnerDiv`)로 교체했는데, 그 행 셀렉터가 안 잡히면 아무도 못 모음. 수정: **실제 인원은 article 셀렉터로 수집**하고, `article` 없는 tombstone 행만 비계로 **보조 추가**(합집합). `autoScrollAndCollect`·`collect` 동일 적용.
  - **원인 2 — 갭 합성이 분모를 무조건 신뢰(설계 결함)**: `reconcileHidden`이 real=0이어도 `hidden = 카운트` 전부를 합성. 수정: **그 목록을 끝까지 긁었을 때(`${type}_complete === true`)만 합성**하고, `real === 0 && xTotal > 0`이면 스크레이프 실패로 보고 **합성하지 않음 + 경고 로그**. 미충족 시 과거의 가짜 합성키는 삭제해 정리. 트윗별 `xTotal/real/기존비계/hidden/complete` 진단 로그 추가.
  - **위험 3 — 마이그레이션이 파괴적**: `migrateQuoteAttribution()`이 매 로드마다 메모리에서 삭제만 하고 저장하지 않아 정상 인용/멘션 행이 조용히 사라질 수 있었음. 수정: **같은 사용자가 같은 유형의 새 키를 함께 가질 때만**(진짜 중복) 삭제, 새 키가 없으면 유일 기록이므로 보존. `migratedQuoteAttr` 플래그로 **1회만** 실행하고 삭제 시 `saveInteractions()`로 영속화.

- **2026-07-05 (인용·멘션 미집계 — 카운트 기반 타깃팅 + 단계별 예산)**: 완료창 유형별이 "마음·알티만 숫자, 인용·멘션 0". 마음/알티는 API로 오지만 **인용·멘션은 `domSupplement`에만 의존**하는데 그게 빈손이었음.
  - **원인 1 — 예산 굶주림**: 단일 60s 예산을 인용 루프가 먼저 소진(인용이 0인 트윗까지 10개 전부 방문, 각 최대 16s) → 이어지는 답글(멘션) 루프가 `overBudget()`으로 **즉시 break → 멘션 항상 0**. 멘션을 알림 1회에서 트윗별 10회로 바꾸며 생긴 회귀.
  - **원인 2 — `emptyStreak>=5` 조기 종료**: 앞쪽 트윗 5개가 비면 뒤쪽의 인용 있는 트윗을 아예 안 봄 → 인용 0.
  - **수정**: ①`pickTargets()`로 **X의 authoritative 카운트(`quote_count`/`reply_count`)가 0보다 큰 트윗만** 내림차순·상한 8개 방문(0인 트윗은 방문 자체를 안 함) ②`runPhase()`로 **인용·답글 각각 독립 예산**(각 45s, 전체 100s) → 답글이 굶지 않음 ③`emptyStreak` 조기 종료는 카운트를 모르는 하위호환 경로에서만 유지 ④**X카운트>0인데 0명 수집이면 경고 + 완료창 note에 "스크레이프 실패 의심 N건"** 표기(조용한 0 제거) ⑤트윗별 `수집 M / X카운트` 진단 로그 ⑥카운트 없는 옛 `apiTweetIdCache`는 무효화.

- **2026-07-05 (인용·멘션 미집계 — 워커 창 렌더링 throttle)**: 완료창 진단("스크레이프 실패 의심 7건(X카운트>0인데 0명)", 유형별 67·280·0·0)으로 원인 특정. 대상 선정·네비게이션은 정상인데 워커가 `/quotes`·`/status`(답글)에서 **0명**을 반환.
  - **원인**: 워커 창을 화면 안에 만들지만 곧바로 원래 창으로 포커스를 되돌려 **가려진다(occluded)**. Chrome은 가려진 창의 렌더링도 throttle → X가 목록을 안 그림 → `hasContent` 5초 대기 실패 → `runAutoMode`가 **조용히 `sendAutoResult(mode, [])`** 반환. 코드 주석(`background.js` createWorker)이 이미 경고하던 바로 그 함정. 워커 활성화 스위치(`precisionCollect`)는 있었지만 **기본 false**였고, 예전엔 마음/알티도 DOM이라 덜 드러났으나 지금 인용·멘션은 전적으로 DOM 보완에 의존해 치명적이 됨.
  - **수정**: ①`domSupplement` 구간 동안 **워커 창을 기본으로 활성화**하고 끝나면 원래 창으로 포커스 복귀(진행 배너에 안내). `precisionCollect`는 "트윗마다 재활성화" 옵션으로 재정의 ②`runAutoMode`가 `hasContent` 타임아웃(5s→12s)에도 **빈 배열로 포기하지 않고** 스크롤+observer로 수집 시도 ③워커 콘솔에 `article 수 / 행 수 / ready` 진단 로그로 "안 그려짐" vs "추출 실패" 구분 ④`hasContent("replies")`는 내 원문 article만으론 준비로 보지 않고 **원문 작성자가 아닌 article**(=실제 답글)이 있어야 준비 판정 ⑤네비게이션 타임아웃 16s→20s, 단계 예산 70s·전체 150s로 상향.

- **2026-07-05 (인용·멘션 미집계 — 워커 활성화 보장 + 진단 역전송)**: 워커 창 포커스를 넣었는데도 여전히 `수집 0명`(의심 8건). 원인 추측이 반복된 이유는 **진단이 볼 수 없는 곳에 있었기 때문** — `article N개/행 M개` 로그가 워커 탭 콘솔에 찍히는데 그 창은 수집 종료와 함께 닫힘.
  - **수정 A (진단 역전송)**: `runAutoMode`가 `{articles, rows, ready, path}`를 결과와 함께 `sendAutoResult`의 `extra`로 전송 → `handleAutoResult`가 `autoState.lastDiag`에 저장 → 트윗별 BG 로그 `수집 N명 / X카운트 M / article A개, 행 R개, ready=…`. 실패 시 **원인 분류**(article 0 → "페이지 미렌더", article>0 → "추출 실패(셀렉터)")를 완료창 note에 표기. 다음 실행 한 번으로 두 가설이 갈림.
  - **수정 B (워커 활성화가 전략별로 무효였던 문제)**: `createWorker`의 폴백 전략(`grouped-tab`/`plain-tab`)은 **`windowId`가 없어** 직전에 넣은 `windows.update(windowId,{focused:true})`가 no-op이었음. 전략 무관 헬퍼 `activateWorker()`/`restoreOrigin()` 도입 — 창이 있으면 창 포커스, 없으면 **탭그룹 펼침 + 탭 활성화**, 종료 시 원래 탭 복귀 + 그룹 재접힘.
  - **수정 C (탭을 매번 비활성으로 고정)**: `navigateOnce`가 항상 `active:false`로 이동시켜 비활성 백그라운드 탭이 되고 Chrome이 렌더링을 throttle. 렌더가 필요한 모드(`likes/retweets/quotes/replies/mentions/profile`)는 **탭을 활성 상태로 이동**하도록 변경(그 외 스캔/워밍업은 기존대로 비활성).
  - `autoState.lastDiag`는 트윗마다 초기화해 앞 트윗 진단이 잘못 귀속되지 않게 함.

- **2026-07-05 (인용·멘션 미집계 — X 레이트리밋으로 목록이 빈 채 렌더)**: 진단 역전송이 원인을 확정. 서비스워커 로그에서 `워커 활성화(strategy=onscreen-window)`는 정상인데 `보완 quotes#…: 수집 0명 / article 0개, 행 0개`, `보완 replies#…: 수집 0명 / article 3개, 행 6개, ready=false`.
  - **판독**: 인용은 타임라인이 아예 안 그려지고(빈 페이지), 멘션은 원문 트윗만 렌더되고 답글이 안 붙음. 창 활성화·렌더는 정상이므로 **X가 목록 데이터를 안 내려주는 것**. 이 DOM 보완은 **마음 67 + 알티 280을 GraphQL로 긁은 직후**에 실행됐고(앞선 실행에선 `UserTweets: rate_limited`도 발생), X가 세션을 스로틀하면 웹 UI 타임라인 쿼리가 실패해 목록이 빈 채 렌더된다.
  - **수정 A(근본)**: 인용·답글 DOM 패스를 **무거운 API 반응 수집 이전으로 이동**(`runApiCollect`의 트윗ID 확보 직후, Favoriters/Retweeters 루프 전). 세션이 깨끗할 때 긁는다. 사후 `domSupplement`은 **알티만** 담당(`acts`에서 quotes 제외, `doMentions=false`), 추가 건수는 사전 패스분과 합산.
  - **수정 B**: `diag`에 `errorText`(X 오류/재시도 문구)·`emptyState` 추가. `runPhase`가 빈 목록/오류일 때만 **3s→8s 백오프로 최대 2회 재방문**(그려졌는데 0명이면 재시도 안 함). 네비게이션 사이 1.5s 간격.
  - **수정 C**: 인용/답글은 0명일 때 재시도 대기를 800ms→2.5s로 연장.
  - **수정 D**: 실패 원인 3분류(레이트리밋/미렌더/추출실패)를 완료창 note에 표기하고, 레이트리밋이면 `resumable=true`로 [이어서 수집] 노출.

- **2026-07-05 (인용 빈 목록 특정 + 멘션 타임아웃 회귀 수정)**: 순서 변경(DOM 먼저)·워커 활성화는 로그로 정상 확인. 그러나 ①인용은 세션이 깨끗한 첫 시도부터 `article 0개, 행 0개`이고 **X 오류문구가 없음** → 레이트리밋 가설 기각, `/quotes`에 타임라인 자체가 없음 ②`replies 1차 실패(timeout)` → content 대기(준비 12s + 0명 재시도 2.5s + 스크롤)가 네비 타임아웃 20s를 초과한 **자체 회귀** ③빈 페이지에도 백오프(3s+8s)를 걸어 단계 예산을 태움(`예산 초과 → 단계 종료`).
  - **수정**: ①`diag`에 `title` + primaryColumn 텍스트 앞 200자를 추가하고, 빈 목록일 때 `↳ url/title/화면` 을 BG 로그에 남겨 **`/quotes`가 실제로 무슨 화면인지** 확정하게 함 ②워커 URL에서 잉여 `?xr_auto=` 쿼리 제거(`detectAutoMode`가 해시를 먼저 읽음) → X 라우팅 변수 제거 ③네비 타임아웃 20s→45s(`SUPP_NAV_TIMEOUT`), 단계 예산 120s·전체 260s ④백오프는 **`errorText`(일시적 오류)일 때만**, 빈 목록은 재시도하지 않음(예산 낭비 제거) ⑤원인 분류를 "X 오류화면 / 빈 목록 / 추출 실패"로 정정.

- **2026-07-05 (레이트리밋이 인용·멘션 수집까지 죽이던 문제)**: 로그 `API 수집 불가 → DOM 폴백: 트윗ID 확보 실패: UserTweets: rate_limited` — DOM 패스까지 가지도 못해 `/quotes` 진단도 안 나옴.
  - **원인(자체 결함)**: ①인용/답글 사전 패스를 `runApiCollect` 내부에 둬서 **API가 죽으면 DOM 스크레이프도 같이 죽음**(정작 DOM은 API가 불필요) ②`rate_limited` 조기 종료(`sendComplete + return`)가 **기존 DOM 폴백을 통째로 차단** → "레이트리밋 = 아무것도 수집 못 함" ③DOM 폴백은 워커를 활성화하지 않음(`precision && windowId`일 때만) ④트윗ID 캐시 TTL 10분 + 카운트 없는 캐시 무효화로 레이트리밋 때 쓸 캐시가 없음.
  - **수정**: ①`rate_limited` 조기 종료 제거 → **레이트리밋이어도 DOM 폴백으로 수집**(`autoState.rateLimited` 표시, 완료창 note + `resumable`) ②DOM 폴백 전 구간을 `activateWorker()`/`restoreOrigin()`로 감쌈 ③폴백 멘션을 알림 1회 → **트윗별 `#xr-auto=replies`**로 통일(키 이중카운트 제거), 폴백 URL의 잉여 `?xr_auto=` 쿼리 제거, 나비 타임아웃 `SUPP_NAV_TIMEOUT`(45s) 적용 ④트윗ID 캐시 TTL 60분 + 카운트 없는 캐시도 그대로 사용(legacy 모드), `userTweetsRlUntil`로 15분간 UserTweets 재호출 차단 ⑤폴백 트윗별 로그에 워커 진단(`logDomResult`)을 붙여 빈 목록이면 `↳ url/title/화면`을 남김 ⑥트윗 0개일 때 레이트리밋이면 "사용자명/로그인 확인" 대신 진짜 원인 표기.

- **2026-07-05 (증거 기반 진단 + 오라벨링/예산 회귀 수정)**: 로그 `스크레이프 실패 9건 — 레이트리밋 0 / 미렌더 3 / 추출실패 6`, `replies#…: 수집 0명 / article 2개, 행 4개, ready=false`.
  - **오라벨링 발견**: `articles>0`을 곧바로 "추출 실패(셀렉터)"로 찍고 있었으나, 답글 페이지는 **원문 트윗만 렌더돼도 article이 1~2개** 잡힌다. `ready=false`(=나 아닌 작성자 article이 끝내 없음)이므로 실제로는 **목록 미렌더**. `classifyScrapeFailure()`로 분류를 정정(빈 목록 / 목록 미렌더(원문만) / 진짜 추출 실패).
  - **증거 수집**: 개수만 세던 진단에 `collectPageEvidence()`를 추가 — `owner`, article 작성자 목록(`authors`), 행 샘플(`{art, handle, tomb, text}`)을 결과와 함께 전송하고, 0명일 때 BG가 `↳ owner=… authors=[…]` + 행별 `art/handle/tomb/"텍스트"`를 항상 출력. tombstone·"더 보기"·작성창·진짜 추출버그를 한 줄로 구분 가능.
  - **답글 예산 회귀**: `ready`가 끝내 false라 트윗당 준비대기 12s를 꽉 채우고 재시도까지 돌아 `예산 초과 → 단계 종료`. 답글 준비대기 6s로 단축, article이 전부 원문 작성자면 0명 재시도 생략, `SUPP_MAX_TARGETS`를 단계별(인용 8 / 답글 5)로 분리.
  - `reconcileHidden`의 `비계 합성 건너뜀 … 실제 인원 0명`은 **의도된 안전장치**(빈 목록이 비계로 둔갑 방지) — 그대로 유지.

- **2026-07-05 (멘션 설계 오류 정정 + article 셀렉터 한계)**: 증거 로그 `owner=mooo_0522 · authors=["mooo_0522",…]`, `행: art=false handle=true "…@Hongbo_T_C 부탁드립니다"`.
  - **오설계 확인**: `reply_count`는 **본인이 자기 스레드에 단 답글까지** 센다. 그래서 `reply_count 3`이어도 남이 단 답글은 0 → "수집 0명"이 정답이었다. 갭 공식(`reply_count − 실제 답글자`)은 애초에 틀렸고, `real===0` 안전장치가 없었다면 **가짜 비계**를 만들었을 것(가드의 가치 입증). 또한 "나를 멘션한 사람"의 유일한 소스인 **알림 페이지**를 트윗별 답글 수집으로 갈아치운 것이 멘션 0의 직접 원인.
  - **수정 A**: 트윗별 `replies` 패스를 사전 패스·DOM 폴백 양쪽에서 제거하고 **`/notifications/mentions` 1회 수집으로 복원**. `reconcileHidden`의 `pairs`에서 `["mention","reply_count"]` 제거(인용 `quote_count`만 갭 합성).
  - **수정 B**: 멘션 이벤트 키를 **`${멘션한 트윗 id}:mention`** 으로 통일(`apiCollectMentions`의 `context_tweet_id`를 내 트윗 id → 멘션 트윗 id로) → API·DOM 두 소스가 이중 카운트되지 않고 재수집에도 무증가.
  - **수정 C**: 실제 트윗 행이 `article[data-testid="tweet"]` 없이 렌더되는 것이 확인돼(`art=false, handle=true`), 인용/멘션 수집을 **행(cellInnerDiv) 기준**으로 변경 — article 있으면 article로, 없고 유효 핸들 있으면 행 자체로 `extractUser`, 핸들도 없고 tombstone이면 비계. 행 셀렉터가 안 잡히면 article로 폴백(안전망).

- **2026-07-05 (인용 비계 해결: "X가 확인해 준 빈 목록" vs 스크레이프 실패)**: 증거 로그가 인용 원인을 확정 — `↳ url=…/quotes · title="이 게시물의 인용" · 화면="… 인용 없음 … 여기에는 이 게시물을 인용한 모든 사용자의 목록이 표시됩니다"`.
  - **판독**: `quote_count=6`인데 **X가 스스로 "인용 없음"을 렌더**한다. 페이지는 끝까지 로드(`완전수집=true`)되고 오류 화면도 아니다 → 스크레이프 실패가 아니라 **X가 인용자 6명을 목록에서 통째로 숨긴 것**. 사용자가 처음부터 말한 "인용·멘션 비계는 안 보이고 숫자만 뜸"이 사실로 확인됨. (멘션은 알림 페이지 복원으로 이미 해결: `mentions #알림: 6명 발견`.)
  - **문제**: `real===0`이면 합성을 막던 안전장치가 **정답까지 막고 있었다**(그 가드는 `reply_count` 오설계 때 가짜 비계를 실제로 막아준 바 있어 유지가 필요).
  - **수정**: ①content가 `X_EMPTY_RE`(`인용 없음|목록이 표시됩니다|No Quotes` 등)로 **X의 빈 목록 안내문**을 감지해 `diag.listEmptyConfirmed`로 보고(오류 화면이면 신뢰 안 함) ②`runPhase`는 이 경우를 **실패로 세지 않고** `markEmptyConfirmed()`로 `tweetStats[tid][type+"_empty_confirmed"]`를 기록 ③`reconcileHidden`은 `real===0`이어도 **empty_confirmed면 합성 허용**, 아니면 기존대로 skip → 진짜 스크레이프 실패는 여전히 가짜 비계를 만들지 않음 ④분류기에 `listEmptyConfirmed` 분기 추가(오라벨링 방지).

- **2026-07-05 (실행 검증으로 찾은 인기글 버그 2건 수정)**: Chrome V8로 4개 JS를 실제 파싱(문법·최상위 중복선언 0)하고, `chrome` API를 스텁해 핵심 로직을 **실행 검증**(background 23건 + content 22건 전부 통과 — 실제 X의 "인용 없음" 문구 인식, 갭 합성 멱등성, `real=0` 가드, 마이그레이션 무손실 등). 정적 검사로는 안 잡히는 실버그 2건을 발견해 수정.
  - **① `tweetStats` 오염**: 멘션 키를 '멘션한 트윗 id'로 바꾼 뒤에도 `handleApiUsers`가 그 id로 `updateTweetStat`을 호출해 **남의 트윗이 내 트윗 통계에 저장**되고 인기글에 미리보기 없이 노출됐다. → 멘션은 `updateTweetStat` 대상에서 제외(멘션은 내 트윗별 통계가 아님).
  - **② 인기글 인용 항상 0**: 인용자가 전부 숨겨진 트윗은 DOM 수집 `n=0`이라 `quote_count=0`으로 저장돼, 랭킹은 비계 8인데 인기글만 0이었다. → `updateTweetStat(..., Math.max(n, xCnt))`로 **X의 권위 카운트 우선**.
  - **③ 인기글 `멘션` 칸 제거**: 멘션은 남의 트윗에 귀속되므로 내 트윗별 수치가 성립하지 않아 항상 0이었다. 칸과 `score` 합산에서 제외(상단 "나를 멘션한 사람 N명" 요약은 사람 기준이라 유지). 기존에 저장된 남의 트윗 항목은 score 0 + 미리보기 없음으로 인기글 필터에서 자동 제외되므로 별도 마이그레이션 불필요.
  - ④ `logDomResult("mentions", …)`가 '추가' 자리에 발견 수를 넘기던 로그 오류 수정.

- **2026-07-05 (Mindora UI 킷 적용 — 새 테마 + 컴포넌트 재디자인)**: 사용자가 제시한 명상앱 UI 킷(세이지 `#5E8B7E` · 뮤트블루 `#A7C7E7` · 슬레이트 `#2F3E46` · 오프화이트 `#F1F5F4` · 더스티핑크 `#E8AEB7`) 톤 적용.
  - **디자인 토큰 도입**: 기존 CSS 변수 9개에 `--xr-font/-radius/-radius-sm/-shadow/-shadow-sm/-accent-2/-danger/-surface/-muted` 추가(기본값 = 기존 외형과 동일 → **기존 9개 테마 무변화**). 하드코딩 `#f4457e` 6곳을 `var(--xr-danger)`로, 글꼴 스택 5곳을 `var(--xr-font)`로 치환.
  - **글꼴**: 둥근모꼴(픽셀) → 시스템 산세리프(Pretendard→맑은 고딕→Segoe UI). `@font-face`와 폰트 파일은 남겨둬 `--xr-font`만 되돌리면 픽셀체 복귀 가능. popup.html도 동일 적용.
  - **`mindora` 테마 추가**: `THEMES`에 등록(테마 피커 자동 노출) + styles.css에 토큰 오버라이드(라운드 16px·부드러운 그림자). ⚠ `applyBgImage`의 **밝은 테마 정규식에 `mindora` 추가** — 빠뜨리면 배경이미지 위에 검은 오버레이가 깔림.
  - **컴포넌트 재디자인**: 버튼(primary/기본/danger)·알약형 탭·기간칩·카드형 랭킹 항목·커스텀 체크박스·커스텀 슬라이더·입력 포커스 링·인기글 카드. **전부 `.theme-mindora` 하위로 스코프**해 마크업 변경 없이 기존 테마 회귀 0.
  - 그래프 4색을 킷 팔레트로 교체(마음 핑크·알티 세이지·인용 블루·멘션 앰버).
  - **검증**: headless Chrome으로 `mindora`/`dark`/`light` 3벌을 실제 렌더·스크린샷 비교(기존 테마 픽셀 변화 없음 확인), 슬라이더 트랙/보조텍스트 대비를 렌더 결과 보고 보정. 기존 실행 하네스(문법 + background 23건 + content 22건) 전부 재통과.

- **2026-07-05 (Mindora 2차 — 레퍼런스 킷에 근접)**: 1차는 색만 맞았고 형태·질감이 덜 닮아, 킷 컴포넌트를 그대로 재현. **전부 `#x-ranker-widget.theme-mindora` 하위 스코프 + 마크업 무변경**(기능 코드·기존 9개 테마 회귀 0, `content.js` 변경 없음).
  - **글래스 패널**: 안개 그라디언트 배경 + `backdrop-filter: blur(14px) saturate(1.05)` + 흰 테두리 + 안쪽 하이라이트(`inset` 그림자). 배경이미지 지정 시엔 `applyBgImage`가 덮어쓰므로 이미지가 우선(정상).
  - **버튼 3위계**: primary=세이지 채움/흰 글씨, secondary(`.xr-btn-danger`)=연한 핑크 채움 + 진한 핑크 글씨, ghost(수식어 없는 `.xr-btn`)=투명+세이지 글씨 → 툴바가 "시작(채움)·나머지(고스트)"로 킷과 동일한 위계.
  - **컨트롤 분리**: 설정 패널 체크박스는 **iOS형 토글 스위치**(36×20 트랙, 흰 노브), 할 일 목록은 **둥근 체크박스** — 킷이 둘을 구분해 쓰는 것과 일치.
  - **원형 요소**: 아이콘 버튼(28px 정원), 랭크 번호 칩(20px 정원). **금색 하드코딩(`.xr-item.rank-1 .xr-rank{color:#ffd700}`)을 CSS 오버라이드로 무력화** → 1위 세이지 / 2위 뮤트블루 / 3위 더스티핑크.
  - **배지·진행바**: `#xr-count-status` 알약 배지, `.xr-progress` 6px 라운드 트랙 + 세이지 채움.
  - **헤더 로고 마크**: `.xr-title::before`로 세이지 라운드 사각 + 흰 점(마크업 무변경).
  - **타이포/여백**: `font-size:12.5px`, `line-height:1.5`, 제목 `letter-spacing:-0.02em`, 툴바/헤더 패딩 14px, 항목 패딩 12px·간격 8px(사용자 선택: 킷 수준으로 넓게).
  - **검증**: headless Chrome으로 `mindora`/`dark`/`light` 3벌 렌더·스크린샷 → 기존 테마 픽셀 무변화 확인. 실행 하네스(문법 + background 23 + content 22) 전부 재통과. (렌더 중 발견한 좌상단 원형 얼룩은 **미리보기 마크업 결함**(`.xr-avatar-wrap` 누락으로 `position:absolute` 탈출)이었고 코드 버그 아님.)

- **2026-07-05 (Mindora 전면 적용 + 강조색 사용자 지정)**: 사용자 결정 — **형태는 민도라로 전 테마 통일, 색은 테마별 유지**, 커스텀에 **강조색 분리**.
  - **형태 레이어 전역화**: `.theme-mindora` 스코프를 풀어 `#x-ranker-widget` 공통 규칙으로 승격(버튼 3위계·원형 아이콘·알약 탭/칩·카드형 항목·원형 랭크칩·토글/체크박스·슬라이더·배지·진행바·입력 포커스링·타이포/여백). **색은 전부 토큰 참조**(하드코딩 제거, `color-mix` 사용 + 앞줄에 rgba 폴백). 글래스(그라디언트+blur+inset)만 민도라 전용 유지.
  - **금·은·동 하드코딩 제거**(`#ffd700/#c0c0c0/#cd7f32`). 1위=accent 채움, 2·3위=**틴트 배경 + 같은 색 글씨**(연한 파스텔 위 밝은 글씨로 숫자가 안 보이던 문제 회피). 민도라의 `accent-2`/`danger`는 텍스트 대비를 위해 한 단계 진한 톤(`#6E9CC4`/`#C4788A`)으로 조정(틴트는 28%라 여전히 파스텔).
  - **테마 적용 범위 확대**: `.theme-*` 셀렉터 10줄에 `#xr-complete-modal`·`#xr-bg-adjust` 추가하고, 모달이 `--xr-bg/-fg/-accent/-bg-solid/-border`를 **하드코딩으로 덮어써 테마가 안 먹던 것**을 제거. `popup.html`은 Mindora 팔레트로 고정.
  - **강조색 분리(사용자 지정)**: `customTheme.accent` 신설. `applyCustomTheme`이 `--xr-accent`를 `c.accent`로, 테두리/호버/보조배경도 accent 파생으로 계산(`--xr-fg`는 글자색 그대로). 테마 피커에 **강조색** 컬러 입력 추가. → "글자=슬레이트, 강조=세이지" 같은 민도라식 배색을 사용자가 직접 만들 수 있음(렌더로 검증).
  - **회귀 방지 마이그레이션**: `accent` 도입 전 저장분/옛 프리셋은 `accent`가 없어 `mergeDefaults`가 세이지를 주입 → 기존 커스텀 사용자의 강조색이 갑자기 초록으로 바뀜. **`mergeDefaults` 전에 `accent = fg`로 backfill**(예전 동작 보존). 프리셋 복원부도 동일 처리.
  - **기본 테마 = `mindora`**(신규 설치만; 기존 사용자는 저장된 테마 유지).
  - **검증**: headless Chrome으로 **10개 테마 + 커스텀**을 격자 렌더·스크린샷 → 형태 통일·가독성 확인, 랭크칩 대비 문제를 렌더 결과 보고 보정. 실행 하네스(문법 + background 23 + content 22) 전부 재통과.

- **2026-07-05 (테마 정리: 라이트/다크 + 커스텀 베이스)**: 사용자 요청 — 색상 7종 삭제, 다크/라이트를 민도라 톤으로 통합, 커스텀에 밝은/어두운 베이스.
  - **테마 목록 축소**: `THEMES`를 `light`/`dark` 둘로 줄이고(피커의 `사용자` 버튼은 자동), `DEFAULTS.theme="light"`. styles.css에서 색상 7종·`theme-mindora` 변수줄 삭제.
  - **마이그레이션**: `normalizeTheme(key)` 신설 — `mindora`·색상7·기타 → `light`. `mergeDefaults`에서 `out.theme` 정규화 + 프리셋 불러오기에도 적용 → 삭제된 테마를 쓰던 사용자/프리셋이 라이트로 자동 이전.
  - **라이트/다크 토큰**: 라이트=민도라 팔레트(슬레이트/세이지/오프화이트), 다크=같은 톤 어두운 버전(강조색을 밝혀 대비 확보, surface를 배경보다 밝게). 기본 토큰 블록(테마 클래스 없을 때)도 핑크/다크 → 라이트 민도라로 교체.
  - **글래스 2종**: 밝은 유리(라이트/커스텀 base-light) / 어두운 유리(다크/커스텀 base-dark)로 분리.
  - **커스텀 베이스**: `customTheme.base`(`light`/`dark`) 신설. `applyState`가 위젯에 `base-light`/`base-dark` 클래스 부여, `applyCustomTheme`이 어두운 베이스에서 `shadeHex(bg,0.10)`로 카드 표면을 밝힘. 피커에 밝게/어둡게 라디오 추가·`onCustom` 연결. `applyBgImage`의 밝은 테마 판정을 `theme==="light"` / `custom && base==="light"`로 갱신. `base` 없는 저장분/프리셋은 `isLightColor(bg)`로 backfill.
  - **검증**: headless로 라이트/다크/커스텀(밝은·어두운 베이스) 4벌 렌더 → 형태 통일·가독성·유리막·카드 부양 확인. 실행 하네스(문법 + background 23 + content 22) 재통과. 균형 content.js 1386/1386 · styles.css 291/291.

- **2026-07-05 (Mindora 마감 디테일 — 질감만)**: 색·라운드는 맞지만 질감이 덜 닮아 보강. **CSS 전용**(styles.css), content.js·마크업 무변경(기능 회귀 0). 전 테마 공통(`#x-ranker-widget …`) + 토큰 색.
  - **카드**: 2단 그림자 + hover 시 부양/테두리 accent 틴트. 1~3위 좌측 라인을 `::before` **라운드 pill 바**로.
  - **아바타**: wrap 28→34px(avatar/fallback은 inset:0이라 wrap만 키움) + 2px surface 링 + `--xr-shadow-sm` → 사진 썸네일 느낌.
  - **버튼**: primary hover `translateY(-1px)`+그림자 강화, `:active` 눌림, `:disabled` 투명도.
  - **토글 스위치**: 36×20 → **44×24**, 노브 18px + 그림자, `cubic-bezier` 전환(킷 3번처럼 큼직).
  - **마감**: 섹션 제목 굵기/자간, placeholder·핸들·상태줄 `--xr-muted` 일관, 미니멀 스크롤바(`.xr-body::-webkit-scrollbar` 6px, accent thumb hover).
  - 킷에 있으나 **기능이 없는 것**(무드평가·말풍선·하단네비·일러스트·입력 아이콘)은 억지 장식이라 제외.
  - **검증**: 라이트/다크/커스텀(밝은·어두운) 4벌 재렌더로 아바타 링·pill 바·큰 토글·카드 그림자가 다크에서도 보이는지 확인. 하네스(문법+bg23+content22) 통과, styles.css 315/315.

## 알려진 이슈 / 후속 확인 필요 사항

- **[개선안 보류 1] 지속 워커 포커스**: 목록 페이지도 프로필처럼 워커 창을 계속 포커스하면 throttle 누락이 더 줄지만, 페이지가 트윗수×3개라 수백 번 포커스를 뺏어 수집 중 브라우저가 사실상 사용 불가 → **비침습 설계와 충돌**. 제안: 사용자 opt-in "정밀 수집 모드"(디버그처럼 워커 포커스 유지) 토글을 두는 방향.
- **[개선안 보류 2] 자동 vs X표시수 정확 교차검증**: X가 대형 카운트를 반올림 표기("1.2천/1.2K")하고 카운트 셀렉터가 취약 → 정확 커버리지% 불가(신뢰성 충돌). 현재는 대신 **바닥 도달(reachedEnd) 기반 완전수집 플래그**로 대체(신뢰성 높음). 제안: 정확 수치가 필요하면 반올림값을 근사(~)로 파싱해 힌트로만 사용.
- **[개선안 보류 3] 수동/자동 하비스터 완전 통합**: 수동 `collect()`는 사용자 포커스 탭에서 **경량**이어야(프리징 회귀 방지) 하고, 자동은 무거운 스크롤 기반 → 완료기준/구동방식이 달라 단일 모듈 강제 통합은 **성능 제약과 충돌**. 현재는 추출부(`extractUser`/`findUserCells`)만 공유. 제안: 공유는 추출·판정 헬퍼 수준으로만.
- **[개선안 보류 4] 자동 재수집(reconciliation)**: 커버리지 미달 트윗을 자동 재방문하면 수집 시간·포커스 뺏김이 배가 → 침습/런타임 충돌. 현재는 배지/`xrAudit`로 노출만 하고, 사용자가 해당 목록을 직접 열면 수동 수집으로 자연 보강. 제안: "미완 트윗만 재수집" 버튼(opt-in).


- 코드/README에 정식 CHANGELOG 파일이 없어, v0.5.1 이전(0.4.x 이하) 및 v0.5.2의 변경 내용은 추적 불가. 향후 이 파일(progress.md)을 버전업 시점마다 갱신해 이력을 축적하는 것을 권장.
- 자동 수집은 X의 DOM 구조 변화에 의존적(`extractUser`, `findUserCells` 등 셀렉터 기반 파싱) — X가 마크업을 바꾸면 무음 실패할 수 있음. 진단은 콘솔 `xrDebug()`로 확인.
- 인장 개선은 "수집 단계 백필 강화 + 렌더 단계 재사용" 두 방향 모두 적용했으나, X가 완전히 이미지를 로드하지 않는 극단적 케이스(네트워크 차단 등)까지 100% 보장하지는 않음 — 실제 X 페이지에서 `xrDebug()`로 인장 보유율을 재확인 권장.
