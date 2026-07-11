// ============================================================
// 내 계정 관심 프로필 순위 v0.5.3
// 변경:
// - 배너 이미지 object-fit:cover (여백 없음), zoom 10~400% 버튼+휠
// - 서식도구 색상 통합 (글자색/배경색 즉시 적용 + 투명 버튼)
// - 지움: 선택 범위와 겹치는 토큰만 제거
// - 배경 이미지 시 accent-bg 50% 불투명
// - 새 창 방지: 최소화 팝업/탭그룹 (background.js)
// - 랭킹 프사: fallback 항상 렌더 + 이미지 위에 얹기
// - 스티커: z-index 100000, 비율 유지 리사이즈
// - 최소화 아이콘: 흰 바탕/검은 선/이모지 없음/드래그
// - 다중 말풍선(최대 5), 정중앙, 드래그 리사이즈, 삭제
// - 테마 프리셋 저장/불러오기
// - 성능: 배너 재렌더 최소화, observer 디바운스
// - 설정 텍스트 정리
// - 인기글 유니크 카운트
// ============================================================

// 워커 탭 자동수집 모드 감지: 해시(#xr-auto=) 또는 쿼리(?xr_auto=) 양쪽 확인.
// X가 SPA 라우팅으로 해시를 제거할 수 있으므로 쿼리를 폴백으로 둔다.
function detectAutoMode() {
  const h = /xr-auto=([a-z_]+)/.exec(location.hash);
  if (h) return h[1];
  const q = /[?&]xr_auto=([a-z_]+)/.exec(location.search);
  if (q) return q[1];
  return null;
}
const AUTO_MODE = detectAutoMode();

// "인기 게시물" 패널에서 새 탭으로 트윗을 열었을 때 감지용 (해시/쿼리 양쪽 확인, AUTO_MODE와 동일 패턴).
// 이 마커가 있으면 위젯을 아예 띄우지 않는다 — 그래야 이 탭이 settings를 읽거나
// (자동으로) 다시 저장하는 일이 전혀 없어, 원래 탭의 테마가 이 탭 때문에 되돌아가는 문제도 함께 사라진다.
function detectSkipWidgetMode() {
  return /xr-view=1/.test(location.hash) || /[?&]xr_view=1(&|$)/.test(location.search);
}
const SKIP_WIDGET = detectSkipWidgetMode();

// 확장 컨텍스트 생존 여부: 확장 리로드/업데이트 시 이 탭의 옛 콘텐츠 스크립트는 무효화되어
//  chrome.runtime.id가 undefined가 된다. 이때 인터벌/옵저버가 계속 돌며 chrome.* 호출이
//  반복 실패해 탭이 잠깐 멈출 수 있어, 아래 가드로 조용히 스스로 정리하게 한다.
function extAlive() { try { return !!(chrome.runtime && chrome.runtime.id); } catch { return false; } }
// 컨텍스트 무효화 시 자기 자신을 clearInterval 하는 안전 인터벌.
function safeInterval(fn, ms) {
  const id = setInterval(() => {
    if (!extAlive()) { clearInterval(id); return; }
    try { fn(); } catch (e) { /* 컨텍스트 무효화 등 → 다음 틱에서 정리됨 */ }
  }, ms);
  return id;
}
// 현재 자동수집 요청의 reqId (background의 runAutoNow에서 받음). URL 자동실행이면 null.
let currentAutoReqId = null;
// 직전 목록 수집이 "끝까지(바닥) 도달"했는지 = 완전 수집 여부(커버리지 모니터링용).
let autoListReachedEnd = false;

// autoResult를 background가 확실히 받도록 여러 번 재전송 (준비 타이밍 경쟁 방지).
// extra: payload에 병합할 추가 메타(예: { reachedEnd }).
function sendAutoResult(mode, data, error, extra) {
  const payload = { action: "autoResult", mode, data: data || [] };
  if (currentAutoReqId != null) payload.reqId = currentAutoReqId;
  if (error) payload.error = error;
  if (extra && typeof extra === "object") Object.assign(payload, extra);
  let tries = 0;
  const trySend = () => {
    tries++;
    try {
      chrome.runtime.sendMessage(payload, () => { void chrome.runtime.lastError; });
    } catch {}
    if (tries < 5) setTimeout(trySend, 400);
  };
  trySend();
}

// background가 페이지 로드 후 직접 트리거하는 메시지도 받는다 (URL 의존성 제거).
let autoModeStarted = false;
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.action === "runAutoNow" && msg.mode) {
    // reqId는 항상 최신으로 갱신 (URL 자동실행이 먼저 시작됐어도 background의 reqId를 채택,
    // 같은 mode의 이전 요청 재전송이 다음 요청 결과로 오인되는 것을 방지)
    if (msg.reqId != null) currentAutoReqId = msg.reqId;
    if (!autoModeStarted) {
      autoModeStarted = true;
      if (msg.mode === "api") {
        // background가 워밍업으로 확보한 쿼리ID맵/트윗ID를 주입받으면 self-discovery 생략
        runApiMode(msg.username || "", msg.tweetLimit || 10,
          (msg.queryIds || msg.bearer || msg.tweetIds || msg.cutoffMs) ? { queryIds: msg.queryIds, bearer: msg.bearer, tweetIds: msg.tweetIds, cutoffMs: msg.cutoffMs } : null);
      } else runAutoMode(msg.mode);
    }
    sendResponse && sendResponse({ ok: true });
    return false;
  }
  // 워밍업: 현재 페이지의 스크립트 URL 목록 보고 (background가 lazy 청크 쿼리ID 추출용)
  if (msg && msg.action === "getScripts") {
    try { sendResponse({ scripts: Array.from(document.querySelectorAll('script[src]')).map((s) => s.src) }); }
    catch { sendResponse({ scripts: [] }); }
    return false;
  }
  // 워밍업: 주입된 쿼리ID로 본인 트윗 ID 목록을 API로 확보해 반환
  if (msg && msg.action === "apiGetTweetIds") {
    (async () => {
      try {
        const ctx = { csrf: xGetCookie("ct0"), bearer: msg.bearer || X_BEARER_FALLBACK, queryIds: msg.queryIds || {} };
        if (!ctx.csrf) return sendResponse({ ok: false, reason: "csrf 없음" });
        const userId = await apiGetUserId(ctx, msg.username);
        if (!userId) return sendResponse({ ok: false, reason: "UserByScreenName 실패" });
        // 기간 수집: cutoffMs 있으면 기간 내(안전 상한 800), 없으면 기존 tweetLimit
        let tweets = msg.cutoffMs
          ? await apiGetOwnTweetIds(ctx, userId, 800, msg.cutoffMs)
          : await apiGetOwnTweetIds(ctx, userId, msg.tweetLimit || 10);
        if (tweets === null) return sendResponse({ ok: false, reason: "UserTweets 쿼리ID 없음" });
        // 기간 내 트윗 0개 → cutoff 없이 최근 트윗으로 폴백(수집 자체가 안 되는 것 방지)
        if (!tweets.length && msg.cutoffMs) {
          console.log("[X Ranker API] 기간 내 트윗 0 → 최근 트윗 폴백");
          try { tweets = await apiGetOwnTweetIds(ctx, userId, 60, 0); } catch (e) { return sendResponse({ ok: false, reason: "UserTweets: " + e.message }); }
        }
        // 폴백 후에도 0개면 원인을 명확히(무응답 대신) — 계정 무트윗 또는 작성자 매칭 실패
        if (!tweets || !tweets.length) return sendResponse({ ok: false, reason: "본인 트윗 0개(무트윗 또는 매칭 실패)" });
        sendResponse({ ok: true, tweets });
      } catch (e) { sendResponse({ ok: false, reason: "UserTweets: " + e.message }); }
    })();
    return true; // async
  }
});

// MAIN-world 훅(xr_hook.js)이 보낸 GraphQL 쿼리ID를 받아 캐시에 저장(패시브 학습).
// 모든 x.com 탭에서 동작 → 사용자가 좋아요/RT 목록을 열거나, 워커가 워밍업할 때 자동 수집됨.
let _xrCapturedFeatures = {}; // op별 실제 features(훅 캡처/400 자가치유로 채워짐). xGraphQL이 우선 사용.
try { chrome.storage.local.get("apiCapturedFeatures", (res) => {
  if (chrome.runtime.lastError || !res || !res.apiCapturedFeatures) return;
  for (const op in res.apiCapturedFeatures) {
    try { const o = JSON.parse(res.apiCapturedFeatures[op]); if (o && typeof o === "object") _xrCapturedFeatures[op] = o; } catch {}
  }
}); } catch {}
const _xrSeenQids = {}; // 인메모리 가드: 같은 op:qid 반복 시 storage 접근 생략
const _xrSeenFeat = {}; // 인메모리 가드: op별 features 문자열
window.addEventListener("message", (e) => {
  const d = e.data;
  if (!d || d.source !== "xr-hook" || !d.op || !d.qid) return;
  // 1) 쿼리ID 캡처
  if (_xrSeenQids[d.op] !== d.qid) {
    _xrSeenQids[d.op] = d.qid;
    try {
      chrome.storage.local.get("apiCapturedQueryIds", (res) => {
        if (chrome.runtime.lastError) return;
        const cur = res.apiCapturedQueryIds || {};
        if (cur[d.op] === d.qid) return;          // 동일하면 쓰기 생략
        cur[d.op] = d.qid;                         // 최신 값으로 갱신(자가 치유: X 갱신 시 재학습)
        chrome.storage.local.set({ apiCapturedQueryIds: cur });
        console.log(`[X Ranker HOOK] captured ${d.op}=${d.qid}`);
      });
    } catch {}
  }
  // 2) features 캡처(op별 피처플래그가 달라 400 방지 — X가 실제 보내는 값을 그대로 학습)
  if (d.features && _xrSeenFeat[d.op] !== d.features) {
    _xrSeenFeat[d.op] = d.features;
    try {
      const obj = JSON.parse(d.features);
      if (obj && typeof obj === "object") _xrCapturedFeatures[d.op] = obj; // 즉시 반영(현 세션)
    } catch {}
    try {
      chrome.storage.local.get("apiCapturedFeatures", (res) => {
        if (chrome.runtime.lastError) return;
        const cur = res.apiCapturedFeatures || {};
        if (cur[d.op] === d.features) return;
        cur[d.op] = d.features;                    // 원문 JSON 문자열로 저장
        chrome.storage.local.set({ apiCapturedFeatures: cur });
      });
    } catch {}
  }
});

if (AUTO_MODE === "scan") {
  // 워밍업 스캔 페이지: 위젯도 수집도 안 함. getScripts 응답만 담당(위 리스너).
  console.log("[X Ranker] scan 모드 - lazy 청크 쿼리ID 수집용 대기");
} else if (AUTO_MODE === "api") {
  // api 모드는 background가 워밍업한 쿼리ID/트윗ID를 주입하며 트리거한다.
  // URL로 자체 시작하면 주입 없이 self-discovery(→Favoriters 실패)하므로 자체 시작하지 않는다.
  console.log("[X Ranker] api 모드 - background 트리거 대기(주입 수집)");
} else if (AUTO_MODE) {
  // background의 runAutoNow(reqId 포함)가 먼저 도착할 기회를 준다.
  // 800ms 내 안 오면 URL 감지로 폴백 시작 (reqId 없이).
  setTimeout(() => {
    if (!autoModeStarted) {
      autoModeStarted = true;
      runAutoMode(AUTO_MODE);
    }
  }, 800);
} else if (SKIP_WIDGET) {
  // 인기 게시물 링크로 열린 새 탭: 위젯/설정 로드를 아예 건너뛰고 X 화면만 그대로 보여준다.
  console.log("[X Ranker] 새 탭(인기 게시물 보기) - 위젯 표시 안 함");
} else {
  initWidget();
}

const SYSTEM_PATHS = new Set([
  "home","explore","notifications","messages","i","search","settings","compose",
  "logout","login","signup","tos","privacy","about","jobs","ads","verified-choose",
  "intent","share","bookmarks","lists","communities","topics","moments",
]);
const CATEGORIES = [
  { label:"종합", key:"total" }, { label:"마음", key:"like" },
  { label:"알티", key:"retweet" }, { label:"인용", key:"quote" }, { label:"멘션", key:"mention" },
];
// 라이트/다크(둘 다 민도라 톤) + 사용자. 색상 7종·민도라는 라이트로 흡수(normalizeTheme).
const THEMES = [
  { key:"light", label:"라이트" }, { key:"dark", label:"다크" },
];
// 삭제된 테마(mindora·색상7)를 쓰던 사용자를 유효 키로 자동 이전. mergeDefaults에서 호출.
function normalizeTheme(key) {
  if (key === "dark" || key === "light" || key === "custom") return key;
  return "light"; // mindora·red·orange·blue·yellow·green·sky·purple·기타 → 라이트
}
// 수집·랭킹·그래프가 공유하는 단일 기간 필터. buckets=그래프 X축 구간 수.
const DAY = 24*3600*1000;
const PERIODS = [
  { key:"week", label:"일주일", ms:7*DAY, buckets:7 },        // 하루 단위
  { key:"month", label:"1개월", ms:30*DAY, buckets:10 },      // 3일 단위
  { key:"halfyear", label:"6개월", ms:182*DAY, buckets:13 },  // 2주 단위
  { key:"year", label:"1년", ms:365*DAY, buckets:12 },        // 월 단위
];
// 구버전 저장값(day/month/all 등) → 유효 키로 보정.
function normalizePeriod(key) {
  if (PERIODS.some((p) => p.key === key)) return key;
  return ({ day:"week", all:"year" })[key] || "month";
}
const DEFAULT_TITLE = "내 계정 관심 프로필 순위";
const INSTANCE_ID = Math.random().toString(36).slice(2, 12);
const MAX_BANNER_TEXTS = 5;

// ============================================================
// 자동 수집 모드
// ============================================================
async function runAutoMode(mode) {
  try {
    console.log(`[X Ranker AUTO] 시작: mode=${mode}, path=${location.pathname}`);
    // 로그인 페이지로 리다이렉트됐는지 확인 (워커 탭이 비로그인 상태)
    if (/\/(login|i\/flow\/login|account\/access)/.test(location.pathname)) {
      console.warn("[X Ranker AUTO] 로그인 필요 - 워커 탭이 비로그인 상태");
      sendAutoResult(mode, [], "login_required");
      return;
    }
    // 콘텐츠 대기 (100ms 간격 폴링). 워커 창이 가려져 throttle되면 렌더가 늦으므로 넉넉히.
    //  답글은 "나 아닌 작성자"가 끝내 안 나타나는 페이지가 많아 12s를 통째로 버린다 → 6s로 단축.
    //  (타임아웃이어도 아래에서 수집을 시도하므로 손실 없음)
    const ready = await waitFor(() => hasContent(mode), mode === "replies" ? 6000 : 12000, 100);
    if (!ready) {
      // ⚠ 여기서 빈 배열로 포기하면 "수집 0명"이 조용히 나온다. 스크롤+MutationObserver가
      //   늦게 뜨는 목록을 잡을 수 있으므로 일단 수집을 시도한다.
      console.warn(`[X Ranker AUTO] 콘텐츠 대기 타임아웃 (path=${location.pathname}) → 그래도 수집 시도`);
    }
    // "안 그려짐"과 "그려졌는데 추출 실패"를 구분하기 위한 진단.
    //  ⚠ 워커 탭 콘솔은 수집이 끝나면 창과 함께 사라지므로, 아래에서 결과와 함께 background로 실어 보낸다.
    const diag = {
      ready,
      articles: findTweetArticles(getActiveDialog()).length,
      rows: findListRows(getActiveDialog()).length,
      path: location.pathname,
      // X가 세션을 스로틀하면 타임라인 쿼리가 실패해 오류/빈 목록으로 렌더된다 → 구분해서 보고
      errorText: X_ERROR_RE.test((getMainContainer().textContent || "").slice(0, 2000)),
      // 목록이 비었을 때 "무슨 화면인지"(빈 상태/스피너/찾을 수 없음/로그인)를 알아야 원인이 확정된다
      title: (document.title || "").slice(0, 80),
      text: (getMainContainer().textContent || "").replace(/\s+/g, " ").trim().slice(0, 200),
    };
    console.log(`[X Ranker AUTO] ${mode} 진단: article ${diag.articles}개, 행 ${diag.rows}개, ready=${ready}`);
    // 스크롤하며 누적 수집 (목록 전체를 빠짐없이 모음)
    let data = await autoScrollAndCollect(mode);
    // 0명이면 잠깐 더 기다렸다 재시도. 인용/답글 목록은 늦게 붙는 경우가 있어 더 오래 기다린다.
    //  단 답글에서 article이 이미 있는데 전부 원문 작성자면, 다시 긁어도 결과가 같다 → 재시도 생략(예산 절약).
    const ownerOnly = mode === "replies" && diag.articles > 0 && !ready;
    if (data.length === 0 && !ownerOnly) {
      console.log(`[X Ranker AUTO] 추출 0 - 재시도`);
      await sleep(mode === "quotes" || mode === "replies" ? 2500 : 800);
      data = await autoScrollAndCollect(mode);
    }
    const withImg = data.filter((u) => u.profile_image_url).length;
    console.log(`[X Ranker AUTO] 추출 완료: ${data.length}건, 인장보유 ${withImg}건`);
    // 인장이 하나도 없으면, 실제 DOM에 URL 문자열이 존재하는지 진단
    if (data.length > 0 && withImg === 0) {
      const dlg = getActiveDialog();
      const cell = (dlg || document).querySelector('[data-testid="UserCell"]');
      if (cell) {
        const hasProfileStr = /profile_images/.test(cell.innerHTML);
        const imgSrcs = Array.from(cell.querySelectorAll("img")).map((i) => i.getAttribute("src") || i.src || "(빈src)");
        console.log(`[X Ranker AUTO] 진단: 셀 innerHTML에 profile_images 문자열=${hasProfileStr}, img src들=`, imgSrcs);
      }
    }
    // 목록 모드(프로필 제외)는 완전 수집 여부(reachedEnd) + 진단을 함께 보고
    //  → 커버리지 저장 및 "미렌더 vs 추출 실패" 판별(서비스워커 콘솔/완료창에서 확인 가능)
    diag.articles = Math.max(diag.articles, findTweetArticles(getActiveDialog()).length); // 스크롤 후 최종치
    diag.rows = Math.max(diag.rows, findListRows(getActiveDialog()).length);
    diag.emptyState = diag.articles === 0 && diag.rows === 0;
    const mainText = (getMainContainer().textContent || "").slice(0, 2000);
    if (!diag.errorText) diag.errorText = X_ERROR_RE.test(mainText);
    // X가 직접 "인용 없음"이라 안내 → 목록이 진짜 비었음(반응자는 숨겨진 계정). 오류 화면이면 신뢰 안 함.
    diag.listEmptyConfirmed = !diag.errorText && X_EMPTY_RE.test(mainText);
    if (diag.emptyState) { // 최종 화면 상태를 다시 찍어 보고(스피너가 끝난 뒤일 수 있음)
      diag.title = (document.title || "").slice(0, 80);
      diag.text = (getMainContainer().textContent || "").replace(/\s+/g, " ").trim().slice(0, 200);
    }
    // 0명일 때는 '무엇이 있었는지'를 그대로 실어 보낸다(개수만으론 원인이 안 갈린다).
    //  - authors 전부 원문 작성자면 = 목록 미렌더, 남의 핸들이 있는데 0명이면 = 진짜 추출 버그
    //  - rows의 tomb/handle/text로 tombstone·"더 보기"·작성창을 구분
    if (data.length === 0) Object.assign(diag, collectPageEvidence());
    const extra = (mode !== "profile") ? { reachedEnd: autoListReachedEnd, diag } : { diag };
    sendAutoResult(mode, data, null, extra);
  } catch (e) {
    console.warn(`[X Ranker AUTO] 오류:`, e.message);
    sendAutoResult(mode, []);
  }
}

