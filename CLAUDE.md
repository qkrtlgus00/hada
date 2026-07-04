# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A Chrome Manifest V3 extension ("내 계정 관심 프로필 순위" / X Ranker) that runs on x.com/twitter.com. It scrapes who likes/retweets/quotes/mentions the logged-in user's tweets, ranks those accounts by interaction frequency, and renders a draggable/resizable on-page widget (ranking board, sticky notes, memo, todos, decorative banner/stickers). There is no build step, package manager, or test suite — it's plain JS/HTML/CSS loaded directly by Chrome.

## Development workflow

- No build/compile/test/lint commands exist. Edit `content.js` / `background.js` / `popup.js` / `styles.css` / `manifest.json` directly.
- To try changes: open `chrome://extensions`, enable Developer Mode, "Load unpacked" pointing at this directory (or click the reload icon on the existing entry after edits). Content script changes require reloading the extension **and** refreshing any open x.com/twitter.com tab.
- In the page console on x.com, call `xrDebug()` (installed by `content.js`) to dump current page-detection state, matched user cells, and avatar-extraction diagnostics — the primary debugging tool for this extension.
- Background service worker logs are visible via `chrome://extensions` → the extension's "service worker" inspect link, prefixed `[BG]`. Content script logs are prefixed `[X Ranker]` / `[X Ranker AUTO]`.
- Comments and log strings throughout the code are in Korean; keep new comments consistent with that unless asked otherwise.

## Architecture

Three independent execution contexts communicate via `chrome.runtime` messages and `chrome.storage.local` (there is no other shared state):

- **`content.js`** — injected into every x.com/twitter.com page. Runs in two mutually exclusive modes decided at load time by `detectAutoMode()`:
  - **Normal mode** (`initWidget()`): builds/mounts the on-page widget UI, loads persisted state, and passively scrapes whichever like/retweet/quote/mention list is currently visible in the DOM (`collect()`, driven by a single debounced `MutationObserver` + URL-change polling — see "Performance constraints" below).
  - **Auto-collect worker mode** (`runAutoMode()`): activated when the URL carries `#xr-auto=<mode>` or `?xr_auto=<mode>`. Instead of building the widget, it waits for content, auto-scrolls to accumulate the full list, and reports results back to `background.js` via `sendAutoResult()` (retried several times since the background page may not be listening yet).
- **`background.js`** — the service worker. Owns the "auto collect" orchestration (`startAutoCollect`): for a given username it opens a hidden/off-to-the-side worker window (never a fully background/off-screen tab — X throttles rendering for those and the list never populates), then serially navigates that one worker tab through the target's profile → each tweet's likes/retweets/quotes → mentions, using `content.js` (in auto mode) as the scraper for each page and merging results into `chrome.storage.local.interactions` / `tweetStats`.
- **`popup.js`** / **`popup.html`** — the toolbar popup. Purely read-only: displays counts from `chrome.storage.local` (interaction count, tweet count, usage time). It does not initiate collection.

### Data model (`chrome.storage.local`)

- `interactions`: `{ [userId]: { username, name, profile_image_url, events: { "<tweetId>:<type>": timestamp, ... } } }` — `type` ∈ `like|retweet|quote|mention`. Older schema versions stored counts directly on the user object or under `.interactions`; `migrateInteractions()`/`ensureEvents()` in `content.js`/`background.js` upgrade those in place on load — preserve this migration path when touching the schema.
- `tweetStats`: `{ [tweetId]: { preview, like_count, retweet_count, quote_count } }`.
- `settings`: widget UI state (theme, position/size, banner, sticky-note texts, period filter, etc.) — see `DEFAULTS` in `content.js` for the full shape. `mergeDefaults()` reconciles stored settings against `DEFAULTS` so new fields introduced in later versions get backfilled for existing users.
- Other top-level keys: `memoHtml`, `todos`, `usageSec`, `stickers`, plus `primaryTabId`/`primaryHeartbeat` used by the cross-tab "primary tab" heartbeat (`setupExclusiveHeartbeat`) so only one open tab is considered authoritative for certain UI state.

### Page-type detection

`getPageInfo()` in `content.js` is the single source of truth for "what kind of collectible page/modal am I looking at" (profile likes/retweets/quotes page, in-page dialog overlay for the same, or the mentions notifications page). Both normal-mode passive collection and auto-mode worker collection route through this function (or its auto-mode sibling logic) — when changing X's URL/DOM matching, update it once rather than duplicating logic between the two modes.

## Performance constraints (do not regress)

This codebase was previously causing X.com itself to freeze because of over-eager DOM watching. The current design intentionally:

- Uses **one** `MutationObserver` on `document.body` whose callback only arms a timer and returns immediately; the actual `collect()` scan runs at most once per 600ms of DOM quiet (see `setupObservers()` in `content.js`).
- Detects SPA URL changes via a 700ms `setInterval` poll instead of an observer.
- Throttles high-frequency listeners (`mousemove`/`scroll`/`wheel` for usage tracking) to ~500ms.
- Confines expensive DOM walks (`getComputedStyle`, deep queries) to the auto-collect worker tab/window only — never to a tab the user is actively viewing.

When adding new DOM-watching or per-event logic to `content.js`, follow this same debounce/throttle/scope-to-worker-tab pattern rather than adding a new raw observer or unthrottled listener.
