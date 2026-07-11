// background.js v0.5.3
// 새 창 방지 전략:
//   1. 최소화 popup window 생성 (state:"minimized", focused:false) - 성공 시 화면에 안 뜸
//   2. 실패 시 → 현재 창에 백그라운드 탭 + 탭 그룹으로 접기 (색 표시만 남음)
//   3. 두 방식 모두 하나의 워커 탭을 URL만 갈아가며 재사용

const TYPE_MAP = { likes: "like", retweets: "retweet", quotes: "quote", mentions: "mention" };
let autoState = null;

chrome.runtime.onInstalled.addListener(() => console.log("[X Ranker v0.5.3] 설치"));

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === "startAuto") {
    if (autoState) { sendResponse({ ok: false, error: "이미 실행 중" }); return false; }
    startAutoCollect(msg.ownUsername, msg.tweetLimit || 10, sender.tab?.id, sender.tab?.windowId, msg.debug, msg.precisionCollect, msg.cutoffMs)
      .catch((e) => console.error("[BG]", e));
    sendResponse({ ok: true });
    return false;
  }
  if (msg.action === "stopAuto") {
    if (autoState) {
      autoState.cancelled = true;
      // 즉시 워커 창/탭 제거 (Stop 누르면 생성 중이던 새 창이 바로 사라지도록). 디버그 창은 유지(의도).
      if (autoState.worker && !autoState.debug) { cleanupWorker(autoState.worker); }
      // 대기 중인 프라미스를 즉시 해제해 flow가 빨리 unwind → 딱 한 번 "✗ 사용자 중지"로 마감.
      if (autoState.apiResolve) autoState.apiResolve({ ok: (autoState.apiAdded || 0) > 0, added: autoState.apiAdded || 0, cancelled: true });
      if (autoState.pendingReject) {
        const rj = autoState.pendingReject;
        autoState.pendingResolve = null; autoState.pendingReject = null;
        try { rj(new Error("cancelled")); } catch {}
      }
    }
    sendResponse({ ok: true });
    return false;
  }
  if (msg.action === "autoResult") {
    if (msg.mode === "api") handleApiResult(msg);
    else handleAutoResult(msg, sender);
    sendResponse({ ok: true }); return false;
  }
  if (msg.action === "apiUsers") { handleApiUsers(msg); sendResponse({ ok: true }); return false; }
  if (msg.action === "apiProgress") {
    if (autoState?.apiHeartbeat) autoState.apiHeartbeat();
    sendProgress(msg.message);
    sendResponse({ ok: true }); return false;
  }
  if (msg.action === "discoverApiCtx") {
    // host 권한(abs.twimg.com)으로 번들을 CORS 없이 받아 bearer/queryId 추출 후 응답
    discoverApiCtxFromScripts(msg.scripts || []).then((r) => sendResponse(r)).catch(() => sendResponse({}));
    return true; // 비동기 sendResponse
  }
});
// 스크립트 번들에서 operationName↔queryId + web bearer 추출 (background = CORS 우회)
async function discoverApiCtxFromScripts(scripts) {
  const wantOps = ["Favoriters", "Retweeters", "UserTweets", "UserByScreenName", "SearchTimeline"];
  const queryIds = {}; let bearer = null;
  const cands = (scripts || []).filter((s) => /abs\.twimg\.com|responsive-web|(main|api|bundle|client-web)/.test(s));
  for (const url of cands.slice(0, 18)) {
    let txt = "";
    try { txt = await (await fetch(url)).text(); } catch { continue; }
    if (!bearer) {
      const bm = txt.match(/"(AAAA[A-Za-z0-9%]{60,})"/) || txt.match(/Bearer%20(AAAA[A-Za-z0-9%]{60,})/);
      if (bm) bearer = bm[1];
    }
    for (const op of wantOps) {
      if (queryIds[op]) continue;
      const m = txt.match(new RegExp('queryId:"([^"]+)",operationName:"' + op + '"'))
             || txt.match(new RegExp('operationName:"' + op + '"[\\s\\S]{0,80}?queryId:"([^"]+)"'))
             || txt.match(new RegExp('"([A-Za-z0-9_-]{16,})",operationName:"' + op + '"'));
      if (m) queryIds[op] = m[1];
    }
    if (wantOps.every((op) => queryIds[op])) break;
  }
  console.log("[BG] discoverApiCtx: bearer=" + (!!bearer) + " queryIds=", queryIds);
  return { bearer, queryIds };
}
// ── API 수집 결과/스트리밍 처리 ──
function handleApiResult(msg) {
  if (!autoState) return;
  if (msg.error === "login_required") { autoState.loginRequired = true; if (autoState.apiResolve) autoState.apiResolve({ ok: false, login: true, reason: "로그인 필요" }); return; }
  if (msg.error === "api_unavailable") { if (autoState.apiResolve) autoState.apiResolve({ ok: false, reason: msg.reason || "API 불가" }); return; }
  if (autoState.apiResolve) autoState.apiResolve({ ok: true, added: autoState.apiAdded || 0, note: msg.note || null, counts: msg.counts || {}, needDom: msg.needDom || [], qids: msg.qids || null, maxReactors: msg.maxReactors || 0, resumable: !!msg.resumable });
}
// 저장된 interactions에서 유형별 실제 상호작용(이벤트) 수 — 완료창 진단용(DOM 보완분까지 반영).
async function countByType() {
  const out = { like: 0, retweet: 0, quote: 0, mention: 0 };
  try {
    const res = await chrome.storage.local.get("interactions");
    const inter = res.interactions || {};
    for (const uid in inter) {
      const ev = inter[uid].events; if (!ev) continue;
      for (const k in ev) { const t = k.slice(k.lastIndexOf(":") + 1); if (t in out) out[t]++; }
    }
  } catch {}
  return out;
}
// 커버리지: 완전수집(_complete) 안 된 액션이 있는 트윗 수
async function countIncompleteTweets() {
  try {
    const res = await chrome.storage.local.get("tweetStats");
    const stats = res.tweetStats || {};
    let n = 0;
    for (const id in stats) {
      const s = stats[id];
      const bad = [["like_count","like_complete"],["retweet_count","retweet_complete"],["quote_count","quote_complete"]]
        .some(([c, k]) => (s[c] || 0) > 0 && s[k] !== true);
      if (bad) n++;
    }
    return n;
  } catch { return 0; }
}
async function handleApiUsers(msg) {
  if (!autoState) return;
  if (autoState.apiHeartbeat) autoState.apiHeartbeat();
  if (msg.type === "preview") {
    await saveTweetPreviews((msg.users || []).map((x) => ({ id: x.tweetId, preview: x.preview, created_at: x.created_at })));
    return;
  }
  const type = { like: "like", retweet: "retweet", quote: "quote", mention: "mention" }[msg.type];
  if (!type) return;
  const added = await saveUsers(msg.users || [], type, autoState.username, msg.tweetId);
  autoState.apiAdded = (autoState.apiAdded || 0) + added;
  // ⚠ 멘션은 제외한다. 멘션 이벤트는 '멘션한 트윗'(=남의 트윗) id로 귀속되므로,
  //   그 id로 tweetStats를 쓰면 남의 트윗이 내 트윗 통계(인기글)에 섞여 들어온다.
  if (msg.tweetId && type !== "mention") {
    const action = type === "like" ? "likes" : type === "retweet" ? "retweets" : "quotes";
    await updateTweetStat(msg.tweetId, action, (msg.users || []).length, true); // API는 전원 수집 → complete
  }
}

async function findBestWindow(preferredId, originTabId) {
  if (preferredId) {
    try { const w = await chrome.windows.get(preferredId); if (w?.type === "normal") return w.id; } catch {}
  }
  if (originTabId) {
    try {
      const t = await chrome.tabs.get(originTabId);
      const w = await chrome.windows.get(t.windowId);
      if (w?.type === "normal") return w.id;
    } catch {}
  }
  try {
    const wins = await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] });
    for (const w of wins) for (const t of w.tabs || [])
      if (t.url && (t.url.includes("x.com") || t.url.includes("twitter.com"))) return w.id;
  } catch {}
  try { const w = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }); return w?.id; } catch {}
  return null;
}