// ============================================================
// API 기반 수집 (워커 탭에서 X 내부 GraphQL을 fetch)
//  - 스크롤·렌더·포커스가 필요 없어 워커 창을 뒤/비활성에 둔 채 전원 수집 가능.
//  - 토큰/쿼리ID는 런타임 발견(하드코딩 취약점 완화), 실패 시 background가 DOM 폴백.
// ============================================================
const X_BEARER_FALLBACK = "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";
function xGetCookie(name) {
  const m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
  return m ? decodeURIComponent(m[1]) : "";
}
// 하드코딩 폴백 쿼리ID(발견 실패 대비). ⚠ X가 바꾸면 갱신 필요 — 완료 창의 "사유"로 감지.
// (신뢰 가능한 현재값이 없으면 비워둔다: 잘못된 값보다 빈 값이 안전 — 프로브가 잡아 폴백.)
const HARDCODED_QUERY_IDS = {};
// 전체 실행 예산·레이트리밋 카운터(멈춤/장시간 방지). runApiMode 시작 시 리셋.
const API_BUDGET_MS = 5 * 60 * 1000; // 5분 초과 시 부분 저장 종료
let apiRunStart = 0, apiRl429 = 0, apiMaxReactors = 0; // apiMaxReactors: 트윗당 최다 반응자 수집수(진단)
function apiOverBudget() { return apiRunStart > 0 && (Date.now() - apiRunStart) > API_BUDGET_MS; }
// 레이트리밋 상태(선제 페이싱용). xGraphQL이 응답마다 갱신.
let xRlRemaining = NaN, xRlReset = NaN;
// 엔드포인트별 레이트리밋 중단 표식(각 op는 별도 창 → 하나 막혀도 나머지 계속). runApiMode 시작 시 리셋.
let apiRlStop = {}, apiRlStopMins = 0;
// 엔드포인트별 HTTP/스키마 오류 표식(400/404 등, 레이트리밋 아님). 완료 노트로 구체 안내.
let apiOpError = {};
const RL_MIN_MS = 800;      // 최소 대기(너무 일찍 재시도해 즉시 429 재발 방지)
const RL_LONG_MS = 75000;   // 리셋이 이보다 멀면 churn/장기대기 대신 조기 종료(부분)
const RL_STREAK_ABORT = 8;  // 헤더 없는 429가 이만큼 연속이면 조기 종료
// 429 처리 결정: 리셋 헤더 기준. 짧으면 "그만큼 한 번 대기", 멀면 "조기 종료".
function rlDecide(e) {
  const reset = e && e.reset ? parseInt(e.reset, 10) : 0;
  const ms = reset ? (reset * 1000 - Date.now()) : 0;
  if (reset && ms > RL_LONG_MS) return { mode: "stop", mins: Math.max(1, Math.ceil(ms / 60000)) };
  return { mode: "wait", ms: reset ? Math.max(RL_MIN_MS, ms) : RL_MIN_MS };
}
// 리셋까지 "한 번만" 대기(분:초 카운트다운). 반복(churn) 없음.
async function rlWaitCountdown(waitMs, label) {
  let remain = Math.max(RL_MIN_MS, waitMs || 0);
  while (remain > 0) {
    if (window.__xrCancelled || apiOverBudget()) break;
    const m = Math.floor(remain / 60000), s = Math.ceil((remain % 60000) / 1000);
    apiProgress(`${label} · 레이트리밋 ${m > 0 ? m + "분 " : ""}${s}초 후 재개…`);
    const chunk = Math.min(1000, remain);
    await sleep(chunk); remain -= chunk;
  }
}
// 선제 페이싱: 남은 요청 수가 적으면 미리 잠깐 감속 → 429 자체를 줄임(짧은 지연만).
async function rlPace() {
  if (!isNaN(xRlRemaining)) {
    if (xRlRemaining <= 1) await sleep(1500);
    else if (xRlRemaining <= 5) await sleep(700);
  }
}
let _xApiCtx = null;
async function getApiContext() {
  if (_xApiCtx) return _xApiCtx;
  const csrf = xGetCookie("ct0");
  let bearer = X_BEARER_FALLBACK;
  const queryIds = { ...HARDCODED_QUERY_IDS };
  // 번들 fetch는 content(격리 월드)에서 CORS로 막히므로, host 권한이 있는 background에
  // 스크립트 URL을 넘겨 대신 받아 파싱하게 한다(CORS 우회).
  try {
    const srcs = Array.from(document.querySelectorAll('script[src]')).map((s) => s.src);
    const res = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ action: "discoverApiCtx", scripts: srcs }, (r) => { void chrome.runtime.lastError; resolve(r || {}); });
    });
    if (res && res.bearer) bearer = res.bearer;
    if (res && res.queryIds) for (const k in res.queryIds) if (res.queryIds[k]) queryIds[k] = res.queryIds[k];
  } catch (e) { console.warn("[X Ranker API] 배경 쿼리ID 발견 실패", e.message); }
  _xApiCtx = { csrf, bearer, queryIds, ok: !!csrf };
  console.log("[X Ranker API] ctx: csrf=" + (!!csrf) + " queryIds=", queryIds);
  return _xApiCtx;
}
function xApiHeaders(ctx) {
  return {
    "authorization": "Bearer " + ctx.bearer,
    "x-csrf-token": ctx.csrf,
    "x-twitter-active-user": "yes",
    "x-twitter-auth-type": "OAuth2Session",
    "x-twitter-client-language": "ko",
    "content-type": "application/json",
  };
}
// 400 응답 본문에서 "features cannot be null: a, b, c"의 누락 플래그 이름만 뽑아냄(자가치유용).
function xParseMissingFeatures(body) {
  const out = [];
  try {
    const m = /features cannot be null:?\s*([A-Za-z0-9_,\s]+)/i.exec(body || "");
    if (m && m[1]) for (const raw of m[1].split(",")) {
      const k = raw.trim().replace(/[^A-Za-z0-9_]/g, "");
      if (k) out.push(k);
    }
  } catch {}
  return out;
}
function xPersistFeatures(op, obj) {
  try {
    chrome.storage.local.get("apiCapturedFeatures", (res) => {
      if (chrome.runtime.lastError) return;
      const cur = res.apiCapturedFeatures || {};
      cur[op] = JSON.stringify(obj);
      chrome.storage.local.set({ apiCapturedFeatures: cur });
    });
  } catch {}
}
// 공통 GraphQL GET 호출. queryId 없으면 null 반환(→ 폴백 신호).
//  features는 op별로 결정: 훅이 캡처한 실제 값 > op별 정적 확장 > 전달된 공통 X_FEATURES.
//  400("features cannot be null")이면 누락 플래그를 채워 1회 자가치유 재시도(X 사양 변경에 강함).
async function xGraphQL(ctx, op, variables, features) {
  const qid = ctx.queryIds[op];
  if (!qid) return null;
  let feat = _xrCapturedFeatures[op]
    || (FEATURES_BY_OP[op] ? { ...(features || {}), ...FEATURES_BY_OP[op] } : features);
  for (let attempt = 0; attempt < 2; attempt++) {
    const url = `https://x.com/i/api/graphql/${qid}/${op}?variables=${encodeURIComponent(JSON.stringify(variables))}`
              + (feat ? `&features=${encodeURIComponent(JSON.stringify(feat))}` : "");
    // AbortController 15s 타임아웃: 네트워크 스톨 시 무한 대기(멈춤) 방지 → 에러로 던져 재시도/backoff.
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 15000);
    let res;
    try { res = await fetch(url, { method: "GET", headers: xApiHeaders(ctx), credentials: "include", signal: ctrl.signal }); }
    catch (e) { throw new Error(ctrl.signal.aborted ? "timeout" : ("net_" + (e && e.message))); }
    finally { clearTimeout(to); }
    // 성공/실패 공통으로 레이트리밋 헤더를 모듈 상태에 기록(선제 페이싱용).
    xRlRemaining = parseInt(res.headers.get("x-rate-limit-remaining"), 10);
    xRlReset = parseInt(res.headers.get("x-rate-limit-reset"), 10);
    if (res.status === 429) {
      // X가 주는 정확한 리셋 시각을 에러에 실어 호출부가 그만큼 대기하거나 조기 종료하게 함
      const e = new Error("rate_limited");
      e.reset = res.headers.get("x-rate-limit-reset");       // epoch seconds
      e.remaining = res.headers.get("x-rate-limit-remaining");
      throw e;
    }
    if (!res.ok) {
      let body = ""; try { body = await res.text(); } catch {}
      // 400 features 누락 → 채워서 1회 재시도 + 다음 호출을 위해 캐시(자가치유)
      if (res.status === 400 && attempt === 0) {
        const miss = xParseMissingFeatures(body);
        if (miss.length) {
          feat = { ...(feat || {}) };
          for (const k of miss) feat[k] = true;
          _xrCapturedFeatures[op] = feat;
          xPersistFeatures(op, feat);
          console.log(`[X Ranker API] ${op} 400 자가치유: features 보강 [${miss.join(", ")}] → 재시도`);
          continue;
        }
      }
      // 403/404(삭제·보호·이용불가 트윗/목록)는 무해 → debug(오류 추적 미노출), 그 외만 경고
      const benign = res.status === 403 || res.status === 404;
      (benign ? console.debug : console.warn)(`[X Ranker API] ${op} HTTP ${res.status}: ${body.slice(0, 200)}`);
      throw new Error("http_" + res.status);
    }
    const json = await res.json();
    // GraphQL은 200이어도 errors를 담을 수 있음. 대부분 보호/삭제/권한 등 개별 항목의 무해한 사유라
    //  조용히(debug) 넘기고, 피처플래그/인증 같은 '실제 문제'만 경고로 노출(오류 추적 노이즈 제거).
    if (json && json.errors && json.errors.length) xClassifyGqlErrors(op, json.errors);
    return json;
  }
}
// GraphQL 200-errors 분류: 무해하면 console.debug(추적 미노출), 실제 문제면 console.warn(문자열만) + 표식.
const GQL_BENIGN = /authorization|not authorized|protected|unavailable|suspended|not found|no status found|nsfwloggedout|bounce|deleted|blocked|does not exist|hidden/i;
function xClassifyGqlErrors(op, errors) {
  const msgs = errors.map((e) => (e && e.message) || "").filter(Boolean);
  if (!msgs.length) return;
  const actionable = msgs.filter((m) => !GQL_BENIGN.test(m));
  if (actionable.length) {
    console.warn(`[X Ranker API] ${op} GraphQL 오류(실제): ${actionable.join(" | ").slice(0, 300)}`);
  } else {
    console.debug(`[X Ranker API] ${op} GraphQL 무해 사유 ${msgs.length}건(보호/삭제/권한 등)`);
  }
}
// 기본 features 세트(부족한 키가 있어도 X가 대개 허용). 필요한 최소만.
const X_FEATURES = {
  responsive_web_graphql_timeline_navigation_enabled: true,
  creator_subscriptions_tweet_preview_api_enabled: true,
  responsive_web_graphql_exclude_directive_enabled: true,
  verified_phone_label_enabled: false,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  tweetypie_unmention_optimization_enabled: true,
  longform_notetweets_consumption_enabled: true,
  longform_notetweets_inline_media_enabled: true,
  longform_notetweets_rich_text_read_enabled: true,
  tweet_awards_web_tipping_enabled: false,
  freedom_of_speech_not_reach_fetch_enabled: true,
  standardized_nudges_misinfo: true,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
  rweb_lists_timeline_redesign_enabled: true,
  responsive_web_media_download_video_enabled: false,
  responsive_web_enhance_cards_enabled: false,
  view_counts_everywhere_api_enabled: true,
  hidden_profile_likes_enabled: true,
  hidden_profile_subscriptions_enabled: true,
  subscriptions_verification_info_is_identity_verified_enabled: true,
  subscriptions_verification_info_verified_since_enabled: true,
  highlights_tweets_tab_ui_enabled: true,
  responsive_web_twitter_article_notes_tab_enabled: false,
  c9s_tweet_anatomy_moderator_badge_enabled: true,
  rweb_tipjar_consumption_enabled: true,
  responsive_web_home_pinned_timelines_enabled: true,
};
// 최근 X가 타임라인/검색 op에 추가로 요구하는 플래그(정적 1차 폴백). 훅 캡처가 있으면 그게 우선,
// 여기서도 빠진 게 있으면 400 자가치유(xParseMissingFeatures)가 런타임에 마저 채운다.
const X_FEATURES_EXTRA = {
  articles_preview_enabled: true,
  rweb_video_timestamps_enabled: true,
  creator_subscriptions_quote_tweet_preview_enabled: false,
  communities_web_enable_tweet_community_results_fetch: true,
  responsive_web_edit_tweet_api_enabled: true,
  graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
  profile_label_improvements_pcf_label_in_post_enabled: true,
  premium_content_api_read_enabled: false,
  responsive_web_grok_analysis_button_from_backend: false,
  responsive_web_grok_share_attachment_enabled: false,
  responsive_web_grok_image_annotation_enabled: false,
  responsive_web_grok_analyze_button_fetch_trends_enabled: false,
  responsive_web_grok_analyze_post_followups_enabled: false,
  responsive_web_jetfuel_frame: false,
  responsive_web_grok_show_grok_translated_post: false,
  graphql_timeline_v2_bookmark_timeline: true,
};
// op별 정적 features(전달된 공통 X_FEATURES 위에 머지). 특히 검색/반응자/타임라인은 EXTRA가 필요.
const FEATURES_BY_OP = {
  Favoriters: X_FEATURES_EXTRA,
  Retweeters: X_FEATURES_EXTRA,
  SearchTimeline: X_FEATURES_EXTRA,
  UserTweets: X_FEATURES_EXTRA,
};
// User result 노드 하나에서 {id, username, name, profile_image_url} 추출.
// ⚠ X가 User 스키마를 바꿔 screen_name/name이 legacy→core로 이동, 인장은 avatar.image_url로 이동.
function userFromResult(result) {
  if (!result || typeof result !== "object") return null;
  const legacy = result.legacy || {};
  const core = result.core || {};
  const sn = core.screen_name || legacy.screen_name;
  if (!sn) {
    // 스크린네임 없음(보호/제한/이용불가 계정) → 드롭하지 않고 '비계'로 하나에 누적 합산.
    //  sourceId(rest_id 우선)로 서로 다른 비계를 구분해 중복 이중계상은 막되 각각은 합산.
    const rid = result.rest_id;
    return { id: "__protected__", username: "비계", name: "비계", profile_image_url: "",
             protected: true, sourceId: rid ? String(rid) : ("x" + Math.random().toString(36).slice(2, 9)) };
  }
  const nm = core.name || legacy.name || sn;
  const img = (result.avatar && result.avatar.image_url) || legacy.profile_image_url_https || "";
  return { id: String(sn).toLowerCase(), username: sn, name: nm, profile_image_url: String(img).replace("_normal", "_x96") };
}
// 중복 제거 키: 비계(보호계정)는 모두 id="__protected__"라 서로 다른 sourceId로 구분해야
//  전원이 살아남는다(안 그러면 한 명으로 붕괴 → 대량 누락).
function xDedupKey(u) { return u.protected ? "p:" + (u.sourceId || Math.random()) : u.id; }
// 반응자 응답(Favoriters/Retweeters): 응답 내 모든 user_results 유저를 뽑음(반응자만 담겨 안전).
function xUsersFromTimeline(json) {
  const out = [];
  const takeUser = (result) => { const u = userFromResult(result); if (u) out.push(u); };
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    const result = node.itemContent?.user_results?.result
                || node.user_results?.result
                || (node.__typename === "User" ? node : null);
    if (result) takeUser(result);
    for (const k in node) { const v = node[k]; if (v && typeof v === "object") walk(v); }
  };
  try { walk(json); } catch {}
  // 중복 제거(비계는 sourceId로 구분)
  const seen = new Set(); const uniq = [];
  for (const u of out) { const k = xDedupKey(u); if (!seen.has(k)) { seen.add(k); uniq.push(u); } }
  return uniq;
}
// 검색 응답(SearchTimeline): 각 결과 트윗의 "최상위 작성자"만 뽑음.
//  (xUsersFromTimeline을 쓰면 인용된 원본 작성자·멘션된 사용자까지 섞여 과다 수집됨.)
function xAuthorsFromSearch(json) {
  const out = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    const tr = node.tweet_results && node.tweet_results.result;
    if (tr) {
      // 리트윗이면 원 트윗의 작성자, 아니면 자기 작성자
      const t = tr.legacy?.retweeted_status_result?.result || tr;
      const author = t.core?.user_results?.result;
      const u = userFromResult(author);
      if (u) out.push(u);
      // tweet_results 하위는 더 파고들지 않음(인용/멘션 사용자 제외)
    }
    for (const k in node) {
      if (k === "tweet_results") continue;
      const v = node[k]; if (v && typeof v === "object") walk(v);
    }
  };
  try { walk(json); } catch {}
  const seen = new Set(); const uniq = [];
  for (const u of out) { const k = xDedupKey(u); if (!seen.has(k)) { seen.add(k); uniq.push(u); } }
  return uniq;
}
function xBottomCursor(json) {
  // 트리 전체를 훑어(짧게 끊지 않음) 후보를 모으고, 커서 엔트리(entryId cursor-bottom)를 우선.
  //  ⚠ 이전엔 첫 매치에서 멈춰(!cursor) 놓치면 1페이지에서 페이징이 끊겼다 → 전원 수집 실패.
  let byEntry = null, byType = null;
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (typeof node.entryId === "string" && /cursor-bottom/i.test(node.entryId)) {
      const v = node?.content?.value || node?.content?.itemContent?.value || node?.value;
      if (v) byEntry = v;
    }
    if (node.cursorType === "Bottom" && node.value) byType = node.value;
    for (const k in node) { const v = node[k]; if (v && typeof v === "object") walk(v); }
  };
  try { walk(json); } catch {}
  return byEntry || byType || null;
}
// 좋아요/리트윗 반응자 전원 수집. 적응형 backoff + 커서 관용 + 페이지 진행 표시 + 시간 예산.
async function apiCollectReactors(ctx, tweetId, op, label) {
  const all = new Map();
  let cursor = null, pages = 0, stale = 0, rl429streak = 0;
  const cap = 50; // per-tweet 페이지 상한(=최대 5000명, 사실상 무제한): 실질 상한은 시간예산·레이트리밋
  while (pages < cap) {
    if (window.__xrCancelled || apiOverBudget() || apiRlStop[op]) break;
    await rlPace(); // 선제 감속(429 예방)
    const vars = { tweetId, count: 100, includePromotedContent: true };
    if (cursor) vars.cursor = cursor;
    let json;
    try { json = await xGraphQL(ctx, op, vars, X_FEATURES); }
    catch (e) {
      if (e.message === "rate_limited") {
        apiRl429++; rl429streak++;
        const d = rlDecide(e);
        if (d.mode === "stop" || rl429streak >= RL_STREAK_ABORT) {  // 먼 리셋/연속429 → 이 op만 조기 종료(다른 op는 별도 창이라 계속)
          apiRlStop[op] = true; apiRlStopMins = Math.max(apiRlStopMins, d.mins || 2);
          console.warn(`[X Ranker API] ${op} #${tweetId} 레이트리밋(리셋 ~${d.mins || "?"}분) → ${op}만 조기 종료(부분)`);
          break;
        }
        await rlWaitCountdown(d.ms, label || op); // 짧은 리셋만 "한 번" 대기
        continue;
      }
      (/^http_(403|404)$/.test(e.message) ? console.debug : console.warn)(`[X Ranker API] ${op} #${tweetId} 요청 실패: ${e.message}`);
      await sleep(1000);
      throw e;
    }
    rl429streak = 0; // 성공 시 리셋
    if (json === null) return null; // queryId 없음 → 폴백
    const users = xUsersFromTimeline(json);
    const before = all.size;
    for (const u of users) { const k = xDedupKey(u); if (!all.has(k)) all.set(k, u); }
    const next = xBottomCursor(json);
    pages++;
    apiProgress(`${label || op} · ${all.size}명 (p${pages})`); // 페이지·인원 단위 진행(멈춤 오인 방지)
    if (all.size === before) stale++; else stale = 0;
    if (!next || next === cursor) break;   // 커서 소진 → 끝
    if (stale >= 5) break;                 // 새 유저 5회 연속 없음(빈 페이지 관용↑) → 끝
    cursor = next;
    await sleep(400);
  }
  console.log(`[X Ranker API] ${op} #${tweetId}: 총 ${all.size}명 (페이지 ${pages})`);
  apiMaxReactors = Math.max(apiMaxReactors, all.size); // 진단: 트윗당 최다 수집수
  return Array.from(all.values());
}
async function apiGetUserId(ctx, username) {
  const json = await xGraphQL(ctx, "UserByScreenName", { screen_name: username, withSafetyModeUserFields: true }, X_FEATURES);
  if (json === null) return null;
  const walkId = (node) => {
    if (!node || typeof node !== "object") return null;
    if (node.__typename === "User" && node.rest_id) return node.rest_id;
    for (const k in node) { const r = walkId(node[k]); if (r) return r; }
    return null;
  };
  return walkId(json);
}
// 본인 계정 잠금(보호) 여부. 잠금이면 X 특성상 인용 불가·리트윗 제한 → 알티·인용 수집 스킵용.
async function apiIsProtected(ctx, username) {
  try {
    const json = await xGraphQL(ctx, "UserByScreenName", { screen_name: username, withSafetyModeUserFields: true }, X_FEATURES);
    if (!json) return false;
    let found = false;
    const walk = (node) => {
      if (found || !node || typeof node !== "object") return;
      if (node.__typename === "User" || node.rest_id) {
        const p = (node.legacy && node.legacy.protected) || (node.privacy && node.privacy.protected) || node.protected;
        if (p === true) { found = true; return; }
      }
      for (const k in node) { const v = node[k]; if (v && typeof v === "object") walk(v); }
    };
    walk(json);
    return found;
  } catch { return false; }
}
// cutoffMs(선택): 이 시각 이전(오래된) 트윗은 수집하지 않고, 페이지 전체가 창 밖이면 페이징 종료(기간 수집).
// limit은 안전 상한(폭주 방지). cutoffMs 없으면 기존 "최근 limit개" 동작.
async function apiGetOwnTweetIds(ctx, userId, limit, cutoffMs) {
  const ids = []; let cursor = null, pages = 0;
  const maxPages = cutoffMs ? 30 : 20; // 기간 수집이면 좀 더 깊게(안전 상한 내)
  while (ids.length < limit && pages < maxPages) {
    const vars = { userId, count: 40, includePromotedContent: false, withQuickPromoteEligibilityTweetFields: false, withVoice: true, withV2Timeline: true };
    if (cursor) vars.cursor = cursor;
    // 첫 페이지 오류는 삼키지 말고 던져서 원인(http_404 등)을 완료창에 노출. 이후 페이지 오류만 중단.
    let json;
    try { json = await xGraphQL(ctx, "UserTweets", vars, X_FEATURES); }
    catch (e) { if (pages === 0) throw e; break; }
    if (json === null) return null;
    // 본인 작성 트윗 rest_id 추출(리트윗 제외: legacy.retweeted_status_result 없는 것)
    const found = [];
    let sawInWindow = false, sawOlder = false; // 이 페이지의 '내 트윗'이 기간 안/밖에 있었는지
    const walk = (node) => {
      if (!node || typeof node !== "object") return;
      const res = node?.tweet_results?.result || node?.result;
      const lg = res?.legacy;
      // 작성자 판별: 스키마 변형 내성(구 user_id_str / 신 core.user_results / author 경로)
      const authorId = lg?.user_id_str
        || res?.core?.user_results?.result?.rest_id
        || res?.author?.rest_id
        || res?.author_id_str;
      if (lg && res?.rest_id && !lg.retweeted_status_result && String(authorId) === String(userId)) {
        const ts = lg.created_at ? Date.parse(lg.created_at) : NaN;
        if (cutoffMs && !isNaN(ts) && ts < cutoffMs) {
          sawOlder = true;                 // 기간 밖(오래됨) → 수집 제외
        } else {
          found.push({ id: res.rest_id, preview: (lg.full_text || "").slice(0, 80), ts: isNaN(ts) ? 0 : ts,
            quote_count: +lg.quote_count || 0, reply_count: +lg.reply_count || 0,
            favorite_count: +lg.favorite_count || 0, retweet_count: +lg.retweet_count || 0 });
          sawInWindow = true;
        }
      }
      for (const k in node) { const v = node[k]; if (v && typeof v === "object") walk(v); }
    };
    walk(json);
    for (const f of found) if (!ids.find((x) => x.id === f.id)) ids.push(f);
    const next = xBottomCursor(json);
    pages++;
    // 기간 수집 정지: 이 페이지에서 본 '내 트윗'이 전부 기간 밖이면(더 내려가도 더 오래됨) 종료.
    //  (내 트윗이 하나도 없던 페이지=전부 리트윗이면 계속 내려감)
    if (cutoffMs && sawOlder && !sawInWindow) break;
    if (!next || next === cursor) break;
    cursor = next; await sleep(300);
  }
  return ids.slice(0, limit);
}
async function apiSearchAuthors(ctx, query, label, maxPages) {
  const all = new Map(); let cursor = null, pages = 0, stale = 0, rl429streak = 0;
  const cap = maxPages || 3; // 인용은 1페이지로 호출해 SearchTimeline 한도 소진 방지
  while (pages < cap) { // 검색 페이지 상한(요청량↓): 레이트리밋 회피
    if (window.__xrCancelled || apiOverBudget() || apiRlStop.SearchTimeline) break;
    await rlPace();
    const vars = { rawQuery: query, count: 40, querySource: "typed_query", product: "Latest" };
    if (cursor) vars.cursor = cursor;
    let json;
    try { json = await xGraphQL(ctx, "SearchTimeline", vars, X_FEATURES); }
    catch (e) {
      if (e.message === "rate_limited") {
        apiRl429++; rl429streak++;
        const d = rlDecide(e);
        if (d.mode === "stop" || rl429streak >= RL_STREAK_ABORT) { apiRlStop.SearchTimeline = true; apiRlStopMins = Math.max(apiRlStopMins, d.mins || 2); break; }
        await rlWaitCountdown(d.ms, label || "검색");
        continue;
      }
      break;
    }
    rl429streak = 0;
    if (json === null) return null;
    const users = xAuthorsFromSearch(json);   // 결과 트윗의 "작성자만"(인용된/멘션된 사용자 제외)
    const before = all.size;
    for (const u of users) { const k = xDedupKey(u); if (!all.has(k)) all.set(k, u); }
    const next = xBottomCursor(json);
    pages++;
    apiProgress(`${label || "검색"} · ${all.size}명 (p${pages})`);
    if (all.size === before) stale++; else stale = 0;
    if (!next || next === cursor) break;
    if (stale >= 3) break;
    cursor = next; await sleep(400);
  }
  return Array.from(all.values());
}
// 멘션 수집: 알림(notifications) 멘션 REST 우선 → 나를 멘션한 트윗의 작성자 추출.
//  검색(SearchTimeline)은 팔로우 안 한 보호(비밀)계정을 제외하므로, 알림 기반이 보호계정 멘션까지 포착.
//  ⚠ 알림 엔드포인트가 막히거나 스키마가 바뀌면 검색 폴백(그 경우 보호계정 일부 누락 가능).
async function apiCollectMentions(ctx, username, myTweetIds) {
  const own = (username || "").toLowerCase();
  const urls = [
    "https://x.com/i/api/2/notifications/mentions.json?count=100&tweet_mode=extended&include_entities=true&include_user_entities=true&skip_status=1",
    "https://api.x.com/2/notifications/mentions.json?count=100&tweet_mode=extended",
  ];
  for (const url of urls) {
    if (window.__xrCancelled) break;
    try {
      const ctrl = new AbortController(); const to = setTimeout(() => ctrl.abort(), 15000);
      let res;
      try { res = await fetch(url, { method: "GET", headers: xApiHeaders(ctx), credentials: "include", signal: ctrl.signal }); }
      finally { clearTimeout(to); }
      if (!res.ok) { console.debug(`[X Ranker API] 멘션(알림) HTTP ${res.status}(무해, 검색/DOM 폴백)`); continue; }
      const json = await res.json();
      const go = json && json.globalObjects;
      if (!go || !go.tweets || !go.users) continue;
      const out = new Map();
      for (const tid in go.tweets) {
        const tw = go.tweets[tid];
        const uid = tw && (tw.user_id_str || tw.user_id);
        if (!uid) continue;
        const u = go.users[uid];
        if (!u) continue;
        // 멘션은 '멘션한 트윗'의 id로 귀속한다(DOM 알림 경로와 동일 키) → 두 소스가 이중 카운트되지 않음.
        const ctxTid = String(tid);
        if (!u.screen_name) {
          // 보호/이용불가 멘션 작성자 → 비계로 누적(uid로 구분)
          const key = "p:" + uid;
          if (!out.has(key)) out.set(key, { id: "__protected__", username: "비계", name: "비계", profile_image_url: "", protected: true, sourceId: String(uid), context_tweet_id: ctxTid });
          continue;
        }
        if (u.screen_name.toLowerCase() === own) continue; // 내가 쓴 것 제외
        const key = String(uid);
        if (!out.has(key)) out.set(key, {
          id: key, username: u.screen_name, name: u.name || "",
          profile_image_url: u.profile_image_url_https || u.profile_image_url || "",
          context_tweet_id: ctxTid,
        });
      }
      if (out.size) { console.log(`[X Ranker API] 멘션(알림) ${out.size}명`); return Array.from(out.values()); }
    } catch (e) { /* 다음 URL 시도 */ }
  }
  // 폴백: 검색 기반(보호계정 일부 누락 가능)
  console.log("[X Ranker API] 멘션 알림 미가용 → 검색 폴백");
  return await apiSearchAuthors(ctx, `(@${username}) -from:${username}`, "멘션");
}
function apiReport(type, tweetId, users) {
  try {
    chrome.runtime.sendMessage({ action: "apiUsers", type, tweetId, users: users || [],
      reqId: currentAutoReqId }, () => { void chrome.runtime.lastError; });
  } catch {}
}
function apiProgress(message) {
  try { chrome.runtime.sendMessage({ action: "apiProgress", message }, () => { void chrome.runtime.lastError; }); } catch {}
}
// op 오류 기록: 403/404(삭제·보호·이용불가)는 무해 → debug·표식 없음, 그 외 http_는 경고+표식(완료창 안내).
function xNoteOpError(opKey, e, tid) {
  const m = (e && e.message) || "";
  if (/^http_(403|404)$/.test(m)) { console.debug(`[X Ranker API] ${opKey} ${tid || ""} ${m}(무해)`); return; }
  if (/^http_/.test(m)) apiOpError[opKey] = m;
  console.warn(`[X Ranker API] ${opKey}`, tid || "", m);
}
async function runApiMode(username, tweetLimit, injected) {
  window.__xrCancelled = false;
  apiRunStart = Date.now(); apiRl429 = 0; apiRlStop = {}; apiRlStopMins = 0; apiOpError = {}; apiMaxReactors = 0; // 예산·레이트리밋·오류·진단 리셋
  try {
    console.log(`[X Ranker API] 시작: @${username}, tweetLimit=${tweetLimit}, 주입=${!!injected}`);
    if (/\/(login|i\/flow\/login|account\/access)/.test(location.pathname)) {
      sendAutoResult("api", [], "login_required"); return;
    }
    // background 워밍업으로 쿼리ID/트윗ID를 주입받으면 self-discovery/재조회 생략
    let ctx;
    if (injected && injected.queryIds) {
      ctx = { csrf: xGetCookie("ct0"), bearer: injected.bearer || X_BEARER_FALLBACK, queryIds: injected.queryIds };
    } else {
      ctx = await getApiContext();
    }
    if (!ctx.csrf) { sendAutoResult("api", [], "api_unavailable", { reason: "csrf(ct0) 없음 - 로그인 확인" }); return; }
    if (!ctx.queryIds.Favoriters || !ctx.queryIds.UserTweets || !ctx.queryIds.UserByScreenName) {
      const miss = ["Favoriters","UserTweets","UserByScreenName"].filter((o) => !ctx.queryIds[o]).join(",");
      console.warn("[X Ranker API] 쿼리ID 미발견:", miss);
      sendAutoResult("api", [], "api_unavailable", { reason: "쿼리ID 미발견(" + miss + ")" }); return;
    }
    // 잠금(보호) 계정은 인용 제한·알티 일부 제한이 있을 수 있으나, 있으면 수집해야 하므로 스킵하지 않음.
    //  잠금 여부는 정보 안내용으로만 사용(수집을 막지 않음).
    const ownLocked = await apiIsProtected(ctx, username);
    // 알티 queryID 미확보만 '미확보'로 표기(완료창 안내 + DOM 보완). 인용은 항상 DOM이라 SearchTimeline 미표기.
    if (!ctx.queryIds.Retweeters) apiOpError.Retweeters = "no_qid";
    apiProgress("프로필 분석(API)...");
    let tweets;
    if (injected && Array.isArray(injected.tweetIds) && injected.tweetIds.length) {
      tweets = injected.tweetIds;
    } else {
      const userId = await apiGetUserId(ctx, username);
      if (!userId) { sendAutoResult("api", [], "api_unavailable", { reason: "UserByScreenName 실패" }); return; }
      const cutoff = injected && injected.cutoffMs;
      tweets = await apiGetOwnTweetIds(ctx, userId, cutoff ? 800 : tweetLimit, cutoff || 0);
      if (tweets === null) { sendAutoResult("api", [], "api_unavailable", { reason: "UserTweets 쿼리ID 없음" }); return; }
      if (!tweets.length && cutoff) { tweets = await apiGetOwnTweetIds(ctx, userId, 60, 0); } // 기간 내 0 → 최근 폴백
    }
    if (!tweets.length) { sendAutoResult("api", [], null, { note: "트윗 0개" }); return; }
    // 프로브: 첫 트윗 좋아요 1페이지를 실제 호출해 API가 동작하는지 확인.
    //   쿼리ID 불일치(404)·CORS·스키마 문제면 여기서 잡아 DOM 폴백으로 전환(껍데기 성공 방지).
    try {
      const probe = await xGraphQL(ctx, "Favoriters", { tweetId: tweets[0].id, count: 20, includePromotedContent: true }, X_FEATURES);
      if (probe === null) { sendAutoResult("api", [], "api_unavailable", { reason: "Favoriters 쿼리ID 없음" }); return; }
    } catch (e) {
      console.warn("[X Ranker API] 프로브 실패 → DOM 폴백:", e.message);
      sendAutoResult("api", [], "api_unavailable", { reason: "프로브 실패: " + e.message }); return;
    }
    // 미리보기 저장용으로 트윗 목록 보고
    apiReport("preview", null, tweets.map((t) => ({ tweetId: t.id, preview: t.preview, created_at: t.ts || 0 })));

    let i = 0, partial = false;
    const apiTotals = { like: 0, retweet: 0, quote: 0, mention: 0 }; // op별 수집 인원 요약(재점검용)
    for (const t of tweets) {
      if (window.__xrCancelled) break;
      // 좋아요·리트윗·인용 3개 엔드포인트가 모두 레이트리밋으로 멈췄으면 남은 트윗 스킵(더 할 게 없음)
      if (apiRlStop.Favoriters && apiRlStop.Retweeters && apiRlStop.SearchTimeline) break;
      if (apiOverBudget()) { partial = true; break; } // 전체 시간 예산 초과 → 부분 저장 종료
      i++;
      const base = `${i}/${tweets.length}`;
      if (!apiRlStop.Favoriters) {                    // 좋아요 창이 막혔으면 이 op만 스킵(나머지는 계속)
        try {
          const likers = await apiCollectReactors(ctx, t.id, "Favoriters", `${base} 좋아요`);
          if (likers === null) { sendAutoResult("api", [], "api_unavailable", { reason: "Favoriters 쿼리ID 없음" }); return; }
          apiReport("like", t.id, likers); apiTotals.like += likers.length;
        } catch (e) { xNoteOpError("Favoriters", e, t.id); }
      }
      if (ctx.queryIds.Retweeters && !apiRlStop.Retweeters && !apiOverBudget()) {
        try { const rt = await apiCollectReactors(ctx, t.id, "Retweeters", `${base} 리트윗`); if (rt) { apiReport("retweet", t.id, rt); apiTotals.retweet += rt.length; } }
        catch (e) { xNoteOpError("Retweeters", e, t.id); }
      }
      // 인용: URL 검색(SearchTimeline)은 인용 트윗을 잘 못 찾음 → API로 안 하고 DOM /quotes 페이지로 수집(아래 needDom).
    }
    // 멘션: 알림(notifications) API 우선(보호계정 멘션도 포착), 실패 시 검색 폴백
    if (!window.__xrCancelled && !apiOverBudget()) {
      apiProgress("멘션(API)...");
      try {
        const myTweetIds = new Set(tweets.map((t) => String(t.id)));
        const mt = await apiCollectMentions(ctx, username, myTweetIds);
        if (mt && mt.length) {
          // 답글 대상 트윗별로 그룹핑해 보고(트윗별 멘션수 저장) + 나머지는 총계(null)
          const byTweet = new Map();
          for (const u of mt) { const k = u.context_tweet_id || "__none__"; (byTweet.get(k) || byTweet.set(k, []).get(k)).push(u); }
          for (const [k, arr] of byTweet) apiReport("mention", k === "__none__" ? null : k, arr);
          apiTotals.mention += mt.length;
        }
      }
      catch (e) { xNoteOpError("Mentions", e, null); }
    }
    let note = null;
    const stopped = Object.keys(apiRlStop).filter((o) => apiRlStop[o]);
    const errored = Object.keys(apiOpError);
    const kor = { Favoriters: "좋아요", Retweeters: "리트윗", SearchTimeline: "인용", Mentions: "멘션" };
    if (stopped.length) {
      const smap = { Favoriters: "좋아요", Retweeters: "리트윗", SearchTimeline: "인용/멘션" };
      const names = stopped.map((o) => smap[o] || o).join("·");
      note = `${names} 항목만 레이트리밋 · 약 ${apiRlStopMins}분 후 다시 [시작]하면 이어서 수집`;
    }
    else if (errored.length) {
      const parts = errored.map((o) => `${kor[o] || o}${apiOpError[o] === "no_qid" ? "(쿼리ID 미확보)" : "(수집실패)"}`);
      note = `${parts.join("·")} · X에서 해당 목록을 1회 열거나 콘솔 [X Ranker API] 로그 확인`;
    }
    else if (partial) note = "시간 예산 초과로 일부만";
    else if (ownLocked && apiTotals.retweet === 0 && apiTotals.quote === 0) note = "🔒 잠금 계정은 인용/알티가 제한될 수 있습니다";
    else if (apiRl429 > 0) note = `완료(레이트리밋 대기 ${apiRl429}회)`;
    // background가 DOM으로 보완할 op: API가 아예 못 한 것만(queryID 미확보 또는 오류). 0건만으론 보완 안 함.
    const needDom = [];
    if (!ctx.queryIds.Retweeters || apiOpError.Retweeters) needDom.push("retweets");
    needDom.push("quotes"); // 인용은 신뢰성 위해 항상 DOM /quotes로 수집(URL 검색은 인용을 잘 못 찾음)
    // 진단: op별 queryID 확보 여부(완료창에서 "훨씬 적음" 원인이 미확보→DOM인지 판별)
    const qids = { Favoriters: !!ctx.queryIds.Favoriters, Retweeters: !!ctx.queryIds.Retweeters, SearchTimeline: !!ctx.queryIds.SearchTimeline };
    // 수집이 '제대로 안 끝난' 경우만 완료창에 [이어서 수집] 노출 → 레이트리밋 조기종료/시간예산 초과
    const resumable = stopped.length > 0 || partial;
    sendAutoResult("api", [{ done: true }], null, { note: note || undefined, counts: apiTotals, needDom, qids, maxReactors: apiMaxReactors, resumable });
    console.log(`[X Ranker API] 완료 요약 — 좋아요 ${apiTotals.like} · 알티 ${apiTotals.retweet} · 인용 ${apiTotals.quote} · 멘션 ${apiTotals.mention} (429=${apiRl429}, rlStop=${JSON.stringify(apiRlStop)}, opError=${JSON.stringify(apiOpError)}, partial=${partial})`);
  } catch (e) {
    console.warn("[X Ranker API] 오류 → 폴백:", e.message);
    sendAutoResult("api", [], "api_unavailable", { reason: "예외: " + e.message });
  }
}
function hasContent(mode) {
  if (mode === "profile") return findTweetArticles().length > 0;
  const dlg = getActiveDialog();
  // 답글 페이지(/status/{id})는 내 원문 article이 즉시 렌더돼 곧바로 true가 돼버린다.
  //  → 답글이 뜨기 전에 수집이 시작되지 않도록, "원문 작성자가 아닌 article"이 있어야 준비된 것으로 본다.
  if (mode === "replies") {
    const owner = (location.pathname.match(/^\/([^/]+)\/status\/\d+/) || [])[1]?.toLowerCase() || "";
    const hasOther = findTweetArticles(dlg).some((a) => {
      const u = extractUser(a);
      return !u || !owner || u.username.toLowerCase() !== owner;
    });
    return hasOther || findListRows(dlg).some(isTombstoneRow);
  }
  return findUserCells(dlg).length > 0 || findTweetArticles(dlg).length > 0
      || findListRows(dlg).some(isTombstoneRow); // 전량 tombstone 페이지도 수집 진입 허용(D)
}
// 스크롤하며 사용자/트윗을 누적 수집 (X는 화면 밖 항목을 DOM에서 제거하므로
// 매 스크롤 단계마다 추출해 합쳐야 목록 전체를 빠짐없이 모을 수 있다).
async function autoScrollAndCollect(mode) {
  if (mode === "profile") {
    // 프로필은 트윗 목록을 누적 수집
    const seen = new Set(); const acc = [];
    const collectOnce = () => {
      for (const t of extractTweetInfo()) {
        if (!seen.has(t.id)) { seen.add(t.id); acc.push(t); }
      }
    };
    const scroller = document.scrollingElement || document.documentElement || document.body;
    let stable = 0, lastLen = 0;
    // 더 많은 트윗을 모으도록 스크롤을 넉넉히 반복(목록 페이지의 25회와 유사 수준).
    // 새 트윗이 5회 연속 안 늘 때만 조기 종료해, 로딩이 느린 계정도 충분히 긁는다.
    for (let i = 0; i < 25; i++) {
      collectOnce();
      try { scroller.scrollTop = scroller.scrollHeight; } catch {}
      window.scrollBy(0, 2500);
      await sleep(450);
      collectOnce();               // 스크롤 직후 로드된 트윗을 한 번 더 반영
      if (acc.length === lastLen) { stable++; if (stable >= 5) break; }
      else { stable = 0; lastLen = acc.length; }
    }
    collectOnce();
    return acc;
  }
  // likes/retweets/quotes: 사용자 누적 수집
  const useCell = mode === "likes" || mode === "retweets";
  const seen = new Map(); const acc = [];  // key -> acc 내 인덱스 (인장 보강용)
  const bigye = makeBigyeAssigner();       // 비계 결정론 sourceId(재수집 중복 방지, B)
  const mergeUser = (u, ctxId) => {
    const key = (u.protected ? u.sourceId : u.id) + ":" + (ctxId || "");
    if (seen.has(key)) {
      // 이미 수집된 사용자라도, 인장이 비어 있었는데 지금 로드됐으면 보강한다.
      const idx = seen.get(key);
      if (acc[idx] && !acc[idx].profile_image_url && u.profile_image_url) acc[idx].profile_image_url = u.profile_image_url;
      return;
    }
    seen.set(key, acc.length);
    acc.push({ ...u, context_tweet_id: ctxId });
  };
  const collectOnce = () => {
    const dlg = getActiveDialog();
    if (useCell) {
      for (const el of findUserCells(dlg)) {
        let u = extractUser(el);
        if (!u) u = makeBigyeUser(bigye(el, null)); // 유저셀인데 핸들 없음 → 비계
        mergeUser(u, null);
      }
      return;
    }
    // 인용/멘션: 행(cellInnerDiv) 기준으로 순회한다.
    // ⚠ 실제 트윗 행이 `article[data-testid="tweet"]` 없이 렌더되는 경우가 확인됐다
    //   (진단: art=false, handle=true 인데 이름·핸들·본문이 모두 있는 진짜 트윗).
    //   → article에만 의존하면 실제 인원을 통째로 놓친다.
    const pageOwner = (location.pathname.match(/^\/([^/]+)\/status\/\d+/) || [])[1]?.toLowerCase() || "";
    // 인용은 "인용당한 내 트윗"에 귀속(context 미지정 → saveUsers가 defaultTweetId 사용) → 카운트 갭 계산 가능.
    const ownTweetAttr = (mode === "quotes");
    const ctxOf = (el) => {
      const m = el.querySelector('a[href*="/status/"]')?.getAttribute("href")?.match(/\/status\/(\d+)/);
      return m ? m[1] : null;
    };
    const hasHandle = (el) => Array.from(el.querySelectorAll('a[href^="/"]')).some((l) => {
      const m = l.getAttribute("href")?.match(/^\/([A-Za-z0-9_]{1,15})$/);
      return m && !SYSTEM_PATHS.has(m[1].toLowerCase());
    });
    const rows = findListRows(dlg);
    // 행 셀렉터가 통째로 안 잡히는 페이지를 위한 안전망: article이라도 있으면 그것으로 순회
    const els = rows.length ? rows : findTweetArticles(dlg);
    for (const row of els) {
      const art = row.querySelector('article[data-testid="tweet"]')
        || (row.matches?.('article[data-testid="tweet"]') ? row : null);
      const ctxId = ctxOf(row);
      let u;
      if (art) u = extractUser(art) || makeBigyeUser(bigye(row, ctxId));
      else if (hasHandle(row)) u = extractUser(row);            // article 없는 진짜 트윗 행
      else if (isTombstoneRow(row)) u = makeBigyeUser(bigye(row, ctxId)); // 이용불가/보호 → 비계
      else continue;                                            // 헤더/날짜/버튼/빈 행
      if (!u) continue;
      // 원문 작성자(=나)는 제외. 알림(mentions) 페이지엔 pageOwner가 없으므로 saveUsers가 걸러준다.
      if (pageOwner && !u.protected && u.username.toLowerCase() === pageOwner) continue;
      mergeUser(u, ownTweetAttr ? null : ctxId);
    }
  };
  const findScroller = () => {
    const dlg = getActiveDialog();
    if (dlg) {
      for (const el of dlg.querySelectorAll("*")) {
        const st = getComputedStyle(el);
        if ((st.overflowY === "auto" || st.overflowY === "scroll") && el.scrollHeight > el.clientHeight + 20) return el;
      }
      return dlg;
    }
    return document.scrollingElement || document.documentElement || document.body;
  };
  // ── 관찰 기반 보강 ─────────────────────────────────────────────
  // 목록이 렌더되는 즉시 수집(스크롤 타이밍에만 의존하지 않게). 워커 탭 전용이라
  // 사용자 탭 성능 제약과 무관(무거운 DOM 작업은 워커에만 둔다는 원칙에 부합).
  let obsTimer = null;
  const observer = new MutationObserver(() => {
    if (obsTimer) return;
    obsTimer = setTimeout(() => { obsTimer = null; try { collectOnce(); } catch {} }, 120);
  });
  let scroller = findScroller();
  try { observer.observe(getActiveDialog() || scroller || document.body, { childList: true, subtree: true }); } catch {}

  collectOnce();
  // ── 점진(뷰포트의 ~0.8배) 스크롤 ──────────────────────────────
  // 예전엔 scrollHeight로 한 번에 크게 점프 → 가상 스크롤이 중간 밴드를 렌더 전에
  // 제거해 누락됐다. 뷰포트보다 작게(겹치게) 이동하며 매 스텝 수집해 빠짐을 없앤다.
  // 종료: (바닥+정체) 완전수집 / 오랜 정체 / 시간예산(background 페이지 타임아웃보다 짧게).
  const startT = Date.now();
  const BUDGET_MS = 14000; // background 목록 타임아웃(30s)·멘션(20s)보다 넉넉히 짧게 → 타임아웃 통째 유실 방지
  let stable = 0, lastLen = 0, reachedEnd = false;
  for (let i = 0; i < 400; i++) {
    if (Date.now() - startT > BUDGET_MS) { reachedEnd = false; break; }
    if (i % 4 === 0) scroller = findScroller();
    const usesWindow = !scroller || scroller === document.scrollingElement
      || scroller === document.documentElement || scroller === document.body;
    const ch = (scroller && !usesWindow) ? scroller.clientHeight : window.innerHeight;
    const step = Math.max(200, Math.floor(ch * 0.8));
    const beforeTop = usesWindow ? window.scrollY : scroller.scrollTop;
    try { if (usesWindow) window.scrollBy(0, step); else scroller.scrollTop = beforeTop + step; } catch {}
    await sleep(400);
    collectOnce();
    const sh = usesWindow ? (document.scrollingElement || document.documentElement).scrollHeight : scroller.scrollHeight;
    const st = usesWindow ? window.scrollY : scroller.scrollTop;
    const atBottom = (st + ch) >= (sh - 150);
    if (acc.length === lastLen) {
      stable++;
      if (atBottom && stable >= 3) { reachedEnd = true; break; }   // 바닥+정체 → 완전 수집
      if (stable >= 16) { reachedEnd = atBottom; break; }          // 오랜 정체 → 종료(예산 내 더 긁도록 완화)
    } else { stable = 0; lastLen = acc.length; }
  }
  try { observer.disconnect(); } catch {}
  if (obsTimer) { clearTimeout(obsTimer); obsTimer = null; }

  // 맨 위로 올려 상단 인장까지 로드시킨 뒤 최종 보강 수집 (UserCell 모드에만 의미)
  try { if (scroller && scroller.scrollTop != null) scroller.scrollTop = 0; } catch {}
  window.scrollTo(0, 0);
  await sleep(300);
  if (useCell) {
    await waitForAvatars(getActiveDialog(), 2500);
    collectOnce();
    const emptyCount = acc.filter((u) => !u.profile_image_url).length;
    if (emptyCount > 0) {
      await waitForAvatars(getActiveDialog(), 1500);
      collectOnce();
    }
  } else {
    collectOnce();
  }
  autoListReachedEnd = reachedEnd;
  console.log(`[X Ranker AUTO] ${mode} 수집: ${acc.length}명, 완전수집(바닥도달)=${reachedEnd}`);
  return acc;
}
function extractTweetInfo() {
  const out = [], seen = new Set();
  // URL 경로에서 사용자명 추출 (쿼리/해시 제외)
  const own = (location.pathname.split("/")[1] || "").toLowerCase();
  const articles = findTweetArticles();
  for (const a of articles) {
    // 트윗 상세 링크에서 작성자/ID 추출
    const links = a.querySelectorAll('a[href*="/status/"]');
    let matched = null;
    for (const link of links) {
      const mm = link.getAttribute("href")?.match(/^\/([^/]+)\/status\/(\d+)/);
      if (mm) { matched = mm; break; }
    }
    if (!matched) continue;
    const author = matched[1].toLowerCase();
    const tid = matched[2];
    // 본인 트윗만 (리트윗/타인 글 제외). own이 비었으면 첫 작성자 기준으로 수용.
    if (own && author !== own) continue;
    if (seen.has(tid)) continue;
    seen.add(tid);
    const preview = (a.querySelector('[data-testid="tweetText"]')?.textContent || "").trim().slice(0,80);
    out.push({ id: tid, preview });
  }
  console.log(`[X Ranker AUTO] profile: article ${articles.length}개, 본인트윗 ${out.length}개 (own=${own})`);
  return out;
}
function extractAllUsers(mode) {
  const useCell = mode === "likes" || mode === "retweets";
  const dlg = getActiveDialog();
  const els = useCell ? findUserCells(dlg) : findTweetArticles(dlg);
  const out = [], seen = new Set();
  let fail = 0;
  for (const el of els) {
    let ctxId = null;
    if (!useCell) {
      const link = el.querySelector('a[href*="/status/"]');
      const m = link?.getAttribute("href")?.match(/\/status\/(\d+)/);
      if (m) ctxId = m[1];
    }
    let u = extractUser(el);
    if (!u) { if (!useCell) { fail++; continue; } u = makeBigyeUser(); } // 유저셀인데 핸들 없음 → 비계
    const key = (u.protected ? u.sourceId : u.id) + ":" + (ctxId || "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...u, context_tweet_id: ctxId });
  }
  console.log(`[X Ranker AUTO] ${mode}: 요소 ${els.length}개(모달:${dlg?"O":"X"}), 추출 ${out.length}명, 실패 ${fail}`);
  return out;
}

// ============================================================
// 유틸
// ============================================================
function getMainContainer() {
  return document.querySelector('[data-testid="primaryColumn"]')
      || document.querySelector('main[role="main"]')
      || document.querySelector("main") || document.body;
}
// 좋아요/리트윗 목록이 뜨는 모달(Dialog)을 찾음.
// 여러 모달 중 UserCell이 가장 많이 든 것을 선택 (답글 등 오인 방지).
function getActiveDialog() {
  const dialogs = document.querySelectorAll('[role="dialog"]');
  let best = null, bestCount = 0;
  for (const d of dialogs) {
    const n = d.querySelectorAll('[data-testid="UserCell"]').length;
    if (n > bestCount) { best = d; bestCount = n; }
  }
  return bestCount > 0 ? best : null;
}
// UserCell 검색.
// scopeEl(모달)이 주어지면 그 안에서만, 아니면 primaryColumn 안에서만 검색.
// ⚠ 문서 전체 폴백은 하지 않는다 — 사이드바 "팔로우 추천", 대화 상대 등
//    목록과 무관한 UserCell이 섞여 들어오는 것을 원천 차단.
function isRecommendation(cell, root) {
  // 목록과 무관한 UserCell 제외:
  // - UserModule(팔로우 추천 묶음) 내부
  // - aria-label에 추천/follow 관련
  // - 원본 트윗(article) 내부에 포함된 UserCell (좋아요 페이지 상단 원본글 등)
  let p = cell, d = 0;
  while (p && p !== root && d < 14) {
    const tid = p.getAttribute && (p.getAttribute("data-testid") || "");
    if (tid === "UserModule") return true;
    if (tid === "tweet") return true; // 트윗 article 안의 UserCell은 목록이 아님
    const al = p.getAttribute && (p.getAttribute("aria-label") || "");
    if (/팔로우할 만한|추천|Who to follow|Suggested|누가 리트윗|누가 좋아하는지 알아보세요/i.test(al)) return true;
    p = p.parentElement; d++;
  }
  return false;
}
function findUserCells(scopeEl) {
  const c = scopeEl || getMainContainer();
  return Array.from(c.querySelectorAll('[data-testid="UserCell"]'))
    .filter((cell) => !isRecommendation(cell, c));
}
// 핸들 못 뽑는 유저셀(이용불가/보호 계정)용 비계 유저.
//  sid 지정 시 결정론 sourceId(재수집/이어서 수집 중복 방지, B). 없으면 랜덤(하위호환).
function makeBigyeUser(sid) {
  return { id: "__protected__", username: "비계", name: "비계", profile_image_url: "", protected: true,
    sourceId: sid || ("x" + Math.random().toString(36).slice(2, 9)) };
}
// 한 수집 패스용 비계 sourceId 발급기: 같은 DOM 요소는 같은 sid 재사용(패스 내 중복 방지),
//  컨텍스트(트윗)별 순번 b0,b1…. 이벤트키가 tweetId를 포함하므로 재실행 시 같은 목록은
//  동일 키 집합을 만들어 dedup → 이어서 수집/재시작에도 비계 중복 없음(B).
function makeBigyeAssigner() {
  const byEl = new WeakMap(); const ord = {};
  return (el, ctxKey) => {
    if (el && byEl.has(el)) return byEl.get(el);
    const k = ctxKey || "self";
    const n = ord[k] || 0; ord[k] = n + 1;
    const sid = "b" + (ctxKey ? ctxKey + "_" : "") + n;
    if (el) byEl.set(el, sid);
    return sid;
  };
}
function findTweetArticles(scopeEl) {
  const c = scopeEl || getMainContainer();
  return Array.from(c.querySelectorAll('article[data-testid="tweet"]'));
}
// 인용/멘션 목록의 "행" 단위 순회용. article이 없는 tombstone(이용불가/보호계정)도 포착.
function findListRows(scopeEl) {
  const c = scopeEl || getMainContainer();
  return Array.from(c.querySelectorAll('[data-testid="cellInnerDiv"]'));
}
// tombstone(이용불가/삭제/정지/보호) 행 판별: 유효 핸들 링크가 없고 안내 문구가 있는 행만 비계로 인정.
//  (헤더/날짜/"더 보기" 등 비-트윗 행 오검출 방지 위해 텍스트 시그니처로 엄격 게이트)
const TOMBSTONE_RE = /이용할 수 없|삭제(되었|됨|한)|존재하지 않|정지된|찾을 수 없|숨겨진|This (Post|Tweet) is unavailable|Post unavailable|account (doesn.?t exist|is suspended|no longer exists)|These posts/i;
// X가 레이트리밋/오류로 타임라인을 못 내려줄 때 뜨는 문구(빈 목록과 구분용)
const X_ERROR_RE = /문제가 발생|다시 시도|잠시 후|Something went wrong|Try again|Rate limit|Retry/i;
// X가 "목록이 진짜 비었다"고 직접 알려주는 안내문. 예: 인용 페이지의 "인용 없음 / 여기에는 …
//  목록이 표시됩니다". 이게 있으면 스크레이프 실패가 아니라 X가 반응자를 숨긴 것 → 비계로 간주 가능.
const X_EMPTY_RE = /인용 없음|표시되지 않았습니다|목록이 표시됩니다|아직 없습니다|Nothing to see here|No Quotes|No results/i;
// 0명 수집일 때 "페이지에 실제로 무엇이 있었는지"를 증거로 남긴다(개수만으론 원인이 안 갈린다).
function collectPageEvidence() {
  const dlg = getActiveDialog();
  const owner = (location.pathname.match(/^\/([^/]+)\/status\/\d+/) || [])[1]?.toLowerCase() || "";
  const authors = findTweetArticles(dlg).slice(0, 5).map((a) => {
    const u = extractUser(a);
    return u ? u.username.toLowerCase() : "(추출실패)";
  });
  const rowSamples = findListRows(dlg).slice(0, 4).map((r) => ({
    art: !!r.querySelector('article[data-testid="tweet"]'),
    handle: Array.from(r.querySelectorAll('a[href^="/"]')).some((l) => {
      const m = l.getAttribute("href")?.match(/^\/([A-Za-z0-9_]{1,15})$/);
      return m && !SYSTEM_PATHS.has(m[1].toLowerCase());
    }),
    tomb: isTombstoneRow(r),
    text: (r.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60),
  }));
  return { owner, authors, rowSamples };
}
function isTombstoneRow(row) {
  if (row.querySelector('article[data-testid="tweet"]')) return false; // 정상 트윗 행
  // 유효 @핸들 링크가 있으면 정상 사용자로 처리 가능 → tombstone 아님
  for (const link of row.querySelectorAll('a[href^="/"]')) {
    const m = link.getAttribute("href")?.match(/^\/([A-Za-z0-9_]{1,15})$/);
    if (m && !SYSTEM_PATHS.has(m[1].toLowerCase())) return false;
  }
  return TOMBSTONE_RE.test((row.textContent || "").trim());
}
function extractUser(el) {
  let username = null;
  for (const link of el.querySelectorAll('a[href^="/"]')) {
    const href = link.getAttribute("href");
    const m = href?.match(/^\/([A-Za-z0-9_]{1,15})$/);
    if (!m || SYSTEM_PATHS.has(m[1].toLowerCase())) continue;
    username = m[1]; break;
  }
  if (!username) return null;
  let img = "";
  // 1) <img> 태그: src / currentSrc / srcset / 지연로딩 속성 모두 확인.
  //    X는 인장을 pbs.twimg.com/profile_images/... 로 넣는다.
  for (const i of el.querySelectorAll("img")) {
    const cands = [
      i.getAttribute("src"), i.currentSrc, i.src,
      i.getAttribute("srcset"), i.getAttribute("data-src"), i.getAttribute("xlink:href"),
    ];
    for (const cand of cands) {
      if (!cand) continue;
      if (cand.includes("profile_images")) {
        const m = cand.match(/(https:\/\/[^\s"')]+profile_images[^\s"')]+)/);
        img = m ? m[1] : cand;
        break;
      }
    }
    if (img) break;
  }
  // 2) 못 찾으면 background-image 스타일에서 추출 (X가 div 배경으로 넣는 경우)
  if (!img) {
    for (const d of el.querySelectorAll('[style*="profile_images"]')) {
      const bg = d.getAttribute("style") || "";
      const mm = bg.match(/url\(["']?(https:\/\/[^"')]+profile_images[^"')]+)["']?\)/);
      if (mm) { img = mm[1]; break; }
    }
  }
  // 3) 그래도 없으면 셀 전체 innerHTML에서 profile_images URL을 정규식으로 마지막 시도
  if (!img) {
    const html = el.innerHTML || "";
    const mm = html.match(/(https:\/\/pbs\.twimg\.com\/profile_images\/[^\s"')\\]+)/);
    if (mm) img = mm[1].replace(/&amp;/g, "&");
  }
  // 이름(표시명) 하이브리드: ① data-testid="User-Name"의 의미 기반 셀렉터 우선,
  //   ② 실패 시 span 순회 휴리스틱, ③ 그래도 없으면 username.
  let name = "", nameFromTestid = false;
  const nameBox = el.querySelector('[data-testid="User-Name"]');
  if (nameBox) {
    for (const span of nameBox.querySelectorAll("span")) {
      const t = (span.textContent || "").trim();
      if (!t || t.startsWith("@") || t.length > 50 || t === username || span.querySelector("span")) continue;
      name = t; nameFromTestid = true; break;
    }
  }
  if (!name) {
    for (const span of el.querySelectorAll("span")) {
      const t = (span.textContent || "").trim();
      if (!t || t.startsWith("@") || t.length > 50 || t === username || span.querySelector("span")) continue;
      name = t; break;
    }
  }
  // 결측 플래그: 조용한 공백을 collect()가 집계/경고할 수 있도록 표식(_blank)만 남기고 값은 username 폴백
  const nameBlank = !name;
  return {
    id: username.toLowerCase(), username, name: name || username, profile_image_url: img,
    _blank: { name: nameBlank, avatar: !img, nameSrc: nameFromTestid ? "testid" : (name ? "span" : "none") },
  };
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
// UserCell들의 프로필 이미지가 로드될 때까지 대기 (지연 로딩 대응).
// 대부분의 셀에 profile_images 이미지가 채워지거나 timeout이면 종료.
async function waitForAvatars(scopeEl, timeoutMs) {
  const start = Date.now();
  const root = scopeEl || document;
  // 이미지 로딩을 강제로 유발: lazy 속성 제거 + 뷰포트로 스크롤 + src 재지정.
  // (자동 수집용 백그라운드 창에서는 브라우저가 이미지 로딩을 미루므로 강제 트리거 필요)
  const kickLoad = () => {
    const cells = root.querySelectorAll('[data-testid="UserCell"]');
    for (const c of cells) {
      for (const im of c.querySelectorAll("img")) {
        try {
          im.loading = "eager";
          im.removeAttribute("loading");
          // src를 자기 자신으로 재지정해 로딩을 다시 트리거
          const s = im.getAttribute("src") || im.currentSrc || im.src;
          if (s && im.getAttribute("src") !== s) im.setAttribute("src", s);
        } catch {}
      }
      try { c.scrollIntoView({ block: "nearest" }); } catch {}
    }
  };
  kickLoad();
  while (Date.now() - start < timeoutMs) {
    const cells = root.querySelectorAll('[data-testid="UserCell"]');
    if (cells.length === 0) { await sleep(100); continue; }
    let withImg = 0;
    for (const c of cells) {
      const imgs = c.querySelectorAll("img");
      let has = false;
      for (const im of imgs) {
        const src = im.getAttribute("src") || im.src || "";
        if (src.includes("profile_images")) { has = true; break; }
      }
      if (!has && /profile_images/.test(c.innerHTML)) has = true;
      if (has) withImg++;
    }
    // 80% 이상 이미지 확보되면 충분
    if (withImg >= cells.length * 0.8) return;
    kickLoad();  // 아직 부족하면 다시 로딩 트리거
    await sleep(150);
  }
}
async function waitFor(pred, timeoutMs, intervalMs = 250) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { if (pred()) return true; } catch {}
    await sleep(intervalMs);
  }
  return false;
}
function escapeHtml(s) {
  return String(s || "").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
    .replaceAll('"',"&quot;").replaceAll("'","&#039;");
}
function escapeAttr(s) { return String(s || "").replaceAll('"',"&quot;"); }
function pad(n) { return String(n).padStart(2,"0"); }
function formatTime(sec) {
  const s = Math.floor(sec);
  return pad(Math.floor(s/3600)) + ":" + pad(Math.floor((s%3600)/60)) + ":" + pad(s%60);
}
function hexToRgba(hex, a) {
  const r = parseInt(hex.slice(1,3),16), g = parseInt(hex.slice(3,5),16), b = parseInt(hex.slice(5,7),16);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}
// #rrggbb 를 흰색 쪽으로 amt(0~1)만큼 섞어 밝힌다(어두운 커스텀의 카드 표면용).
function shadeHex(hex, amt) {
  try {
    let r = parseInt(hex.slice(1,3),16), g = parseInt(hex.slice(3,5),16), b = parseInt(hex.slice(5,7),16);
    r = Math.round(r + (255-r)*amt); g = Math.round(g + (255-g)*amt); b = Math.round(b + (255-b)*amt);
    return "#" + [r,g,b].map((n) => n.toString(16).padStart(2,"0")).join("");
  } catch { return hex; }
}
// #rrggbb 밝기 판정(가독성 오버레이 색 결정용). 파싱 실패 시 어두움으로 간주.
function isLightColor(hex) {
  try {
    const r = parseInt(hex.slice(1,3),16), g = parseInt(hex.slice(3,5),16), b = parseInt(hex.slice(5,7),16);
    return (0.299*r + 0.587*g + 0.114*b) > 150;
  } catch { return false; }
}
function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
}
function genId() { return Date.now() + Math.random(); }

// ============================================================
// 기본값
// ============================================================
const DEFAULTS = {
  theme: "light", // 신규 설치 기본값(민도라 톤 라이트). 기존 사용자는 저장된 테마를 우선/정규화.
  // accent(강조색)는 fg(글자색)와 분리 — 예전엔 같은 값으로 묶여 있어 민도라식 배색(글자=슬레이트,
  //  강조=세이지)을 사용자가 만들 수 없었다. mergeDefaults가 기존 사용자 설정에 자동 backfill.
  customTheme: { fg:"#2F3E46", accent:"#5E8B7E", bg:"#F1F5F4", base:"light", opacity:92, bgImage:"", bgZoom:100, bgOffsetX:0, bgOffsetY:0 },
  themePresets: [], // [{name, theme, customTheme}]
  customTitle: "",
  collapsed: false,
  hidden: false,
  ownUsername: "",
  maxDisplay: 0, // 0 = 제한 없음(전체 표시)
  activeTab: "total",
  pos: { x:null, y:null },
  size: { w:340, h:620 },
  restoreIconPos: { x:null, y:null },
  tweetLimit: 200, // 기간 수집의 안전 상한(기간 내 트윗이 이보다 많으면 여기서 멈춤)
  period: "month",

  bannerImage: "",
  bannerZoom: 100,
  bannerOffsetX: 0,
  bannerOffsetY: 0,
  bannerLocked: true,

  // 다중 말풍선
  bannerTexts: [], // [{id, content, fg, fgOpacity, bg, bgOpacity, fontSize, w, x, y, locked}]

  notebookOpen: false,
  themePickerOpen: false,
  tweetsPanelOpen: true,
  tweetsPanelPos: { x:null, y:null },
  graphPanelOpen: false,
  graphPanelPos: { x:null, y:null },
  graphPanelSize: { w:null, h:null },
  graphPeriod: "day",
  memoToolbarOpen: false,
  rankCollapsed: false,
  showCompletedTodos: true,
  precisionCollect: false, // 정밀 수집: DOM 보완 중 트윗마다 워커 창을 재활성화(기본은 보완 구간 1회 활성화)
};

// ============================================================
// 상태
// ============================================================
let settings = { ...DEFAULTS };
let interactions = {};
let tweetStats = {};
let memoHtml = "";
let todos = [];
let usageSec = 0;
let stickers = [];

let widget = null, sidePanel = null, stickersLayer = null, restoreIcon = null, graphPanel = null;
let lastUrl = location.href;
const processedKeys = new Set();
let autoRunning = false;
let autoPollTimer = null; // 자동 수집 중 storage를 직접 폴링해 위젯에 결과를 반영하는 안전망 타이머
let activeResize = null;
let isPrimary = false;

// 스티커/배너 재렌더 시 이전 드래그 리스너를 제거하기 위한 레지스트리
// (재렌더마다 window에 mousemove/mouseup이 누적 등록되는 것을 방지)
// 스티커와 배너는 독립 재렌더되므로 레지스트리를 분리한다.
let stickerDragListeners = [];
let bannerDragListeners = [];
function registerDragListener(type, fn, bucket) {
  window.addEventListener(type, fn);
  bucket.push({ type, fn });
}
function clearDragListeners(bucket) {
  for (const { type, fn } of bucket) window.removeEventListener(type, fn);
  bucket.length = 0;
}

// ============================================================
// 로드
// ============================================================
async function initWidget() {
  await loadAll();
  createWidget();
  createSidePanel();
  createGraphPanel();
  createStickersLayer();
  createRestoreIcon();
  // ⚠ createWidget() 내부의 applyState()는 sidePanel/stickersLayer가 아직 null인 상태에서
  //   실행되므로 테마가 위젯에만 적용된다. 세 요소가 모두 생성된 지금 한 번 더 적용해
  //   인기글 패널·스티커 레이어에도 테마(클래스/커스텀 변수)가 확실히 입혀지게 한다.
  applyState();
  render();
  renderSidePanel();
  renderStickers();
  setupObservers();
  setupMessageListener();
  setupStorageListener();
  setupUsageTracker();
  setupResizeGlobalHandlers();
  setupUsernameDetection();
  setupTodoCleanup();
  setupExclusiveHeartbeat();
  console.log("[X Ranker v0.5.3] 초기화. 수집:", Object.keys(interactions).length);
  // 콘솔에서 xrDebug() 로 현재 페이지 감지 상태 확인 가능
  window.xrDebug = () => {
    const info = getPageInfo();
    const dialog = getActiveDialog();
    const cells = info.dialog ? findUserCells(info.dialog) : findUserCells();
    console.log("=== X Ranker 진단 ===");
    console.log("URL:", location.pathname);
    console.log("내 사용자명:", settings.ownUsername || "(미설정)");
    console.log("페이지 감지:", info);
    console.log("모달 발견:", dialog ? "예 (UserCell " + dialog.querySelectorAll('[data-testid=\"UserCell\"]').length + "개)" : "아니오");
    console.log("수집 대상 요소:", cells.length + "개");
    // 인용/멘션 진단: article(정상) vs tombstone(이용불가/보호 = 비계 후보) 행 수
    {
      const scope = info.dialog || null;
      const rows = findListRows(scope);
      const articleRows = rows.filter((r) => r.querySelector('article[data-testid="tweet"]')).length;
      const tombRows = rows.filter((r) => isTombstoneRow(r)).length;
      console.log(`행(cellInnerDiv) ${rows.length}개 → article ${articleRows} · tombstone(비계후보) ${tombRows}`);
    }
    console.log("총 수집 인원:", Object.keys(interactions).length);
    // 필드별 결측 진단(최근 수집 기준) — "특정 필드만 공백" 조기 감지
    if (lastFieldStats) {
      console.log(`필드 결측(최근): 이름 ${lastFieldStats.namePct}% · 아바타 ${lastFieldStats.avatarPct}% (표본 ${lastFieldStats.ok})`
        + (lastFieldStats.namePct > 50 ? " ⚠ 이름 셀렉터 깨짐 의심" : ""));
    }
    // 현재 화면 첫 요소로 즉석 필드 추출 점검
    if (cells[0]) { const s = extractUser(cells[0]); if (s) console.log("첫 요소 필드:", { username: s.username, name: s.name, 인장: !!s.profile_image_url, nameSrc: s._blank?.nameSrc }); }
    // 인장(프로필 이미지) 통계 — 저장된 데이터 기준
    const allUsers = Object.values(interactions);
    const withImg = allUsers.filter((u) => u.profile_image_url && u.profile_image_url.length > 0);
    console.log(`인장 보유: ${withImg.length}명 / 전체 ${allUsers.length}명 (빈 인장: ${allUsers.length - withImg.length}명)`);
    if (withImg[0]) console.log("인장 URL 샘플:", withImg[0].username, "→", withImg[0].profile_image_url);
    else console.log("⚠ 인장이 저장된 사용자가 한 명도 없음 → 수집 단계에서 인장을 못 가져온 것");
    if (cells[0]) {
      console.log("첫 요소 추출 결과:", extractUser(cells[0]));
      // 첫 요소 안의 모든 img를 그대로 출력 (인장이 왜 안 잡히는지 진단)
      const imgs = cells[0].querySelectorAll("img");
      console.log(`첫 요소 내 img 개수: ${imgs.length}`);
      imgs.forEach((im, idx) => {
        console.log(`  img[${idx}] src="${im.getAttribute("src") || im.src || "(빈값)"}" srcset="${im.getAttribute("srcset") || ""}"`);
      });
      // profile_images 문자열이 innerHTML 어디에 있는지
      const html = cells[0].innerHTML || "";
      const hasProfileImg = html.includes("profile_images");
      console.log(`innerHTML에 'profile_images' 포함: ${hasProfileImg ? "예" : "아니오"}`);
      if (hasProfileImg) {
        const m = html.match(/(https?:\/\/[^\s"')\\]*profile_images[^\s"')\\]*)/);
        console.log("  → 발견된 URL:", m ? m[1] : "(정규식 매칭 실패)");
      }
    }
    return info;
  };
  // 콘솔 xrAudit() : 자동 수집 커버리지 점검. 목록을 끝까지 못 긁었을 가능성이 있는
  //   (완전수집=false) 트윗을 나열해, 재수집/수동 확인 대상을 식별한다.
  window.xrAudit = () => {
    const rows = [];
    for (const id in tweetStats) {
      const s = tweetStats[id] || {};
      const parts = [];
      for (const [c, k, label] of [["like_count","like_complete","좋아요"],["retweet_count","retweet_complete","알티"],["quote_count","quote_complete","인용"]]) {
        if ((s[c] || 0) > 0 && s[k] !== true) parts.push(`${label} ${s[c]}명(미완)`);
      }
      if (parts.length) rows.push({ tweetId: id, preview: (s.preview||"").slice(0,30), 미완액션: parts.join(", ") });
    }
    console.log(`=== X Ranker 수집 커버리지 감사 ===`);
    console.log(`총 트윗 ${Object.keys(tweetStats).length}개 중 완전수집 못한 트윗: ${rows.length}개`);
    if (rows.length) console.table(rows);
    else console.log("모든 수집 트윗이 완전 수집(바닥 도달)됨 ✓");
    return rows;
  };
}
function loadAll() {
  return new Promise((resolve) => {
    chrome.storage.local.get(
      ["settings","interactions","tweetStats","memoHtml","memo","todos","usageSec","stickers","migratedQuoteAttr"],
      (res) => {
        // ⚠ accent(강조색) 도입 전 저장분 보호: 예전엔 강조색이 글자색과 같았다.
        //   mergeDefaults가 없는 키를 기본값(세이지)으로 채우므로, 그 전에 fg로 backfill해
        //   기존 커스텀 테마 사용자의 색이 갑자기 초록으로 바뀌는 것을 막는다.
        const oldCustom = res.settings && res.settings.customTheme;
        if (oldCustom && !("accent" in oldCustom) && oldCustom.fg) oldCustom.accent = oldCustom.fg;
        // base 도입 전 저장분: 배경색 밝기로 밝은/어두운 베이스를 추정해 backfill.
        if (oldCustom && !("base" in oldCustom) && oldCustom.bg) oldCustom.base = isLightColor(oldCustom.bg) ? "light" : "dark";
        if (res.settings) settings = mergeDefaults(DEFAULTS, res.settings);
        if (res.interactions) interactions = migrateInteractions(res.interactions);
        if (res.tweetStats) tweetStats = res.tweetStats;
        // 옛 인용/멘션 귀속 키 정리(이중카운트 제거) — 1회만, 진짜 중복일 때만
        if (!res.migratedQuoteAttr) migrateQuoteAttribution();
        if (typeof res.memoHtml === "string") memoHtml = res.memoHtml;
        else if (typeof res.memo === "string") memoHtml = escapeHtml(res.memo);
        if (Array.isArray(res.todos)) todos = res.todos;
        // 레거시 완료 항목(done:true인데 doneDate 없음) 보호: 자정 정리가 즉시 지우지 않도록
        // 오늘 완료된 것으로 간주해 doneDate를 채워준다.
        let todosMigrated = false;
        for (const t of todos) {
          if (t.done && !t.doneDate) { t.doneDate = todayKey(); todosMigrated = true; }
        }
        if (todosMigrated) saveTodos();
        if (typeof res.usageSec === "number") usageSec = res.usageSec;
        if (Array.isArray(res.stickers)) stickers = res.stickers;
        // 옛 단일 bannerText → 배열 마이그레이션
        if (settings.bannerText && settings.bannerText.content && (!settings.bannerTexts || !settings.bannerTexts.length)) {
          settings.bannerTexts = [{
            id: genId(),
            content: settings.bannerText.content,
            fg: settings.bannerText.fg || "#ffffff",
            fgOpacity: settings.bannerText.fgOpacity ?? 100,
            bg: settings.bannerText.bg || "#000000",
            bgOpacity: settings.bannerText.bgOpacity ?? 50,
            fontSize: settings.bannerText.fontSize || 13,
            w: 140, x: 50, y: 50, locked: true,
          }];
          delete settings.bannerText;
        }
        resolve();
      }
    );
  });
}
function mergeDefaults(def, cur) {
  const out = { ...def };
  for (const k in cur) {
    if (cur[k] !== null && typeof cur[k] === "object" && !Array.isArray(cur[k])) {
      out[k] = { ...(def[k] || {}), ...cur[k] };
    } else out[k] = cur[k];
  }
  out.period = normalizePeriod(out.period); // 구버전(day/all) → 유효 기간 키로 보정
  out.theme = normalizeTheme(out.theme);    // 삭제된 테마(mindora·색상7) → 라이트로 이전
  return out;
}
// 인용/멘션 이벤트는 "반응당한 내 트윗"에 귀속한다(context 미지정 → 내 트윗 id).
//  그 전 데이터는 반응한 쪽 트윗 id로 키가 박혀 있어(`${인용트윗id}:quote`, `${멘션트윗id}:mention`),
//  새로 수집하면 같은 사람이 옛 키+새 키를 모두 가져 이중 카운트됨 → 옛 키를 정리한다.
//  판별: 2조각 `${tid}:quote|mention` 인데 tid가 내 트윗 목록(tweetStats)에 없음 → 옛 귀속 → 제거.
//  보존: 비계 합성키(3조각 `${tid}:xb*:...`), 새 키(tid ∈ tweetStats),
//        `unknown:mention`(트윗 무관 단독 멘션), `legacy_N:*`(구버전 카운트 마이그레이션분).
//  ⚠ 데이터 손실 방지: 옛 키는 **같은 사용자가 같은 유형의 새 키(내 트윗 귀속)를 함께 가질 때만**
//    진짜 중복이므로 삭제한다. 새 키가 없으면 그게 그 사람의 유일한 기록이므로 보존한다.
//    1회만 실행하고(migratedQuoteAttr 플래그), 삭제가 있으면 저장해 메모리/스토리지 불일치를 없앤다.
function migrateQuoteAttribution() {
  const ids = Object.keys(tweetStats || {});
  if (!ids.length) return; // 내 트윗 목록을 모르면(빈 tweetStats) 판별 불가 → 건드리지 않음
  const mine = new Set(ids);
  const keep = (tid) => tid === "unknown" || /^legacy_/.test(tid); // 단독 멘션·구버전 데이터 보존
  let removed = 0;
  for (const uid in interactions) {
    const ev = interactions[uid] && interactions[uid].events;
    if (!ev) continue;
    // 이 사용자가 유형별로 새 키(내 트윗 귀속)를 가지고 있는지 먼저 확인
    const hasNew = {};
    for (const k in ev) {
      const p = k.split(":");
      if (p.length === 2 && mine.has(p[0])) hasNew[p[1]] = true;
    }
    for (const k in ev) {
      const p = k.split(":");
      if (p.length !== 2) continue;                            // 비계 합성키(3조각) 등은 보존
      const [tid, type] = p;
      if (type !== "quote" && type !== "mention") continue;    // 좋아요/알티는 원래 내 트윗 귀속
      if (keep(tid) || mine.has(tid)) continue;                // 보존 대상 / 이미 새 키
      if (!hasNew[type]) continue;                             // 새 키가 없으면 유일 기록 → 보존
      delete ev[k]; removed++;
    }
  }
  try { chrome.storage.local.set({ migratedQuoteAttr: true }); } catch {}
  if (removed) {
    console.log(`[X Ranker] 인용/멘션 귀속 마이그레이션: 중복 옛 키 ${removed}개 정리`);
    saveInteractions(); // 메모리에서만 지우고 끝나지 않도록 영속화
  }
}
function migrateInteractions(old) {
  const now = Date.now();
  for (const uid in old) {
    const e = old[uid];
    if (!e.events) e.events = {};
    for (const type of ["like","retweet","quote","mention"]) {
      const n = e[type];
      if (typeof n === "number" && n > 0) {
        for (let i = 0; i < n; i++) { const k = `legacy_${i}:${type}`; if (!(k in e.events)) e.events[k] = now; }
        delete e[type];
      }
    }
    if (e.interactions && typeof e.interactions === "object") {
      Object.assign(e.events, e.interactions); delete e.interactions;
    }
  }
  return old;
}

// ============================================================
// 저장
// ============================================================
let saveSettingsInFlight = false;
function saveSettings() {
  saveSettingsInFlight = true;
  chrome.storage.local.set({ settings }, () => {
    setTimeout(() => { saveSettingsInFlight = false; }, 250);
  });
}
function saveTweetStats() { chrome.storage.local.set({ tweetStats }); }
function saveMemo() { chrome.storage.local.set({ memoHtml }); }
let saveTodosInFlight = false;
function saveTodos() {
  saveTodosInFlight = true;
  chrome.storage.local.set({ todos }, () => {
    setTimeout(() => { saveTodosInFlight = false; }, 250);
  });
}
function saveUsage() { chrome.storage.local.set({ usageSec }); }
function saveStickers() { chrome.storage.local.set({ stickers }); }

let saveIntTimer = null, saveIntInFlight = false;
function saveInteractions() {
  // 저장 시작 시점에 가드를 즉시 켜서, 저장 완료 전 storage 리스너 발화로 인한 자기-덮어쓰기 방지
  saveIntInFlight = true;
  if (saveIntTimer) clearTimeout(saveIntTimer);
  saveIntTimer = setTimeout(() => {
    saveIntTimer = null;
    // 저장 직전 스토리지 최신값과 병합 (다른 탭이 넣은 데이터 보존)
    chrome.storage.local.get(["interactions"], (res) => {
      const stored = res.interactions || {};
      for (const uid in stored) {
        if (!interactions[uid]) {
          interactions[uid] = stored[uid];
          if (!interactions[uid].events) interactions[uid].events = {};
        } else {
          if (stored[uid].events) {
            interactions[uid].events = interactions[uid].events || {};
            // 내 메모리에 없는 이벤트만 추가 (내 최신값 우선 유지)
            for (const k in stored[uid].events) {
              if (!(k in interactions[uid].events)) interactions[uid].events[k] = stored[uid].events[k];
            }
          }
          if (!interactions[uid].name && stored[uid].name) interactions[uid].name = stored[uid].name;
          if (!interactions[uid].profile_image_url && stored[uid].profile_image_url) interactions[uid].profile_image_url = stored[uid].profile_image_url;
        }
      }
      chrome.storage.local.set({ interactions }, () => {
        setTimeout(() => { saveIntInFlight = false; }, 250);
      });
    });
  }, 200);
}

// ============================================================
// Primary/Secondary
// ============================================================
function setupExclusiveHeartbeat() {
  // 로드 시 활성 탭이면 즉시 primary 확보(checkPrimary의 async 대기 전에 위젯이 바로 보이게).
  if (document.visibilityState === "visible") {
    isPrimary = true;
    try { chrome.storage.local.set({ primaryTabId: INSTANCE_ID, primaryHeartbeat: Date.now() }); } catch {}
    applyPrimaryState();
  }
  checkPrimary();
  safeInterval(checkPrimary, 3000);
  window.addEventListener("beforeunload", () => {
    if (isPrimary) chrome.storage.local.set({ primaryTabId: null, primaryHeartbeat: 0 });
  });
  // 사용자가 이 탭을 보면 primary를 이 탭으로 가져와 위젯이 확실히 표시되게 함
  const grabPrimary = () => {
    if (document.visibilityState !== "visible") return;
    isPrimary = true;
    chrome.storage.local.set({ primaryTabId: INSTANCE_ID, primaryHeartbeat: Date.now() });
    applyPrimaryState();
    render();
  };
  window.addEventListener("focus", grabPrimary);
  document.addEventListener("visibilitychange", grabPrimary);
}
async function checkPrimary() {
  const res = await new Promise((r) => chrome.storage.local.get(["primaryTabId","primaryHeartbeat"], r));
  const now = Date.now();
  const stale = !res.primaryHeartbeat || (now - res.primaryHeartbeat) > 8000;
  // 보이는(활성) 탭은 즉시 primary 확보 → 리로드/가져오기 직후에도 위젯이 바로 뜸(옛 인스턴스 하트비트가
  //  stale 되기까지 8초 숨겨지던 문제 방지). 백그라운드 탭만 다른 primary를 양보.
  const visible = document.visibilityState === "visible";
  const was = isPrimary;
  if (res.primaryTabId === INSTANCE_ID) {
    isPrimary = true;
    chrome.storage.local.set({ primaryHeartbeat: now });
  } else if (stale || !res.primaryTabId || visible) {
    isPrimary = true;
    chrome.storage.local.set({ primaryTabId: INSTANCE_ID, primaryHeartbeat: now });
  } else isPrimary = false;
  if (was !== isPrimary) applyPrimaryState();
}
function applyPrimaryState() {
  if (!widget) return;
  if (isPrimary) {
    if (!settings.hidden) widget.classList.remove("hidden");
    if (sidePanel && settings.tweetsPanelOpen) sidePanel.style.display = "flex";
    if (stickersLayer) stickersLayer.style.display = "";
    if (restoreIcon) restoreIcon.classList.toggle("visible", settings.hidden);
    // 레이어를 다시 켠 뒤, 위젯이 접힘/숨김이면 부착 스티커는 다시 숨겨야 함
    syncAttachedStickers();
  } else {
    widget.classList.add("hidden");
    if (sidePanel) sidePanel.style.display = "none";
    if (stickersLayer) stickersLayer.style.display = "none";
    if (restoreIcon) restoreIcon.classList.remove("visible");
  }
}

// ============================================================
// 사용 시간 (활동 감지, 3초 idle → pause)
// ============================================================
let activityLastMove = 0, activityRunning = false, activityRunStart = 0;
function noteActivity() {
  const now = Date.now();
  if (!activityRunning) { activityRunning = true; activityRunStart = now; }
  activityLastMove = now;
}
function setupUsageTracker() {
  const opt = { passive: true };
  // noteActivity 자체는 가볍지만 mousemove/scroll/wheel은 초당 수백 번 발생하므로
  // 500ms 쓰로틀을 걸어 호출 횟수를 크게 줄인다 (프리징 예방).
  let lastNote = 0;
  const throttledNote = () => {
    const now = Date.now();
    if (now - lastNote < 500) return;
    lastNote = now;
    noteActivity();
  };
  ["mousemove","scroll","wheel","touchstart"].forEach((ev) =>
    document.addEventListener(ev, throttledNote, opt));
  // 저빈도 이벤트는 즉시 기록
  ["mousedown","keydown"].forEach((ev) =>
    document.addEventListener(ev, noteActivity, opt));
  window.addEventListener("focus", noteActivity);
  noteActivity();
  safeInterval(() => {
    const now = Date.now();
    if (activityRunning && (now - activityLastMove) > 3000) {
      usageSec += Math.max(0, (activityLastMove - activityRunStart) / 1000);
      activityRunning = false;
    }
    updateUsageDisplay();
  }, 500);
  safeInterval(() => {
    if (activityRunning) {
      const partial = Math.max(0, (activityLastMove - activityRunStart) / 1000);
      chrome.storage.local.set({ usageSec: usageSec + partial });
    } else saveUsage();
  }, 30000);
}
function updateUsageDisplay() {
  const el = widget?.querySelector("#xr-usage");
  if (!el) return;
  let total = usageSec;
  if (activityRunning) total += Math.max(0, (activityLastMove - activityRunStart) / 1000);
  el.textContent = formatTime(total);
}
function resetUsage() {
  if (!confirm("사용 시간을 0으로 초기화합니다.")) return;
  usageSec = 0; activityRunStart = Date.now(); activityLastMove = Date.now();
  saveUsage(); updateUsageDisplay();
}

// ============================================================
// 계정 자동 감지
// ============================================================
function detectOwnUsername() {
  const sels = [
    '[data-testid="AppTabBar_Profile_Link"]',
    'nav[role="navigation"] a[data-testid$="Profile"]',
    'a[href^="/"][role="link"][aria-label*="프로필"]',
    'a[href^="/"][role="link"][aria-label*="Profile"]',
  ];
  for (const s of sels) {
    const el = document.querySelector(s);
    const href = el?.getAttribute("href") || "";
    const m = href.match(/^\/([A-Za-z0-9_]{1,15})$/);
    if (m && !SYSTEM_PATHS.has(m[1].toLowerCase())) return m[1];
  }
  return null;
}
function setupUsernameDetection() {
  const check = () => {
    const d = detectOwnUsername();
    if (d && d !== settings.ownUsername) {
      settings.ownUsername = d; saveSettings();
      const input = widget?.querySelector("#xr-own-username");
      if (input) input.value = d;
    }
  };
  setTimeout(check, 2000);
  safeInterval(check, 8000);
}

// ============================================================
// 투두 자정 정리
// ============================================================
function cleanupCheckedTodos() {
  const today = todayKey();
  const before = todos.length;
  todos = todos.filter((t) => !t.done || t.doneDate === today);
  if (todos.length !== before) { saveTodos(); renderTodoList(); }
}
function setupTodoCleanup() {
  cleanupCheckedTodos();
  safeInterval(cleanupCheckedTodos, 60000);
  scheduleNextMidnightCleanup();
}
// 60초 폴링과 별개로, 자정 정각에 맞춰 즉시 1회 정리 (최대 60초 지연되던 것을 보완)
function scheduleNextMidnightCleanup() {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
  setTimeout(() => {
    cleanupCheckedTodos();
    scheduleNextMidnightCleanup();
  }, next - now);
}

// ============================================================
// 페이지 감지 & 수집
// ============================================================
function getPageInfo() {
  const own = (settings.ownUsername || "").toLowerCase().replace(/^@/, "");
  const path = location.pathname;
  if (/^\/notifications\/mentions\/?$/i.test(path)) return { type:"mention", target:"article" };

  // 1) URL 기반 (표준 경로 /status/id/likes) - 가장 신뢰도 높음
  const m = path.match(/^\/([^/]+)\/status\/(\d+)\/(likes|retweets|quotes)\/?$/i);
  if (m) {
    const u = m[1].toLowerCase();
    // 사용자명이 설정돼 있으면 본인 트윗만. 미설정이면 현재 트윗 소유자를 본인으로 간주하고 수집.
    if (own && u !== own) return { type:null, status:`타인 트윗(@${u})` };
    const tMap = { likes:"like", retweets:"retweet", quotes:"quote" };
    const gMap = { likes:"usercell", retweets:"usercell", quotes:"article" };
    const type = tMap[m[3].toLowerCase()];
    const dialog = (type !== "quote") ? getActiveDialog() : null;
    return { type, target:gMap[m[3].toLowerCase()], tweetId:m[2], dialog, viaDialog: !!dialog, pageOwner: u };
  }

  // 2) 모달(Dialog) 기반. 본인 트윗 상세에서 좋아요/리트윗을 클릭하면 오버레이로 목록이 뜸.
  const sm = path.match(/^\/([^/]+)\/status\/(\d+)(?:\/(likes|retweets|quotes))?/i);
  if (sm) {
    const tweetOwner = sm[1].toLowerCase();
    if (own && tweetOwner !== own) return { type:null, status:`타인 트윗(@${tweetOwner})` };

    const dialog = getActiveDialog();
    if (dialog) {
      let type = null;

      // (a) URL 접미사가 있으면 그걸 최우선 신뢰 (가장 확실)
      const suffix = sm[3] ? sm[3].toLowerCase() : null;
      if (suffix === "likes") type = "like";
      else if (suffix === "retweets") type = "retweet";
      else if (suffix === "quotes") type = "quote";

      // (b) 접미사 없으면 모달 헤더 텍스트로 관대하게 판별
      if (!type) {
        const heading = dialog.querySelector('[role="heading"]');
        const h = (heading?.textContent || "").trim();
        if (/좋아요|마음|like/i.test(h)) type = "like";
        else if (/재게시|리트윗|repost|retweet/i.test(h)) type = "retweet";
        else if (/인용|quote/i.test(h)) type = "quote";
      }

      // (c) 헤더로도 못 정하면: 본인 트윗의 모달에 UserCell이 여럿 있으면 좋아요 목록으로 간주.
      //     (본인 트윗 조건이 이미 위에서 걸러졌으므로 오수집 위험 낮음)
      if (!type) {
        const cellCount = dialog.querySelectorAll('[data-testid="UserCell"]').length;
        if (cellCount >= 1) type = "like";
      }

      if (type) {
        return { type, target: type === "quote" ? "article" : "usercell", tweetId: sm[2], viaDialog: true, dialog, pageOwner: tweetOwner };
      }
    }
  }
  return { type:null, status:null };
}
function collect() {
  const info = getPageInfo();
  updateStatus(info);
  if (!info.type) return;
  const own = (settings.ownUsername || "").toLowerCase().replace(/^@/, "");
  // 자기 자신 제외 기준: 설정된 own, 없으면 현재 페이지 트윗 소유자
  const selfName = own || (info.pageOwner || "").toLowerCase();
  const pageKey = location.pathname + "::" + info.type;
  // 모달로 감지된 경우 반드시 그 모달 안에서만 수집 (스코프 격리)
  const scope = info.dialog || null;
  // usercell: 유저셀 목록. article(인용/멘션): 실제 인원은 검증된 article 셀렉터로 모으고,
  //  article 없는 tombstone 행만 비계로 보조 추가(행 셀렉터가 0개여도 실제 인원 수집은 정상).
  const els = info.target === "usercell"
    ? findUserCells(scope)
    : findTweetArticles(scope).concat(findListRows(scope).filter((r) => !r.querySelector('article[data-testid="tweet"]') && isTombstoneRow(r)));
  console.log(`[X Ranker] collect: type=${info.type}, target=${info.target}, 요소 ${els.length}개${info.viaDialog ? " (모달)" : ""}`);
  const now = Date.now();
  const bigye = makeBigyeAssigner();  // 비계 결정론 sourceId(재수집 중복 방지, B)
  let newCount = 0;
  let extractFail = 0;
  let selfSkip = 0;
  let nameBlank = 0, avatarBlank = 0, extractOk = 0; // 필드별 결측 진단(조용한 공백 감지)
  const extracted = [];
  for (const el of els) {
    let u;
    if (info.target === "usercell") {
      u = extractUser(el) || makeBigyeUser(bigye(el, null)); // 유저셀인데 핸들 없음 → 비계
    } else if (el.matches('article[data-testid="tweet"]')) {
      u = extractUser(el) || makeBigyeUser(bigye(el, null)); // 인용/멘션 article의 작성자
    } else {
      u = makeBigyeUser(bigye(el, null)); // article 없는 tombstone 행(위에서 걸러짐) → 비계
    }
    extractOk++;
    if (u._blank?.name) nameBlank++;
    if (u._blank?.avatar) avatarBlank++;
    extracted.push(u.username + (u.profile_image_url ? "🖼" : "∅"));
    if (selfName && u.username.toLowerCase() === selfName) { selfSkip++; continue; }
    let tweetId = info.tweetId;
    if (!tweetId && info.target === "article") {
      const link = el.querySelector('a[href*="/status/"]');
      const m2 = link?.getAttribute("href")?.match(/\/status\/(\d+)/);
      if (m2) tweetId = m2[1];
    }
    if (!tweetId) tweetId = "unknown";
    // 비계는 sourceId를 키에 섞어 각각 카운트(안 그러면 __protected__로 붕괴)
    const eventKey = u.protected ? `${tweetId}:${u.sourceId}:${info.type}` : `${tweetId}:${info.type}`;
    const dedup = pageKey + "::" + u.id + "::" + eventKey;
    if (processedKeys.has(dedup)) continue;
    processedKeys.add(dedup);
    if (!interactions[u.id]) {
      interactions[u.id] = { username:u.username, name:u.name, profile_image_url:u.profile_image_url, events:{}, protected: !!u.protected };
    }
    if (u.protected) interactions[u.id].protected = true;
    if (!interactions[u.id].events) interactions[u.id].events = {};
    if (u.name) interactions[u.id].name = u.name;
    if (u.profile_image_url) interactions[u.id].profile_image_url = u.profile_image_url;
    if (!(eventKey in interactions[u.id].events)) { interactions[u.id].events[eventKey] = now; newCount++; }
  }
  console.log(`[X Ranker] 추출:[${extracted.join(", ")}] / self제외:${selfSkip} / 추출실패:${extractFail} / 신규:${newCount} / 총인원:${Object.keys(interactions).length} / selfName:"${selfName}"`);
  if (newCount > 0) {
    saveInteractions();
    render();
    updateStatus(info, newCount, els.length);
  } else {
    updateStatus(info, 0, els.length);
    // 신규 0인데 요소는 있었다면 이미 이전에 수집됨 → 그래도 render 한번
    if (els.length > 0) render();
  }
  if (els.length > 0 && extractFail === els.length) {
    console.warn(`[X Ranker] ⚠ ${els.length}개 요소에서 사용자 추출 전부 실패 - X DOM 구조 변경 가능성`);
  }
  // 필드별 결측 진단: "특정 필드만 공백"(셀렉터 깨짐)을 자동 감지해 조용히 넘어가지 않게 한다.
  if (extractOk >= 4) {
    lastFieldStats = { ok: extractOk, nameBlank, avatarBlank,
      namePct: Math.round((nameBlank / extractOk) * 100), avatarPct: Math.round((avatarBlank / extractOk) * 100) };
    if (nameBlank / extractOk > 0.5) {
      console.warn(`[X Ranker] ⚠ 이름(표시명) 결측 ${lastFieldStats.namePct}% (${nameBlank}/${extractOk}) - X 이름 DOM 위치 변경 의심(핸들·아바타는 정상일 수 있음)`);
    }
  }

  if (info.tweetId) {
    tweetStats[info.tweetId] = tweetStats[info.tweetId] || {};
    const key = info.type === "like" ? "like_count" : info.type === "retweet" ? "retweet_count" : info.type === "quote" ? "quote_count" : null;
    if (key) {
      // 유니크 사용자 수만큼만 (els.length 대신 실제 추출된 유저)
      tweetStats[info.tweetId][key] = Math.max(tweetStats[info.tweetId][key] || 0, els.length);
      saveTweetStats();
      renderSidePanel();
    }
  }
  // 인장 보강: 방금 수집한 사용자 중 인장이 비어 있으면, X가 이미지를 로드할
  // 시간을 준 뒤 화면에서 인장만 다시 긁어 채운다. (수집 순간엔 인장이 지연 로딩 중일 수 있음)
  scheduleAvatarBackfill(els, scope, info.target);
}
let avatarBackfillTimers = [];
// 여러 단계로 나눠 재시도 + 원래 캡처했던 요소가 화면에서 사라져도(가상 스크롤로 DOM 재활용/제거)
// 같은 스코프를 다시 스캔해 username으로 매칭시켜 보강한다.
function scheduleAvatarBackfill(els, scope, target) {
  if (!els || els.length === 0) return;
  for (const t of avatarBackfillTimers) clearTimeout(t);
  avatarBackfillTimers = [];

  const usernames = new Set();
  for (const el of els) {
    try { const u = extractUser(el); if (u) usernames.add(u.username.toLowerCase()); } catch {}
  }

  const attempt = () => {
    let filled = 0;
    // 1) 원래 캡처한 요소들에서 재추출
    for (const el of els) {
      let u;
      try { u = extractUser(el); } catch { u = null; }
      if (!u || !u.profile_image_url) continue;
      const rec = interactions[u.id];
      if (rec && !rec.profile_image_url) { rec.profile_image_url = u.profile_image_url; filled++; }
    }
    // 2) 같은 스코프를 다시 스캔해 아직 채워지지 않은 사용자만 username으로 매칭 보강
    if (usernames.size > 0) {
      const liveEls = target === "usercell" ? findUserCells(scope) : findTweetArticles(scope);
      for (const el of liveEls) {
        let u;
        try { u = extractUser(el); } catch { u = null; }
        if (!u || !u.profile_image_url) continue;
        if (!usernames.has(u.username.toLowerCase())) continue;
        const rec = interactions[u.id];
        if (rec && !rec.profile_image_url) { rec.profile_image_url = u.profile_image_url; filled++; }
      }
    }
    if (filled > 0) {
      console.log(`[X Ranker] 인장 보강: ${filled}명 채움`);
      saveInteractions();
      render();
    }
  };
  for (const delay of [800, 1800, 3500]) {
    avatarBackfillTimers.push(setTimeout(attempt, delay));
  }
}
let lastFieldStats = null; // 최근 collect의 필드별 결측 통계(xrDebug 노출용)
let lastCollectRun = 0, collectQueued = false;
function scheduleCollect(minDelay = 500) {
  if (collectQueued) return;
  collectQueued = true;
  const wait = Math.max(minDelay, 1500 - (Date.now() - lastCollectRun));
  setTimeout(() => {
    collectQueued = false;
    lastCollectRun = Date.now();
    collect();
  }, wait);
}
function setupObservers() {
  // URL 변경 감지: 옵저버 대신 가벼운 폴링(700ms)으로 처리.
  // (매 DOM 변경마다 실행되던 옵저버를 제거해 부하를 크게 줄임)
  safeInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      processedKeys.clear();
      lastCollectRun = 0;
      collectQueued = false;
      scheduleCollect(500);
    }
  }, 700);

  // DOM 변경 감지 - 디바운스로 감싸 옵저버 콜백 폭주를 흡수.
  // X는 스크롤/타이핑 시 DOM이 초당 수백 번 바뀌므로, 콜백에서 바로 작업하면
  // 메인 스레드가 막혀 트위터가 멈춘다. 콜백은 타이머만 세팅하고 실제 작업은
  // 마지막 변경 후 600ms가 지났을 때 한 번만 실행한다.
  let domDebounce = null;
  const observer = new MutationObserver(() => {
    if (!extAlive()) { try { observer.disconnect(); } catch {} return; } // 컨텍스트 무효화 → 옵저버 정리
    if (domDebounce) return;              // 이미 예약돼 있으면 아무것도 안 함 (초경량)
    domDebounce = setTimeout(() => {
      domDebounce = null;
      // 수집 페이지일 때만 실제 수집을 예약 (그 외엔 즉시 반환)
      const info = getPageInfo();
      if (info.type) scheduleCollect(500);
    }, 600);
  });
  observer.observe(document.body, { subtree: true, childList: true });

  // 주기적 폴백 - observer가 놓쳐도 3초마다 수집 시도 (수집 페이지일 때만 실제 동작)
  safeInterval(() => {
    const info = getPageInfo();
    if (info.type) scheduleCollect(300);
  }, 3000);

  scheduleCollect(800);
}
function setupMessageListener() {
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.action === "autoProgress") setProgress(msg.message);
    else if (msg.action === "autoComplete") {
      autoRunning = false;
      stopAutoPoll();
      const msgText = msg.message || "완료";
      setProgress(msgText);
      updateAutoButton();
      chrome.storage.local.get(["interactions","tweetStats"], (res) => {
        if (res.interactions) interactions = migrateInteractions(res.interactions);
        if (res.tweetStats) tweetStats = res.tweetStats;
        render(); renderSidePanel();
      });
      showCompletionModal(msgText, msg.detail); // 완료 창(진단 포함)
      // 성공 메시지는 잠시 후 지우고, 오류(✗)는 사용자가 원인을 볼 수 있게 더 오래 유지
      const isError = /^✗/.test(msgText);
      setTimeout(() => setProgress(""), isError ? 15000 : 5000);
    }
    return false;
  });
}
function setupStorageListener() {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.settings) {
      if (saveSettingsInFlight) return; // 자기가 방금 저장한 건 무시 (activeTab 등 상태 꼬임 방지)
      const nv = changes.settings.newValue;
      if (nv) {
        settings = mergeDefaults(DEFAULTS, nv);
        applyState();
        renderBanner();
        renderThemePicker();
        renderStickers();
        render();
      }
    }
    // 다른 탭에서 전체 리셋(새로고침/전체리셋)을 실행했음을 알리는 명시적 신호.
    // interactions의 빈 객체 저장은 아래에서 무시되므로, 진짜 리셋 의도를 이 신호로 구분해 전파한다.
    if (changes.resetSignal && !saveIntInFlight) {
      interactions = {};
      tweetStats = changes.tweetStats ? (changes.tweetStats.newValue || {}) : tweetStats;
      processedKeys.clear();
      render();
      renderSidePanel();
    }
    if (changes.interactions) {
      if (saveIntInFlight) return;
      const nv = changes.interactions.newValue || {};
      // ⚠ 빈 객체가 와도 현재 메모리를 지우지 않는다.
      //   (다른 탭/타이밍이 순간적으로 빈 값을 저장해도 내 수집 데이터가 날아가면 안 됨.
      //    명시적 초기화는 resetSignal로 별도 전파됨)
      if (Object.keys(nv).length === 0) return;
      for (const uid in nv) {
        if (!interactions[uid]) {
          interactions[uid] = nv[uid];
          if (!interactions[uid].events) interactions[uid].events = {};
        } else {
          if (nv[uid].events) {
            interactions[uid].events = interactions[uid].events || {};
            Object.assign(interactions[uid].events, nv[uid].events);
          }
          if (nv[uid].name) interactions[uid].name = nv[uid].name;
          if (nv[uid].profile_image_url) interactions[uid].profile_image_url = nv[uid].profile_image_url;
        }
      }
      render(); renderGraphPanel();
    }
    if (changes.tweetStats) { tweetStats = changes.tweetStats.newValue || {}; renderSidePanel(); renderGraphPanel(); }
    if (changes.stickers) { stickers = changes.stickers.newValue || []; renderStickers(); }
    if (changes.todos) {
      if (saveTodosInFlight) return;
      todos = changes.todos.newValue || [];
      renderTodoList();
    }
  });
}

