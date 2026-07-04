// popup.js
chrome.storage.local.get(["interactions", "tweetStats", "usageSec"], (res) => {
  const inter = res.interactions || {};
  const stats = res.tweetStats || {};
  const sec = res.usageSec || 0;

  document.getElementById("userCount").textContent = Object.keys(inter).length + "명";
  document.getElementById("tweetCount").textContent = Object.keys(stats).length + "개";
  document.getElementById("usageTime").textContent = formatTime(sec);
});

function formatTime(sec) {
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return pad(h) + ":" + pad(m) + ":" + pad(ss);
}
function pad(n) { return String(n).padStart(2, "0"); }
