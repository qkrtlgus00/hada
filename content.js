// ============================================================
// 내 계정 관심 프로필 순위 v0.5.1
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

// 현재 자동수집 요청의 reqId (background의 runAutoNow에서 받음). URL 자동실행이면 null.
let currentAutoReqId = null;

// autoResult를 background가 확실히 받도록 여러 번 재전송 (준비 타이밍 경쟁 방지).
function sendAutoResult(mode, data, error) {
  const payload = { action: "autoResult", mode, data: data || [] };
  if (currentAutoReqId != null) payload.reqId = currentAutoReqId;
  if (error) payload.error = error;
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
      runAutoMode(msg.mode);
    }
    sendResponse && sendResponse({ ok: true });
    return false;
  }
});

if (AUTO_MODE) {
  // background의 runAutoNow(reqId 포함)가 먼저 도착할 기회를 준다.
  // 800ms 내 안 오면 URL 감지로 폴백 시작 (reqId 없이).
  setTimeout(() => {
    if (!autoModeStarted) {
      autoModeStarted = true;
      runAutoMode(AUTO_MODE);
    }
  }, 800);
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
const THEMES = [
  { key:"dark", label:"다크" }, { key:"light", label:"라이트" },
  { key:"red", label:"빨강" }, { key:"orange", label:"주황" },
  { key:"blue", label:"파랑" }, { key:"yellow", label:"노랑" },
  { key:"green", label:"초록" }, { key:"sky", label:"하늘" }, { key:"purple", label:"보라" },
];
const PERIODS = [
  { key:"day", label:"일별", ms:24*3600*1000 },
  { key:"week", label:"주간", ms:7*24*3600*1000 },
  { key:"month", label:"월간", ms:30*24*3600*1000 },
  { key:"all", label:"전체", ms:0 },
];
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
    // 콘텐츠 대기 (100ms 간격 빠른 폴링, 최대 5초)
    const ready = await waitFor(() => hasContent(mode), 5000, 100);
    if (!ready) {
      console.log(`[X Ranker AUTO] 콘텐츠 타임아웃 (path=${location.pathname})`);
      sendAutoResult(mode, []);
      return;
    }
    // 스크롤하며 누적 수집 (목록 전체를 빠짐없이 모음)
    let data = await autoScrollAndCollect(mode);
    // 0명이면 잠깐 더 기다렸다 재시도
    if (data.length === 0) {
      console.log(`[X Ranker AUTO] 추출 0 - 재시도`);
      await sleep(800);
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
    sendAutoResult(mode, data);
  } catch (e) {
    console.warn(`[X Ranker AUTO] 오류:`, e.message);
    sendAutoResult(mode, []);
  }
}
function hasContent(mode) {
  if (mode === "profile") return findTweetArticles().length > 0;
  const dlg = getActiveDialog();
  return findUserCells(dlg).length > 0 || findTweetArticles(dlg).length > 0;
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
    for (let i = 0; i < 12; i++) {
      collectOnce();
      try { scroller.scrollTop = scroller.scrollHeight; } catch {}
      window.scrollBy(0, 2500);
      await sleep(350);
      if (acc.length === lastLen) { stable++; if (stable >= 3) break; }
      else { stable = 0; lastLen = acc.length; }
    }
    collectOnce();
    return acc;
  }
  // likes/retweets/quotes: 사용자 누적 수집
  const useCell = mode === "likes" || mode === "retweets";
  const seen = new Map(); const acc = [];  // key -> acc 내 인덱스 (인장 보강용)
  const collectOnce = () => {
    const dlg = getActiveDialog();
    const els = useCell ? findUserCells(dlg) : findTweetArticles(dlg);
    for (const el of els) {
      let ctxId = null;
      if (!useCell) {
        const link = el.querySelector('a[href*="/status/"]');
        const m = link?.getAttribute("href")?.match(/\/status\/(\d+)/);
        if (m) ctxId = m[1];
      }
      const u = extractUser(el);
      if (!u) continue;
      const key = u.id + ":" + (ctxId || "");
      if (seen.has(key)) {
        // 이미 수집된 사용자라도, 인장이 비어 있었는데 지금 로드됐으면 보강한다.
        const idx = seen.get(key);
        if (acc[idx] && !acc[idx].profile_image_url && u.profile_image_url) {
          acc[idx].profile_image_url = u.profile_image_url;
        }
        continue;
      }
      seen.set(key, acc.length);
      acc.push({ ...u, context_tweet_id: ctxId });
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
  let stable = 0, lastLen = 0, scroller = null;
  for (let i = 0; i < 25; i++) {   // 충분히 많이 스크롤 (조기종료 있음)
    collectOnce();
    if (!scroller || i % 3 === 0) scroller = findScroller();
    try { scroller.scrollTop = scroller.scrollHeight; } catch {}
    window.scrollBy(0, 2500);
    await sleep(350);
    collectOnce();
    // 스크롤 직후 새 항목이 로드될 시간을 조금 더 주고 재수집
    await sleep(150);
    collectOnce();
    if (acc.length === lastLen) { stable++; if (stable >= 4) break; }  // 4회 연속 안 늘면 종료
    else { stable = 0; lastLen = acc.length; }
  }
  // 맨 위로 올려 상단 항목 인장까지 로드시킨 뒤, 인장 로딩을 기다리고 최종 보강 수집
  try { if (scroller) scroller.scrollTop = 0; } catch {}
  window.scrollTo(0, 0);
  await sleep(300);
  await waitForAvatars(getActiveDialog(), 2500);
  collectOnce();
  // 인장이 아직 빈 항목이 많으면 한 번 더 트리거 후 재수집
  const emptyCount = acc.filter((u) => !u.profile_image_url).length;
  if (emptyCount > 0) {
    await waitForAvatars(getActiveDialog(), 1500);
    collectOnce();
  }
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
    const u = extractUser(el);
    if (!u) { fail++; continue; }
    const key = u.id + ":" + (ctxId || "");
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
function findTweetArticles(scopeEl) {
  const c = scopeEl || getMainContainer();
  return Array.from(c.querySelectorAll('article[data-testid="tweet"]'));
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
  let name = username;
  for (const span of el.querySelectorAll("span")) {
    const t = (span.textContent || "").trim();
    if (!t || t.startsWith("@") || t.length > 50 || t === username || span.querySelector("span")) continue;
    name = t; break;
  }
  return { id: username.toLowerCase(), username, name, profile_image_url: img };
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
function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
}
function genId() { return Date.now() + Math.random(); }

// ============================================================
// 기본값
// ============================================================
const DEFAULTS = {
  theme: "dark",
  customTheme: { fg:"#ffb6c1", bg:"#1a0a10", opacity:70, bgImage:"" },
  themePresets: [], // [{name, theme, customTheme}]
  customTitle: "",
  collapsed: false,
  hidden: false,
  ownUsername: "",
  maxDisplay: 30,
  activeTab: "total",
  pos: { x:null, y:null },
  size: { w:340, h:620 },
  restoreIconPos: { x:null, y:null },
  tweetLimit: 10,
  period: "all",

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
  memoToolbarOpen: false,
  rankCollapsed: false,
  showCompletedTodos: true,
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

let widget = null, sidePanel = null, stickersLayer = null, restoreIcon = null;
let lastUrl = location.href;
const processedKeys = new Set();
let autoRunning = false;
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
  createStickersLayer();
  createRestoreIcon();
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
    console.log("총 수집 인원:", Object.keys(interactions).length);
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
}
function loadAll() {
  return new Promise((resolve) => {
    chrome.storage.local.get(
      ["settings","interactions","tweetStats","memoHtml","memo","todos","usageSec","stickers"],
      (res) => {
        if (res.settings) settings = mergeDefaults(DEFAULTS, res.settings);
        if (res.interactions) interactions = migrateInteractions(res.interactions);
        if (res.tweetStats) tweetStats = res.tweetStats;
        if (typeof res.memoHtml === "string") memoHtml = res.memoHtml;
        else if (typeof res.memo === "string") memoHtml = escapeHtml(res.memo);
        if (Array.isArray(res.todos)) todos = res.todos;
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
  return out;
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
function saveTodos() { chrome.storage.local.set({ todos }); }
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
  checkPrimary();
  setInterval(checkPrimary, 3000);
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
  const was = isPrimary;
  if (res.primaryTabId === INSTANCE_ID) {
    isPrimary = true;
    chrome.storage.local.set({ primaryHeartbeat: now });
  } else if (stale || !res.primaryTabId) {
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
  setInterval(() => {
    const now = Date.now();
    if (activityRunning && (now - activityLastMove) > 3000) {
      usageSec += Math.max(0, (activityLastMove - activityRunStart) / 1000);
      activityRunning = false;
    }
    updateUsageDisplay();
  }, 500);
  setInterval(() => {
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
  setInterval(check, 8000);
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
  setInterval(cleanupCheckedTodos, 60000);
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
  const els = info.target === "usercell" ? findUserCells(scope) : findTweetArticles(scope);
  console.log(`[X Ranker] collect: type=${info.type}, target=${info.target}, 요소 ${els.length}개${info.viaDialog ? " (모달)" : ""}`);
  const now = Date.now();
  let newCount = 0;
  let extractFail = 0;
  let selfSkip = 0;
  const extracted = [];
  for (const el of els) {
    const u = extractUser(el);
    if (!u) { extractFail++; continue; }
    extracted.push(u.username + (u.profile_image_url ? "🖼" : "∅"));
    if (selfName && u.username.toLowerCase() === selfName) { selfSkip++; continue; }
    let tweetId = info.tweetId;
    if (!tweetId && info.target === "article") {
      const link = el.querySelector('a[href*="/status/"]');
      const m2 = link?.getAttribute("href")?.match(/\/status\/(\d+)/);
      if (m2) tweetId = m2[1];
    }
    if (!tweetId) tweetId = "unknown";
    const eventKey = tweetId + ":" + info.type;
    const dedup = pageKey + "::" + u.id + "::" + eventKey;
    if (processedKeys.has(dedup)) continue;
    processedKeys.add(dedup);
    if (!interactions[u.id]) {
      interactions[u.id] = { username:u.username, name:u.name, profile_image_url:u.profile_image_url, events:{} };
    }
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
  scheduleAvatarBackfill(els, scope);
}
let avatarBackfillTimer = null;
function scheduleAvatarBackfill(els, scope) {
  if (!els || els.length === 0) return;
  // 이번에 화면에 있던 요소들을 대상으로, 잠시 뒤 인장을 재추출해 빈 값만 채운다.
  if (avatarBackfillTimer) clearTimeout(avatarBackfillTimer);
  avatarBackfillTimer = setTimeout(() => {
    let filled = 0;
    for (const el of els) {
      let u;
      try { u = extractUser(el); } catch { u = null; }
      if (!u || !u.profile_image_url) continue;
      const rec = interactions[u.id];
      if (rec && !rec.profile_image_url) {
        rec.profile_image_url = u.profile_image_url;
        filled++;
      }
    }
    if (filled > 0) {
      console.log(`[X Ranker] 인장 보강: ${filled}명 채움`);
      saveInteractions();
      render();
    }
  }, 1200);
}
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
  setInterval(() => {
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
  setInterval(() => {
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
      setProgress(msg.message || "완료");
      updateAutoButton();
      chrome.storage.local.get(["interactions","tweetStats"], (res) => {
        if (res.interactions) interactions = migrateInteractions(res.interactions);
        if (res.tweetStats) tweetStats = res.tweetStats;
        render(); renderSidePanel();
      });
      setTimeout(() => setProgress(""), 5000);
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
    if (changes.interactions) {
      if (saveIntInFlight) return;
      const nv = changes.interactions.newValue || {};
      // ⚠ 빈 객체가 와도 현재 메모리를 지우지 않는다.
      //   (다른 탭/타이밍이 순간적으로 빈 값을 저장해도 내 수집 데이터가 날아가면 안 됨.
      //    명시적 초기화는 refreshCollect/resetAllData가 직접 처리)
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
      render();
    }
    if (changes.tweetStats) { tweetStats = changes.tweetStats.newValue || {}; renderSidePanel(); }
    if (changes.stickers) { stickers = changes.stickers.newValue || []; renderStickers(); }
    if (changes.todos) { todos = changes.todos.newValue || []; renderTodoList(); }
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
      <button class="xr-btn" data-action="add-sticker" title="스티커 추가">스티커＋</button>
    </div>

    <div class="xr-progress-banner" id="xr-progress-banner" style="display:none;"></div>

    <div class="xr-theme-picker" id="xr-theme-picker">
      <div class="xr-theme-grid" id="xr-theme-grid"></div>
      <div class="xr-custom-controls">
        <div class="xr-custom-row">
          <label>글자색</label>
          <input type="color" id="xr-custom-fg" value="${escapeAttr(settings.customTheme.fg)}">
          <span style="opacity:0.7;flex:1">${escapeHtml(settings.customTheme.fg)}</span>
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
            <button class="xr-mini-btn" data-action="toggle-completed-todos">${settings.showCompletedTodos ? "완료 표시" : "완료 숨김"}</button>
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
  widget.addEventListener("click", (e) => {
    const action = e.target.closest("[data-action]")?.dataset.action;
    if (action) handleAction(action, e);
    const tab = e.target.closest(".xr-tab")?.dataset.cat;
    if (tab) { settings.activeTab = tab; saveSettings(); render(); }
    const period = e.target.closest(".xr-period-btn")?.dataset.period;
    if (period) { settings.period = period; saveSettings(); render(); }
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
  const bgIn = widget.querySelector("#xr-custom-bg");
  const opIn = widget.querySelector("#xr-custom-opacity");
  const onCustom = () => {
    settings.customTheme.fg = fgIn.value;
    settings.customTheme.bg = bgIn.value;
    settings.customTheme.opacity = parseInt(opIn.value);
    settings.theme = "custom";
    widget.querySelector("#xr-opacity-val").textContent = settings.customTheme.opacity + "%";
    fgIn.nextElementSibling.textContent = fgIn.value;
    bgIn.nextElementSibling.textContent = bgIn.value;
    saveSettings(); applyState(); renderThemePicker();
  };
  fgIn.addEventListener("input", onCustom);
  bgIn.addEventListener("input", onCustom);
  opIn.addEventListener("input", onCustom);

  widget.querySelector("#xr-custom-bgimg-input")?.addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      settings.customTheme.bgImage = r.result;
      settings.theme = "custom";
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
      e.target.textContent = settings.showCompletedTodos ? "완료 표시" : "완료 숨김";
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
    case "data-reset": if (confirm("모든 랭킹 데이터를 초기화합니다.")) resetAllData(); break;
    case "data-export": exportData(); break;
    case "data-import": importData(); break;
    case "pick-bg-image": widget.querySelector("#xr-custom-bgimg-input")?.click(); break;
    case "clear-bg-image":
      settings.customTheme.bgImage = "";
      saveSettings(); applyState(); renderThemePicker();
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
  for (const el of [widget, sidePanel, stickersLayer].filter(Boolean))
    el.classList.remove(...themeCls, "theme-custom");
  if (settings.theme === "custom") {
    for (const el of [widget, sidePanel, stickersLayer].filter(Boolean)) el.classList.add("theme-custom");
    applyCustomTheme();
  } else {
    for (const el of [widget, sidePanel, stickersLayer].filter(Boolean)) el.classList.add("theme-" + settings.theme);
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
  // 위젯 접기/숨김 등으로 크기가 바뀌면 부착 스티커도 위치 갱신
  setTimeout(() => { try { syncAttachedStickers(); } catch {} }, 0);
}
function applyCustomTheme() {
  const c = settings.customTheme;
  const hasBg = !!c.bgImage;
  // 배경 이미지 있으면 accent-bg는 50% 불투명
  const accentBg = hasBg ? hexToRgba(c.fg, 0.5) : c.fg;
  for (const t of [widget, sidePanel, stickersLayer].filter(Boolean)) {
    t.style.setProperty("--xr-bg", hexToRgba(c.bg, c.opacity/100));
    t.style.setProperty("--xr-fg", c.fg);
    t.style.setProperty("--xr-accent", c.fg);
    t.style.setProperty("--xr-accent-bg", accentBg);
    t.style.setProperty("--xr-bg-solid", c.bg);
    t.style.setProperty("--xr-border", hexToRgba(c.fg, 0.15));
    t.style.setProperty("--xr-border-dark", hexToRgba(c.fg, 0.3));
    t.style.setProperty("--xr-hover", hexToRgba(c.fg, 0.14));
    t.style.setProperty("--xr-secondary-bg", hexToRgba(c.fg, 0.08));
  }
  if (c.bgImage) {
    widget.style.backgroundImage = `url(${c.bgImage})`;
    widget.style.backgroundRepeat = "no-repeat";
    widget.style.backgroundSize = "cover";
    widget.style.backgroundPosition = "center";
  } else widget.style.backgroundImage = "";
}
function clearCustomTheme() {
  const keys = ["--xr-bg","--xr-fg","--xr-accent","--xr-accent-bg","--xr-bg-solid","--xr-border","--xr-border-dark","--xr-hover","--xr-secondary-bg"];
  for (const t of [widget, sidePanel, stickersLayer].filter(Boolean))
    for (const k of keys) t.style.removeProperty(k);
  widget.style.backgroundImage = "";
}
function renderThemePicker() {
  const grid = widget.querySelector("#xr-theme-grid");
  grid.innerHTML = THEMES.map((t) =>
    `<button class="xr-theme-btn ${settings.theme === t.key ? "active" : ""}" data-theme="${t.key}">${t.label}</button>`
  ).join("") +
  `<button class="xr-theme-btn ${settings.theme === "custom" ? "active" : ""}" data-theme="custom">사용자</button>`;
  const btn = widget.querySelector('[data-action="pick-bg-image"]');
  if (btn) btn.textContent = settings.customTheme.bgImage ? "변경" : "이미지 선택";
  const clearBtn = widget.querySelector('[data-action="clear-bg-image"]');
  if (settings.customTheme.bgImage && !clearBtn && btn) {
    const b = document.createElement("button");
    b.className = "xr-file-btn"; b.dataset.action = "clear-bg-image"; b.textContent = "제거";
    btn.after(b);
  } else if (!settings.customTheme.bgImage && clearBtn) clearBtn.remove();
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
        settings.theme = p.theme;
        settings.customTheme = { ...p.customTheme };
        saveSettings();
        applyState();
        // 색상 인풋 갱신
        widget.querySelector("#xr-custom-fg").value = settings.customTheme.fg;
        widget.querySelector("#xr-custom-bg").value = settings.customTheme.bg;
        widget.querySelector("#xr-custom-opacity").value = settings.customTheme.opacity;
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
        <li><b>일별</b>: 최근 24시간</li>
        <li><b>주간</b>: 최근 7일</li>
        <li><b>월간</b>: 최근 30일</li>
        <li><b>전체</b>: 모든 데이터</li>
      </ol>
      <span class="xr-note">※ 투두리스트는 자정이 지나면 사라집니다 (체크된 항목만).</span>
    </div>

    <label>상단바 제목 (비우면 기본값)</label>
    <input type="text" id="xr-custom-title" placeholder="${DEFAULT_TITLE}" value="${escapeAttr(settings.customTitle || '')}">

    <label>내 사용자명 (@제외)</label>
    <input type="text" id="xr-own-username" placeholder="자동 감지 중..." value="${escapeAttr(settings.ownUsername)}">
    <small>계정을 바꿔 로그인하면 자동 교체됩니다.</small>

    <h4>자동 수집</h4>
    <label>분석할 최근 트윗 수 (1~200)</label>
    <input type="number" id="xr-tweet-limit" min="1" max="200" value="${settings.tweetLimit}">
    <small>많을수록 정확하지만 시간이 오래 걸립니다.</small>

    <h4>표시 인원수</h4>
    <input type="number" id="xr-max-display" min="1" max="200" value="${settings.maxDisplay}">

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
  settings.tweetLimit = clampInt(widget.querySelector("#xr-tweet-limit").value, 1, 200, 10);
  settings.maxDisplay = clampInt(widget.querySelector("#xr-max-display").value, 1, 200, 30);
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
  const rankings = allRanks.slice(0, settings.maxDisplay);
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
      tip = `총 ${total}명 수집됨.<br>${found ? "데이터 위치: " + found + "<br>" : ""}지금 탭/기간을 '종합'·'전체'로 바꿔보세요.`;
    }
    list.innerHTML = `<div class="xr-empty">${tip}</div>`;
  } else {
    list.innerHTML = rankings.map((r, i) => {
      const rank = i + 1;
      const rc = rank <= 3 ? `rank-${rank}` : "";
      const initial = ((r.data.username || "?")[0] || "?").toUpperCase();
      const img = r.data.profile_image_url
        ? `<img class="xr-avatar" src="${escapeAttr(r.data.profile_image_url)}" referrerpolicy="no-referrer">`
        : '';
      return `
        <div class="xr-item ${rc}">
          <div class="xr-rank">${rank}</div>
          <div class="xr-avatar-wrap">
            <div class="xr-avatar-fallback">${escapeHtml(initial)}</div>
            ${img}
          </div>
          <div class="xr-user">
            <div class="xr-name">${escapeHtml(r.data.name || "")}</div>
            <div class="xr-handle">@${escapeHtml(r.data.username || "")}</div>
          </div>
          <div class="xr-score">${r.score}</div>
        </div>`;
    }).join("");
    // 아바타 로드 실패 시 숨김 (인라인 onerror는 CSP로 막힐 수 있어 JS로 처리)
    list.querySelectorAll("img.xr-avatar").forEach((im) => {
      im.addEventListener("error", () => { im.style.display = "none"; });
      // 이미 로드 실패한 경우(complete인데 naturalWidth 0)도 처리
      if (im.complete && im.naturalWidth === 0) im.style.display = "none";
    });
  }
  const total = Object.keys(interactions).length;
  const periodLabel = PERIODS.find((p) => p.key === settings.period)?.label;
  widget.querySelector("#xr-count-status").textContent = `누적 ${total}명 · ${periodLabel} 필터`;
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
  setProgress(debug ? "디버그: 워커 창이 화면에 뜹니다" : "백그라운드 준비 중...");
  // 진행 표시가 눈에 띄도록 랭킹 펼치기
  if (settings.rankCollapsed) {
    settings.rankCollapsed = false; saveSettings();
    widget.querySelector("#xr-body").classList.remove("rank-collapsed");
  }
  let gotResponse = false;
  chrome.runtime.sendMessage(
    { action:"startAuto", ownUsername: settings.ownUsername, tweetLimit: settings.tweetLimit, debug: !!debug },
    (res) => {
      gotResponse = true;
      if (chrome.runtime.lastError) {
        autoRunning = false;
        updateAutoButton();
        setProgress("오류: 확장을 새로고침 해주세요 (" + chrome.runtime.lastError.message + ")");
        return;
      }
      if (res && res.ok === false) {
        autoRunning = false;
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
}
function updateAutoButton() {
  const btn = widget?.querySelector("#xr-btn-auto");
  if (!btn) return;
  btn.textContent = autoRunning ? "로딩" : "시작";
  btn.classList.toggle("loading", autoRunning);
}
function setProgress(text) {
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
function refreshCollect() {
  // 모든 수집 상태 완전 초기화
  interactions = {};
  tweetStats = {};
  processedKeys.clear();
  lastCollectRun = 0;
  collectQueued = false;        // ⭐ 큐 플래그 리셋 (안 하면 이후 observer가 무시됨)
  if (saveIntTimer) { clearTimeout(saveIntTimer); saveIntTimer = null; } // 대기 중 병합저장 취소
  saveIntInFlight = true;       // ⭐ 아래 set으로 인한 storage 이벤트를 자기 것으로 간주해 무시
  chrome.storage.local.set({ interactions:{}, tweetStats:{} }, () => {
    setTimeout(() => { saveIntInFlight = false; }, 300);
    render(); renderSidePanel();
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
  interactions = {}; tweetStats = {}; processedKeys.clear();
  // saveInteractions()는 스토리지와 병합하므로 리셋이 무효화됨 → 직접 set + 가드 사용
  if (saveIntTimer) { clearTimeout(saveIntTimer); saveIntTimer = null; }
  saveIntInFlight = true;
  chrome.storage.local.set({ interactions:{}, tweetStats:{} }, () => {
    setTimeout(() => { saveIntInFlight = false; }, 300);
  });
  render(); renderSidePanel();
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
      <span>인기 게시물 Top 10</span>
      <button class="xr-mini-btn" data-action="tp-close">접기</button>
    </div>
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
function renderSidePanel() {
  if (!sidePanel) return;
  const list = sidePanel.querySelector("#xr-tp-list");
  if (!list) return;
  const items = Object.entries(tweetStats)
    .map(([id, s]) => ({
      id, preview: s.preview || "",
      like: s.like_count || 0, rt: s.retweet_count || 0, qt: s.quote_count || 0,
      score: (s.like_count||0) + (s.retweet_count||0) + (s.quote_count||0),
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
      <a class="xr-tp-text" href="https://x.com/${escapeAttr(ownUser)}/status/${escapeAttr(t.id)}" target="_blank" rel="noopener noreferrer">
        ${escapeHtml(t.preview || "(미리보기 없음)")}
      </a>
      <div class="xr-tp-stats">좋아요 ${t.like} · 알티 ${t.rt} · 인용 ${t.qt}</div>
    </li>
  `).join("");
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
  const data = {
    settings, interactions, tweetStats, memoHtml, todos, usageSec, stickers,
    exported_at: new Date().toISOString(), version: "0.5.1",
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
      const toSave = {};
      if (data.settings) toSave.settings = data.settings;
      if (data.interactions) toSave.interactions = data.interactions;
      if (data.tweetStats) toSave.tweetStats = data.tweetStats;
      if (typeof data.memoHtml === "string") toSave.memoHtml = data.memoHtml;
      else if (typeof data.memo === "string") toSave.memoHtml = escapeHtml(data.memo);
      if (Array.isArray(data.todos)) toSave.todos = data.todos;
      if (typeof data.usageSec === "number") toSave.usageSec = data.usageSec;
      if (Array.isArray(data.stickers)) toSave.stickers = data.stickers;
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