async function createWorker(targetWindowId, debug) {
  // ⚠ 화면 밖(-2400px)이나 최소화 창은 Chrome이 렌더링을 throttle해서 X가 목록을 안 그림
  //   → 집계 실패. (Shift 디버그가 되고 일반이 안 되던 원인이 정확히 이것)
  //   따라서 일반 모드도 창을 화면 안에 생성한다. 방해를 줄이기 위해 작게,
  //   focus는 주지 않으며(포커스 안 뺏김) 화면 구석에 둔다.
  // ⭐ 전략 1: 화면 안 팝업 창 (작게, 비활성). debug면 좌상단 크게+포커스.
  try {
    const win = await chrome.windows.create({
      url: "about:blank", type: "popup", focused: !!debug,
      width: debug ? 500 : 420, height: debug ? 760 : 600,
      top: debug ? 60 : 80, left: debug ? 60 : 80,
    });
    // 생성 직후 다시 비활성화(포커스 원래 창으로) — 화면엔 있지만 포커스는 안 뺏음
    if (!debug) {
      setTimeout(() => chrome.windows.update(win.id, { focused: false }).catch(() => {}), 50);
    }
    console.log(`[BG] 워커: 화면 안 팝업 창 ${win.id} (debug=${!!debug})`);
    return { strategy: "onscreen-window", windowId: win.id, tabId: win.tabs[0].id, debug: !!debug };
  } catch (e) {
    console.warn("[BG] 팝업 창 실패, 탭그룹으로 폴백:", e.message);
  }

  // ⭐ 전략 2 (폴백): 현재 창에 백그라운드 탭 (그룹으로 숨김)
  const tab = await chrome.tabs.create({ windowId: targetWindowId, url: "about:blank", active: false });
  try {
    const groupId = await chrome.tabs.group({ tabIds: [tab.id] });
    await chrome.tabGroups.update(groupId, { collapsed: true, title: "수집중", color: "grey" });
    console.log("[BG] 워커: 접힌 탭그룹", tab.id);
    return { strategy: "grouped-tab", tabId: tab.id, groupId };
  } catch (e) {
    return { strategy: "plain-tab", tabId: tab.id };
  }
}

// DOM 보완처럼 "X가 실제로 목록을 그려야" 하는 구간에서 워커를 확실히 전면에 세운다.
//  ⚠ 전략 2/3(grouped-tab, plain-tab)은 windowId가 없다 → 창 포커스로는 아무 효과가 없고,
//    접힌 그룹 속 비활성 탭이라 Chrome이 렌더링을 강하게 throttle한다. 탭 자체를 활성화해야 한다.
async function activateWorker() {
  const w = autoState?.worker;
  if (!w) return;
  try {
    if (w.windowId) {
      await chrome.windows.update(w.windowId, { focused: true });
    } else {
      if (w.groupId != null) { try { await chrome.tabGroups.update(w.groupId, { collapsed: false }); } catch {} }
      await chrome.tabs.update(w.tabId, { active: true });
      if (autoState.originWindowId) { try { await chrome.windows.update(autoState.originWindowId, { focused: true }); } catch {} }
    }
    console.log(`[BG] 워커 활성화 (strategy=${w.strategy})`);
  } catch (e) { console.warn("[BG] 워커 활성화 실패:", e.message); }
}
// 원래 창/탭으로 복귀 (그룹은 다시 접는다)
async function restoreOrigin() {
  const w = autoState?.worker;
  try {
    if (w && !w.windowId) {
      if (autoState.originTabId) { try { await chrome.tabs.update(autoState.originTabId, { active: true }); } catch {} }
      if (w.groupId != null) { try { await chrome.tabGroups.update(w.groupId, { collapsed: true }); } catch {} }
    }
    if (autoState?.originWindowId) { try { await chrome.windows.update(autoState.originWindowId, { focused: true }); } catch {} }
  } catch {}
}
// 0명 수집의 원인 분류.
//  ⚠ `articles > 0`을 곧바로 "추출 실패"로 찍으면 안 된다 — 답글 페이지는 원문 트윗만 렌더돼도
//    article이 1~2개 잡힌다. 작성자가 전부 원문 작성자면 그건 '목록 미렌더'다.
function classifyScrapeFailure(dg, tally) {
  if (dg && dg.listEmptyConfirmed) return "X가 확인해 준 빈 목록(실패 아님)";
  if (dg && dg.errorText) { tally.throttled++; return "X 오류화면(레이트리밋 의심)"; }
  if (!dg || dg.articles === 0) { tally.norender++; return "빈 목록(타임라인 없음)"; }
  const others = (dg.authors || []).filter((a) => a && a !== dg.owner && a !== "(추출실패)");
  if (dg.owner && others.length === 0) { tally.norender++; return "목록 미렌더(원문만 뜸)"; }
  tally.extract++; return "추출 실패(셀렉터)";
}
// 0명일 때 페이지에 '무엇이 있었는지'를 그대로 남긴다 → 추측 대신 증거로 원인 확정
function logEvidence(dg) {
  if (!dg) return;
  if (dg.emptyState) {
    console.warn(`[BG]    ↳ url=${dg.path} · title="${dg.title || ""}" · 화면="${dg.text || ""}"`);
    return;
  }
  console.warn(`[BG]    ↳ owner=${dg.owner || "?"} · authors=${JSON.stringify(dg.authors || [])}`);
  for (const r of (dg.rowSamples || [])) {
    console.warn(`[BG]       행: art=${r.art} handle=${r.handle} tomb=${r.tomb} "${r.text}"`);
  }
}
// DOM 수집 결과 + 워커 진단을 한 줄로. 0명이면 증거까지 남긴다.
function logDomResult(label, tweetId, found, added) {
  const dg = autoState?.lastDiag;
  const dgTxt = dg ? `article ${dg.articles}개, 행 ${dg.rows}개, ready=${dg.ready}${dg.errorText ? ", X오류문구" : ""}` : "진단없음";
  console.log(`[BG] ${label} #${tweetId}: ${found}명 발견, ${added}건 추가 / ${dgTxt}`);
  if (found === 0) logEvidence(dg);
}
async function cleanupWorker(worker) {
  if (!worker) return;
  if ((worker.strategy === "onscreen-window" || worker.strategy === "offscreen-window" || worker.strategy === "min-window") && worker.windowId) {
    chrome.windows.remove(worker.windowId).catch(() => {});
  } else if (worker.tabId) {
    chrome.tabs.remove(worker.tabId).catch(() => {});
  }
}

