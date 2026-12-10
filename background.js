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

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || !msg.type) return undefined;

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
    chrome.storage.local.set({ capturedJob: job }, function () {
      if (chrome.runtime.lastError) console.warn(chrome.runtime.lastError.message);
    });
    return undefined;
  }

  if (msg.type !== "LLM_CHAT") return undefined;

  (async function () {
    var requestId = msg.requestId || null;
    try {
      var stored = await chrome.storage.local.get("settings");
      var settings = stored.settings || {};
      var req = ReziCore.buildChatRequest(settings, msg.messages || [], {
        temperature: msg.temperature,
        maxTokens: msg.maxTokens,
        stream: true
      });
      var resp = await fetch(req.url, req.init);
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
            if (requestId) {
              chrome.runtime.sendMessage(
                { type: "LLM_PROGRESS", requestId: requestId, delta: parsed.content },
                function () { void chrome.runtime.lastError; }
              );
            }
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
      sendResponse({ ok: true, text: text, model: model });
    } catch (err) {
      sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  })();

  return true;
});
