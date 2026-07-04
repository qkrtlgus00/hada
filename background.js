// background.js v0.5.1
// 새 창 방지 전략:
//   1. 최소화 popup window 생성 (state:"minimized", focused:false) - 성공 시 화면에 안 뜸
//   2. 실패 시 → 현재 창에 백그라운드 탭 + 탭 그룹으로 접기 (색 표시만 남음)
//   3. 두 방식 모두 하나의 워커 탭을 URL만 갈아가며 재사용

const TYPE_MAP = { likes: "like", retweets: "retweet", quotes: "quote", mentions: "mention" };
let autoState = null;

chrome.runtime.onInstalled.addListener(() => console.log("[X Ranker v0.5.1] 설치"));

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === "startAuto") {
    if (autoState) { sendResponse({ ok: false, error: "이미 실행 중" }); return false; }
    startAutoCollect(msg.ownUsername, msg.tweetLimit || 10, sender.tab?.id, sender.tab?.windowId, msg.debug)
      .catch((e) => console.error("[BG]", e));
    sendResponse({ ok: true });
    return false;
  }
  if (msg.action === "stopAuto") {
    if (autoState) autoState.cancelled = true;
    sendResponse({ ok: true });
    return false;
  }
  if (msg.action === "autoResult") { handleAutoResult(msg, sender); sendResponse({ ok: true }); return false; }
});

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

async function cleanupWorker(worker) {
  if (!worker) return;
  if ((worker.strategy === "onscreen-window" || worker.strategy === "offscreen-window" || worker.strategy === "min-window") && worker.windowId) {
    chrome.windows.remove(worker.windowId).catch(() => {});
  } else if (worker.tabId) {
    chrome.tabs.remove(worker.tabId).catch(() => {});
  }
}