async function startAutoCollect(username, tweetLimit, originTabId, originWindowId, debug, precisionCollect, cutoffMs) {
  autoState = {
    username, tweetLimit, originTabId, originWindowId,
    cutoffMs: cutoffMs || 0, // 기간 수집 cutoff(0이면 기존 tweetLimit 방식)
    cancelled: false,
    loginRequired: false,
    debug: !!debug,
    precision: !!precisionCollect, // DOM 폴백 시에만 워커 창 포커스 보조 켜기(opt-in)
    worker: null,
    expectedMode: null,
    pendingResolve: null,
    pendingReject: null,
    apiAdded: 0, apiResolve: null, apiHeartbeat: null,
  };

  const targetWindowId = await findBestWindow(originWindowId, originTabId);
  if (!targetWindowId) { sendComplete("✗ 창을 찾을 수 없음"); autoState = null; return; }

  try {
    autoState.worker = await createWorker(targetWindowId, !!debug);
  } catch (e) {
    sendComplete("✗ 워커 생성 실패: " + e.message);
    autoState = null;
    return;
  }
  // Stop이 워커 생성 도중 도착한 경우: 갓 만든 창을 즉시 닫고 종료(창 잔존 방지).
  if (autoState.cancelled) { sendComplete("✗ 사용자 중지", { method: "cancel" }); await finishAuto(); return; }
  // 워커 창이 앞으로 튀지 않게 즉시 사용자 창으로 포커스 되돌림 (요청: "새 창은 뒤로")
  if (!debug && originWindowId) {
    chrome.windows.update(originWindowId, { focused: true }).catch(() => {});
  }

  // ── ① API 기반 수집 우선 시도 (스크롤·포커스 불필요, 창을 뒤에 둔 채 전원 수집) ──
  let fallbackReason = "API 예외";
  try {
    const apiRes = await runApiCollect(username, tweetLimit, autoState.cutoffMs);
    // 중지가 눌렸으면(데이터가 일부 있어도) 항상 "사용자 중지"로 마감 + 워커 정리
    if (autoState?.cancelled) { sendComplete("✗ 사용자 중지", { method: "cancel", added: apiRes.added || 0 }); await finishAuto(); return; }
    if (apiRes.login) { sendComplete("✗ 로그인 필요 - X에 로그인 후 재시도", { method: "api", reason: "로그인 필요" }); await finishAuto(); return; }
    if (apiRes.ok) {
      // API가 '아예 못 한' op(쿼리ID 미확보/오류)만 DOM 보완. 0건은 API가 확인한 것이므로 보완 안 함(헛도는 순회 제거).
      const counts = apiRes.counts || {}, needDom = apiRes.needDom || [];
      // 인용·멘션(답글)은 API 수집 '이전'에 사전 패스에서 이미 처리했다(X 스로틀 회피).
      //  여기서는 API가 못 한 알티만 보완한다.
      const acts = needDom.filter((a) => a !== "quotes");
      const needMention = false;
      let suppAdded = autoState.preSuppAdded || 0;
      if (acts.length && Array.isArray(autoState.apiTweets) && autoState.apiTweets.length && !autoState.cancelled) {
        sendProgress("알티 보완 수집 중... (창이 잠깐 앞에 뜹니다)");
        // ⚠ 워커 창이 가려져 있으면(occluded) Chrome이 렌더링을 throttle해 X가 목록을 아예 안 그린다.
        await activateWorker();
        try { suppAdded += await domSupplement(username, autoState.apiTweets, acts, needMention); }
        catch (e) { console.warn("[BG] DOM 보완 예외:", e.message); }
        finally { await restoreOrigin(); }
      }
      if (autoState?.cancelled) { sendComplete("✗ 사용자 중지", { method: "cancel", added: (apiRes.added || 0) + suppAdded }); await finishAuto(); return; }
      // 카운트 갭 → 숨은 비계(보호계정 인용) 합성: X quote_count − 식별 인용자
      try { await reconcileHidden(autoState.apiTweets); } catch (e) { console.warn("[BG] 비계 재조정 실패:", e.message); }
      let totalPeople = 0;
      try { const chk = await chrome.storage.local.get("interactions"); totalPeople = Object.keys(chk.interactions || {}).length; } catch {}
      const incomplete = await countIncompleteTweets();
      const added = (apiRes.added || 0) + suppAdded;
      const c = await countByType(); // 완료창 진단: DOM 보완분까지 반영한 실제 유형별 수
      // X카운트는 있는데 0명 수집된 트윗이 있으면 조용히 넘기지 말고 완료창에 알린다.
      const suspectNote = autoState?.scrapeSuspect
        ? `인용/멘션 수집 실패 ${autoState.scrapeSuspect}건 — 원인: ${autoState.scrapeCause || "미상"}` : "";
      const note2 = [apiRes.note, suspectNote].filter(Boolean).join(" · ");
      const noteTxt = note2 ? ` · ${note2}` : "";
      sendComplete(`✓ 완료 · ${added}건 추가 (총 ${totalPeople}명)${noteTxt}`,
        { method: "api", added, totalPeople, incomplete, note: apiRes.note,
          counts: c, qids: apiRes.qids, maxReactors: apiRes.maxReactors,
          // 레이트리밋으로 목록이 비었으면 시간을 두고 재개할 수 있게 [이어서 수집] 노출
          resumable: apiRes.resumable || !!autoState?.scrapeThrottled,
          supplemented: ["quotes", "mentions"].concat(acts) });
      await finishAuto(); return;
    }
    fallbackReason = apiRes.reason || "API 불가";
    console.warn("[BG] API 수집 불가 → DOM 폴백:", fallbackReason);
    sendProgress("API 불가 → 기존 방식으로 수집...");
  } catch (e) {
    fallbackReason = "API 예외: " + e.message;
    console.warn("[BG] API 수집 예외 → DOM 폴백:", e.message);
  }
  autoState.fallbackReason = fallbackReason;
  if (autoState?.cancelled) { sendComplete("✗ 사용자 중지", { method: "api", reason: fallbackReason }); await finishAuto(); return; }
  // UserTweets 레이트리밋이어도 여기서 끝내지 않는다 — DOM 폴백은 API가 전혀 필요 없다.
  //  (예전엔 여기서 조기 종료해 "레이트리밋 = 아무것도 수집 못 함"이 됐다)
  //  레이트리밋 사실만 기록해 완료창 안내·[이어서 수집]에 쓰고, 다음 15분간 UserTweets 재호출을 막는다.
  if (/rate_limited/i.test(fallbackReason)) {
    autoState.rateLimited = true;
    try { await chrome.storage.local.set({ userTweetsRlUntil: Date.now() + 15 * 60 * 1000 }); } catch {}
    sendProgress("X 레이트리밋 → 기존 방식으로 수집합니다...");
  }

  // ── ② DOM 폴백 (기존 네비게이션 기반) ──
  let total = 0;
  let stage = "프로필";
  try {
    sendProgress("프로필 분석...");
    // 워커가 가려져 있으면 X가 목록을 안 그린다 → 폴백 전 구간 동안 워커를 전면에 세운다.
    await activateWorker();
    let tweets;
    try {
      tweets = await navigateAndWait(`https://x.com/${username}#xr-auto=profile`, "profile", 30000);
    } catch (e) {
      throw new Error("프로필 로드 실패 - 워커 탭 로그인 확인 필요");
    }
    if (autoState.cancelled) throw new Error("사용자 중지");
    if (autoState.loginRequired) throw new Error("로그인 필요 - X에 로그인 후 재시도");
    if (!tweets?.length) {
      // 레이트리밋이면 "사용자명/로그인 확인"은 오해를 부른다 — 진짜 원인을 말한다.
      throw new Error(autoState.rateLimited
        ? "X 레이트리밋으로 프로필 트윗을 못 읽음 - 약 15분 후 [이어서 수집]"
        : "트윗 0개 - 사용자명/로그인 확인");
    }

    // 기간 수집 시 DOM 폴백은 스크롤 비용이 커 상한 40개로 제한(그 외엔 tweetLimit)
    const targets = tweets.slice(0, autoState.cutoffMs ? 40 : tweetLimit);
    await saveTweetPreviews(targets);
    sendProgress(`${targets.length}개 트윗 · 수집 시작`);

    let i = 0;
    for (const t of targets) {
      if (autoState.cancelled) break;
      i++;
      for (const action of ["likes", "retweets", "quotes"]) {
        if (autoState.cancelled) break;
        stage = `${i}/${targets.length} ${action}`;
        sendProgress(`${i}/${targets.length} · ${actionLabel(action)}`);
        try {
          autoState.lastReachedEnd = false; // 이번 페이지의 완전수집 여부(결과 수신 시 handleAutoResult가 갱신)
          autoState.lastDiag = null;
          const users = await navigateAndWait(
            `https://x.com/${username}/status/${t.id}/${action}#xr-auto=${action}`,
            action, SUPP_NAV_TIMEOUT  // content 대기+스크롤을 끝낼 시간(짧으면 timeout으로 결과가 유실됨)
          );
          const added = await saveUsers(users || [], TYPE_MAP[action], username, t.id);
          total += added;
          await updateTweetStat(t.id, action, (users || []).length, autoState.lastReachedEnd);
          logDomResult(action, t.id, (users || []).length, added);
        } catch (e) { console.warn(`[BG] ${action}#${t.id}`, e.message); }
      }
    }

    // 멘션: 알림 페이지 1회(트윗별 답글이 아니라 "나를 멘션한 사람"이 필요하다)
    if (!autoState.cancelled) {
      sendProgress("멘션 수집...");
      try {
        autoState.lastReachedEnd = false;
        autoState.lastDiag = null;
        const users = await navigateAndWait(`https://x.com/notifications/mentions#xr-auto=mentions`, "mentions", SUPP_NAV_TIMEOUT);
        const added = await saveUsers(users || [], "mention", username, null);
        total += added;
        logDomResult("mentions", "알림", (users || []).length, added);
      } catch (e) { console.warn("[BG] 멘션", e.message); }
    }

    // 실제 저장된 총 인원을 확인해 완료 메시지에 표시 (집계 여부 즉시 확인용)
    let totalPeople = 0;
    try {
      const chk = await chrome.storage.local.get("interactions");
      totalPeople = Object.keys(chk.interactions || {}).length;
    } catch {}
    console.log(`[BG] 완료: 이번 ${total}건 추가, 저장된 총 인원 ${totalPeople}명`);
    const incomplete = await countIncompleteTweets();
    const c = await countByType();
    const rl = autoState?.rateLimited;
    const note = rl ? "UserTweets 레이트리밋(약 15분) — 기존 방식으로 수집함" : undefined;
    sendComplete(`✓ 완료 · ${total}건 추가 (총 ${totalPeople}명)${note ? " · " + note : ""}`,
      { method: "dom", reason: autoState?.fallbackReason, added: total, totalPeople, incomplete, counts: c,
        note, resumable: !!rl });
  } catch (e) {
    console.error("[BG] 자동수집 중단:", stage, e.message);
    sendComplete(`✗ ${e.message} (${stage}단계)`,
      { method: "dom", reason: autoState?.fallbackReason, error: e.message, stage,
        resumable: !!autoState?.rateLimited }); // 레이트리밋은 시간이 지나면 풀림 → 재개 가능
  } finally {
    await restoreOrigin(); // 폴백 동안 전면에 세운 워커에서 원래 창/탭으로 복귀
    await finishAuto();
  }
}
// 워커 정리 + 상태 해제 (성공/실패/조기반환 공통)
async function finishAuto() {
  const w = autoState ? autoState.worker : null;
  const dbg = autoState ? autoState.debug : false;
  if (dbg) {
    console.log("[BG] debug 모드: 워커 창 유지 (직접 확인 후 수동으로 닫으세요)");
  } else if (w) {
    await cleanupWorker(w);
  }
  autoState = null;
}
// 워커 탭을 지정 URL로 이동시키고 로드 완료까지 대기 후, content에 메시지를 보내 응답 받기(재시도).
async function navWorker(url) {
  if (!autoState || autoState.cancelled || !autoState.worker) return false; // 중지/워커없음 → 조작 안 함
  try { await chrome.tabs.update(autoState.worker.tabId, { url, active: false }); } catch { return false; }
  await waitForTabComplete(autoState.worker.tabId, 15000);
  await sleep(400); // content 주입 여유
  return true;
}
function askWorker(action, payload, timeoutMs) {
  if (!autoState || autoState.cancelled || !autoState.worker) return Promise.resolve(null); // 중지/워커없음
  return new Promise((resolve) => {
    let settled = false, tries = 0;
    const done = (r) => { if (settled) return; settled = true; resolve(r); };
    const t = setTimeout(() => done(null), timeoutMs || 12000);
    const trySend = () => {
      // 취소(중지)/워커 없음이면 즉시 해제 → Stop 시 워밍업 대기가 바로 풀려 autoState가 늦게 정리되는 문제 방지
      if (settled || !autoState || autoState.cancelled || !autoState.worker) { done(null); return; }
      chrome.tabs.sendMessage(autoState.worker.tabId, { action, ...(payload || {}) }, (r) => {
        void chrome.runtime.lastError;
        if (r) { clearTimeout(t); done(r); }
        else if (++tries < 6 && autoState && !autoState.cancelled) setTimeout(trySend, 500);
        else done(null); // 6회 실패 또는 취소 → 타임아웃까지 기다리지 않고 즉시 해제
      });
    };
    trySend();
  });
}
// MAIN-world 훅이 저장한 캡처 쿼리ID(apiCapturedQueryIds)를 acc에 병합(패시브 학습분).
async function mergeCaptured(acc) {
  try {
    const c = (await chrome.storage.local.get("apiCapturedQueryIds")).apiCapturedQueryIds || {};
    for (const k in c) if (c[k]) acc.queryIds[k] = acc.queryIds[k] || c[k];
  } catch {}
}
// 1회 포커스 워밍업: 워커 창을 잠깐 포커스한 채 likes/retweets/search를 방문 → X가 해당 op를
// 실제 호출 → MAIN-world 훅이 캡처 → 캐시에서 읽어 acc에 채운다. 끝나면 사용자 창으로 복귀.
// tweets: 앞쪽 여러 트윗을 순회한다(반응 0인 트윗은 op를 안 불러 캡처 실패 → 다음 트윗 시도).
async function focusedWarmup(username, tweets, acc) {
  if (!autoState || autoState.cancelled || !autoState.worker) return; // 중지 시 워밍업 안 함
  const ids = (tweets || []).map((t) => t.id).filter(Boolean).slice(0, 5); // 최대 5개 트윗까지 시도
  const plans = [];
  if (!acc.queryIds.Favoriters) plans.push({ op: "Favoriters", urls: ids.map((id) => `https://x.com/${username}/status/${id}/likes`) });
  if (!acc.queryIds.Retweeters) plans.push({ op: "Retweeters", urls: ids.map((id) => `https://x.com/${username}/status/${id}/retweets`) });
  if (!acc.queryIds.SearchTimeline) plans.push({ op: "SearchTimeline", urls: [`https://x.com/search?q=${encodeURIComponent("from:" + username)}&src=typed_query&f=live`] });
  if (!plans.length) return;
  const wid = autoState.worker && autoState.worker.windowId;
  if (wid) { try { await chrome.windows.update(wid, { focused: true }); } catch {} }
  try {
    for (const plan of plans) {
      if (autoState.cancelled || acc.queryIds[plan.op]) continue;
      for (const url of plan.urls) {
        if (autoState.cancelled || acc.queryIds[plan.op]) break;
        await navWorker(url + (url.includes("?") ? "&" : "?") + "xr_auto=scan#xr-auto=scan");
        for (let i = 0; i < 12; i++) {           // X가 op 호출 → hook 캡처까지 최대 ~6초 대기
          if (autoState.cancelled) break;
          await mergeCaptured(acc);
          if (acc.queryIds[plan.op]) break;
          await sleep(500);
        }
      }
    }
  } finally {
    if (autoState.originWindowId) { try { await chrome.windows.update(autoState.originWindowId, { focused: true }); } catch {} }
  }
}