// ============================================================
// 위젯 생성
// ============================================================
function createWidget() {
  document.getElementById("x-ranker-widget")?.remove();
  widget = document.createElement("div");
  widget.id = "x-ranker-widget";
  widget.innerHTML = `
    <div class="xr-titlebar" id="xr-header">
      <span class="xr-title" id="xr-title-text">${escapeHtml(settings.customTitle || DEFAULT_TITLE)}</span>
      <span class="xr-usage-time">사용 시간 <span id="xr-usage">00:00:00</span></span>
      <button class="xr-mini-btn" data-action="reset-time" title="사용시간 리셋">⟲</button>
      <span class="xr-titlebar-spacer"></span>
      <button class="xr-mini-btn" data-action="hide-widget" title="위젯 숨기기">－</button>
      <button class="xr-mini-btn" data-action="collapse" title="접기">▴</button>
      <button class="xr-mini-btn" data-action="settings" title="설정">⚙</button>
    </div>

    <div class="xr-toolbar">
      <button class="xr-btn xr-btn-primary" data-action="auto" id="xr-btn-auto">시작</button>
      <button class="xr-btn" data-action="refresh" title="집계 리셋+재수집">새로고침</button>
      <button class="xr-btn" data-action="theme-picker">테마 ▾</button>
      <button class="xr-btn" data-action="toggle-side">인기글</button>
      <button class="xr-btn" data-action="toggle-graph">그래프</button>
      <button class="xr-btn" data-action="add-sticker" title="스티커 추가">스티커＋</button>
    </div>

    <div class="xr-progress-banner" id="xr-progress-banner" style="display:none;"></div>

    <div class="xr-theme-picker" id="xr-theme-picker">
      <div class="xr-theme-grid" id="xr-theme-grid"></div>
      <div class="xr-custom-controls">
        <div class="xr-custom-row">
          <label>베이스</label>
          <label style="display:flex;align-items:center;gap:4px;flex:none;cursor:pointer">
            <input type="radio" name="xr-custom-base" value="light" ${settings.customTheme.base !== "dark" ? "checked" : ""}> 밝게
          </label>
          <label style="display:flex;align-items:center;gap:4px;flex:1;cursor:pointer">
            <input type="radio" name="xr-custom-base" value="dark" ${settings.customTheme.base === "dark" ? "checked" : ""}> 어둡게
          </label>
        </div>
        <div class="xr-custom-row">
          <label>글자색</label>
          <input type="color" id="xr-custom-fg" value="${escapeAttr(settings.customTheme.fg)}">
          <span style="opacity:0.7;flex:1">${escapeHtml(settings.customTheme.fg)}</span>
        </div>
        <div class="xr-custom-row">
          <label>강조색</label>
          <input type="color" id="xr-custom-accent" value="${escapeAttr(customAccent(settings.customTheme))}">
          <span style="opacity:0.7;flex:1">${escapeHtml(customAccent(settings.customTheme))}</span>
        </div>
        <div class="xr-custom-row">
          <label>배경색</label>
          <input type="color" id="xr-custom-bg" value="${escapeAttr(settings.customTheme.bg)}">
          <span style="opacity:0.7;flex:1">${escapeHtml(settings.customTheme.bg)}</span>
        </div>
        <div class="xr-custom-row">
          <label>배경 투명도</label>
          <input type="range" id="xr-custom-opacity" min="0" max="100" value="${settings.customTheme.opacity}">
          <span class="xr-opacity-val" id="xr-opacity-val">${settings.customTheme.opacity}%</span>
        </div>
        <div class="xr-custom-row">
          <label>배경 이미지</label>
          <input type="file" id="xr-custom-bgimg-input" accept="image/*" style="display:none;">
          <button class="xr-file-btn" data-action="pick-bg-image">${settings.customTheme.bgImage ? "변경" : "이미지 선택"}</button>
          ${settings.customTheme.bgImage ? '<button class="xr-file-btn" data-action="adjust-bg-image">조절</button>' : ''}
          ${settings.customTheme.bgImage ? '<button class="xr-file-btn" data-action="clear-bg-image">제거</button>' : ''}
        </div>
      </div>
      <div class="xr-preset-section">
        <h5>테마 프리셋</h5>
        <div class="xr-preset-list" id="xr-preset-list"></div>
        <div class="xr-preset-save">
          <input type="text" id="xr-preset-name" placeholder="프리셋 이름 후 저장">
          <button class="xr-file-btn" data-action="save-preset">저장</button>
        </div>
      </div>
    </div>

    <div class="xr-banner" id="xr-banner"></div>

    <div class="xr-notebook" id="xr-notebook">
      <button class="xr-section-toggle" data-action="toggle-notebook">▾ 메모 / 할 일</button>
      <div class="xr-section-content">
        <button class="xr-memo-toolbar-toggle" data-action="toggle-memo-toolbar">서식 도구 ▾</button>
        <div class="xr-memo-toolbar" id="xr-memo-toolbar">
          <button data-cmd="bold" title="굵게"><b>B</b></button>
          <button data-cmd="italic" title="기울임"><i>I</i></button>
          <button data-cmd="underline" title="밑줄"><u>U</u></button>
          <button data-cmd="strikethrough" title="취소선"><s>S</s></button>
          <span class="divider"></span>
          <span class="color-group">
            <span class="color-label">글자</span>
            <input type="color" id="xr-memo-fg-picker" value="#ff6b8b" title="글자색 (바로 적용)">
          </span>
          <span class="color-group">
            <span class="color-label">배경</span>
            <input type="color" id="xr-memo-bg-picker" value="#ffffcc" title="배경색 (바로 적용)">
            <button data-cmd="bg-transparent" title="배경 투명" style="min-width:auto;padding:2px 5px;">투명</button>
          </span>
          <span class="divider"></span>
          <button data-cmd="wrap-token" title="토큰 스타일">#태그</button>
          <button data-cmd="clear-selection" title="선택 서식 지움">지움</button>
        </div>
        <div class="xr-memo" id="xr-memo" contenteditable="true" placeholder="메모..."></div>

        <div class="xr-todo-progress" id="xr-todo-progress">
          <div class="xr-todo-progress-label">
            <span id="xr-todo-progress-text">진행: 0/0 (0%)</span>
            <button class="xr-mini-btn" data-action="toggle-completed-todos">${settings.showCompletedTodos ? "완료 숨기기" : "완료 보이기"}</button>
          </div>
          <div class="xr-todo-progress-bar"><div class="xr-todo-progress-fill" id="xr-todo-progress-fill" style="width:0%"></div></div>
        </div>

        <div class="xr-todo-add">
          <input type="text" id="xr-todo-input" placeholder="할 일 추가 후 Enter">
        </div>
        <ul class="xr-todo-list" id="xr-todo-list"></ul>
      </div>
    </div>

    <div class="xr-body" id="xr-body">
      <button class="xr-ranking-toggle" data-action="toggle-ranking">▾ 랭킹</button>
      <div class="xr-ranking-content">
        <div class="xr-filter-group">
          <div class="xr-tabs" id="xr-tabs"></div>
          <div class="xr-period" id="xr-period"></div>
        </div>
        <div class="xr-list" id="xr-list"></div>
        <div class="xr-status">
          <div id="xr-page-status">페이지 감지 대기</div>
          <div id="xr-count-status">0명 수집됨</div>
        </div>
        <div class="xr-progress" id="xr-progress" style="display:none;"></div>
      </div>
    </div>

    <div class="xr-settings" id="xr-settings"></div>

    <div class="xr-resize-handles">
      <div class="xr-rh xr-rh-n"  data-edges="n"></div>
      <div class="xr-rh xr-rh-s"  data-edges="s"></div>
      <div class="xr-rh xr-rh-e"  data-edges="e"></div>
      <div class="xr-rh xr-rh-w"  data-edges="w"></div>
      <div class="xr-rh xr-rh-ne" data-edges="ne"></div>
      <div class="xr-rh xr-rh-nw" data-edges="nw"></div>
      <div class="xr-rh xr-rh-se" data-edges="se"></div>
      <div class="xr-rh xr-rh-sw" data-edges="sw"></div>
    </div>
  `;
  document.body.appendChild(widget);

  if (settings.pos.x !== null && settings.pos.y !== null) {
    widget.style.left = settings.pos.x + "px";
    widget.style.top = settings.pos.y + "px";
    widget.style.right = "auto";
  }
  if (settings.size.w) widget.style.width = settings.size.w + "px";
  if (settings.size.h) widget.style.height = settings.size.h + "px";
  if (settings.hidden) widget.classList.add("hidden");

  renderThemePicker();
  renderPresets();
  renderPeriodTabs();
  renderBanner();
  renderNotebook();
  renderSettings();
  bindEvents();
  applyState();
  updateUsageDisplay();
  setupResizeHandles(widget);
}