async function startAutoCollect(username, tweetLimit, originTabId, originWindowId, debug) {
  autoState = {
    username, tweetLimit, originTabId, originWindowId,
    cancelled: false,
    loginRequired: false,
    debug: !!debug,
    worker: null,
    expectedMode: null,
    pendingResolve: null,
    pendingReject: null,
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
  // 디버그가 아니면 원래 사용자 창으로 포커스 되돌림 (워커 창이 잠깐 앞에 떠도 곧 뒤로)
  if (!debug && originWindowId) {
    chrome.windows.update(originWindowId, { focused: true }).catch(() => {});
  }

  let total = 0;
  let stage = "프로필";
  try {
    sendProgress("프로필 분석...");
    let tweets;
    try {
      tweets = await navigateAndWait(`https://x.com/${username}?xr_auto=profile#xr-auto=profile`, "profile", 12000);
    } catch (e) {
      throw new Error("프로필 로드 실패 - 워커 탭 로그인 확인 필요");
    }
    if (autoState.cancelled) throw new Error("사용자 중지");
    if (autoState.loginRequired) throw new Error("로그인 필요 - X에 로그인 후 재시도");
    if (!tweets?.length) throw new Error("트윗 0개 - 사용자명/로그인 확인");

    const targets = tweets.slice(0, tweetLimit);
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
          const users = await navigateAndWait(
            `https://x.com/${username}/status/${t.id}/${action}?xr_auto=${action}#xr-auto=${action}`,
            action, 20000
          );
          const added = await saveUsers(users || [], TYPE_MAP[action], username, t.id);
          total += added;
          await updateTweetStat(t.id, action, (users || []).length);
          console.log(`[BG] ${action} #${t.id}: ${(users||[]).length}명 발견, ${added}건 추가`);
        } catch (e) { console.warn(`[BG] ${action}#${t.id}`, e.message); }
      }
    }

    if (!autoState.cancelled) {
      sendProgress("멘션 수집...");
      try {
        const users = await navigateAndWait(`https://x.com/notifications/mentions?xr_auto=mentions#xr-auto=mentions`, "mentions", 9000);
        total += await saveUsers(users || [], "mention", username, null);
      } catch (e) { console.warn("[BG] 멘션", e.message); }
    }

    // 실제 저장된 총 인원을 확인해 완료 메시지에 표시 (집계 여부 즉시 확인용)
    let totalPeople = 0;
    try {
      const chk = await chrome.storage.local.get("interactions");
      totalPeople = Object.keys(chk.interactions || {}).length;
    } catch {}
    console.log(`[BG] 완료: 이번 ${total}건 추가, 저장된 총 인원 ${totalPeople}명`);
    sendComplete(`✓ 완료 · ${total}건 추가 (총 ${totalPeople}명)`);
  } catch (e) {
    console.error("[BG] 자동수집 중단:", stage, e.message);
    sendComplete(`✗ ${e.message} (${stage}단계)`);
  } finally {
    const w = autoState ? autoState.worker : null;
    const dbg = autoState ? autoState.debug : false;
    if (dbg) {
      console.log("[BG] debug 모드: 워커 창 유지 (직접 확인 후 수동으로 닫으세요)");
    } else if (w) {
      await cleanupWorker(w);
    }
    autoState = null;
  }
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
function navigateOnce(url, mode, timeoutMs) {
  return new Promise(async (resolve, reject) => {
    const reqId = ++autoReqCounter;
    try {
      await chrome.tabs.update(autoState.worker.tabId, { url: "about:blank", active: false });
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
      await chrome.tabs.update(autoState.worker.tabId, { url, active: false });
    } catch (e) {
      if (!settled) { settled = true; clearTimeout(timer); autoState.pendingResolve = null; autoState.pendingReject = null; reject(e); }
      return;
    }
    // (창 위치는 최초 생성 시 한 번만 설정. 매 이동마다 옮기면 렌더가 리셋될 수 있어 제거)
    // 로드 완료를 기다린 뒤, content.js에 자동수집을 직접 트리거 (reqId 포함)
    await waitForTabComplete(autoState.worker.tabId, Math.min(timeoutMs, 6000));
    // 백그라운드 창은 브라우저가 프로필 이미지 로딩을 미루므로, 사용자 목록 페이지에서는
    // 워커 창을 아주 잠깐 활성화해 이미지를 로드시킨 뒤 원래 창으로 되돌린다.
    if ((mode === "likes" || mode === "retweets") && autoState.worker.windowId) {
      try {
        await chrome.windows.update(autoState.worker.windowId, { focused: true });
        await sleep(900); // 이미지 로딩 시간
        if (autoState.originWindowId) {
          await chrome.windows.update(autoState.originWindowId, { focused: true });
        }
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
      interactions[id] = { username: u.username, name: u.name, profile_image_url: u.profile_image_url, events: {} };
    }
    ensureEvents(interactions[id], now);
    if (u.name) interactions[id].name = u.name;
    if (u.profile_image_url) interactions[id].profile_image_url = u.profile_image_url;
    const tweetId = u.context_tweet_id || defaultTweetId || "unknown";
    const eventKey = tweetId + ":" + type;
    if (!(eventKey in interactions[id].events)) { interactions[id].events[eventKey] = now; added++; }
  }
  await chrome.storage.local.set({ interactions });
  return added;
}
async function saveTweetPreviews(tweets) {
  const res = await chrome.storage.local.get("tweetStats");
  const stats = res.tweetStats || {};
  for (const t of tweets) { if (!stats[t.id]) stats[t.id] = {}; if (t.preview) stats[t.id].preview = t.preview; }
  await chrome.storage.local.set({ tweetStats: stats });
}
async function updateTweetStat(tweetId, action, count) {
  const res = await chrome.storage.local.get("tweetStats");
  const stats = res.tweetStats || {};
  if (!stats[tweetId]) stats[tweetId] = {};
  const key = action === "likes" ? "like_count" : action === "retweets" ? "retweet_count" : action === "quotes" ? "quote_count" : null;
  if (key) stats[tweetId][key] = Math.max(stats[tweetId][key] || 0, count);
  await chrome.storage.local.set({ tweetStats: stats });
}
function sendProgress(m) { if (!autoState?.originTabId) return; chrome.tabs.sendMessage(autoState.originTabId, { action: "autoProgress", message: m }).catch(() => {}); }
function sendComplete(m) { if (!autoState?.originTabId) return; chrome.tabs.sendMessage(autoState.originTabId, { action: "autoComplete", message: m }).catch(() => {}); }
function actionLabel(a) { return { likes:"좋아요", retweets:"리트윗", quotes:"인용", mentions:"멘션" }[a] || a; }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