// API 기반 수집(워밍업 포함): lazy 청크(Favoriters 등)를 로드시켜 쿼리ID를 모두 확보한 뒤,
// content에 주입해 직접 API 커서 페이지네이션으로 전원 수집. 반환 {ok, added, login, reason}.
async function runApiCollect(username, tweetLimit, cutoffMs) {
  const reqId = ++autoReqCounter;
  autoState.expectedMode = "api";
  autoState.expectedReqId = reqId;
  autoState.apiAdded = 0;

  // 0) 캐시된 쿼리ID 재사용(번들 지문 동일 시 워밍업 스킵)
  let acc = { queryIds: {}, bearer: null };
  let fingerprint = null;
  try {
    // 1) 프로필(scan)에서 메인 번들 쿼리ID + 지문 확보
    sendProgress("API 준비: 쿼리ID 확인...");
    if (!(await navWorker(`https://x.com/${username}?xr_auto=scan#xr-auto=scan`))) return { ok: false, reason: "워커 이동 실패" };
    const sc = await askWorker("getScripts", {}, 12000);
    if (!sc || !sc.scripts) return { ok: false, reason: "스크립트 목록 실패(로그인?)" };
    fingerprint = (sc.scripts.find((s) => /main\./.test(s)) || sc.scripts[0] || "").slice(-40);
    const cached = await chrome.storage.local.get("apiQueryCache");
    const CACHE_REQ = ["Favoriters","Retweeters","SearchTimeline","UserTweets","UserByScreenName"];
    const cacheComplete = cached.apiQueryCache && cached.apiQueryCache.fingerprint === fingerprint
      && CACHE_REQ.every((o) => cached.apiQueryCache.queryIds?.[o]);
    if (cacheComplete) {
      // 5개 op가 모두 든 완전한 캐시만 재사용(불완전 캐시가 번들 재발견을 막아 '마음만' 수집되던 문제 방지)
      acc = { queryIds: { ...cached.apiQueryCache.queryIds }, bearer: cached.apiQueryCache.bearer || null };
      console.log("[BG] apiQueryCache 재사용(완전)");
    } else {
      const mainFound = await discoverApiCtxFromScripts(sc.scripts);
      acc.bearer = mainFound.bearer || null;
      acc.queryIds = { ...(mainFound.queryIds || {}) };
    }
  } catch (e) { return { ok: false, reason: "준비 예외: " + e.message }; }
  if (autoState.cancelled) return { ok: false, reason: "사용자 중지" };

  if (!acc.queryIds.UserTweets || !acc.queryIds.UserByScreenName) {
    return { ok: false, reason: "쿼리ID 미발견(main: " + ["UserTweets","UserByScreenName"].filter((o) => !acc.queryIds[o]).join(",") + ")" };
  }

  // 2) 트윗 ID 확보 — 캐시 우선(재수집/[이어서 수집]이 UserTweets를 다시 때려 레이트리밋 되는 것 방지).
  sendProgress("API 준비: 트윗 확인...");
  let tweets = await getCachedTweetIds(username, cutoffMs);
  if (tweets) {
    console.log(`[BG] 트윗ID 캐시 재사용 ${tweets.length}개 (UserTweets 호출 생략)`);
  } else if (await userTweetsRateLimited()) {
    // 아직 레이트리밋 창 안 → 헛되이 때리지 말고 곧장 DOM 폴백으로
    return { ok: false, reason: "트윗ID 확보 실패: UserTweets: rate_limited(대기 중)" };
  } else {
    const tr = await askWorker("apiGetTweetIds", { queryIds: acc.queryIds, bearer: acc.bearer, username, tweetLimit, cutoffMs }, 45000);
    if (!tr || !tr.ok || !Array.isArray(tr.tweets) || !tr.tweets.length) {
      // 레이트리밋인데 만료된 캐시라도 있으면 그걸로 진행(수집 자체가 막히는 것 방지)
      const stale = /rate_limited/i.test(tr?.reason || "") ? await getCachedTweetIds(username, cutoffMs, true) : null;
      if (!stale) return { ok: false, reason: "트윗ID 확보 실패: " + (tr?.reason || "응답없음/타임아웃") };
      console.warn("[BG] UserTweets 레이트리밋 → 만료 캐시로 진행");
      tweets = stale;
    } else {
      tweets = tr.tweets;
      await setCachedTweetIds(username, cutoffMs, tweets);
    }
  }
  autoState.apiTweets = tweets; // DOM 보완 폴백에서 재사용(다시 조회 안 함)

  // 3) 쿼리ID 확보: ① MAIN-world 훅이 평소 학습한 캡처 캐시 우선 병합(창 조작 0)
  //    ② 그래도 없으면 1회 포커스 워밍업으로 X가 실제 호출하게 해 훅으로 캡처
  await mergeCaptured(acc);
  if (!acc.queryIds.Favoriters || !acc.queryIds.Retweeters || !acc.queryIds.SearchTimeline) {
    sendProgress("API 준비: 쿼리ID 캡처(창 잠깐 활성화)...");
    await focusedWarmup(username, tweets, acc);
    await mergeCaptured(acc);
  }
  if (autoState.cancelled) return { ok: false, reason: "사용자 중지" };
  if (!acc.queryIds.Favoriters) {
    return { ok: false, reason: "쿼리ID 미발견(Favoriters) - 캡처 실패. X에서 좋아요 목록을 한 번 열어보세요" };
  }
  // 캐시 저장
  try { await chrome.storage.local.set({ apiQueryCache: { fingerprint, queryIds: acc.queryIds, bearer: acc.bearer, ts: Date.now() } }); } catch {}

  // 2.5) ⭐ 인용/답글 DOM 패스를 '무거운 API 반응 수집 이전에' 실행한다.
  //   Favoriters/Retweeters로 수백 요청을 던진 뒤에는 X가 세션을 스로틀해서
  //   웹 UI의 타임라인 쿼리가 실패하고, /quotes·답글 목록이 '빈 채로' 렌더된다(article 0).
  //   아직 세션이 깨끗한 이 시점에 긁어야 인용·멘션이 실제로 수집된다.
  autoState.preSuppAdded = 0;
  if (!autoState.cancelled) {
    sendProgress("인용/멘션 수집 중... (창이 잠깐 앞에 뜹니다)");
    await activateWorker();
    try { autoState.preSuppAdded = await domSupplement(username, tweets, ["quotes"], true); }
    catch (e) { console.warn("[BG] 사전 DOM 보완 예외:", e.message); }
    finally { await restoreOrigin(); }
  }
  if (autoState.cancelled) return { ok: false, reason: "사용자 중지" };

  // 4) 최종 API 수집: 워커를 안정 페이지로 두고, 완전한 쿼리ID + 트윗ID를 주입해 실행
  if (!(await navWorker(`https://x.com/${username}?xr_auto=api#xr-auto=api`))) return { ok: false, reason: "최종 이동 실패" };
  return await new Promise((resolve) => {
    let done = false, lastActivity = Date.now();
    const finish = (info) => { if (done) return; done = true; clearInterval(iv); resolve(info); };
    autoState.apiResolve = finish;
    autoState.apiHeartbeat = () => { lastActivity = Date.now(); };
    let tries = 0;
    const trigger = () => {
      if (done) return;
      chrome.tabs.sendMessage(autoState.worker.tabId, {
        action: "runAutoNow", mode: "api", reqId, username, tweetLimit, cutoffMs,
        queryIds: acc.queryIds, bearer: acc.bearer, tweetIds: tweets,
      }).catch(() => {});
      if (++tries < 4) setTimeout(trigger, 700);
    };
    setTimeout(trigger, 400);
    const iv = setInterval(() => {
      if (autoState?.cancelled) return finish({ ok: autoState.apiAdded > 0, added: autoState.apiAdded });
      if (Date.now() - lastActivity > 45000) finish({ ok: autoState.apiAdded > 0, added: autoState.apiAdded, timedout: true });
    }, 2500);
  });
}