// ============================================================
// 이벤트 바인딩
// ============================================================
function bindEvents() {
  // 위젯을 클릭(=이 탭을 보고 있음)하는데 primary가 아니면 즉시 회수.
  // 랭킹 프로필을 새 탭으로 연 뒤 돌아오면 새 탭이 primary를 가져가, 첫 접기/펼치기가
  //  applyState의 `!isPrimary`에 막혀 여러 번 클릭해야 펼쳐지던 문제를 방지(첫 클릭에 회수).
  widget.addEventListener("mousedown", () => {
    if (document.visibilityState === "visible" && !isPrimary) {
      isPrimary = true;
      try { chrome.storage.local.set({ primaryTabId: INSTANCE_ID, primaryHeartbeat: Date.now() }); } catch {}
      applyPrimaryState();
    }
  }, true);
  widget.addEventListener("click", (e) => {
    const action = e.target.closest("[data-action]")?.dataset.action;
    if (action) handleAction(action, e);
    const tab = e.target.closest(".xr-tab")?.dataset.cat;
    if (tab) { settings.activeTab = tab; saveSettings(); render(); }
    const period = e.target.closest(".xr-period-btn")?.dataset.period;
    if (period) { settings.period = period; saveSettings(); render(); renderSidePanel(); }
    const theme = e.target.closest(".xr-theme-btn")?.dataset.theme;
    if (theme) { settings.theme = theme; saveSettings(); applyState(); renderThemePicker(); }
  });

  const memoEl = widget.querySelector("#xr-memo");
  memoEl.innerHTML = memoHtml;
  memoEl.addEventListener("input", () => { memoHtml = memoEl.innerHTML; saveMemo(); });
  memoEl.addEventListener("paste", (e) => {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData("text");
    document.execCommand("insertText", false, text);
  });

  // 메모 툴바 - 선택 영역 보존이 핵심
  const toolbar = widget.querySelector("#xr-memo-toolbar");
  const fgPicker = widget.querySelector("#xr-memo-fg-picker");
  const bgPicker = widget.querySelector("#xr-memo-bg-picker");

  // 메모 안에서 마지막 선택 range를 계속 저장
  let savedRange = null;
  const saveRange = () => {
    const sel = window.getSelection();
    if (sel.rangeCount > 0) {
      const r = sel.getRangeAt(0);
      // 선택이 메모 안에 있을 때만 저장
      if (memoEl.contains(r.commonAncestorContainer)) savedRange = r.cloneRange();
    }
  };
  const restoreRange = () => {
    if (!savedRange) { memoEl.focus(); return false; }
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(savedRange);
    return true;
  };
  memoEl.addEventListener("keyup", saveRange);
  memoEl.addEventListener("mouseup", saveRange);
  memoEl.addEventListener("focus", saveRange);
  document.addEventListener("selectionchange", () => {
    if (document.activeElement === memoEl) saveRange();
  });

  // ⭐ 툴바 버튼/피커에 mousedown preventDefault → 클릭해도 메모 선택이 사라지지 않음
  toolbar.addEventListener("mousedown", (e) => {
    // color input은 클릭 후 값 변경해야 하므로 preventDefault 안 함(포커스만 유지)
    if (e.target.tagName === "INPUT") return;
    e.preventDefault(); // 버튼 클릭 시 포커스/선택 유지
  });

  const runCmd = (useCss, fn) => {
    memoEl.focus();
    restoreRange();
    try { document.execCommand("styleWithCSS", false, useCss); } catch {}
    fn();
    memoHtml = memoEl.innerHTML;
    saveMemo();
    saveRange();
  };

  fgPicker.addEventListener("input", () => {
    runCmd(true, () => document.execCommand("foreColor", false, fgPicker.value));
  });
  bgPicker.addEventListener("input", () => {
    runCmd(true, () => document.execCommand("hiliteColor", false, bgPicker.value));
  });

  toolbar.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn || !btn.dataset.cmd) return;
    const cmd = btn.dataset.cmd;
    if (["bold","italic","underline","strikethrough"].includes(cmd)) {
      // 태그(<b><i><u>) 방식이 가장 확실하게 렌더됨
      runCmd(false, () => document.execCommand(cmd, false, null));
    } else if (cmd === "bg-transparent") {
      runCmd(true, () => document.execCommand("hiliteColor", false, "transparent"));
    } else if (cmd === "wrap-token") {
      runCmd(false, () => wrapSelectionAsToken());
    } else if (cmd === "clear-selection") {
      runCmd(false, () => clearSelectionFormat());
    }
  });

  widget.querySelector("#xr-todo-input").addEventListener("keydown", (e) => {
    // 한글 등 IME 조합 확정 Enter는 무시 (조합 중 글자가 잘리거나 중복 추가되는 것 방지)
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      const txt = e.target.value.trim();
      if (txt) {
        todos.push({ id: genId(), text: txt, done: false });
        e.target.value = "";
        saveTodos(); renderTodoList();
      }
    }
  });
  widget.querySelector("#xr-todo-list").addEventListener("click", (e) => {
    const li = e.target.closest("li");
    if (!li) return;
    const id = li.dataset.id;  // 문자열로 비교 (부동소수점 변환 오차 방지)
    const item = todos.find((t) => String(t.id) === id);
    if (!item) return;
    if (e.target.classList.contains("xr-todo-del")) {
      todos = todos.filter((t) => String(t.id) !== id);
    } else if (e.target.tagName === "INPUT" || e.target.classList.contains("xr-todo-text")) {
      item.done = !item.done;
      if (item.done) item.doneDate = todayKey(); else delete item.doneDate;
    } else return;
    saveTodos(); renderTodoList();
  });

  // 커스텀 색상
  const fgIn = widget.querySelector("#xr-custom-fg");
  const accentIn = widget.querySelector("#xr-custom-accent");
  const bgIn = widget.querySelector("#xr-custom-bg");
  const opIn = widget.querySelector("#xr-custom-opacity");
  const onCustom = () => {
    settings.customTheme.fg = fgIn.value;
    settings.customTheme.accent = accentIn.value;
    settings.customTheme.bg = bgIn.value;
    settings.customTheme.opacity = parseInt(opIn.value);
    const baseSel = widget.querySelector('input[name="xr-custom-base"]:checked');
    settings.customTheme.base = baseSel ? baseSel.value : "light";
    settings.theme = "custom";
    widget.querySelector("#xr-opacity-val").textContent = settings.customTheme.opacity + "%";
    fgIn.nextElementSibling.textContent = fgIn.value;
    accentIn.nextElementSibling.textContent = accentIn.value;
    bgIn.nextElementSibling.textContent = bgIn.value;
    saveSettings(); applyState(); renderThemePicker();
  };
  fgIn.addEventListener("input", onCustom);
  accentIn.addEventListener("input", onCustom);
  bgIn.addEventListener("input", onCustom);
  opIn.addEventListener("input", onCustom);
  widget.querySelectorAll('input[name="xr-custom-base"]').forEach((r) => r.addEventListener("change", onCustom));

  widget.querySelector("#xr-custom-bgimg-input")?.addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      settings.customTheme.bgImage = r.result; // 테마 무관 적용(applyState→applyBgImage)
      saveSettings(); applyState(); renderThemePicker();
    };
    r.readAsDataURL(f);
  });

  setupDrag(widget.querySelector("#xr-header"), widget, (pos) => { settings.pos = pos; saveSettings(); syncAttachedStickers(); }, syncAttachedStickers);
}

