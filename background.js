"use strict";

importScripts("lib/core.js");

if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch(function () { /* older Chrome: action click handler below opens it */ });
}
chrome.action.onClicked.addListener(function (tab) {
  if (tab && tab.id != null && chrome.sidePanel && chrome.sidePanel.open) {
    chrome.sidePanel.open({ tabId: tab.id }).catch(function () {});
  }
});

// --- Content-script assurance -------------------------------------------------
// The panel fills forms that may live in subframes (embedded ATS forms) or on
// tabs opened before the extension was installed/reloaded. ENSURE_CONTENT
// pings every frame of the tab and injects lib/core.js + content.js into any
// frame that does not answer, so the panel can then address frames directly.
function pingFrame(tabId, frameId) {
  return new Promise(function (resolve) {
    var done = false;
    var timer = setTimeout(function () { if (!done) { done = true; resolve(false); } }, 1200);
    try {
      var p = chrome.tabs.sendMessage(tabId, { type: "REZI_PING" }, { frameId: frameId });
      Promise.resolve(p).then(function (resp) {
        if (!done) { done = true; clearTimeout(timer); resolve(!!(resp && resp.type === "REZI_PONG")); }
      }).catch(function () { if (!done) { done = true; clearTimeout(timer); resolve(false); } });
    } catch (e) {
      if (!done) { done = true; clearTimeout(timer); resolve(false); }
    }
  });
}

function injectFrame(tabId, frameId) {
  return new Promise(function (resolve) {
    try {
      chrome.scripting.executeScript(
        { target: { tabId: tabId, frameIds: [frameId] }, files: ["lib/core.js", "content.js"], injectImmediately: true },
        function () { void chrome.runtime.lastError; resolve(); }
      );
    } catch (e) { resolve(); }
  });
}

async function ensureContent(tabId) {
  var frames = [];
  try {
    var all = await chrome.webNavigation.getAllFrames({ tabId: tabId });
    frames = (all || []).filter(function (f) { return f && typeof f.frameId === "number"; });
  } catch (e) { frames = []; }
  if (!frames.length) frames = [{ frameId: 0, url: "" }];
  var ready = [];
  for (var i = 0; i < frames.length; i++) {
    var f = frames[i];
    var ok = await pingFrame(tabId, f.frameId);
    if (!ok && /^https?:\/\//i.test(f.url || "")) {
      await injectFrame(tabId, f.frameId);
      ok = await pingFrame(tabId, f.frameId);
    }
    if (ok) ready.push(f.frameId);
  }
  return { ok: true, frames: ready };
}

// SPA navigations-ahead-of-content-script: re-assure frames when the tab
// changes URL without a full load (history-state updates).
if (chrome.webNavigation && chrome.webNavigation.onHistoryStateUpdated) {
  chrome.webNavigation.onHistoryStateUpdated.addListener(function (details) {
    if (details && typeof details.tabId === "number") {
      ensureContent(details.tabId).catch(function () {});
    }
  });
}