// 탭이 지정 URL 로드를 완료할 때까지 대기 (content.js 주입 타이밍 보장)
function waitForTabComplete(tabId, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => { if (done) return; done = true; chrome.tabs.onUpdated.removeListener(listener); resolve(ok); };
    const listener = (id, info) => {
      if (id === tabId && info.status === "complete") finish(true);
    };
    chrome.tabs.onUpdated.addListener(listener);
    // 이미 complete일 수도 있으니 폴링도 병행
    const t = setTimeout(() => finish(false), timeoutMs);
    const poll = setInterval(async () => {
      try { const tab = await chrome.tabs.get(tabId); if (tab.status === "complete") { clearInterval(poll); clearTimeout(t); finish(true); } }
      catch { clearInterval(poll); clearTimeout(t); finish(false); }
    }, 300);
  });
}

// 한 번 시도: about:blank 경유 → 목표 URL → 로드완료 대기 → content.js의 autoResult 대기
let autoReqCounter = 0;
// 렌더가 필요한 모드(목록 스크레이프)는 워커 탭을 비활성으로 두면 Chrome이 throttle해 X가 목록을 안 그린다.
//  → 이 모드들만 탭을 활성 상태로 이동시킨다(그 외 스캔/워밍업 이동은 기존대로 비활성 유지).
const RENDER_MODES = new Set(["likes", "retweets", "quotes", "replies", "mentions", "profile"]);
function navigateOnce(url, mode, timeoutMs) {
  return new Promise(async (resolve, reject) => {
    const reqId = ++autoReqCounter;
    const keepActive = RENDER_MODES.has(mode);
    try {
      await chrome.tabs.update(autoState.worker.tabId, { url: "about:blank", active: keepActive });
      await sleep(50);
    } catch {}

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      if (autoState?.pendingReject === reject) { autoState.pendingResolve = null; autoState.pendingReject = null; }
      settled = true;
      reject(new Error("timeout"));
    }, timeoutMs);

    autoState.expectedMode = mode;
    autoState.expectedReqId = reqId;
    autoState.pendingResolve = (data) => { if (settled) return; settled = true; clearTimeout(timer); resolve(data); };
    autoState.pendingReject = reject;

    try {
      await chrome.tabs.update(autoState.worker.tabId, { url, active: keepActive });
    } catch (e) {
      if (!settled) { settled = true; clearTimeout(timer); autoState.pendingResolve = null; autoState.pendingReject = null; reject(e); }
      return;
    }
    // (창 위치는 최초 생성 시 한 번만 설정. 매 이동마다 옮기면 렌더가 리셋될 수 있어 제거)
    // 로드 완료를 기다린 뒤, content.js에 자동수집을 직접 트리거 (reqId 포함)
    await waitForTabComplete(autoState.worker.tabId, Math.min(timeoutMs, 6000));
    // 기본은 포커스 안 뺏음("새 창은 뒤로"). 정밀 수집(opt-in)일 때만 목록 페이지를 잠깐 활성화.
    if (autoState.precision && (mode === "likes" || mode === "retweets") && autoState.worker.windowId) {
      try {
        await chrome.windows.update(autoState.worker.windowId, { focused: true });
        await sleep(900);
        if (autoState.originWindowId) await chrome.windows.update(autoState.originWindowId, { focused: true });
      } catch {}
    }
    setTimeout(() => {
      if (settled) return;
      chrome.tabs.sendMessage(autoState.worker.tabId, { action: "runAutoNow", mode, reqId }).catch(() => {});
    }, 400);
  });
}