// 토큰 래핑 (선택 텍스트만)
function wrapSelectionAsToken() {
  const sel = window.getSelection();
  if (sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  const text = range.toString();
  if (!text) return;
  const span = document.createElement("span");
  span.className = "xr-token";
  span.textContent = text;
  range.deleteContents();
  range.insertNode(span);
  range.setStartAfter(span);
  range.setEndAfter(span);
  sel.removeAllRanges();
  sel.addRange(range);
}
// 선택 영역 서식만 제거 (선택과 겹치는 토큰만 언랩)
function clearSelectionFormat() {
  const sel = window.getSelection();
  if (sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  if (range.collapsed) return;

  // execCommand removeFormat은 선택 영역만 처리
  document.execCommand("removeFormat");

  // 선택과 겹치는 xr-token만 언랩
  const memoEl = widget.querySelector("#xr-memo");
  const tokens = memoEl.querySelectorAll(".xr-token");
  tokens.forEach((tok) => {
    if (range.intersectsNode(tok)) {
      const txt = document.createTextNode(tok.textContent);
      tok.replaceWith(txt);
    }
  });
}

// ============================================================
// 액션 핸들러
// ============================================================
function handleAction(action, e) {
  switch (action) {
    case "collapse": toggleCollapse(); break;
    case "settings": toggleSettings(); break;
    case "reset-time": resetUsage(); break;
    case "auto": autoRunning ? stopAuto() : startAuto(e && e.shiftKey); break;
    case "refresh": refreshCollect(); break;
    case "theme-picker":
      settings.themePickerOpen = !settings.themePickerOpen;
      saveSettings();
      widget.querySelector("#xr-theme-picker").classList.toggle("open", settings.themePickerOpen);
      syncAttachedStickers(); // 테마 창 열림/닫힘 시 부착 스티커 숨김/표시
      break;
    case "toggle-side": toggleSidePanel(); break;
    case "toggle-graph": toggleGraphPanel(); break;
    case "toggle-notebook":
      settings.notebookOpen = !settings.notebookOpen;
      saveSettings();
      widget.querySelector("#xr-notebook").classList.toggle("open", settings.notebookOpen);
      syncAttachedStickers(); // 메모/할일 접힘/펼침 → 위젯 크기 변화에 맞춰 스티커 위치 갱신
      break;
    case "toggle-memo-toolbar":
      settings.memoToolbarOpen = !settings.memoToolbarOpen;
      saveSettings();
      widget.querySelector("#xr-memo-toolbar").classList.toggle("open", settings.memoToolbarOpen);
      break;
    case "toggle-ranking":
      settings.rankCollapsed = !settings.rankCollapsed;
      saveSettings();
      widget.querySelector("#xr-body").classList.toggle("rank-collapsed", settings.rankCollapsed);
      widget.querySelector('[data-action="toggle-ranking"]').textContent = settings.rankCollapsed ? "▸ 랭킹" : "▾ 랭킹";
      syncAttachedStickers(); // 랭킹 접힘/펼침 → 위젯 크기 변화에 맞춰 스티커 위치 갱신
      break;
    case "toggle-completed-todos":
      settings.showCompletedTodos = !settings.showCompletedTodos;
      saveSettings();
      renderTodoList();
      e.target.textContent = settings.showCompletedTodos ? "완료 숨기기" : "완료 보이기";
      break;
    case "banner-upload": widget.querySelector("#xr-banner-input")?.click(); break;
    case "banner-remove":
      if (confirm("배너 이미지를 제거할까요?")) {
        settings.bannerImage = ""; settings.bannerZoom = 100;
        settings.bannerOffsetX = 0; settings.bannerOffsetY = 0;
        saveSettings(); renderBanner();
      }
      break;
    case "banner-toggle-lock":
      settings.bannerLocked = !settings.bannerLocked;
      saveSettings(); renderBanner();
      break;
    case "banner-zoom-in":
      settings.bannerZoom = Math.min(400, settings.bannerZoom + 10);
      saveSettings(); applyBannerZoom();
      break;
    case "banner-zoom-out":
      settings.bannerZoom = Math.max(10, settings.bannerZoom - 10);
      saveSettings(); applyBannerZoom();
      break;
    case "add-banner-text": addBannerText(); break;
    case "settings-close": toggleSettings(); break;
    case "settings-save": saveSettingsFromForm(); break;
    case "data-reset": if (confirm("배경·배너·스티커·테마·위젯 위치·투두·메모·사용시간·랭킹 등 모든 데이터를 삭제하고 초기 상태로 되돌립니다. 되돌릴 수 없습니다. 계속할까요?")) resetAllData(); break;
    case "data-export": exportData(); break;
    case "data-import": importData(); break;
    case "pick-bg-image": widget.querySelector("#xr-custom-bgimg-input")?.click(); break;
    case "adjust-bg-image": openBgAdjust(); break;
    case "clear-bg-image":
      settings.customTheme.bgImage = "";
      saveSettings(); applyState(); renderThemePicker();
      document.getElementById("xr-bg-adjust")?.remove();
      break;
    case "save-preset": saveThemePreset(); break;
    case "add-sticker": addSticker(); break;
    case "hide-widget":
      settings.hidden = true; saveSettings();
      widget.classList.add("hidden");
      restoreIcon?.classList.add("visible");
      syncAttachedStickers(); // 위젯 숨김 시 부착 스티커도 함께 숨김
      break;
  }
}

// ============================================================
// 테마 상태
// ============================================================
function applyState() {
  const themeCls = THEMES.map((t) => "theme-" + t.key);
  for (const el of [widget, sidePanel, stickersLayer, graphPanel].filter(Boolean))
    el.classList.remove(...themeCls, "theme-custom", "base-light", "base-dark");
  if (settings.theme === "custom") {
    // 커스텀은 밝은/어두운 유리 베이스를 base-* 클래스로 선택(유리막·그림자 방향이 달라짐)
    const baseCls = "base-" + (settings.customTheme.base === "dark" ? "dark" : "light");
    for (const el of [widget, sidePanel, stickersLayer, graphPanel].filter(Boolean)) el.classList.add("theme-custom", baseCls);
    applyCustomTheme();
  } else {
    for (const el of [widget, sidePanel, stickersLayer, graphPanel].filter(Boolean)) el.classList.add("theme-" + settings.theme);
    clearCustomTheme();
  }
  widget.classList.toggle("collapsed", settings.collapsed);
  widget.classList.toggle("hidden", settings.hidden || !isPrimary);
  widget.querySelector('[data-action="collapse"]').textContent = settings.collapsed ? "▾" : "▴";
  widget.querySelector("#xr-theme-picker").classList.toggle("open", settings.themePickerOpen);
  widget.querySelector("#xr-notebook").classList.toggle("open", settings.notebookOpen);
  widget.querySelector("#xr-memo-toolbar").classList.toggle("open", settings.memoToolbarOpen);
  widget.querySelector("#xr-body").classList.toggle("rank-collapsed", settings.rankCollapsed);
  widget.querySelector('[data-action="toggle-ranking"]').textContent = settings.rankCollapsed ? "▸ 랭킹" : "▾ 랭킹";
  const titleEl = widget.querySelector("#xr-title-text");
  if (titleEl) titleEl.textContent = settings.customTitle || DEFAULT_TITLE;
  if (restoreIcon) restoreIcon.classList.toggle("visible", settings.hidden && isPrimary);
  applyBgImage(); // 배경 이미지: 테마 무관 항상 적용
  // 위젯 접기/숨김 등으로 크기가 바뀌면 부착 스티커도 위치 갱신
  setTimeout(() => { try { syncAttachedStickers(); } catch {} }, 0);
}
// 강조색(accent)은 글자색(fg)과 별개. 테두리/호버/보조배경은 accent에서 파생한다.
//  예전엔 accent를 fg로 묶어놔 "글자=슬레이트, 강조=세이지" 같은 배색을 만들 수 없었다.
function customAccent(c) { return c.accent || c.fg; }
function applyCustomTheme() {
  const c = settings.customTheme;
  const hasBg = !!c.bgImage;
  const ac = customAccent(c);
  // 배경 이미지 있으면 accent-bg는 50% 불투명
  const accentBg = hasBg ? hexToRgba(ac, 0.5) : ac;
  // 어두운 베이스는 카드(surface)를 배경보다 살짝 밝게 해 카드가 떠 보이게 한다(라이트는 배경 그대로).
  const surface = c.base === "dark" ? shadeHex(c.bg, 0.10) : c.bg;
  for (const t of [widget, sidePanel, stickersLayer, graphPanel].filter(Boolean)) {
    t.style.setProperty("--xr-bg", hexToRgba(c.bg, c.opacity/100));
    t.style.setProperty("--xr-fg", c.fg);
    t.style.setProperty("--xr-accent", ac);
    t.style.setProperty("--xr-accent-bg", accentBg);
    t.style.setProperty("--xr-bg-solid", c.bg);
    t.style.setProperty("--xr-surface", surface);
    t.style.setProperty("--xr-muted", hexToRgba(c.fg, 0.65));
    t.style.setProperty("--xr-border", hexToRgba(ac, 0.15));
    t.style.setProperty("--xr-border-dark", hexToRgba(ac, 0.3));
    t.style.setProperty("--xr-hover", hexToRgba(ac, 0.14));
    t.style.setProperty("--xr-secondary-bg", hexToRgba(ac, 0.08));
  }
}
// 배경 이미지: 위젯 '자신의' 배경에 직접 적용(테마 무관). backdrop-filter가 음수 z-index 레이어를
//  숨기던 문제를 피하려 레이어 방식을 버리고 직접 적용 + 배경 있을 때 backdrop-blur는 끈다. applyState에서 호출.
function applyBgImage() {
  if (!widget) return;
  const c = settings.customTheme || {};
  // 옛 레이어 방식 잔재 제거(있으면). backdrop-filter가 음수 z-index 자식을 숨겨 안 보였음.
  widget.querySelector(":scope > #xr-bg-layer")?.remove();
  if (c.bgImage) {
    // 가독성 오버레이: 배경 위에 반투명 막을 겹쳐 은은하게(배너와 안 겹치고 글자 가독성↑).
    //  밝은 테마/베이스면 흰 막, 어두운 쪽이면 검은 막.
    const light = settings.theme === "light"
      || (settings.theme === "custom" && (c.base ? c.base === "light" : isLightColor(c.bg)));
    const ov = light ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.45)";
    // 위젯 '자신의' 배경(그라디언트 오버레이 + 이미지)에 직접 적용 → backdrop-filter가 자기 배경은 안 가림.
    //  ⚠ 대용량 data URL이라 이 지정은 무거움(재디코드) → 크기/위치만 바꿀 땐 updateBgTransform() 사용.
    widget.style.backgroundImage = `linear-gradient(${ov}, ${ov}), url(${c.bgImage})`;
    widget.style.backgroundRepeat = "no-repeat";
    // 배경 이미지가 흐려지지 않게 위젯 backdrop-blur는 끔(콘텐츠 영역은 자체 배경 유지)
    widget.style.backdropFilter = "none";
    widget.style.webkitBackdropFilter = "none";
    updateBgTransform(); // 크기/위치 적용
  } else {
    widget.style.backgroundImage = "";
    widget.style.backdropFilter = "";
    widget.style.webkitBackdropFilter = "";
  }
}
// 크기/위치'만' 갱신(이미지 URL 재지정 없음 → 재디코드 안 함). 줌 슬라이더/위치 드래그의 연속 갱신용.
function bgSizeValue(c) { const zoom = c.bgZoom || 100; return zoom === 100 ? "cover" : `${zoom}%`; } // 100=꽉 채움(cover), 그 외 줌
function updateBgTransform() {
  if (!widget) return;
  const c = settings.customTheme || {};
  if (!c.bgImage) return;
  const ox = c.bgOffsetX || 0, oy = c.bgOffsetY || 0;
  widget.style.backgroundSize = bgSizeValue(c);
  widget.style.backgroundPosition = `calc(50% + ${ox}px) calc(50% + ${oy}px)`;
}
// 배경 이미지 조절 큰 창: 미리보기에서 드래그로 위치 이동 + 슬라이더로 확대 + 초기화.
function openBgAdjust() {
  document.getElementById("xr-bg-adjust")?.remove();
  const c = settings.customTheme;
  const el = document.createElement("div");
  el.id = "xr-bg-adjust";
  el.className = "theme-" + (settings.theme === "custom" ? "custom" : settings.theme);
  el.innerHTML = `
    <div class="xr-bga-head" id="xr-bga-head"><span>배경 이미지 조절</span><button class="xr-mini-btn" data-bga="close">닫기</button></div>
    <div class="xr-bga-body">
      <div class="xr-bga-preview" id="xr-bga-preview" title="드래그해서 위치 이동"></div>
      <div class="xr-bga-row"><span>확대</span>
        <input type="range" id="xr-bga-zoom" min="100" max="400" value="${c.bgZoom || 100}">
        <span class="xr-bga-val" id="xr-bga-zoomval">${c.bgZoom || 100}%</span>
      </div>
      <div class="xr-bga-row"><small>미리보기를 드래그해 위치를 옮기세요</small>
        <button class="xr-bga-btn" data-bga="reset">초기화</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  if (settings.theme === "custom") applyCustomThemeTo(el);
  const r = widget.getBoundingClientRect();
  el.style.left = Math.max(6, Math.min(window.innerWidth - 250, r.right + 8)) + "px";
  el.style.top = Math.max(6, r.top) + "px";
  const preview = el.querySelector("#xr-bga-preview");
  const zoomInput = el.querySelector("#xr-bga-zoom");
  const zoomVal = el.querySelector("#xr-bga-zoomval");
  // 미리보기 이미지 URL은 '열 때 1회만' 지정(대용량 data URL 재지정 방지) → 이후엔 크기/위치만 갱신.
  preview.style.backgroundImage = `url(${c.bgImage})`;
  preview.style.backgroundRepeat = "no-repeat";
  const updatePreviewTransform = () => {
    const ox = c.bgOffsetX || 0, oy = c.bgOffsetY || 0;
    preview.style.backgroundSize = bgSizeValue(c);
    // 미리보기는 위젯보다 작으므로 오프셋을 비율로 축소 반영
    const k = preview.clientWidth ? preview.clientWidth / Math.max(1, widget.clientWidth) : 0.6;
    preview.style.backgroundPosition = `calc(50% + ${(ox * k).toFixed(1)}px) calc(50% + ${(oy * k).toFixed(1)}px)`;
  };
  // 연속 갱신용: 이미지 URL 재지정/저장 없이 위젯+미리보기의 크기/위치만 갱신(프리징 방지).
  const applyTransform = () => { updateBgTransform(); updatePreviewTransform(); };
  applyTransform();
  // 줌 슬라이더: input 중엔 변형만(저장 X), 놓을 때(change) 1회 저장 → 스토리지 폭주 방지.
  zoomInput.addEventListener("input", () => {
    c.bgZoom = parseInt(zoomInput.value) || 100;
    zoomVal.textContent = c.bgZoom + "%";
    applyTransform();
  });
  zoomInput.addEventListener("change", () => saveSettings());
  // 미리보기 드래그 → 위치 이동(1:1 위젯 px). 이동 중엔 변형만, mouseup에서 1회 저장.
  let drag = null;
  const onMove = (e) => {
    if (!drag) return;
    c.bgOffsetX = drag.ox + (e.clientX - drag.sx);
    c.bgOffsetY = drag.oy + (e.clientY - drag.sy);
    applyTransform();
  };
  const onUp = () => { if (drag) { drag = null; saveSettings(); } };
  preview.addEventListener("mousedown", (e) => {
    drag = { sx: e.clientX, sy: e.clientY, ox: c.bgOffsetX || 0, oy: c.bgOffsetY || 0 };
    e.preventDefault();
  });
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
  const cleanup = () => { window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); };
  el.addEventListener("click", (e) => {
    const a = e.target.closest("[data-bga]")?.dataset.bga; if (!a) return;
    if (a === "close") { cleanup(); el.remove(); return; }
    if (a === "reset") { c.bgZoom = 100; c.bgOffsetX = 0; c.bgOffsetY = 0; zoomInput.value = 100; zoomVal.textContent = "100%"; applyTransform(); saveSettings(); }
  });
  setupDrag(el.querySelector("#xr-bga-head"), el, () => {});
}
function clearCustomTheme() {
  const keys = ["--xr-bg","--xr-fg","--xr-accent","--xr-accent-bg","--xr-bg-solid","--xr-border","--xr-border-dark","--xr-hover","--xr-secondary-bg"];
  for (const t of [widget, sidePanel, stickersLayer, graphPanel].filter(Boolean))
    for (const k of keys) t.style.removeProperty(k);
  // 배경 이미지는 테마 무관이므로 여기서 지우지 않음(applyBgImage가 관리)
}
function renderThemePicker() {
  const grid = widget.querySelector("#xr-theme-grid");
  grid.innerHTML = THEMES.map((t) =>
    `<button class="xr-theme-btn ${settings.theme === t.key ? "active" : ""}" data-theme="${t.key}">${t.label}</button>`
  ).join("") +
  `<button class="xr-theme-btn ${settings.theme === "custom" ? "active" : ""}" data-theme="custom">사용자</button>`;
  const btn = widget.querySelector('[data-action="pick-bg-image"]');
  if (btn) btn.textContent = settings.customTheme.bgImage ? "변경" : "이미지 선택";
  const hasBg = !!settings.customTheme.bgImage;
  // [조절] 버튼 동적 추가/제거 (세션 중 이미지 픽 후에도 나타나게 — 템플릿은 최초 렌더 시에만 반영되므로)
  const adjBtn = widget.querySelector('[data-action="adjust-bg-image"]');
  if (hasBg && !adjBtn && btn) {
    const b = document.createElement("button");
    b.className = "xr-file-btn"; b.dataset.action = "adjust-bg-image"; b.textContent = "조절";
    btn.after(b);
  } else if (!hasBg && adjBtn) adjBtn.remove();
  // [제거] 버튼 동적 추가/제거 (조절 버튼 뒤에 오도록)
  const clearBtn = widget.querySelector('[data-action="clear-bg-image"]');
  const anchor = widget.querySelector('[data-action="adjust-bg-image"]') || btn;
  if (hasBg && !clearBtn && anchor) {
    const b = document.createElement("button");
    b.className = "xr-file-btn"; b.dataset.action = "clear-bg-image"; b.textContent = "제거";
    anchor.after(b);
  } else if (!hasBg && clearBtn) clearBtn.remove();
}
function renderPresets() {
  const list = widget.querySelector("#xr-preset-list");
  if (!list) return;
  if (!settings.themePresets.length) {
    list.innerHTML = '<span style="opacity:0.6;font-size:10px;">저장된 프리셋 없음</span>';
    return;
  }
  list.innerHTML = settings.themePresets.map((p, i) => `
    <span class="xr-preset-chip" data-preset-idx="${i}">
      ${escapeHtml(p.name)}
      <button class="xr-preset-del" data-preset-del="${i}" title="삭제">✕</button>
    </span>
  `).join("");
  list.querySelectorAll(".xr-preset-chip").forEach((chip) => {
    chip.addEventListener("click", (e) => {
      if (e.target.dataset.presetDel !== undefined) {
        const idx = parseInt(e.target.dataset.presetDel);
        settings.themePresets.splice(idx, 1);
        saveSettings(); renderPresets();
      } else {
        const idx = parseInt(chip.dataset.presetIdx);
        const p = settings.themePresets[idx];
        settings.theme = normalizeTheme(p.theme); // 옛 프리셋의 red/mindora 등 → 라이트로 이전
        // 예전 버전 프리셋은 customTheme에 opacity/bgImage 등이 없을 수 있으므로 DEFAULTS로 채운다.
        // (누락 시 hexToRgba(bg, undefined/100=NaN) → 무효 색상으로 테마가 깨지는 것을 방지)
        // 옛 프리셋엔 accent가 없다 → fg로 backfill(예전 동작: 강조색 = 글자색)
        const pc = { ...(p.customTheme || {}) };
        if (!("accent" in pc) && pc.fg) pc.accent = pc.fg;
        if (!("base" in pc) && pc.bg) pc.base = isLightColor(pc.bg) ? "light" : "dark";
        settings.customTheme = { ...DEFAULTS.customTheme, ...pc };
        saveSettings();
        applyState();
        // 색상 인풋 갱신
        widget.querySelector("#xr-custom-fg").value = settings.customTheme.fg;
        widget.querySelector("#xr-custom-accent").value = customAccent(settings.customTheme);
        widget.querySelector("#xr-custom-bg").value = settings.customTheme.bg;
        widget.querySelector("#xr-custom-opacity").value = settings.customTheme.opacity;
        const opVal = widget.querySelector("#xr-opacity-val");
        if (opVal) opVal.textContent = settings.customTheme.opacity + "%";
        renderThemePicker();
      }
    });
  });
}
function saveThemePreset() {
  const input = widget.querySelector("#xr-preset-name");
  const name = input.value.trim();
  if (!name) { alert("프리셋 이름을 입력하세요."); return; }
  settings.themePresets.push({
    name,
    theme: settings.theme,
    customTheme: { ...settings.customTheme },
  });
  input.value = "";
  saveSettings();
  renderPresets();
}
function renderPeriodTabs() {
  widget.querySelector("#xr-period").innerHTML = PERIODS.map((p) =>
    `<button class="xr-period-btn ${settings.period === p.key ? "active" : ""}" data-period="${p.key}">${p.label}</button>`
  ).join("");
}

// ============================================================
// 배너 (object-fit:cover, zoom scale, 다중 말풍선)
// ============================================================
function renderBanner() {
  clearDragListeners(bannerDragListeners);
  const el = widget.querySelector("#xr-banner");
  if (settings.bannerImage) {
    const tf = `translate(${settings.bannerOffsetX}px, ${settings.bannerOffsetY}px) scale(${settings.bannerZoom/100})`;
    el.innerHTML = `
      <input type="file" accept="image/*" id="xr-banner-input" style="display:none;">
      <div class="xr-banner-imgwrap" id="xr-banner-imgwrap">
        <img src="${escapeAttr(settings.bannerImage)}" id="xr-banner-img"
             class="xr-banner-img ${settings.bannerLocked ? '' : 'draggable'}" draggable="false"
             style="transform: ${tf};">
      </div>
      <div class="xr-banner-controls">
        <button class="xr-mini-btn" data-action="banner-toggle-lock" title="이미지 ${settings.bannerLocked ? '고정 해제(이동/크기조절)' : '고정'}">${settings.bannerLocked ? '🔒' : '🔓'}</button>
        <button class="xr-mini-btn" data-action="add-banner-text" title="말풍선 추가">＋말</button>
        <button class="xr-mini-btn" data-action="banner-upload">교체</button>
        <button class="xr-mini-btn" data-action="banner-remove">제거</button>
      </div>
      ${!settings.bannerLocked ? `
      <div class="xr-banner-zoom-controls">
        <button class="xr-mini-btn" data-action="banner-zoom-out" title="축소">－</button>
        <button class="xr-mini-btn" data-action="banner-zoom-in" title="확대">＋</button>
      </div>
      ` : ''}
    `;
    renderBannerTexts(el);
    if (!settings.bannerLocked) attachBannerImageDrag(el);
    bindBannerInput(el);
  } else {
    el.innerHTML = `
      <input type="file" accept="image/*" id="xr-banner-input" style="display:none;">
      <div class="xr-banner-upload-area" data-action="banner-upload">＋ 배너 이미지<br><small>(GIF 가능)</small></div>
    `;
    bindBannerInput(el);
  }
}
function applyBannerTransform() {
  const img = widget.querySelector("#xr-banner-img");
  if (img) img.style.transform = `translate(${settings.bannerOffsetX}px, ${settings.bannerOffsetY}px) scale(${settings.bannerZoom/100})`;
}
function applyBannerZoom() { applyBannerTransform(); }
function renderBannerTexts(el) {
  // 기존 말풍선 제거
  el.querySelectorAll(".xr-banner-text").forEach((n) => n.remove());
  for (const bt of settings.bannerTexts) {
    const div = document.createElement("div");
    div.className = "xr-banner-text" + (bt.locked ? "" : " draggable");
    div.dataset.btId = bt.id;
    div.style.left = bt.x + "%";
    div.style.top = bt.y + "%";
    div.style.width = bt.w + "px";
    div.style.color = hexToRgba(bt.fg, bt.fgOpacity/100);
    div.style.background = hexToRgba(bt.bg, bt.bgOpacity/100);
    div.style.fontSize = bt.fontSize + "px";
    div.innerHTML = `
      <span class="xr-bt-content">${escapeHtml(bt.content)}</span>
      <button class="xr-banner-text-invert" title="색 반전 (글자↔말풍선)">🔄</button>
      <button class="xr-banner-text-del" title="삭제">✕</button>
      <div class="xr-banner-text-resize" title="크기 조절"></div>
    `;
    el.appendChild(div);
    attachBannerTextHandlers(div, bt, el);
  }
}
function attachBannerTextHandlers(div, bt, container) {
  // 색 반전 (글자 ↔ 말풍선, 불투명도 포함 스왑)
  const invertBtn = div.querySelector(".xr-banner-text-invert");
  if (invertBtn) {
    invertBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const oldFg = bt.fg, oldFgO = bt.fgOpacity;
      bt.fg = bt.bg;
      bt.fgOpacity = bt.bgOpacity;
      bt.bg = oldFg;
      bt.bgOpacity = oldFgO;
      saveSettings();
      renderBanner();
    });
  }
  // 삭제
  div.querySelector(".xr-banner-text-del").addEventListener("click", (e) => {
    e.stopPropagation();
    settings.bannerTexts = settings.bannerTexts.filter((x) => x.id !== bt.id);
    saveSettings();
    renderBanner();
  });
  // 리사이즈 (너비만, 드래그)
  const resizeHandle = div.querySelector(".xr-banner-text-resize");
  let rs = null;
  resizeHandle.addEventListener("mousedown", (e) => {
    rs = { sx: e.clientX, sw: bt.w };
    e.preventDefault();
    e.stopPropagation();
  });
  const onResizeMove = (e) => {
    if (!rs) return;
    bt.w = Math.max(40, Math.min(300, rs.sw + (e.clientX - rs.sx)));
    div.style.width = bt.w + "px";
  };
  const onResizeUp = () => { if (rs) { saveSettings(); rs = null; } };
  registerDragListener("mousemove", onResizeMove, bannerDragListeners);
  registerDragListener("mouseup", onResizeUp, bannerDragListeners);

  // 드래그 이동 (잠금 아닐 때)
  if (!bt.locked) {
    let drag = null;
    div.addEventListener("mousedown", (e) => {
      if (e.target.closest(".xr-banner-text-del, .xr-banner-text-resize, .xr-banner-text-invert")) return;
      const rect = container.getBoundingClientRect();
      drag = { rect, sx: e.clientX, sy: e.clientY, sxp: bt.x, syp: bt.y };
      e.preventDefault();
      e.stopPropagation();
    });
    const onMove = (e) => {
      if (!drag) return;
      const dxp = ((e.clientX - drag.sx) / drag.rect.width) * 100;
      const dyp = ((e.clientY - drag.sy) / drag.rect.height) * 100;
      bt.x = Math.max(0, Math.min(100, drag.sxp + dxp));
      bt.y = Math.max(0, Math.min(100, drag.syp + dyp));
      div.style.left = bt.x + "%";
      div.style.top = bt.y + "%";
    };
    const onUp = () => { if (drag) { saveSettings(); drag = null; } };
    registerDragListener("mousemove", onMove, bannerDragListeners);
    registerDragListener("mouseup", onUp, bannerDragListeners);
  }
}
function addBannerText() {
  if (settings.bannerTexts.length >= MAX_BANNER_TEXTS) {
    alert(`말풍선은 최대 ${MAX_BANNER_TEXTS}개까지 가능합니다.`);
    return;
  }
  const content = prompt("말풍선 내용:", "한 마디");
  if (content === null) return;
  settings.bannerTexts.push({
    id: genId(),
    content: content || "한 마디",
    fg: "#ffffff", fgOpacity: 100,
    bg: "#000000", bgOpacity: 50,
    fontSize: 13, w: 140,
    x: 50, y: 50, // 정중앙
    locked: false,
  });
  saveSettings();
  renderBanner();
}
function attachBannerImageDrag(el) {
  const img = el.querySelector("#xr-banner-img");
  if (!img) return;

  // 드래그로 이동
  let drag = null;
  img.addEventListener("mousedown", (e) => {
    if (settings.bannerLocked) return;
    drag = { sx: e.clientX, sy: e.clientY, sox: settings.bannerOffsetX, soy: settings.bannerOffsetY };
    e.preventDefault();
    e.stopPropagation();
  });
  const onMove = (e) => {
    if (!drag) return;
    settings.bannerOffsetX = drag.sox + (e.clientX - drag.sx);
    settings.bannerOffsetY = drag.soy + (e.clientY - drag.sy);
    applyBannerTransform();
  };
  const onUp = () => { if (drag) { saveSettings(); drag = null; } };
  registerDragListener("mousemove", onMove, bannerDragListeners);
  registerDragListener("mouseup", onUp, bannerDragListeners);

  // 휠로 확대/축소 (커서 위치 기준 유지)
  el.addEventListener("wheel", (e) => {
    if (settings.bannerLocked) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? -8 : 8;
    settings.bannerZoom = Math.max(10, Math.min(400, settings.bannerZoom + delta));
    applyBannerTransform();
    saveSettings();
  }, { passive: false });
}
function bindBannerInput(el) {
  el.querySelector("#xr-banner-input")?.addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      settings.bannerImage = r.result;
      settings.bannerZoom = 100;
      settings.bannerOffsetX = 0;
      settings.bannerOffsetY = 0;
      settings.bannerLocked = false;
      saveSettings();
      renderBanner();
    };
    r.readAsDataURL(f);
  });
}

// ============================================================
// 스티커 (z-index 100000, 비율 유지 리사이즈)
// ============================================================
function createStickersLayer() {
  document.getElementById("xr-stickers-layer")?.remove();
  stickersLayer = document.createElement("div");
  stickersLayer.id = "xr-stickers-layer";
  document.body.appendChild(stickersLayer);
}
function addSticker() {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = "image/*";
  inp.onchange = () => {
    const f = inp.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      // 원본 비율 계산
      const tmp = new Image();
      tmp.onload = () => {
        const ratio = tmp.width / tmp.height || 1;
        const w = 120;
        const h = Math.round(w / ratio);
        stickers.push({
          id: genId(), dataUrl: r.result,
          x: window.scrollX + window.innerWidth/2 - w/2,
          y: window.scrollY + window.innerHeight/2 - h/2,
          w, h, ratio, locked: false,
        });
        saveStickers();
        renderStickers();
      };
      tmp.src = r.result;
    };
    r.readAsDataURL(f);
  };
  inp.click();
}
// import로 복원된 스티커는 예전 세션의 스크롤 위치가 섞인 절대 페이지 좌표라 화면 밖에
// 놓일 수 있다. 비부착 스티커가 현재 뷰포트를 벗어난 경우에만 안으로 당겨온다.
// (뷰포트 안에 있는 좌표는 그대로 두므로 정상 사용 중 배치는 건드리지 않음.
//  부착 스티커는 위젯 rect 기준으로 renderStickers에서 재계산되므로 제외.)
function clampImportedStickers(list) {
  if (!Array.isArray(list)) return;
  const margin = 20;
  for (const s of list) {
    if (!s || s.attached) continue;
    const w = s.w || 120, h = s.h || 120;
    const minX = window.scrollX + margin;
    const maxX = window.scrollX + Math.max(margin, window.innerWidth - w - margin);
    const minY = window.scrollY + margin;
    const maxY = window.scrollY + Math.max(margin, window.innerHeight - h - margin);
    s.x = (typeof s.x === "number") ? Math.min(Math.max(s.x, minX), maxX) : minX;
    s.y = (typeof s.y === "number") ? Math.min(Math.max(s.y, minY), maxY) : minY;
  }
}
function renderStickers() {
  if (!stickersLayer) return;
  clearDragListeners(stickerDragListeners);
  stickersLayer.innerHTML = "";
  const wr = widget ? widget.getBoundingClientRect() : null;
  for (const s of stickers) {
    const el = document.createElement("div");
    el.className = "xr-sticker" + (s.locked ? " locked" : " draggable") + (s.attached ? " attached" : "");
    if (s.attached && wr) {
      // 위젯 기준 fixed 배치. 가로는 비율, 세로는 고정 픽셀(relYPx).
      const offX = (s.relXRatio != null) ? s.relXRatio * wr.width : (s.relX || 0);
      const offY = (s.relYPx != null) ? s.relYPx
                 : (s.relYRatio != null) ? s.relYRatio * wr.height
                 : (s.relY || 0);
      el.style.position = "fixed";
      el.style.left = (wr.left + offX) + "px";
      el.style.top = (wr.top + offY) + "px";
    } else {
      el.style.position = "absolute";
      el.style.left = s.x + "px";
      el.style.top = s.y + "px";
    }
    el.style.width = s.w + "px";
    el.style.height = s.h + "px";
    el.dataset.id = s.id;
    el.innerHTML = `
      <img src="${escapeAttr(s.dataUrl)}" alt="">
      <div class="xr-sticker-controls">
        <button data-sa="attachlock" title="${s.attached ? '위젯 연결·고정 해제' : '위젯에 연결하고 크기 고정'}">${s.attached ? '📌' : '📎'}</button>
        <button data-sa="del">✕</button>
      </div>
      <div class="xr-sticker-resize" title="크기 (비율 유지)"></div>
    `;
    stickersLayer.appendChild(el);
    attachStickerHandlers(el, s);
  }
  // 위젯이 접힘/숨김 상태면 부착 스티커를 즉시 숨김 반영
  syncAttachedStickers();
}
function syncAttachedStickers() {
  if (!widget || !stickersLayer) return;
  const hideEl = (s) => {
    const el = stickersLayer.querySelector(`.xr-sticker[data-id="${s.id}"]`);
    if (el) el.style.display = "none";
  };
  // 위젯이 사라졌거나(hidden)/전체 접힘(collapsed)/테마·설정 창이 덮으면 전부 숨김.
  const themeOpen = !!widget.querySelector("#xr-theme-picker.open");
  const settingsOpen = !!widget.querySelector("#xr-settings.open");
  if (widget.classList.contains("hidden") || widget.classList.contains("collapsed")
      || themeOpen || settingsOpen) {
    for (const s of stickers) { if (s.attached) hideEl(s); }
    return;
  }
  const wr = widget.getBoundingClientRect();
  if (wr.width <= 0 || wr.height <= 0) {
    for (const s of stickers) { if (s.attached) hideEl(s); }
    return;
  }
  // 현재 메모/랭킹 펼침 상태
  const nb = widget.querySelector("#xr-notebook");
  const body = widget.querySelector("#xr-body");
  const memoOpen = !!nb && nb.classList.contains("open");
  const rankOpen = !!body && !body.classList.contains("rank-collapsed");
  for (const s of stickers) {
    if (!s.attached) continue;
    const el = stickersLayer.querySelector(`.xr-sticker[data-id="${s.id}"]`);
    if (!el) continue;
    const offX = (s.relXRatio != null) ? s.relXRatio * wr.width : (s.relX || 0);
    const offY = (s.relYPx != null) ? s.relYPx
               : (s.relYRatio != null) ? s.relYRatio * wr.height
               : (s.relY || 0);
    const sw = s.w || el.offsetWidth || 0;
    const sh = s.h || el.offsetHeight || 0;
    // 스티커가 위젯 영역과 겹치는지 (위젯 좌상단 기준 오프셋으로 판정)
    const overlapsWidget = (offX + sw > 0) && (offX < wr.width)
                        && (offY + sh > 0) && (offY < wr.height);
    // 부착 시점의 메모/랭킹 상태와 현재 상태가 "같은지"
    //  - 펼친 상태에서 붙였으면(attach*Open=true) → 접으면 상태가 달라짐
    //  - 접힌 상태에서 붙였으면(attach*Open=false) → 펼치면 달라짐
    const wantMemo = s.attachMemoOpen === true;
    const wantRank = s.attachRankOpen === true;
    const stateMatches = (memoOpen === wantMemo) && (rankOpen === wantRank);
    // 숨김은 "위젯에 겹쳐진 스티커"에만 적용한다.
    // 위젯 밖으로 완전히 나간 스티커는 접었다 펴도 영향 없이 항상 위치만 갱신.
    if (!stateMatches && overlapsWidget) {
      el.style.display = "none";
    } else {
      el.style.display = "block";
      el.style.position = "fixed";
      el.style.left = (wr.left + offX) + "px";
      el.style.top = (wr.top + offY) + "px";
    }
  }
}
function attachStickerHandlers(el, s) {
  el.querySelectorAll(".xr-sticker-controls button").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (btn.dataset.sa === "del") {
        stickers = stickers.filter((x) => x.id !== s.id);
      } else if (btn.dataset.sa === "attachlock") {
        const wr = widget.getBoundingClientRect();
        if (!s.attached) {
          // 위젯에 연결 + 크기 고정(잠금)을 동시에.
          //  - 가로(X): 위젯 폭 대비 비율 → 리사이즈 시 비례 이동
          //  - 세로(Y): 고정 픽셀
          const screenX = s.x - window.scrollX;
          const screenY = s.y - window.scrollY;
          const offX = screenX - wr.left;
          const offY = screenY - wr.top;
          s.relXRatio = wr.width > 0 ? offX / wr.width : 0;
          s.relYPx = offY;
          s.attached = true;
          s.locked = true;   // 연결과 동시에 크기 고정
          // 부착 시점의 메모/랭킹 펼침 상태를 기억.
          // 이후 이 상태와 "같을 때만" 스티커를 보여준다:
          //  - 펼친 상태에서 붙였으면 → 접으면 숨김
          //  - 접힌 상태에서 붙였으면 → 펼치면 숨김
          const nb0 = widget.querySelector("#xr-notebook");
          const body0 = widget.querySelector("#xr-body");
          s.attachMemoOpen = !!nb0 && nb0.classList.contains("open");
          s.attachRankOpen = !!body0 && !body0.classList.contains("rank-collapsed");
          delete s.relX; delete s.relY; delete s.baseW; delete s.baseH; delete s.relYRatio;
        } else {
          // 연결 해제 + 잠금 해제를 동시에
          const offX = (s.relXRatio != null) ? s.relXRatio * wr.width : 0;
          const offY = (s.relYPx != null) ? s.relYPx : ((s.relYRatio != null) ? s.relYRatio * wr.height : 0);
          s.x = window.scrollX + wr.left + offX;
          s.y = window.scrollY + wr.top + offY;
          s.attached = false;
          s.locked = false;  // 연결 해제와 동시에 크기 고정 해제
          delete s.relXRatio; delete s.relYRatio; delete s.relYPx;
          delete s.attachMemoOpen; delete s.attachRankOpen;
        }
      }
      saveStickers();
      renderStickers();
    });
  });
  // 비율 유지 리사이즈
  const rh = el.querySelector(".xr-sticker-resize");
  if (rh && !s.locked) {
    let rs = null;
    rh.addEventListener("mousedown", (e) => {
      rs = { sx: e.clientX, sw: s.w, ratio: s.ratio || (s.w/s.h) || 1 };
      e.preventDefault();
      e.stopPropagation();
    });
    const onMove = (e) => {
      if (!rs) return;
      const nw = Math.max(30, Math.min(600, rs.sw + (e.clientX - rs.sx)));
      s.w = nw;
      s.h = Math.round(nw / rs.ratio);
      el.style.width = s.w + "px";
      el.style.height = s.h + "px";
    };
    const onUp = () => { if (rs) { saveStickers(); rs = null; } };
    registerDragListener("mousemove", onMove, stickerDragListeners);
    registerDragListener("mouseup", onUp, stickerDragListeners);
  }
  // 드래그 이동
  if (!s.locked) {
    let drag = null;
    el.addEventListener("mousedown", (e) => {
      if (e.target.closest(".xr-sticker-controls, .xr-sticker-resize")) return;
      if (s.attached && widget) {
        const wr = widget.getBoundingClientRect();
        const offX = (s.relXRatio != null) ? s.relXRatio * wr.width : 0;
        const offY = (s.relYPx != null) ? s.relYPx
                   : (s.relYRatio != null) ? s.relYRatio * wr.height : 0;
        drag = { sx: e.clientX, sy: e.clientY, sox: wr.left + offX, soy: wr.top + offY, attached: true };
      } else {
        drag = { sx: e.clientX, sy: e.clientY, sox: s.x, soy: s.y, attached: false };
      }
      e.preventDefault();
    });
    const onMove = (e) => {
      if (!drag) return;
      const nx = drag.sox + (e.clientX - drag.sx);
      const ny = drag.soy + (e.clientY - drag.sy);
      if (drag.attached && widget) {
        el.style.left = nx + "px";
        el.style.top = ny + "px";
        const wr = widget.getBoundingClientRect();
        s.relXRatio = wr.width > 0 ? (nx - wr.left) / wr.width : 0;
        s.relYPx = ny - wr.top;   // 세로는 고정 픽셀
        delete s.relYRatio;
      } else {
        s.x = nx; s.y = ny;
        el.style.left = s.x + "px";
        el.style.top = s.y + "px";
      }
    };
    const onUp = () => {
      if (drag) { saveStickers(); drag = null; }
    };
    registerDragListener("mousemove", onMove, stickerDragListeners);
    registerDragListener("mouseup", onUp, stickerDragListeners);
  }
}

// ============================================================
// 노트북 / 투두
// ============================================================
function renderNotebook() {
  const memoEl = widget.querySelector("#xr-memo");
  if (memoEl && document.activeElement !== memoEl) memoEl.innerHTML = memoHtml;
  renderTodoList();
}
function renderTodoList() {
  const list = widget?.querySelector("#xr-todo-list");
  if (!list) return;
  const sorted = [...todos].sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0));
  const visible = settings.showCompletedTodos ? sorted : sorted.filter((t) => !t.done);
  list.innerHTML = visible.map((t) => `
    <li data-id="${t.id}" class="${t.done ? "done" : ""}">
      <input type="checkbox" ${t.done ? "checked" : ""}>
      <span class="xr-todo-text">${escapeHtml(t.text)}</span>
      <button class="xr-todo-del" title="삭제">✕</button>
    </li>
  `).join("");
  const total = todos.length;
  const done = todos.filter((t) => t.done).length;
  const pct = total === 0 ? 0 : Math.round((done/total)*100);
  const txt = widget.querySelector("#xr-todo-progress-text");
  const fill = widget.querySelector("#xr-todo-progress-fill");
  if (txt) txt.textContent = `진행: ${done}/${total} (${pct}%)`;
  if (fill) fill.style.width = pct + "%";
}

// ============================================================
// 설정
// ============================================================
function renderSettings() {
  widget.querySelector("#xr-settings").innerHTML = `
    <div class="xr-error-notice">오류 발견 시 @mooo_0522 연락 바랍니다.</div>
    <h3>설정</h3>

    <div class="xr-usage-guide">
      <b>사용법</b>
      <ol>
        <li>사용자명은 X 로그인 상태에서 자동 감지</li>
        <li>[시작] → 백그라운드에서 자동 수집 (창 안 뜸)</li>
        <li>[새로고침] = 집계 리셋 + 재수집</li>
        <li>탭 (종합/마음/알티/인용/멘션) + 기간 필터</li>
        <li>배너: ＋/－ 또는 휠로 확대/축소, 잠금 해제 시 드래그</li>
        <li>배너 [＋말] → 말풍선 추가 (최대 5개), 드래그로 이동/크기</li>
        <li>[스티커＋] → 이미지. 모서리로 크기(비율 유지), 드래그 이동</li>
        <li>메모: [서식 도구 ▾]에서 색/굵게/토큰</li>
        <li>테마: 프리셋 저장/불러오기 가능</li>
      </ol>
      <b>기간 필터</b>
      <ol>
        <li><b>일주일</b>: 최근 7일</li>
        <li><b>1개월</b>: 최근 30일</li>
        <li><b>6개월</b>: 최근 182일</li>
        <li><b>1년</b>: 최근 365일</li>
      </ol>
      <span class="xr-note">※ 투두리스트는 자정이 지나면 사라집니다 (체크된 항목만).</span>
    </div>

    <label>상단바 제목 (비우면 기본값)</label>
    <input type="text" id="xr-custom-title" placeholder="${DEFAULT_TITLE}" value="${escapeAttr(settings.customTitle || '')}">

    <label>내 사용자명 (@제외)</label>
    <input type="text" id="xr-own-username" placeholder="자동 감지 중..." value="${escapeAttr(settings.ownUsername)}">
    <small>계정을 바꿔 로그인하면 자동 교체됩니다.</small>

    <h4>자동 수집</h4>
    <small>수집 기간은 위젯 상단의 <b>기간 탭(일주일/1개월/6개월/1년)</b>으로 조절합니다.</small>
    <label style="display:flex;align-items:center;gap:6px;margin-top:6px;">
      <input type="checkbox" id="xr-precision-collect" ${settings.precisionCollect ? "checked" : ""} style="width:auto;">
      정밀 수집(트윗마다 창 재활성화)
    </label>
    <small>인용/멘션 수집 중에는 수집 창이 원래도 잠깐 앞에 뜹니다(가려지면 X가 목록을 안 그림). 이 옵션은 트윗마다 창을 다시 활성화해 누락을 더 줄입니다.</small>

    <h4>표시 인원수</h4>
    <input type="number" id="xr-max-display" min="0" max="9999" value="${settings.maxDisplay}">
    <small>0 = 제한 없음(전체 표시)</small>

    <h4>데이터 관리</h4>
    <div class="xr-settings-btns">
      <button class="xr-btn" data-action="data-export">내보내기</button>
      <button class="xr-btn" data-action="data-import">가져오기</button>
      <button class="xr-btn xr-btn-danger" data-action="data-reset">전체 리셋</button>
    </div>

    <div class="xr-settings-btns" style="margin-top:14px;">
      <button class="xr-btn" data-action="settings-close">취소</button>
      <button class="xr-btn xr-btn-primary" data-action="settings-save">저장</button>
    </div>
  `;
}
function saveSettingsFromForm() {
  settings.customTitle = widget.querySelector("#xr-custom-title").value.trim();
  settings.ownUsername = widget.querySelector("#xr-own-username").value.trim().replace(/^@/, "");
  settings.maxDisplay = clampInt(widget.querySelector("#xr-max-display").value, 0, 9999, 0);
  settings.precisionCollect = !!widget.querySelector("#xr-precision-collect")?.checked;
  saveSettings();
  toggleSettings();
  applyState();
  render();
}
function clampInt(v, min, max, def) {
  const n = parseInt(v);
  if (isNaN(n)) return def;
  return Math.max(min, Math.min(max, n));
}
function toggleSettings() { widget.querySelector("#xr-settings").classList.toggle("open"); syncAttachedStickers(); }
function toggleCollapse() {
  settings.collapsed = !settings.collapsed;
  saveSettings();
  applyState();
  syncAttachedStickers(); // 접기 즉시 부착 스티커 숨김/표시 반영
}

// ============================================================
// 랭킹 계산
// ============================================================
function getPeriodCutoff() {
  const p = PERIODS.find((p) => p.key === settings.period);
  return (!p || !p.ms) ? 0 : Date.now() - p.ms;
}
function getCount(user, type, cutoff) {
  if (!user.events) return 0;
  let n = 0;
  const suffix = ":" + type;
  for (const key in user.events) {
    if (key.endsWith(suffix)) {
      const ts = user.events[key];
      if (cutoff === 0 || ts >= cutoff) n++;
    }
  }
  return n;
}
function getTotalCount(user, cutoff) {
  return getCount(user,"like",cutoff) + getCount(user,"retweet",cutoff)
       + getCount(user,"quote",cutoff) + getCount(user,"mention",cutoff);
}
function getRankings(category) {
  const cutoff = getPeriodCutoff();
  const arr = [];
  for (const uid in interactions) {
    const d = interactions[uid];
    const score = category === "total" ? getTotalCount(d, cutoff) : getCount(d, category, cutoff);
    if (score > 0) arr.push({ id: uid, data: d, score });
  }
  arr.sort((a, b) => b.score - a.score);
  return arr;
}

// ============================================================
// 렌더 (프사 fallback 항상 렌더)
// ============================================================
function render() {
  if (!widget) return;
  widget.querySelector("#xr-tabs").innerHTML = CATEGORIES.map((c) =>
    `<button class="xr-tab ${c.key === settings.activeTab ? "active" : ""}" data-cat="${c.key}">${c.label}</button>`
  ).join("");
  renderPeriodTabs();

  const list = widget.querySelector("#xr-list");
  const allRanks = getRankings(settings.activeTab);
  const rankings = settings.maxDisplay > 0 ? allRanks.slice(0, settings.maxDisplay) : allRanks; // 0 = 제한 없음(전체)
  const withImgCount = rankings.filter((r) => r.data.profile_image_url && r.data.profile_image_url.length > 0).length;
  console.log(`[X Ranker] render: 탭=${settings.activeTab}, 기간=${settings.period}, 랭킹계산=${allRanks.length}명, 표시=${rankings.length}명, 전체수집=${Object.keys(interactions).length}명, 인장보유=${withImgCount}/${rankings.length}명`);
  if (rankings.length === 0) {
    const total = Object.keys(interactions).length;
    let tip;
    if (total === 0) {
      tip = !settings.ownUsername
        ? "아직 수집된 데이터가 없습니다.<br>본인 좋아요/리트윗 목록을 열어보세요."
        : "아직 수집된 데이터가 없습니다.<br>[시작] 버튼 또는 본인 좋아요 목록을 여세요.";
    } else {
      // 데이터는 있는데 이 필터에서 안 보임 → 다른 탭/기간에 있는지 확인해서 안내
      const cats = ["total","like","retweet","quote","mention"];
      const counts = {};
      const cutoffAll = 0;
      for (const uid in interactions) {
        for (const c of cats) {
          if (c === "total") continue;
          const n = getCount(interactions[uid], c, cutoffAll);
          if (n > 0) counts[c] = (counts[c] || 0) + 1;
        }
      }
      const found = Object.entries(counts).map(([k,v]) => `${({like:"마음",retweet:"알티",quote:"인용",mention:"멘션"})[k]} ${v}명`).join(", ");
      tip = `총 ${total}명 수집됨.${found ? "<br>데이터 위치: " + found : ""}`;
    }
    list.innerHTML = `<div class="xr-empty">${tip}</div>`;
  } else {
    renderRankingList(list, rankings);
  }
  const periodLabel = PERIODS.find((p) => p.key === settings.period)?.label;
  widget.querySelector("#xr-count-status").textContent = `누적 ${realPeopleCount()}명 · ${periodLabel} 필터`;
}
// 실제 인원수: 비계는 1행이지만 서로 다른 sourceId 수만큼 실제 사람으로 카운트.
function realPeopleCount() {
  let n = 0; const prot = new Set();
  for (const uid in interactions) {
    if (uid === "__protected__") {
      const ev = interactions[uid].events || {};
      for (const k in ev) { const p = k.split(":"); if (p.length >= 3) prot.add(p[1]); }
    } else n++;
  }
  return n + prot.size;
}
// 랭킹 항목을 매번 통째로 다시 그리지 않고, 기존 DOM(uid 기준)을 재사용해 갱신한다.
// 특히 <img class="xr-avatar">는 src가 그대로면 손대지 않아, 재렌더 때마다
// 이미지가 깜빡이거나(네트워크 재요청) 안 뜨는 것처럼 보이는 문제를 없앤다.
function renderRankingList(list, rankings) {
  const existing = new Map();
  for (const child of Array.from(list.children)) {
    if (child.dataset && child.dataset.uid) existing.set(child.dataset.uid, child);
  }
  const frag = document.createDocumentFragment();
  rankings.forEach((r, i) => {
    const rank = i + 1;
    const rc = rank <= 3 ? `rank-${rank}` : "";
    const isP = !!r.data.protected;                          // 비계(보호계정 합산 항목)
    const initial = isP ? "비" : ((r.data.username || "?")[0] || "?").toUpperCase();
    const nameTxt = isP ? "비밀 계정" : (r.data.name || "");
    const handleTxt = isP ? "비계" : "@" + (r.data.username || "");
    let item = existing.get(String(r.id));
    if (item) {
      existing.delete(String(r.id));
      item.className = `xr-item ${rc}${isP ? "" : " clickable"}`.trim();
      item.dataset.username = isP ? "" : (r.data.username || "");
      item.querySelector(".xr-rank").textContent = rank;
      const fb = item.querySelector(".xr-avatar-fallback");
      if (fb) fb.textContent = initial;
      item.querySelector(".xr-name").textContent = nameTxt;
      item.querySelector(".xr-handle").textContent = handleTxt;
      item.querySelector(".xr-score").textContent = r.score;
    } else {
      item = document.createElement("div");
      item.className = `xr-item ${rc}${isP ? "" : " clickable"}`.trim();
      item.dataset.uid = String(r.id);
      item.dataset.username = isP ? "" : (r.data.username || "");
      item.innerHTML = `
        <div class="xr-rank">${rank}</div>
        <div class="xr-avatar-wrap"><div class="xr-avatar-fallback">${escapeHtml(initial)}</div></div>
        <div class="xr-user">
          <div class="xr-name">${escapeHtml(nameTxt)}</div>
          <div class="xr-handle">${escapeHtml(handleTxt)}</div>
        </div>
        <div class="xr-score">${r.score}</div>`;
    }
    updateAvatarImg(item, r.data.profile_image_url);
    frag.appendChild(item); // 기존 노드면 list에서 자동으로 옮겨짐 (재생성 아님)
  });
  // 남은 건 이번 랭킹에서 빠진 항목이므로 그대로 사라져도 됨
  list.innerHTML = "";
  list.appendChild(frag);
  // 랭킹 이름 클릭 → 프로필 새 탭(위임, 1회만 바인딩). 비계는 username 비어 제외.
  if (!list.dataset.clickBound) {
    list.dataset.clickBound = "1";
    list.addEventListener("click", (e) => {
      const it = e.target.closest(".xr-item.clickable");
      const u = it && it.dataset.username;
      if (u) window.open("https://x.com/" + encodeURIComponent(u), "_blank", "noopener");
    });
  }
}
function updateAvatarImg(item, url) {
  const wrap = item.querySelector(".xr-avatar-wrap");
  if (!wrap) return;
  let img = wrap.querySelector("img.xr-avatar");
  if (!url) { if (img) img.remove(); return; }
  if (img) {
    // src가 동일하면 건드리지 않는다 (그대로면 브라우저가 재요청하지 않음 → 깜빡임 방지)
    if (img.getAttribute("src") !== url) {
      img.style.display = "";
      img.setAttribute("src", url);
    }
    return;
  }
  img = document.createElement("img");
  img.className = "xr-avatar";
  img.referrerPolicy = "no-referrer";
  img.addEventListener("error", () => { img.style.display = "none"; });
  img.setAttribute("src", url);
  wrap.appendChild(img);
  if (img.complete && img.naturalWidth === 0) img.style.display = "none";
}
function updateStatus(info, newCount = 0, scanned = 0) {
  const el = widget?.querySelector("#xr-page-status");
  if (!el) return;
  let msg;
  if (info.type === "like") msg = "❤ 좋아요 페이지";
  else if (info.type === "retweet") msg = "🔁 리트윗 페이지";
  else if (info.type === "quote") msg = "💬 인용 페이지";
  else if (info.type === "mention") msg = "📣 멘션 페이지";
  else if (info.status) msg = "· " + info.status;
  else msg = "· 이 화면엔 수집할 목록 없음";
  if (scanned > 0) {
    msg += ` (${scanned}개 스캔`;
    if (newCount > 0) msg += `, +${newCount}`;
    msg += ")";
  }
  el.textContent = msg;
}

// ============================================================
// 자동 / 새로고침 / 리셋
// ============================================================
function startAuto(debug) {
  if (!settings.ownUsername) {
    const d = detectOwnUsername();
    if (d) { settings.ownUsername = d; saveSettings(); }
    else { alert("사용자명을 감지할 수 없습니다. X에 로그인했는지 확인 후 다시 시도하세요."); return; }
  }
  autoRunning = true;
  updateAutoButton();
  startAutoPoll(); // 백그라운드 저장 결과를 push(메시지/storage이벤트)에 의존하지 않고 직접 당겨와 반영
  setProgress(debug ? "디버그: 워커 창이 화면에 뜹니다" : "백그라운드 준비 중...");
  // 진행 표시가 눈에 띄도록 랭킹 펼치기
  if (settings.rankCollapsed) {
    settings.rankCollapsed = false; saveSettings();
    widget.querySelector("#xr-body").classList.remove("rank-collapsed");
  }
  // 기간 수집: 선택 기간(이번주/한달/6개월/1년)으로 cutoff 계산 → 그 이후 트윗만 수집
  const per = PERIODS.find((p) => p.key === settings.period) || PERIODS[1];
  const cutoffMs = Date.now() - per.ms;
  let gotResponse = false;
  chrome.runtime.sendMessage(
    { action:"startAuto", ownUsername: settings.ownUsername, tweetLimit: settings.tweetLimit, cutoffMs, debug: !!debug, precisionCollect: !!settings.precisionCollect },
    (res) => {
      gotResponse = true;
      if (chrome.runtime.lastError) {
        autoRunning = false;
        stopAutoPoll();
        updateAutoButton();
        setProgress("오류: 확장을 새로고침 해주세요 (" + chrome.runtime.lastError.message + ")");
        return;
      }
      if (res && res.ok === false) {
        autoRunning = false;
        stopAutoPoll();
        updateAutoButton();
        setProgress(res.error === "이미 실행 중" ? "이미 수집 중입니다" : ("시작 실패: " + (res.error || "")));
      }
    }
  );
  // 3초 내 background 응답/진행이 없으면 연결 문제로 안내
  setTimeout(() => {
    if (autoRunning && !gotResponse) {
      setProgress("백그라운드 응답 없음 - 확장 새로고침 후 재시도");
    }
  }, 3000);
}
function stopAuto() {
  chrome.runtime.sendMessage({ action:"stopAuto" });
  setProgress("중지 요청됨...");
  stopAutoPoll();
}
// 자동 수집 중 storage를 직접 읽어 위젯에 반영하는 pull 안전망.
// 진행/완료 메시지나 storage.onChanged가 (탭 포커스 이동 등으로) 안 와도 랭킹이 채워지게 한다.
function startAutoPoll() {
  if (autoPollTimer) return;
  const startedAt = Date.now();
  const pull = () => {
    // 하드 타임아웃: 백그라운드가 완료를 못 보내도 폴링이 무한히 돌지 않게 방어(누수 방지).
    if (Date.now() - startedAt > 8 * 60 * 1000) {
      stopAutoPoll(); autoRunning = false; updateAutoButton();
      setProgress("응답 없음 - 확장/탭 새로고침 후 재시도");
      return;
    }
    chrome.storage.local.get(["interactions", "tweetStats"], (res) => {
      if (chrome.runtime.lastError) return;
      // storage 최신값을 in-memory에 병합(내 최신값 우선 유지 → 동시 수동수집 데이터 유실 방지)
      const stored = res.interactions || {};
      let changed = false;
      for (const uid in stored) {
        if (!interactions[uid]) {
          interactions[uid] = stored[uid];
          if (!interactions[uid].events) interactions[uid].events = {};
          changed = true;
        } else {
          const cur = interactions[uid];
          cur.events = cur.events || {};
          for (const k in (stored[uid].events || {})) {
            if (!(k in cur.events)) { cur.events[k] = stored[uid].events[k]; changed = true; }
          }
          if (!cur.name && stored[uid].name) { cur.name = stored[uid].name; changed = true; }
          if (!cur.profile_image_url && stored[uid].profile_image_url) { cur.profile_image_url = stored[uid].profile_image_url; changed = true; }
        }
      }
      if (res.tweetStats) { tweetStats = res.tweetStats; changed = true; }
      if (changed) { render(); renderSidePanel(); renderGraphPanel(); }
    });
  };
  pull();                         // 즉시 1회
  autoPollTimer = safeInterval(pull, 2000);
}
function stopAutoPoll() {
  if (autoPollTimer) { clearInterval(autoPollTimer); autoPollTimer = null; }
}
function updateAutoButton() {
  const btn = widget?.querySelector("#xr-btn-auto");
  if (!btn) return;
  btn.textContent = autoRunning ? "로딩" : "시작";
  btn.classList.toggle("loading", autoRunning);
}
function setProgress(text) {
  // 진행 메시지에 'N/M'이 있으면 퍼센트를 앞에 붙여 진행률을 명확히(예: "40% · 3/10 알티").
  if (text) {
    const m = /(\d+)\/(\d+)/.exec(text);
    if (m) { const pct = Math.round((parseInt(m[1]) / Math.max(1, parseInt(m[2]))) * 100); text = `${pct}% · ${text}`; }
  }
  const el = widget?.querySelector("#xr-progress");
  const banner = widget?.querySelector("#xr-progress-banner");
  if (el) {
    if (text) { el.textContent = text; el.style.display = "block"; }
    else el.style.display = "none";
  }
  if (banner) {
    if (text) { banner.textContent = "⏳ " + text; banner.style.display = "block"; }
    else banner.style.display = "none";
  }
}
// 집계 완료 창(모달). detail: { method, reason, added, totalPeople, incomplete, error, stage }
function showCompletionModal(message, detail) {
  document.getElementById("xr-complete-modal")?.remove();
  const d = detail || {};
  const isError = /^✗/.test(message || "");
  const methodLabel = d.method === "api" ? "API(전원 수집)" : d.method === "dom" ? "기존 방식(DOM)" : "";
  const rows = [];
  if (methodLabel) rows.push(`<div class="xr-cm-row"><span>수집 방식</span><b>${escapeHtml(methodLabel)}</b></div>`);
  if (typeof d.added === "number") rows.push(`<div class="xr-cm-row"><span>이번 추가</span><b>${d.added}건</b></div>`);
  if (typeof d.totalPeople === "number") rows.push(`<div class="xr-cm-row"><span>저장 총 인원</span><b>${d.totalPeople}명</b></div>`);
  if (typeof d.incomplete === "number") rows.push(`<div class="xr-cm-row"><span>미완 수집 트윗</span><b>${d.incomplete}개${d.incomplete > 0 ? " ⚠" : ""}</b></div>`);
  if (d.counts) rows.push(`<div class="xr-cm-row"><span>유형별(마음/알티/인용/멘션)</span><b>${d.counts.like||0}·${d.counts.retweet||0}·${d.counts.quote||0}·${d.counts.mention||0}</b></div>`);
  if (d.qids) rows.push(`<div class="xr-cm-row"><span>API 확보(마음/알티/인용멘션)</span><b>${d.qids.Favoriters?"O":"X"}·${d.qids.Retweeters?"O":"X"}·${d.qids.SearchTimeline?"O":"X"}</b></div>`);
  if (typeof d.maxReactors === "number" && d.maxReactors > 0) rows.push(`<div class="xr-cm-row"><span>최다 반응 트윗(수집)</span><b>${d.maxReactors}명</b></div>`);
  if (d.supplemented && d.supplemented.length) rows.push(`<div class="xr-cm-row"><span>DOM 보완</span><b>${escapeHtml(d.supplemented.join(", "))}</b></div>`);
  if (d.method === "dom" && d.reason) rows.push(`<div class="xr-cm-row"><span>API 미사용 사유</span><b>${escapeHtml(String(d.reason))}</b></div>`);
  if (d.error) rows.push(`<div class="xr-cm-row"><span>오류</span><b>${escapeHtml(String(d.error))}</b></div>`);

  // 상황별 안내
  let hint = "";
  if (d.method === "dom") {
    hint = "API로 안 걷혀 기존 방식으로 수집했습니다. 설정의 <b>‘정밀 수집’</b>을 켜면 더 많이 수집됩니다. (또는 X에서 좋아요 목록을 한 번 열면 다음엔 API로 전원 수집)";
  } else if (d.method === "api" && d.added === 0) {
    hint = "API는 실행됐으나 <b>추출 0</b>입니다. 콘솔(F12)의 <code>[X Ranker API]</code>/<code>GraphQL errors</code> 로그를 확인하세요.";
  } else if (d.incomplete > 0) {
    hint = "미완 트윗은 해당 목록을 직접 열면 보강됩니다. 콘솔 <code>xrAudit()</code>로 확인.";
  }
  const modal = document.createElement("div");
  modal.id = "xr-complete-modal";
  modal.className = "theme-" + (settings.theme === "custom" ? "custom" : settings.theme);
  modal.innerHTML = `
    <div class="xr-cm-box ${isError ? "err" : "ok"}">
      <div class="xr-cm-title">${isError ? "⚠ 집계 종료" : "✓ 집계 완료"}</div>
      <div class="xr-cm-msg">${escapeHtml((message || "").replace(/^[✓✗]\s*/, ""))}</div>
      ${rows.length ? `<div class="xr-cm-detail">${rows.join("")}</div>` : ""}
      ${hint ? `<div class="xr-cm-hint">${hint}</div>` : ""}
      <div class="xr-cm-actions">
        ${d.resumable ? '<button class="xr-cm-resume">이어서 수집</button>' : ''}
        <button class="xr-cm-close">확인</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
  if (settings.theme === "custom") applyCustomThemeTo(modal);
  const close = () => modal.remove();
  modal.querySelector(".xr-cm-close").addEventListener("click", close);
  modal.querySelector(".xr-cm-resume")?.addEventListener("click", () => { close(); if (!autoRunning) startAuto(); }); // 레이트리밋/부분수집 후 원클릭 재개
  modal.addEventListener("click", (e) => { if (e.target === modal) close(); });
  // 자동으로 닫지 않음 — 진단 수치(API 확보·수집방식·유형별)를 사용자가 읽을 수 있게 [확인] 누를 때까지 유지.
}
// 완료 모달에도 커스텀 테마 변수를 입혀 색을 맞춤
function applyCustomThemeTo(el) {
  const c = settings.customTheme; if (!c) return;
  const ac = customAccent(c);
  try {
    el.style.setProperty("--xr-bg", hexToRgba(c.bg, (c.opacity ?? 70) / 100));
    el.style.setProperty("--xr-fg", c.fg);
    el.style.setProperty("--xr-accent", ac);
    el.style.setProperty("--xr-bg-solid", c.bg);
    el.style.setProperty("--xr-surface", c.bg);
    el.style.setProperty("--xr-border", hexToRgba(ac, 0.3));
  } catch {}
}
function refreshCollect() {
  // 모든 수집 상태 완전 초기화
  interactions = {};
  tweetStats = {};
  processedKeys.clear();
  lastCollectRun = 0;
  collectQueued = false;        // ⭐ 큐 플래그 리셋 (안 하면 이후 observer가 무시됨)
  if (saveIntTimer) { clearTimeout(saveIntTimer); saveIntTimer = null; } // 대기 중 병합저장 취소
  saveIntInFlight = true;       // ⭐ 아래 set으로 인한 storage 이벤트를 자기 것으로 간주해 무시
  // resetSignal: 다른 탭에도 "진짜 리셋"임을 알리는 명시적 신호 (빈 interactions만으로는 다른 탭이 무시함)
  chrome.storage.local.set({ interactions:{}, tweetStats:{}, resetSignal: Date.now() }, () => {
    setTimeout(() => { saveIntInFlight = false; }, 300);
    render(); renderSidePanel(); renderGraphPanel();
    setProgress("집계 리셋됨. 재수집...");
    // 여러 번 시도해 확실히 재수집 (X DOM이 늦게 뜨는 경우 대비)
    let tries = 0;
    const retry = () => {
      processedKeys.clear();      // 매 시도마다 dedup 초기화
      lastCollectRun = 0;
      collectQueued = false;
      collect();
      tries++;
      if (tries < 3) setTimeout(retry, 900);
      else setTimeout(() => setProgress(""), 2000);
    };
    setTimeout(retry, 300);
  });
}
function resetAllData() {
  // 이름 그대로 "전체 초기화": 모든 저장 키를 한 번에 제거하고 새로고침한다.
  //  - clear() 후 reload → loadAll이 아무 값도 못 읽어 settings=DEFAULTS, 나머지 빈 상태로 재초기화됨.
  //  - 배경 이미지(settings.customTheme.bgImage)/배너/스티커/테마/위젯 위치/투두/메모/사용시간까지 모두 삭제.
  //  - 개별 키를 지우고 메모리·UI를 수동 복구하는 것보다 누락·꼬임 없이 확실.
  if (saveIntTimer) { clearTimeout(saveIntTimer); saveIntTimer = null; }
  chrome.storage.local.clear(() => {
    void chrome.runtime.lastError;
    location.reload();
  });
}

// ============================================================
// 사이드 패널 (유니크 카운트)
// ============================================================
function createSidePanel() {
  document.getElementById("x-ranker-tweets-panel")?.remove();
  sidePanel = document.createElement("div");
  sidePanel.id = "x-ranker-tweets-panel";
  sidePanel.innerHTML = `
    <div class="xr-tp-header" id="xr-tp-header">
      <span>인기글 Top 10</span>
      <button class="xr-mini-btn" data-action="tp-close">접기</button>
    </div>
    <div class="xr-tp-summary" id="xr-tp-summary"></div>
    <ul class="xr-tp-list" id="xr-tp-list"></ul>
  `;
  document.body.appendChild(sidePanel);
  if (settings.tweetsPanelPos.x !== null && settings.tweetsPanelPos.y !== null) {
    sidePanel.style.left = settings.tweetsPanelPos.x + "px";
    sidePanel.style.top = settings.tweetsPanelPos.y + "px";
  } else {
    const r = widget.getBoundingClientRect();
    sidePanel.style.left = (r.right + 8) + "px";
    sidePanel.style.top = r.top + "px";
  }
  sidePanel.style.display = settings.tweetsPanelOpen ? "flex" : "none";
  sidePanel.addEventListener("click", (e) => {
    if (e.target.closest('[data-action="tp-close"]')) {
      settings.tweetsPanelOpen = false;
      saveSettings();
      sidePanel.style.display = "none";
    }
  });
  setupDrag(sidePanel.querySelector("#xr-tp-header"), sidePanel, (pos) => {
    settings.tweetsPanelPos = pos; saveSettings();
  });
}
function toggleSidePanel() {
  settings.tweetsPanelOpen = !settings.tweetsPanelOpen;
  saveSettings();
  sidePanel.style.display = settings.tweetsPanelOpen ? "flex" : "none";
  if (settings.tweetsPanelOpen) renderSidePanel();
}
// ── 그래프 대시보드 패널(별도 창) ──
function createGraphPanel() {
  document.getElementById("x-ranker-graph-panel")?.remove();
  graphPanel = document.createElement("div");
  graphPanel.id = "x-ranker-graph-panel";
  const tabs = GRAPH_PERIODS.map((p) => `<button class="xr-gp-tab" data-gperiod="${p.key}">${p.label}</button>`).join("");
  graphPanel.innerHTML = `
    <div class="xr-gp-header" id="xr-gp-header">
      <span class="xr-gp-htitle">반응 그래프</span>
      <div class="xr-gp-tabs">${tabs}</div>
      <button class="xr-mini-btn" data-action="gp-close">접기</button>
    </div>
    <div class="xr-gp-body" id="xr-gp-body"></div>
  `;
  document.body.appendChild(graphPanel);
  if (settings.graphPanelPos.x !== null && settings.graphPanelPos.y !== null) {
    graphPanel.style.left = settings.graphPanelPos.x + "px";
    graphPanel.style.top = settings.graphPanelPos.y + "px";
  } else {
    const r = widget.getBoundingClientRect();
    graphPanel.style.left = Math.max(10, r.left - 600) + "px";
    graphPanel.style.top = r.top + "px";
  }
  if (settings.graphPanelSize && settings.graphPanelSize.w) {
    graphPanel.style.width = settings.graphPanelSize.w + "px";
    graphPanel.style.height = settings.graphPanelSize.h + "px";
  }
  graphPanel.style.display = settings.graphPanelOpen ? "flex" : "none";
  graphPanel.addEventListener("click", (e) => {
    if (e.target.closest('[data-action="gp-close"]')) {
      settings.graphPanelOpen = false; saveSettings();
      graphPanel.style.display = "none";
      return;
    }
    const tab = e.target.closest("[data-gperiod]");
    if (tab) { settings.graphPeriod = tab.dataset.gperiod; saveSettings(); renderGraphPanel(); }
  });
  setupDrag(graphPanel.querySelector("#xr-gp-header"), graphPanel, (pos) => {
    settings.graphPanelPos = pos; saveSettings();
  });
  // 리사이즈(CSS resize:both) 변경 시 크기 저장
  try {
    let rzT = null;
    new ResizeObserver(() => {
      if (rzT) clearTimeout(rzT);
      rzT = setTimeout(() => {
        settings.graphPanelSize = { w: graphPanel.offsetWidth, h: graphPanel.offsetHeight };
        saveSettings();
      }, 400);
    }).observe(graphPanel);
  } catch {}
  if (settings.graphPanelOpen) renderGraphPanel();
}
function toggleGraphPanel() {
  if (!graphPanel) createGraphPanel();
  settings.graphPanelOpen = !settings.graphPanelOpen;
  saveSettings();
  graphPanel.style.display = settings.graphPanelOpen ? "flex" : "none";
  if (settings.graphPanelOpen) renderGraphPanel();
}
// 멘션 고유 인원(멘션은 트윗별 귀속이 없어 인기글엔 총합으로 표기). 비계는 sourceId distinct.
function mentionPeopleCount() {
  let n = 0; const prot = new Set();
  for (const uid in interactions) {
    const ev = interactions[uid].events; if (!ev) continue;
    if (uid === "__protected__") {
      for (const k in ev) { const p = k.split(":"); if (p[p.length - 1] === "mention" && p.length >= 3) prot.add(p[1]); }
    } else {
      for (const k in ev) { if (k.endsWith(":mention")) { n++; break; } }
    }
  }
  return n + prot.size;
}
function renderSidePanel() {
  if (!sidePanel) return;
  const sum = sidePanel.querySelector("#xr-tp-summary");
  if (sum) { const m = mentionPeopleCount(); sum.textContent = `나를 멘션한 사람 ${m}명`; sum.style.display = m > 0 ? "block" : "none"; }
  const list = sidePanel.querySelector("#xr-tp-list");
  if (!list) return;
  const items = Object.entries(tweetStats)
    .map(([id, s]) => ({
      id, preview: s.preview || "",
      // 멘션은 '멘션한 트윗'(남의 트윗)에 귀속되므로 내 트윗별 수치가 아니다 → 인기글에서 제외.
      //  (나를 멘션한 사람 수는 위 요약줄에서 사람 기준으로 보여준다)
      like: s.like_count || 0, rt: s.retweet_count || 0, qt: s.quote_count || 0,
      score: (s.like_count||0) + (s.retweet_count||0) + (s.quote_count||0),
      // 커버리지: 좋아요/알티/인용 중 실제 수집한 항목이 모두 "완전 수집(바닥 도달)"인지.
      //  자동 수집 시 목록을 끝까지 못 긁으면 false → ⚠로 표시해 재수집/수동 확인 유도.
      complete: coverageComplete(s),
    }))
    // 수집된 트윗(미리보기 있음)은 반응이 0이어도 표시. 반응 순으로 정렬해 상위 10개.
    .filter((t) => t.preview || t.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);
  if (items.length === 0) {
    list.innerHTML = '<li class="xr-tp-empty">자동 수집 후 표시됩니다</li>';
    return;
  }
  const ownUser = settings.ownUsername;
  list.innerHTML = items.map((t, i) => `
    <li>
      <span class="xr-tp-rank">${i + 1}</span>
      <a class="xr-tp-text" href="https://x.com/${escapeAttr(ownUser)}/status/${escapeAttr(t.id)}?xr_view=1#xr-view=1" target="_blank" rel="noopener noreferrer">
        ${escapeHtml(t.preview || "(미리보기 없음)")}
      </a>
      <div class="xr-tp-stats">좋아요 ${t.like} · 알티 ${t.rt} · 인용 ${t.qt}${t.complete ? '' : ' <span class="xr-tp-warn" title="목록을 끝까지 수집하지 못했을 수 있음 — 직접 열어보면 보강됩니다">⚠ 일부</span>'}</div>
    </li>
  `).join("");
}
// ── 기간별 반응유형 4선 꺾은선 그래프 ──────────────────────────────
// 저장된 interactions 이벤트(타임스탬프=수집 시각)를 선택 기간 버킷으로 집계.
// 별도 영속 상태를 두지 않으므로 새로고침하면 그래프 집계는 자연히 초기화되고(재계산),
// interactions/tweetStats 원본은 그대로 유지된다.
// 색상은 Mindora 팔레트 기반(더스티핑크/세이지/뮤트블루/앰버). 어두운 테마에서도 구분되도록 채도 확보.
const GRAPH_SERIES = [
  { type:"like",    label:"마음", color:"#E8AEB7" },
  { type:"retweet", label:"알티", color:"#5E8B7E" },
  { type:"quote",   label:"인용", color:"#A7C7E7" },
  { type:"mention", label:"멘션", color:"#C9A227" },
];
// 그래프 패널의 기간 전환 버튼(하나씩 크게 보기).
const GRAPH_PERIODS = [
  { key:"day", label:"일별", ms:14*24*3600*1000 },
  { key:"week", label:"일주일", ms:7*24*3600*1000 },
  { key:"month", label:"1개월", ms:30*24*3600*1000 },
  { key:"halfyear", label:"6개월", ms:182*24*3600*1000 },
  { key:"year", label:"1년", ms:365*24*3600*1000 },
];
// 하루 단위 버킷. 각 반응을 '그 트윗이 올라온 날(tweetStats[tweetId].created_at)'에 배치하고,
// 게시일이 없으면(멘션=unknown/구데이터/legacy) 이벤트 타임스탬프(수집 시각)로 폴백한다.
// spanMs = 표시 기간(ms). 별도 영속 상태 없이 매번 interactions에서 파생.
function computeGraphSeries(spanMs) {
  const now = Date.now();
  const nB = Math.max(1, Math.round(spanMs / DAY));
  const bMs = DAY;
  const start = now - nB * DAY;
  const series = {}; for (const s of GRAPH_SERIES) series[s.type] = new Array(nB).fill(0);
  for (const uid in interactions) {
    const ev = interactions[uid].events; if (!ev) continue;
    for (const key in ev) {
      const ci = key.lastIndexOf(":"); if (ci < 0) continue;
      const type = key.slice(ci + 1);
      if (!series[type]) continue;
      const tweetId = key.slice(0, ci);
      const posted = tweetStats[tweetId] && tweetStats[tweetId].created_at;
      const when = (typeof posted === "number" && posted > 0) ? posted : ev[key];
      if (typeof when !== "number") continue;
      // 기간 밖(오래된 트윗)이라도 드롭하지 말고 가장자리 버킷으로 클램프 → 그래프 총합=실제 총합.
      let idx = Math.floor((when - start) / bMs);
      if (idx < 0) idx = 0; if (idx >= nB) idx = nB - 1;
      series[type][idx]++;
    }
  }
  return { series, nB, start, bMs };
}
function computeTotals(spanMs) {
  const { series } = computeGraphSeries(spanMs);
  const totals = {}; for (const s of GRAPH_SERIES) totals[s.type] = series[s.type].reduce((a, b) => a + b, 0);
  return totals;
}
// 4색 꺾은선 SVG. big=true면 큰 차트 + 각 버킷 투명원 <title> 툴팁(날짜·유형별 수치) + 눈금 라벨.
function svgLineChart(spanMs, title, big) {
  const { series, nB, start, bMs } = computeGraphSeries(spanMs);
  let max = 0; for (const s of GRAPH_SERIES) for (const v of series[s.type]) if (v > max) max = v;
  const W = big ? 440 : 260, H = big ? 240 : 108, padL = 22, padR = 8, padT = 10, padB = 18;
  const iw = W - padL - padR, ih = H - padT - padB, gridY = padT + ih;
  const xOf = (i) => padL + (nB <= 1 ? iw / 2 : (i / (nB - 1)) * iw);
  const yOf = (v) => padT + ih - (max <= 0 ? 0 : (v / max) * ih);
  const fmt = (ms) => { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()}`; };
  let inner;
  if (max === 0) {
    inner = `<text x="${W / 2}" y="${H / 2}" font-size="11" text-anchor="middle" fill="currentColor" fill-opacity="0.5">이 기간에 수집된 반응 없음</text>`;
  } else {
    const lines = GRAPH_SERIES.map((s) => {
      const pts = series[s.type].map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(" ");
      return `<polyline points="${pts}" fill="none" stroke="${s.color}" stroke-width="${big ? 2 : 1.6}" stroke-linejoin="round" stroke-linecap="round"/>`;
    }).join("");
    // 버킷마다 차트 전체 높이의 투명 세로 밴드 + data-tip → JS 커스텀 툴팁(그 열 어디에 올려도 표시)
    const bandW = nB > 1 ? iw / (nB - 1) : iw;
    let dots = "";
    for (let i = 0; i < nB; i++) {
      const tip = `${fmt(start + i * bMs)} · 마음 ${series.like[i]} · 알티 ${series.retweet[i]} · 인용 ${series.quote[i]} · 멘션 ${series.mention[i]}`;
      const bx = (xOf(i) - bandW / 2).toFixed(1);
      dots += `<rect class="xr-gp-band" x="${bx}" y="${padT}" width="${bandW.toFixed(1)}" height="${ih}" fill="transparent" data-tip="${tip.replace(/"/g, "&quot;")}"></rect>`;
      // 각 유형 값 점(작게)도 표시(값>0)
      for (const s of GRAPH_SERIES) if (series[s.type][i] > 0) dots += `<circle cx="${xOf(i).toFixed(1)}" cy="${yOf(series[s.type][i]).toFixed(1)}" r="${big ? 2.2 : 1.6}" fill="${s.color}"/>`;
    }
    const grid = `<line x1="${padL}" y1="${gridY}" x2="${W - padR}" y2="${gridY}" stroke="currentColor" stroke-opacity="0.25"/>`
      + `<text x="1" y="${padT + 5}" font-size="9" fill="currentColor" fill-opacity="0.6">${max}</text>`
      + `<text x="1" y="${gridY}" font-size="9" fill="currentColor" fill-opacity="0.6">0</text>`;
    const ticks = big ? [0, Math.floor((nB - 1) / 2), nB - 1] : [0, nB - 1];
    const xl = ticks.map((i) => `<text x="${xOf(i).toFixed(1)}" y="${H - 4}" font-size="9" text-anchor="${i === 0 ? "start" : i === nB - 1 ? "end" : "middle"}" fill="currentColor" fill-opacity="0.6">${fmt(start + i * bMs)}</text>`).join("");
    inner = grid + lines + dots + xl;
  }
  const par = big ? "xMidYMid meet" : "none";
  return `<div class="xr-gp-chart${big ? " xr-gp-big" : ""}">${title ? `<div class="xr-gp-ctitle">${title}</div>` : ""}`
    + `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="${par}" width="100%" height="100%">${inner}</svg></div>`;
}
// 반응유형별 총합 막대 SVG(기간 spanMs, 제목).
function svgBarChart(spanMs, title) {
  const totals = computeTotals(spanMs);
  const max = Math.max(1, ...GRAPH_SERIES.map((s) => totals[s.type]));
  const W = 130, H = 210, padT = 12, padB = 20, padL = 6, padR = 6;
  const ih = H - padT - padB, iw = W - padL - padR, n = GRAPH_SERIES.length;
  const slot = iw / n, bw = slot * 0.55;
  const bars = GRAPH_SERIES.map((s, i) => {
    const v = totals[s.type], h = (v / max) * ih, x = padL + i * slot + (slot - bw) / 2, y = padT + ih - h;
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" fill="${s.color}" rx="1"/>`
      + `<text x="${(x + bw / 2).toFixed(1)}" y="${(y - 2).toFixed(1)}" font-size="9" text-anchor="middle" fill="currentColor" fill-opacity="0.85">${v}</text>`
      + `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 6}" font-size="8" text-anchor="middle" fill="currentColor" fill-opacity="0.75">${s.label}</text>`;
  }).join("");
  const base = `<line x1="${padL}" y1="${padT + ih}" x2="${W - padR}" y2="${padT + ih}" stroke="currentColor" stroke-opacity="0.25"/>`;
  return `<div class="xr-gp-chart xr-gp-bar"><div class="xr-gp-ctitle">${title}</div>`
    + `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" width="100%" height="100%">${base}${bars}</svg></div>`;
}
function renderGraphPanel() {
  if (!graphPanel || !settings.graphPanelOpen) return; // 닫혀 있으면 계산 생략(폴링 비용↓)
  const body = graphPanel.querySelector("#xr-gp-body");
  if (!body) return;
  const per = GRAPH_PERIODS.find((p) => p.key === settings.graphPeriod) || GRAPH_PERIODS[0];
  // 헤더 기간 버튼 활성 상태 갱신
  graphPanel.querySelectorAll(".xr-gp-tab").forEach((b) => b.classList.toggle("active", b.dataset.gperiod === per.key));
  const legend = GRAPH_SERIES.map((s) => `<span class="xr-graph-lg"><i style="background:${s.color}"></i>${s.label}</span>`).join("");
  body.innerHTML = `
    <div class="xr-gp-main">
      ${svgLineChart(per.ms, `${per.label} 반응 추이 (그래프에 마우스를 올리면 상세)`, true)}
      <div class="xr-graph-legend">${legend}</div>
    </div>
    <div class="xr-gp-side">${svgBarChart(365 * DAY, "종합(1년)")}</div>`;
  attachGraphTooltip();
}
// 큰 차트 위 세로 밴드(data-tip)에 마우스 올리면 HTML 커스텀 툴팁 표시(네이티브 title보다 확실).
function attachGraphTooltip() {
  const svg = graphPanel.querySelector(".xr-gp-big svg");
  if (!svg) return;
  let tip = graphPanel.querySelector("#xr-gp-tip");
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "xr-gp-tip";
    graphPanel.appendChild(tip);
  }
  const hide = () => { tip.style.display = "none"; };
  svg.addEventListener("mousemove", (e) => {
    const t = e.target.closest(".xr-gp-band");
    if (!t) { hide(); return; }
    tip.textContent = t.getAttribute("data-tip") || "";
    const r = graphPanel.getBoundingClientRect();
    let x = e.clientX - r.left + 12, y = e.clientY - r.top + 12;
    tip.style.display = "block";
    // 패널 밖으로 안 나가게 보정
    x = Math.min(x, graphPanel.clientWidth - tip.offsetWidth - 6);
    tip.style.left = Math.max(4, x) + "px";
    tip.style.top = Math.max(4, y) + "px";
  });
  svg.addEventListener("mouseleave", hide);
}
// 트윗의 수집 커버리지 판정: 실제 수집한(카운트>0) 액션들이 모두 완전수집(_complete)이면 true.
// 데이터가 아직 없으면(수집 전) true 취급(경고 남발 방지).
function coverageComplete(s) {
  if (!s) return true;
  const pairs = [["like_count","like_complete"],["retweet_count","retweet_complete"],["quote_count","quote_complete"]];
  for (const [c, k] of pairs) {
    if ((s[c] || 0) > 0 && s[k] !== true) return false;
  }
  return true;
}

