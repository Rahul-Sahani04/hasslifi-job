---
name: chrome-extension-mv3
description: Use when working on this project's Manifest V3 Chrome extension — manifest.json, background.js service worker, content.js, permissions, host_permissions, CSP, sidePanel, chrome.storage, runtime messaging/ports, or script injection. Covers MV3 constraints for this repo (no build step, unpacked load).
---

# Chrome Extension (MV3) — this repo

## Project facts

- Manifest V3 (`"manifest_version": 3`), minimum Chrome 120. Loaded unpacked; **there is no build step, bundler, or npm**. Files ship as-is.
- Entry points: `background.js` (service worker), `content.js` + `lib/core.js` (content scripts, `document_idle`, all frames), `sidepanel.html/.js` (side panel UI).
- Permissions today: `sidePanel`, `storage`, `scripting`, `activeTab`, `webNavigation`; `host_permissions: ["*://*/*"]` (broad by design for any-site autofill — Chrome warns at install).

## Rules

- **Service worker ≠ page.** No DOM, no `window`, no `localStorage` in `background.js`. It loads shared logic with `importScripts("lib/core.js")`. Keep top-level listeners registered synchronously; MV3 workers are ephemeral — don't hold state only in memory across restarts; use `chrome.storage.local`.
- **Content scripts run on untrusted pages.** `content.js` must never receive API keys or provider credentials, and never eval page-controlled strings. Interact via `chrome.runtime` messages (`REZI_PING`/`REZI_PONG`, job capture, field listing, fills).
- **Frame assurance:** the panel/background ping every frame and inject `lib/core.js` + `content.js` via `chrome.scripting.executeScript` when a frame doesn't answer (`ENSURE_CONTENT` in `background.js`). Preserve this pattern for subframe ATS forms and tabs opened before install/reload; re-assure on `webNavigation.onHistoryStateUpdated` for SPAs.
- **Permissions are a budget.** Add a permission only if the feature needs it, and say why in the summary. Prefer `activeTab`/`scripting` over new host permissions. Any `manifest.json` change must keep valid JSON and the existing CSP (`default-src 'self'; script-src 'self'; … connect-src 'self' https: …`) unless the task explicitly changes it.
- **Messaging:** return `true` from `onMessage` listeners that call `sendResponse` asynchronously. Guard every listener against malformed `msg`, missing `sender.tab`, and `chrome.runtime.lastError` (dereferencing it in callbacks is fine; ignoring port-closed errors is fine).
- **Panel opening:** `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` with the `chrome.action.onClicked` fallback already in `background.js`. Don't remove the fallback for older Chrome.
- Truncate/validate anything crossing a boundary (see `JOB_CAPTURED` in `background.js`: every field is `String(...).slice(...)`-capped before storage).

## Verify

- `python3 -m json.tool manifest.json > /dev/null`
- `node --check lib/core.js background.js content.js sidepanel.js`
- Manual: `chrome://extensions` → Developer mode → Load unpacked → reload after changes; open the panel with the toolbar icon / `Ctrl+Shift+Y` (`Cmd+Shift+Y` on mac).