// 재시도 래퍼: timeout이면 1회 더 시도 (자동화 안정성)
async function navigateAndWait(url, mode, timeoutMs) {
  try {
    return await navigateOnce(url, mode, timeoutMs);
  } catch (e) {
    if (autoState?.cancelled) throw e;
    console.warn(`[BG] ${mode} 1차 실패(${e.message}), 재시도`);
    await sleep(300);
    return await navigateOnce(url, mode, timeoutMs);
  }
}

function handleAutoResult(msg, sender) {
  if (!autoState) return;
  if (autoState.expectedMode !== msg.mode) return;
  // reqId가 양쪽에 있으면 일치해야 함 (지연된 이전 요청의 재전송 무시).
  // content가 URL 자동실행이라 reqId가 없으면 mode만으로 매칭.
  if (msg.reqId != null && autoState.expectedReqId != null && msg.reqId !== autoState.expectedReqId) return;
  if (msg.error === "login_required") autoState.loginRequired = true;
  // 커버리지: content가 보고한 "완전 수집(바닥 도달)" 여부를 저장 (updateTweetStat에서 사용)
  autoState.lastReachedEnd = (msg.reachedEnd === true);
  // 워커 진단(article/행/ready): 워커 탭 콘솔은 사라지므로 여기로 받아 BG 로그·완료창에 노출
  autoState.lastDiag = msg.diag || null;
  const resolve = autoState.pendingResolve;
  autoState.pendingResolve = null; autoState.pendingReject = null;
  if (resolve) resolve(msg.data || []);
}

function ensureEvents(user, ts) {
  if (!user.events) user.events = {};
  for (const t of ["like","retweet","quote","mention"]) {
    const n = user[t];
    if (typeof n === "number" && n > 0) {
      for (let i = 0; i < n; i++) { const k = `legacy_${i}:${t}`; if (!(k in user.events)) user.events[k] = ts; }
      delete user[t];
    }
  }
  if (user.interactions && typeof user.interactions === "object") {
    Object.assign(user.events, user.interactions); delete user.interactions;
  }
}