async function runChatRequest(msg, onDelta, signal) {
  var stored = await chrome.storage.local.get("settings");
  var settings = stored.settings || {};
  var req = ReziCore.buildChatRequest(settings, msg.messages || [], {
    temperature: msg.temperature,
    maxTokens: msg.maxTokens,
    stream: true
  });
  var init = Object.assign({}, req.init);
  if (signal) init.signal = signal;
  var resp = await fetch(req.url, init);
  if (!resp.ok) {
    var raw = await resp.text();
    var errJson = null;
    try { errJson = JSON.parse(raw); } catch (e) { /* non-JSON error body */ }
    var detail =
      (errJson && errJson.error && (errJson.error.message || errJson.error)) ||
      (errJson && errJson.message) ||
      raw.slice(0, 300) ||
      resp.statusText;
    throw new Error("Provider HTTP " + resp.status + ": " + detail);
  }

  var text = "";
  var model;
  var contentType = resp.headers.get("content-type") || "";
  if (resp.body && contentType.indexOf("text/event-stream") >= 0) {
    var reader = resp.body.getReader();
    var decoder = new TextDecoder();
    var buffer = "";
    var doneStreaming = false;
    function handleLine(line) {
      var parsed = ReziCore.deltaFromSseLine(line);
      if (!parsed) return;
      if (parsed.done) doneStreaming = true;
      if (parsed.content) {
        text += parsed.content;
        if (onDelta) onDelta(parsed.content);
      }
    }
    for (;;) {
      var read = await reader.read();
      if (read.done) break;
      buffer += decoder.decode(read.value, { stream: true });
      var lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (var i = 0; i < lines.length; i++) handleLine(lines[i]);
      if (doneStreaming) { try { await reader.cancel(); } catch (e) { /* already finished */ } break; }
    }
    buffer += decoder.decode();
    if (buffer.trim()) handleLine(buffer);
  } else {
    // Provider ignored stream:true and returned a normal JSON completion.
    var json = await resp.json();
    model = json && json.model;
    text = ReziCore.extractChatText(json);
  }
  if (!text.trim()) throw new Error("Provider returned an empty reply. Try another model.");
  return { ok: true, text: text, model: model };
}

chrome.runtime.onConnect.addListener(function (port) {
  if (!port || port.name !== "llm-chat") return;
  var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  var disconnected = false;
  port.onDisconnect.addListener(function () {
    disconnected = true;
    if (controller) controller.abort();
  });
  port.onMessage.addListener(function (msg) {
    if (!msg || msg.type !== "LLM_CHAT") return;
    runChatRequest(
      msg,
      function (delta) {
        if (!disconnected) {
          try { port.postMessage({ type: "delta", delta: delta }); } catch (e) { /* port closed */ }
        }
      },
      controller ? controller.signal : undefined
    ).then(function (res) {
      if (!disconnected) {
        try { port.postMessage({ type: "done", text: res.text, model: res.model }); } catch (e) { /* port closed */ }
      }
    }).catch(function (err) {
      if (!disconnected) {
        try {
          port.postMessage({ type: "error", error: err && err.message ? err.message : String(err) });
        } catch (e) { /* port closed */ }
      }
    });
  });
});

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || !msg.type) return undefined;

  if (msg.type === "ENSURE_CONTENT") {
    var ensureTabId = typeof msg.tabId === "number" ? msg.tabId : (sender.tab && sender.tab.id);
    if (typeof ensureTabId !== "number") { sendResponse({ ok: false, frames: [0] }); return undefined; }
    ensureContent(ensureTabId).then(function (r) { sendResponse(r); }).catch(function () { sendResponse({ ok: false, frames: [0] }); });
    return true;
  }

  if (msg.type === "JOB_CAPTURED" && msg.job && typeof msg.job === "object") {
    var job = {
      title: String(msg.job.title || "").slice(0, 300),
      company: String(msg.job.company || "").slice(0, 200),
      location: String(msg.job.location || "").slice(0, 200),
      url: String(msg.job.url || "").slice(0, 2048),
      description: String(msg.job.description || "").slice(0, 20000),
      salary: String(msg.job.salary || "").slice(0, 120),
      datePosted: String(msg.job.datePosted || "").slice(0, 60),
      employmentType: String(msg.job.employmentType || "").slice(0, 120),
      workType: String(msg.job.workType || "").slice(0, 120),
      capturedAt: Date.now()
    };
    chrome.storage.local.set({ latestCapturedJob: job }, function () {
      if (chrome.runtime.lastError) console.warn(chrome.runtime.lastError.message);
    });
    return undefined;
  }

  if (msg.type !== "LLM_CHAT") return undefined;

  (async function () {
    var requestId = msg.requestId || null;
    try {
      var res = await runChatRequest(msg, function (delta) {
        if (requestId) {
          chrome.runtime.sendMessage(
            { type: "LLM_PROGRESS", requestId: requestId, delta: delta },
            function () { void chrome.runtime.lastError; }
          );
        }
      });
      sendResponse(res);
    } catch (err) {
      sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  })();

  return true;
});