// ============================================================
// 복원 아이콘 (흰 바탕/검은 선/이모지 없음/드래그)
// ============================================================
function createRestoreIcon() {
  document.getElementById("xr-restore-icon")?.remove();
  restoreIcon = document.createElement("button");
  restoreIcon.id = "xr-restore-icon";
  restoreIcon.title = "위젯 열기 (드래그 이동 가능)";
  document.body.appendChild(restoreIcon);

  if (settings.restoreIconPos.x !== null && settings.restoreIconPos.y !== null) {
    restoreIcon.style.left = settings.restoreIconPos.x + "px";
    restoreIcon.style.top = settings.restoreIconPos.y + "px";
    restoreIcon.style.right = "auto";
  } else {
    restoreIcon.style.top = "100px";
    restoreIcon.style.right = "20px";
  }

  // 드래그 vs 클릭 구분
  let dragging = false, moved = false, startX = 0, startY = 0, offX = 0, offY = 0;
  restoreIcon.addEventListener("mousedown", (e) => {
    dragging = true; moved = false;
    startX = e.clientX; startY = e.clientY;
    const r = restoreIcon.getBoundingClientRect();
    offX = e.clientX - r.left; offY = e.clientY - r.top;
    e.preventDefault();
  });
  window.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    if (Math.abs(e.clientX - startX) > 3 || Math.abs(e.clientY - startY) > 3) moved = true;
    restoreIcon.style.left = (e.clientX - offX) + "px";
    restoreIcon.style.top = (e.clientY - offY) + "px";
    restoreIcon.style.right = "auto";
  });
  window.addEventListener("mouseup", () => {
    if (!dragging) return;
    dragging = false;
    if (moved) {
      const r = restoreIcon.getBoundingClientRect();
      settings.restoreIconPos = { x: r.left, y: r.top };
      saveSettings();
    } else {
      // 클릭 = 위젯 복원
      settings.hidden = false;
      saveSettings();
      widget.classList.remove("hidden");
      restoreIcon.classList.remove("visible");
      syncAttachedStickers(); // 위젯 복원 시 부착 스티커도 다시 표시
    }
  });

  if (settings.hidden) restoreIcon.classList.add("visible");
}