async function saveUsers(users, type, ownUsername, defaultTweetId) {
  if (!users?.length) return 0;
  const res = await chrome.storage.local.get("interactions");
  const interactions = res.interactions || {};
  const own = (ownUsername || "").toLowerCase();
  const now = Date.now();
  let added = 0;
  for (const u of users) {
    if (!u.username || u.username.toLowerCase() === own) continue;
    const id = u.id || u.username.toLowerCase();
    if (!interactions[id]) {
      interactions[id] = { username: u.username, name: u.name, profile_image_url: u.profile_image_url, events: {}, protected: !!u.protected };
    }
    if (u.protected) interactions[id].protected = true;
    ensureEvents(interactions[id], now);
    if (u.name && !u.protected) interactions[id].name = u.name;
    if (u.profile_image_url) interactions[id].profile_image_url = u.profile_image_url;
    const tweetId = u.context_tweet_id || defaultTweetId || "unknown";
    // 비계는 서로 구분 못하므로 sourceId를 키에 섞어 각각 합산(getCount는 ':'+type 접미사만 매칭 → 그대로 동작)
    const eventKey = u.protected ? `${tweetId}:${u.sourceId || "?"}:${type}` : `${tweetId}:${type}`;
    if (!(eventKey in interactions[id].events)) { interactions[id].events[eventKey] = now; added++; }
  }
  await chrome.storage.local.set({ interactions });
  return added;
}
// 트윗ID 캐시: 같은 계정/기간이면 TTL 내 재사용 → [이어서 수집]·재시작이 UserTweets를 다시 호출하지
//  않게 해 레이트리밋을 예방. staleOk=true면 만료됐어도 반환(레이트리밋 시 최후 수단).
// 트윗 ID는 자주 안 바뀌고, UserTweets는 레이트리밋이 잦다 → 캐시를 길게 잡는다.
//  카운트가 없는 옛 캐시도 버리지 않는다(pickTargets가 legacy 모드로 알아서 동작).
const TWEET_ID_TTL_MS = 60 * 60 * 1000;
async function getCachedTweetIds(username, cutoffMs, staleOk) {
  try {
    const { apiTweetIdCache: c } = await chrome.storage.local.get("apiTweetIdCache");
    if (!c || c.username !== username || (c.cutoffMs || 0) !== (cutoffMs || 0)) return null;
    if (!Array.isArray(c.tweets) || !c.tweets.length) return null;
    if (!staleOk && (Date.now() - (c.ts || 0)) > TWEET_ID_TTL_MS) return null;
    return c.tweets;
  } catch { return null; }
}
// UserTweets가 레이트리밋되면 15분간 재호출을 막는다(헛되이 때려서 창을 더 길게 닫아두지 않도록).
async function userTweetsRateLimited() {
  try {
    const { userTweetsRlUntil } = await chrome.storage.local.get("userTweetsRlUntil");
    return typeof userTweetsRlUntil === "number" && Date.now() < userTweetsRlUntil;
  } catch { return false; }
}
async function setCachedTweetIds(username, cutoffMs, tweets) {
  try {
    await chrome.storage.local.set({ apiTweetIdCache: { username, cutoffMs: cutoffMs || 0, ts: Date.now(), tweets } });
  } catch {}
}
// 카운트 갭 → 숨은 보호계정(비계) 합성.
//  X는 보호계정의 인용을 목록에서 숨기지만 트윗 legacy의 quote_count(총계)는 노출 →
//  "X 총계 − 우리가 식별한 인용자 − 이미 잡힌 비계 = 숨은 비계 수"를 __protected__에 합성.
//  결정론 키 `${tid}:xb${i}:${type}` + 매 실행 삭제→재계산이라 이어서 수집/재시작에도 누적 없음.
//  ⚠ 안전장치: 그 목록을 실제로 "끝까지 긁었을 때"(_complete)만 합성한다. 스크레이프가 실패해
//    real=0이 되면 갭이 카운트 전체를 비계로 둔갑시키므로, 못 믿는 분모로는 절대 만들지 않는다.
async function reconcileHidden(tweets) {
  if (!Array.isArray(tweets) || !tweets.length) return 0;
  const res = await chrome.storage.local.get(["interactions", "tweetStats"]);
  const interactions = res.interactions || {};
  const stats = res.tweetStats || {};
  const now = Date.now();
  // 정상 사용자의 (tid:type) distinct 인덱스: 키가 정확히 `${tid}:${type}`(2조각)인 사용자
  const realIdx = {}; // `${tid}:${type}` -> Set(uid)
  for (const uid in interactions) {
    if (uid === "__protected__") continue;
    const ev = interactions[uid].events || {};
    for (const k in ev) {
      if (k.split(":").length === 2) (realIdx[k] = realIdx[k] || new Set()).add(uid);
    }
  }
  // 인용만 갭 합성한다(quote_count는 인용자 수와 대응).
  //  ⚠ 멘션은 제외: X의 reply_count는 '본인이 자기 스레드에 단 답글'까지 세므로 분모가 될 수 없다.
  //    (실제로 authors가 전부 원문 작성자인 트윗들이 확인됨 → 갭을 쓰면 가짜 비계를 만든다)
  const pairs = [["quote", "quote_count"]];
  let synthed = 0;
  for (const t of tweets) {
    const tid = String(t.id);
    for (const [type, cntKey] of pairs) {
      const xTotal = +t[cntKey] || 0;
      if (xTotal <= 0) continue;
      const real = (realIdx[`${tid}:${type}`] || new Set()).size;
      // 기존 합성키 삭제(idempotent) + 실제 잡힌 비계 sourceId 카운트
      const collectedProt = new Set();
      const prot = interactions["__protected__"];
      if (prot && prot.events) {
        const synthRe = new RegExp("^" + tid + ":xb\\d+:" + type + "$");
        const protRe = new RegExp("^" + tid + ":([^:]+):" + type + "$");
        for (const k in prot.events) {
          if (synthRe.test(k)) { delete prot.events[k]; continue; }
          const mm = k.match(protRe);
          if (mm) collectedProt.add(mm[1]);
        }
      }
      // 분모 신뢰성 검사: 이 트윗의 이 유형을 끝까지 수집했는가? (updateTweetStat이 세우는 _complete)
      const complete = stats[tid] && stats[tid][type + "_complete"] === true;
      if (!complete) {
        console.warn(`[BG] 비계 합성 건너뜀 tid=${tid} ${type}: 목록 미완전수집(_complete=false) · X총계 ${xTotal} · 식별 ${real}`);
        continue; // 위에서 옛 합성키는 이미 삭제됨 → 과거의 가짜 비계도 정리
      }
      // real=0은 두 가지 뜻이다: ①스크레이프 실패(합성 금지) ②X가 반응자를 전부 숨김(합성해야 함).
      //  X가 직접 "목록 없음"을 렌더한 경우에만(=empty_confirmed) 후자로 인정한다.
      const emptyOk = stats[tid] && stats[tid][type + "_empty_confirmed"] === true;
      if (real === 0 && !emptyOk) {
        console.warn(`[BG] 비계 합성 건너뜀 tid=${tid} ${type}: 실제 인원 0명(스크레이프 실패 의심) · X총계 ${xTotal}`);
        continue; // 조용한 실패가 카운트 전체를 가짜 비계로 둔갑시키는 것 방지
      }
      const hidden = Math.max(0, xTotal - real - collectedProt.size);
      console.log(`[BG] 갭 tid=${tid} ${type}: X총계 ${xTotal} − 식별 ${real} − 기존비계 ${collectedProt.size} = 숨은 ${hidden} (complete=${complete})`);
      if (hidden > 0) {
        const p = interactions["__protected__"] || (interactions["__protected__"] =
          { username: "비계", name: "비계", profile_image_url: "", events: {}, protected: true });
        p.events = p.events || {};
        for (let i = 0; i < hidden; i++) { p.events[`${tid}:xb${i}:${type}`] = now; synthed++; }
      }
    }
  }
  await chrome.storage.local.set({ interactions });
  return synthed;
}
async function saveTweetPreviews(tweets) {
  const res = await chrome.storage.local.get("tweetStats");
  const stats = res.tweetStats || {};
  for (const t of tweets) {
    if (!stats[t.id]) stats[t.id] = {};
    if (t.preview) stats[t.id].preview = t.preview;
    if (t.created_at) stats[t.id].created_at = t.created_at; // 게시일(ms) — 그래프 하루단위 배치용
  }
  await chrome.storage.local.set({ tweetStats: stats });
}
async function updateTweetStat(tweetId, action, count, reachedEnd) {
  const res = await chrome.storage.local.get("tweetStats");
  const stats = res.tweetStats || {};
  if (!stats[tweetId]) stats[tweetId] = {};
  const key = action === "likes" ? "like_count" : action === "retweets" ? "retweet_count" : action === "quotes" ? "quote_count" : action === "mentions" ? "mention_count" : null;
  if (key) {
    stats[tweetId][key] = Math.max(stats[tweetId][key] || 0, count);
    // 커버리지: 이 액션을 "끝까지 수집했는지". 한 번이라도 완전 수집되면 true 유지.
    const ck = key.replace("_count", "_complete");
    stats[tweetId][ck] = (reachedEnd === true) || (stats[tweetId][ck] === true);
  }
  await chrome.storage.local.set({ tweetStats: stats });
}
// "X가 직접 빈 목록이라고 확인해 준" 트윗/유형을 기록. reconcileHidden이 이걸 근거로,
//  식별 인원 0명이어도 (스크레이프 실패가 아니므로) 숨겨진 계정을 비계로 합성한다.
async function markEmptyConfirmed(tweetId, action) {
  const type = TYPE_MAP[action];
  if (!type) return;
  const res = await chrome.storage.local.get("tweetStats");
  const stats = res.tweetStats || {};
  if (!stats[tweetId]) stats[tweetId] = {};
  stats[tweetId][type + "_empty_confirmed"] = true;
  await chrome.storage.local.set({ tweetStats: stats });
}
// API가 못 얻은 op만 DOM 페이지 스크레이프로 보완(워커 창에서 목록 페이지 순회). "마음만" 방지용.
//  actions ⊆ {retweets, quotes} 와 doMentions(트윗별 답글) 모두 트윗별로 순회.
//  ⚠ 단계별 독립 예산: 예전엔 단일 60s 예산을 인용 루프가 다 써서 답글(멘션)이 항상 굶어 0이 됐다.
//  ⚠ 대상 선정은 X의 authoritative 카운트로: 인용/답글이 0인 트윗은 방문 자체를 건너뛴다.
// content가 준비대기(12s) + 0명 재시도(2.5s) + 스크롤 루프를 끝낼 시간을 줘야 한다.
//  20s로는 답글 페이지가 매번 timeout 났다(워커는 아직 수집 중인데 background가 포기).
const SUPP_NAV_TIMEOUT = 45000;   // 트윗 1개당 네비게이션+수집 대기
const SUPP_PHASE_BUDGET = 120000; // 단계(인용/답글)별 예산
const SUPP_TOTAL_BUDGET = 260000; // 전체 상한
// 답글은 트윗당 비용이 커서 상한을 낮춘다(예산 초과로 단계가 통째로 잘리는 것 방지).
const SUPP_MAX_TARGETS = { quotes: 8, retweets: 8, replies: 5, default: 8 };
// 카운트>0인 트윗만, 카운트 내림차순. 카운트 필드가 없으면(DOM 폴백 경로) null → 기존 방식으로 순회.
function pickTargets(tweets, cntKey, label) {
  const arr = tweets || [];
  if (!arr.some((t) => typeof t[cntKey] === "number")) return null; // 카운트 미보유 → 하위호환
  const cap = SUPP_MAX_TARGETS[label] || SUPP_MAX_TARGETS.default;
  return arr.filter((t) => (t[cntKey] || 0) > 0)
            .sort((a, b) => (b[cntKey] || 0) - (a[cntKey] || 0))
            .slice(0, cap);
}
async function domSupplement(username, tweets, actions, doMentions) {
  let total = 0;
  const runStart = Date.now();
  const overTotal = () => (Date.now() - runStart) > SUPP_TOTAL_BUDGET;
  let scrapeSuspect = 0; // 카운트>0인데 0명 수집 → 스크레이프 실패 의심
  const scrapeCause = { throttled: 0, norender: 0, extract: 0 }; // 원인 분류

  // 한 단계(유형) 실행: 대상 선정 → 트윗별 네비게이션 수집
  const runPhase = async (label, cntKey, saveType, statAction, urlOf, waitMode) => {
    const picked = pickTargets(tweets, cntKey, label);
    // 하위호환: 카운트를 모르면 예전처럼 앞쪽 10개 순회 + 연속 0건 조기 종료
    const legacy = picked === null;
    const list = legacy ? (tweets || []).slice(0, 10) : picked;
    if (!list.length) { console.log(`[BG] 보완 ${label}: 대상 0개(카운트>0 트윗 없음) → 건너뜀`); return; }
    console.log(`[BG] 보완 ${label}: 대상 ${list.length}개${legacy ? "(카운트 미보유·기존 방식)" : "(카운트>0)"}`);
    const phaseStart = Date.now();
    const overPhase = () => (Date.now() - phaseStart) > SUPP_PHASE_BUDGET || overTotal();
    let emptyStreak = 0;
    for (const t of list) {
      if (autoState.cancelled || overPhase()) break;
      try {
        autoState.lastReachedEnd = false;
        autoState.lastDiag = null; // 앞 트윗의 진단이 잘못 귀속되지 않도록 초기화
        // 정밀 수집: 매 트윗마다 워커를 다시 활성화(다른 창/탭이 포커스를 뺏어간 경우 대비)
        if (autoState.precision) await activateWorker();
        const xCnt = t[cntKey];
        // X가 스로틀되면 목록이 빈 채/오류로 렌더된다 → 백오프 재방문(3s, 8s)으로 최대 2회 더 시도
        let users = [], n = 0, dg = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          if (attempt > 0) {
            const wait = attempt === 1 ? 3000 : 8000;
            console.log(`[BG] 보완 ${label}#${t.id}: 빈 목록 → ${wait / 1000}s 후 재시도(${attempt}/2)`);
            await sleep(wait);
            if (autoState.cancelled || overPhase()) break;
          }
          autoState.lastReachedEnd = false;
          autoState.lastDiag = null;
          users = await navigateAndWait(urlOf(t), waitMode, SUPP_NAV_TIMEOUT);
          n = (users || []).length;
          dg = autoState.lastDiag;
          if (n > 0) break;
          // 재시도는 '일시적' 실패에만. X 오류/재시도 화면이거나 진단이 없을 때만 재방문한다.
          //  빈 목록(emptyState)은 다시 가도 그대로라 예산만 태운다(실제로 단계 예산 초과를 유발했다).
          const worthRetry = !dg || dg.errorText;
          if (!worthRetry) break;
        }
        total += await saveUsers(users || [], saveType, username, t.id);
        // 인기글 수치는 X의 권위 있는 카운트를 우선. 인용자가 전부 숨겨진 트윗은 수집 n=0이지만
        //  실제로는 xCnt명이 인용했다(랭킹엔 비계로 잡힘) → 인기글만 0으로 뜨는 불일치를 막는다.
        await updateTweetStat(t.id, statAction, Math.max(n, +xCnt || 0), autoState.lastReachedEnd);
        const dgTxt = dg
          ? `article ${dg.articles}개, 행 ${dg.rows}개, ready=${dg.ready}${dg.errorText ? ", X오류문구" : ""}`
          : "진단없음";
        console.log(`[BG] 보완 ${label}#${t.id}: 수집 ${n}명 / X카운트 ${xCnt ?? "?"} / ${dgTxt} (완전수집=${autoState.lastReachedEnd})`);
        if (!legacy && (xCnt || 0) > 0 && n === 0) {
          if (dg && dg.listEmptyConfirmed) {
            // X가 스스로 "인용 없음"이라 안내 → 스크레이프 실패가 아니라 반응자를 전부 숨긴 것.
            //  reconcileHidden이 이 표식을 보고 xCnt명을 비계로 합성한다.
            await markEmptyConfirmed(t.id, statAction);
            console.log(`[BG] ${label}#${t.id}: X가 '목록 없음'으로 확인 → 숨겨진 계정 ${xCnt}명으로 간주`);
          } else {
            scrapeSuspect++;
            const cause = classifyScrapeFailure(dg, scrapeCause);
            console.warn(`[BG] ⚠ ${label}#${t.id}: X카운트 ${xCnt}인데 0명 수집 → ${cause} · ${dgTxt}`);
            logEvidence(dg);
          }
        }
        await sleep(1500); // X UI 쿼리가 몰리지 않게 간격
        if (legacy) { // 카운트를 모를 때만 예전 조기 종료 유지
          if (n === 0) { if (++emptyStreak >= 5) { console.log(`[BG] 보완 ${label} 연속 0건 → 조기 종료`); break; } }
          else emptyStreak = 0;
        }
      } catch (e) { console.warn(`[BG] 보완 ${label}#${t.id}`, e.message); }
    }
    if (overPhase()) console.log(`[BG] 보완 ${label} 예산 초과 → 단계 종료`);
  };

  for (const action of (actions || [])) {
    if (autoState.cancelled || overTotal()) break;
    const cntKey = action === "quotes" ? "quote_count" : action === "retweets" ? "retweet_count" : "favorite_count";
    await runPhase(action, cntKey, TYPE_MAP[action], action,
      // 쿼리(?xr_auto=)는 잉여 — detectAutoMode가 해시를 먼저 읽는다. X 라우팅에 영향 줄 여지를 없앤다.
      (t) => `https://x.com/${username}/status/${t.id}/${action}#xr-auto=${action}`, action);
  }
  // 멘션 = "나를 멘션한 사람". 알림 페이지가 유일한 신뢰 소스다.
  //  ⚠ 트윗별 답글 수집으로 바꿨던 것은 오설계였다: X의 reply_count는 '자기 스레드 답글'까지 세므로
  //    분모가 될 수 없고, 실제로 남이 단 답글이 0인 트윗이 대부분이라 멘션이 통째로 0이 됐다.
  if (doMentions && !autoState.cancelled && !overTotal()) {
    try {
      autoState.lastReachedEnd = false;
      autoState.lastDiag = null;
      const users = await navigateAndWait(`https://x.com/notifications/mentions#xr-auto=mentions`, "mentions", SUPP_NAV_TIMEOUT);
      const n = (users || []).length;
      const added = await saveUsers(users || [], "mention", username, null);
      total += added;
      logDomResult("mentions", "알림", n, added);
    } catch (e) { console.warn("[BG] 보완 mentions", e.message); }
  }
  if (scrapeSuspect > 0) {
    autoState.scrapeSuspect = scrapeSuspect;
    const top = Math.max(scrapeCause.throttled, scrapeCause.norender, scrapeCause.extract);
    autoState.scrapeCause = top === scrapeCause.throttled ? "X가 목록을 안 내려줌(레이트리밋 의심) · 잠시 후 [이어서 수집]"
      : top === scrapeCause.norender ? "페이지 미렌더" : "추출 실패(셀렉터)";
    autoState.scrapeThrottled = scrapeCause.throttled > 0;
    console.warn(`[BG] 스크레이프 실패 ${scrapeSuspect}건 — 레이트리밋 ${scrapeCause.throttled} / 미렌더 ${scrapeCause.norender} / 추출실패 ${scrapeCause.extract}`);
  }
  if (overTotal()) console.log("[BG] DOM 보완 전체 예산 초과 → 종료");
  return total;
}
function sendProgress(m) { if (!autoState?.originTabId) return; chrome.tabs.sendMessage(autoState.originTabId, { action: "autoProgress", message: m }).catch(() => {}); }
function sendComplete(m, detail) {
  // 위젯 탭에 완료 모달용 구조화 정보 함께 전달
  if (autoState?.originTabId) {
    chrome.tabs.sendMessage(autoState.originTabId, { action: "autoComplete", message: m, detail: detail || null }).catch(() => {});
  }
  // 시스템 알림(OS 팝업) — 다른 탭/앱을 보고 있어도 완료를 알림
  try {
    chrome.notifications.create("xr-done-" + Date.now(), {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/128.png"),
      title: "X Ranker 집계 완료",
      message: (m || "완료").replace(/^[✓✗]\s*/, ""),
    }, () => { void chrome.runtime.lastError; });
  } catch {}
}
function actionLabel(a) { return { likes:"좋아요", retweets:"리트윗", quotes:"인용", mentions:"멘션" }[a] || a; }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
