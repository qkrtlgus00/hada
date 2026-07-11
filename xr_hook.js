// xr_hook.js — MAIN-world 주입 스크립트 (X 페이지의 JS 컨텍스트에서 실행)
// X가 부르는 GraphQL 요청 URL(/i/api/graphql/<queryId>/<OperationName>)에서
// operationName↔queryId를 "읽기만" 하여 격리 콘텐츠로 postMessage 한다.
// (요청/응답을 변형하지 않음 — 순수 관찰용. 이걸로 Favoriters 등 lazy 쿼리ID를 자동 학습.)
(function () {
  if (window.__xrHookInstalled) return;
  window.__xrHookInstalled = true;
  var OPS = { Favoriters: 1, Retweeters: 1, UserTweets: 1, UserByScreenName: 1, SearchTimeline: 1 };
  var RE = /\/i\/api\/graphql\/([^\/?]+)\/([A-Za-z0-9_]+)/;
  function report(url) {
    try {
      var s = String(url);
      var m = s.match(RE);
      if (!m || !OPS[m[2]]) return;
      // X가 이 op에 실제로 보내는 features 쿼리스트링도 함께 캡처(op별 피처플래그가 달라 400 방지).
      var feat = null, fm = s.match(/[?&]features=([^&]+)/);
      if (fm) { try { feat = decodeURIComponent(fm[1]); } catch (e) { feat = null; } }
      window.postMessage({ source: "xr-hook", op: m[2], qid: m[1], features: feat }, "*");
    } catch (e) {}
  }
  try {
    var of = window.fetch;
    if (typeof of === "function") {
      window.fetch = function (input, init) {
        try { report(typeof input === "string" ? input : (input && input.url)); } catch (e) {}
        return of.apply(this, arguments);
      };
    }
  } catch (e) {}
  try {
    var oo = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      try { report(url); } catch (e) {}
      return oo.apply(this, arguments);
    };
  } catch (e) {}
})();