// ============================================================
// 내보내기 / 가져오기
// ============================================================
function exportData() {
  // 버전은 하드코딩 대신 매니페스트에서 읽어 실제 배포 버전과 항상 일치시킨다.
  let ver = "";
  try { ver = chrome.runtime.getManifest().version || ""; } catch {}
  const data = {
    settings, interactions, tweetStats, memoHtml, todos, usageSec, stickers,
    exported_at: new Date().toISOString(), version: ver,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `x-ranker-backup-${new Date().toISOString().slice(0,10)}.json`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
}
function importData() {
  const input = document.createElement("input");
  input.type = "file"; input.accept = "application/json";
  input.onchange = async () => {
    const f = input.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!confirm("현재 데이터를 백업으로 덮어씁니다. 계속?")) return;
      if (data.version) console.log(`[X Ranker] 백업 가져오기: 백업 버전 ${data.version}`);
      const toSave = {};
      // 예전 버전 백업이면 누락 필드가 있을 수 있으므로 DEFAULTS로 정규화한 뒤 저장.
      // (reload 후 loadAll에서도 병합되지만, 명시적으로 한 번 더 방어)
      if (data.settings) toSave.settings = mergeDefaults(DEFAULTS, data.settings);
      if (data.interactions) toSave.interactions = data.interactions;
      if (data.tweetStats) toSave.tweetStats = data.tweetStats;
      if (typeof data.memoHtml === "string") toSave.memoHtml = data.memoHtml;
      else if (typeof data.memo === "string") toSave.memoHtml = escapeHtml(data.memo);
      if (Array.isArray(data.todos)) toSave.todos = data.todos;
      if (typeof data.usageSec === "number") toSave.usageSec = data.usageSec;
      if (Array.isArray(data.stickers)) {
        clampImportedStickers(data.stickers); // 화면 밖으로 나간 비부착 스티커를 현재 뷰포트로 보정
        toSave.stickers = data.stickers;
      }
      await chrome.storage.local.set(toSave);
      alert("가져오기 완료. 새로고침합니다.");
      location.reload();
    } catch (e) { alert("가져오기 실패: " + e.message); }
  };
  input.click();
}

// ============================================================
// 드래그 / 리사이즈
// ============================================================
function setupDrag(handle, target, onEnd, onMove) {
  let drag = null;
  handle.addEventListener("mousedown", (e) => {
    if (e.target.closest("button, input, textarea, a, [contenteditable]")) return;
    const rect = target.getBoundingClientRect();
    drag = { ox: e.clientX - rect.left, oy: e.clientY - rect.top };
    e.preventDefault();
  });
  window.addEventListener("mousemove", (e) => {
    if (!drag) return;
    target.style.left = (e.clientX - drag.ox) + "px";
    target.style.top = (e.clientY - drag.oy) + "px";
    target.style.right = "auto";
    if (onMove) onMove();
  });
  window.addEventListener("mouseup", () => {
    if (drag) {
      const r = target.getBoundingClientRect();
      onEnd({ x: r.left, y: r.top });
      drag = null;
    }
  });
}
function setupResizeHandles(target) {
  target.querySelectorAll(".xr-rh").forEach((h) => {
    h.addEventListener("mousedown", (e) => {
      const es = h.dataset.edges || "";
      const edges = { top: es.includes("n"), bottom: es.includes("s"), left: es.includes("w"), right: es.includes("e") };
      const r = target.getBoundingClientRect();
      activeResize = { target, edges, sx: e.clientX, sy: e.clientY, sw: r.width, sh: r.height, sl: r.left, st: r.top };
      e.preventDefault(); e.stopPropagation();
    });
  });
}
function setupResizeGlobalHandlers() {
  window.addEventListener("mousemove", (e) => {
    if (!activeResize) return;
    const s = activeResize;
    const dx = e.clientX - s.sx, dy = e.clientY - s.sy;
    let w = s.sw, h = s.sh, l = s.sl, t = s.st;
    if (s.edges.right) w = Math.max(280, s.sw + dx);
    if (s.edges.bottom) h = Math.max(320, s.sh + dy);
    if (s.edges.left) { const nw = Math.max(280, s.sw - dx); l = s.sl + (s.sw - nw); w = nw; }
    if (s.edges.top) { const nh = Math.max(320, s.sh - dy); t = s.st + (s.sh - nh); h = nh; }
    s.target.style.width = w + "px";
    s.target.style.height = h + "px";
    s.target.style.left = l + "px";
    s.target.style.top = t + "px";
    s.target.style.right = "auto";
    if (s.target === widget) syncAttachedStickers();
  });
  window.addEventListener("mouseup", () => {
    if (!activeResize) return;
    const r = activeResize.target.getBoundingClientRect();
    settings.size = { w: r.width, h: r.height };
    settings.pos = { x: r.left, y: r.top };
    saveSettings();
    if (activeResize.target === widget) syncAttachedStickers();
    activeResize = null;
  });
}
