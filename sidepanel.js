"use strict";

var $ = function (id) { return document.getElementById(id); };
var Core = window.ReziCore;

var PROFILE_FIELDS = [
  "fullName", "email", "phone", "location", "country", "currentCompany",
  "linkedin", "github", "portfolio", "yearsExperience", "expectedSalary",
  "noticePeriod", "workAuthorization", "sponsorship", "firstName", "middleName", "lastName"
];

var lastAction = "output";
var outputJob = null;
var originalOutputText = "";
var outputVersionId = "";
var hasLocalOutputEdits = false;
var keywordRefreshTimer = 0;
var OUTPUT_LIMIT = 100000;
var generationRequest = null;
var generationBusy = false;
var OUTPUT_LABELS = {
  "tailored-resume": "Tailored resume",
  "cover-letter": "Cover letter",
  "match-analysis": "Match analysis",
  "screening-answers": "Page questions",
  "extracted-profile": "Extracted profile"
};

// Units from the most recent field scan, and the subset still needing the
// user's own answer (rendered under "Needs your answer").
var lastUnits = [];
var lastUnanswered = [];
var answerReview = null;
var answerPage = null;

// Latest AI role/keyword suggestions for the Find tab (persisted locally).
var lastRoleSearch = { roles: [], keywords: [], location: "" };

// Tracker: jobs the user saved, with status/score/generated outputs per job.
var savedJobs = [];
var activeJobId = "";
var hasJobDraft = false;

// Per-provider settings slots (each provider keeps its own key/model/base URL).
var providerSlots = {
  groq: { apiKey: "", model: "", customBaseUrl: "" },
  nvidia: { apiKey: "", model: "", customBaseUrl: "" },
  custom: { apiKey: "", model: "", customBaseUrl: "" }
};
var activeProvider = "groq";

function setStatus(text, cls) {
  var el = $("statusMsg");
  el.textContent = text || "";
  el.className = "msg" + (cls ? " " + cls : "");
}

function gatherSettings() {
  return {
    provider: $("providerSelect").value,
    apiKey: $("apiKeyInput").value,
    model: $("modelInput").value,
    customBaseUrl: $("customBaseInput").value
  };
}

function slotFromInputs() {
  return {
    apiKey: $("apiKeyInput").value,
    model: $("modelInput").value,
    customBaseUrl: $("customBaseInput").value
  };
}

function applySlotToInputs(slot) {
  slot = slot || {};
  $("apiKeyInput").value = slot.apiKey || "";
  $("modelInput").value = slot.model || "";
  $("customBaseInput").value = slot.customBaseUrl || "";
}

function gatherProfile() {
  var profile = {};
  PROFILE_FIELDS.forEach(function (k) {
    var el = $("p_" + k);
    if (el) profile[k] = el.value;
  });
  return profile;
}

function gatherJob() {
  return {
    title: $("jobTitleInput").value.trim(),
    company: $("jobCompanyInput").value.trim(),
    location: $("jobLocationInput").value.trim(),
    url: $("jobUrlInput").value.trim(),
    description: $("jobDescArea").value,
    salary: $("jobSalaryInput").value.trim(),
    datePosted: $("jobPostedInput").value.trim(),
    employmentType: $("jobTypeInput").value.trim(),
    workType: $("jobWorkTypeInput").value.trim()
  };
}

function ctx() {
  return { profile: gatherProfile(), resumeText: $("resumeArea").value, job: gatherJob() };
}

function saveSoon(patch) {
  chrome.storage.local.set(patch, function () {
    if (chrome.runtime.lastError) setStatus("Could not save changes in this browser. " + chrome.runtime.lastError.message, "error");
  });
}

// Persist the active provider's slot, plus the flat "settings" snapshot of
// the active provider that the background worker reads for chat calls.
function saveSettings() {
  providerSlots[activeProvider] = slotFromInputs();
  saveSoon({
    settingsByProvider: providerSlots,
    settings: Core.settingsForProvider(providerSlots, activeProvider)
  });
}
function saveProfile() { saveSoon({ profile: gatherProfile() }); }
function saveResume() {
  $("keywordResults").replaceChildren();
  saveSoon({ resumeText: $("resumeArea").value });
  updateResumeReference();
}
function saveJob() {
  $("keywordResults").replaceChildren();
  hasJobDraft = true;
  saveSoon({ jobDraft: gatherJob() });
  updateActiveJobBar();
}

function persistSavedJobs() { saveSoon({ savedJobs: savedJobs, activeJobId: activeJobId }); }

var dateFormatter = typeof Intl !== "undefined" && Intl.DateTimeFormat
  ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" })
  : null;

function fmtDate(v) {
  if (v == null || v === "") return "";
  var d = new Date(v);
  if (isNaN(d.getTime())) return String(v);
  return dateFormatter ? dateFormatter.format(d) : d.toLocaleDateString();
}

function trackedJob(job) {
  var active = findSavedJob(activeJobId);
  if (active && Core.sameSavedJob(active, job)) return active;
  return savedJobs.find(function (record) { return Core.sameSavedJob(record, job); });
}

function updateActiveJobBar() {
  updateGenerationEditor();
  var job = gatherJob();
  var record = trackedJob(job);
  updateGenerationSetup();
  updateGenerationHistory(record);
  var title = job.title || job.company || "Pasted posting";
  var meta = [job.title && job.company, job.location, job.workType].filter(Boolean).join(" · ");
  $("activeJobBar").hidden = !job.title && !job.company && !job.description.trim();
  $("activeJobTitle").textContent = title;
  $("activeJobMeta").textContent = meta;
  $("activeJobLink").setAttribute("aria-label", "Edit job " + title + " " + meta);
  $("activeJobStatus").textContent = record ? Core.JOB_STATUS_LABELS[record.status] : "Draft";
  $("saveJobBtn").textContent = record ? "Update Tracker" : "Save to Tracker";
  $("applicationRecord").hidden = !record;
  if (record) {
    $("recordTitle").textContent = [job.title, job.company].filter(Boolean).join(" at ") || "Pasted posting";
    $("markAppliedBtn").hidden = record.status !== "saved";
    $("recordHint").textContent = record.status === "saved"
      ? "After submitting on the site, update this job in Tracker."
      : "Tracker status · " + Core.JOB_STATUS_LABELS[record.status];
  }
}

$("activeJobLink").addEventListener("click", function () { userActivateTab("tab-job", true); });
$("profileShortcut").addEventListener("click", function () {
  userActivateTab("tab-profile", false);
  $("resumeArea").focus();
});
$("findShortcut").addEventListener("click", function () { userActivateTab("tab-find", true); });
$("trackerShortcut").addEventListener("click", function () {
  $("trackerSearch").value = "";
  $("trackerStatus").value = Number($("dueCount").textContent) ? "due" : "";
  userActivateTab("tab-tracker", true);
});
$("markAppliedBtn").addEventListener("click", function () {
  var record = trackedJob(gatherJob());
  if (!record || record.status !== "saved") return;
  setSavedJobStatus(record.id, "applied");
  setStatus("Marked as applied in Tracker.", "ok");
  $("recordTitle").focus();
});

// Upsert whatever is currently in the Job tab into the tracker and make it
// the active job. Returns the saved record, or null if there is no job yet.
function ensureCurrentJobSaved() {
  var job = gatherJob();
  if (!job.title && !job.url && !job.description.trim()) return null;
  var res = Core.upsertSavedJob(savedJobs, job, Date.now());
  savedJobs = res.jobs;
  activeJobId = res.job.id;
  persistSavedJobs();
  renderTracker();
  return res.job;
}

function findSavedJob(id) {
  for (var i = 0; i < savedJobs.length; i++) if (savedJobs[i].id === id) return savedJobs[i];
  return null;
}

function setSavedJobStatus(id, status) {
  var job = findSavedJob(id);
  if (!job || Core.JOB_STATUSES.indexOf(status) < 0) return;
  job.status = status;
  job.updatedAt = Date.now();
  persistSavedJobs();
  renderTracker();
}

function loadSavedJob(id) {
  var job = findSavedJob(id);
  if (!job) return;
  activeJobId = id;
  persistSavedJobs();
  fillJobFields(job);
  saveJob();
  userActivateTab("tab-job", true);
  setStatus("Loaded “" + (job.title || "job") + "” into the Job tab.", "ok");
}

$("saveJobBtn").addEventListener("click", function () {
  var rec = ensureCurrentJobSaved();
  if (!rec) { setStatus("Capture or paste a job first, then save it.", "error"); return; }
  setStatus("Saved to Tracker" + (rec.company ? " — " + rec.company : "") + ". Find it in the Tracker tab.", "ok");
});

function csvEscape(v) {
  var s = String(v == null ? "" : v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

$("exportJobsBtn").addEventListener("click", function () {
  if (!savedJobs.length) { setStatus("No saved jobs to export yet.", "error"); return; }
  var head = ["title", "company", "location", "url", "salary", "datePosted", "employmentType", "workType", "status", "score", "savedAt", "notes", "outputCount", "followUp"];
  var lines = [head.join(",")];
  savedJobs.forEach(function (j) {
    lines.push([
      j.title, j.company, j.location, j.url, j.salary, j.datePosted, j.employmentType,
      j.workType, j.status, j.score == null ? "" : j.score,
      j.createdAt ? new Date(j.createdAt).toISOString() : "", j.notes || "",
      Array.isArray(j.outputs) ? j.outputs.length : 0, j.followUp || ""
    ].map(csvEscape).join(","));
  });
  var blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "hasslifi-jobs.csv";
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  setStatus("Exported " + savedJobs.length + " job(s) to hasslifi-jobs.csv.", "ok");
});

function localDay() {
  var now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0")].join("-");
}

function renderTracker() {
  updateActiveJobBar();
  var list = $("trackerList");
  $("trackerEmpty").hidden = savedJobs.length > 0;
  var status = $("trackerStatus").value;
  var today = localDay();
  var view = Core.trackerView(savedJobs, $("trackerSearch").value, status, $("trackerSort").value, today);
  var visibleJobs = view.jobs;
  $("totalJobs").textContent = savedJobs.length;
  $("savedCount").textContent = view.counts.saved;
  $("appliedCount").textContent = view.counts.applied;
  $("dueCount").textContent = view.counts.due;
  $("trackerShortcut").textContent = view.counts.due
    ? view.counts.due + " follow-up" + (view.counts.due === 1 ? "" : "s") + " due"
    : "Tracker · " + savedJobs.length;
  $("trackerOverview").querySelectorAll("button").forEach(function (button) {
    button.setAttribute("aria-pressed", String(button.dataset.filter === status));
  });
  $("trackerCount").textContent = savedJobs.length
    ? visibleJobs.length + " of " + savedJobs.length + " jobs" : "";
  $("trackerNoMatches").hidden = !savedJobs.length || !!visibleJobs.length;
  list.replaceChildren();
  visibleJobs.forEach(function (job) {
    var card = panelEl("div", "tracker-card");
    card.appendChild(panelEl("p", "tracker-title",
      (job.title || "(untitled)") + (job.company ? " — " + job.company : "")));
    var meta = [
      job.location, job.salary, job.employmentType, job.workType,
      job.datePosted ? "posted " + fmtDate(job.datePosted) : "",
      job.createdAt ? "saved " + fmtDate(job.createdAt) : "",
      job.score != null ? "score " + job.score + "/100" : ""
    ].filter(Boolean).join(" · ");
    if (meta) card.appendChild(panelEl("p", "tracker-meta", meta));

    var controls = panelEl("div", "grid tracker-filters");
    var statusLabel = panelEl("label", null, "Status");
    var sel = document.createElement("select");
    sel.setAttribute("aria-label", "Application status for " + (job.title || "job"));
    Core.JOB_STATUSES.forEach(function (st) {
      var opt = document.createElement("option");
      opt.value = st;
      opt.textContent = Core.JOB_STATUS_LABELS[st] || st;
      if (job.status === st) opt.selected = true;
      sel.appendChild(opt);
    });
    sel.addEventListener("change", function () {
      setSavedJobStatus(job.id, sel.value);
      var replacement = document.getElementById(sel.id);
      (replacement || $("trackerStatus")).focus();
    });
    sel.id = "job-status-" + job.id;
    statusLabel.appendChild(sel);
    controls.appendChild(statusLabel);

    var due = job.followUp && job.followUp <= today;
    var dateLabel = panelEl("label", due ? "due" : "", due ? "Follow-up due" : "Follow-up");
    var date = document.createElement("input");
    date.type = "date";
    date.id = "job-date-" + job.id;
    date.value = job.followUp || "";
    date.setAttribute("aria-label", "Follow-up for " + (job.title || "job"));
    date.addEventListener("change", function () {
      job.followUp = Core.followUpDate(date.value);
      job.updatedAt = Date.now();
      persistSavedJobs();
      renderTracker();
      var replacement = document.getElementById(date.id);
      (replacement || $("trackerStatus")).focus();
    });
    dateLabel.appendChild(date);
    controls.appendChild(dateLabel);
    card.appendChild(controls);
    var details = panelEl("details", "tracker-details");
    details.appendChild(panelEl("summary", null, job.outputs.length
      ? "Notes & files (" + job.outputs.length + ")" : "Notes"));

    var notesLabel = panelEl("label", null, "Notes");
    var notes = document.createElement("textarea");
    notes.rows = 2;
    notes.maxLength = 2000;
    notes.value = job.notes || "";
    notes.placeholder = "Notes (deadline, referral, …)";
    notes.setAttribute("aria-label", "Notes for " + (job.title || "job"));
    notes.addEventListener("change", function () {
      job.notes = notes.value.slice(0, 2000);
      job.updatedAt = Date.now();
      persistSavedJobs();
    });
    notesLabel.appendChild(notes);
    details.appendChild(notesLabel);

    if (Array.isArray(job.outputs) && job.outputs.length) {
      details.appendChild(panelEl("p", "tracker-meta", "Saved outputs"));
      var outWrap = panelEl("div", "actions");
      var outputs = labeledOutputs(job);
      outputs.forEach(function (entry) {
        var out = entry.output;
        var btn = panelEl("button", "btn-secondary tracker-out", entry.label);
        btn.type = "button";
        btn.addEventListener("click", function () {
          if (generationBusy || !canReplaceOutput()) return;
          if (!Core.sameSavedJob(job, gatherJob())) loadSavedJob(job.id);
          showSavedOutput(out, job);
          userActivateTab("tab-generate", false);
          $("outputArea").focus();
          setStatus("Opened " + entry.label + ".", "ok");
        });
        outWrap.appendChild(btn);
      });
      details.appendChild(outWrap);
    }

    card.appendChild(details);
    var acts = panelEl("div", "actions");
    var loadBtn = panelEl("button", "btn-secondary", "Load in Job tab");
    loadBtn.type = "button";
    var draft = latestResume(job);
    if (draft) loadBtn.textContent = "Review resume";
    loadBtn.addEventListener("click", function () {
      if (draft && generationBusy) return;
      loadSavedJob(job.id);
      if (draft) prepareApplication();
    });
    acts.appendChild(loadBtn);
    if (/^https?:\/\//i.test(job.url || "")) {
      var link = panelEl("a", "tracker-open", "Open posting");
      link.href = job.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      acts.appendChild(link);
    }
    var delBtn = panelEl("button", "btn-secondary tracker-delete", "Delete");
    delBtn.type = "button";
    var confirmBtn = panelEl("button", "btn-secondary tracker-delete", "Confirm delete");
    confirmBtn.type = "button";
    confirmBtn.hidden = true;
    var cancelBtn = panelEl("button", "btn-secondary", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.hidden = true;
    delBtn.addEventListener("click", function () {
      delBtn.hidden = true;
      confirmBtn.hidden = false;
      cancelBtn.hidden = false;
      cancelBtn.focus();
    });
    cancelBtn.addEventListener("click", function () {
      confirmBtn.hidden = true;
      cancelBtn.hidden = true;
      delBtn.hidden = false;
      delBtn.focus();
    });
    confirmBtn.addEventListener("click", function () {
      savedJobs = savedJobs.filter(function (j) { return j.id !== job.id; });
      if (activeJobId === job.id) activeJobId = "";
      renderBoardResults();
      persistSavedJobs();
      renderTracker();
      setStatus("Removed from Tracker.", "ok");
    });
    var deleteActions = panelEl("div", "actions");
    deleteActions.appendChild(delBtn);
    deleteActions.appendChild(confirmBtn);
    deleteActions.appendChild(cancelBtn);
    details.appendChild(deleteActions);
    card.appendChild(acts);
    list.appendChild(card);
  });
}

Core.JOB_STATUSES.forEach(function (status) {
  var option = panelEl("option", null, Core.JOB_STATUS_LABELS[status]);
  option.value = status;
  $("trackerStatus").appendChild(option);
});
$("trackerSearch").addEventListener("input", renderTracker);
$("trackerStatus").addEventListener("change", renderTracker);
$("trackerSort").addEventListener("change", renderTracker);
$("trackerOverview").querySelectorAll("button").forEach(function (button) {
  button.addEventListener("click", function () {
    $("trackerStatus").value = button.dataset.filter;
    renderTracker();
  });
});

function renderProviderOptions() {
  var settings = gatherSettings();
  var p = Core.providerFor(settings);
  var list = $("modelList");
  $("findShortcut").textContent = settings.apiKey.trim() ? "Find jobs" : "Browse jobs without a key";
  list.replaceChildren();
  (p.models || []).forEach(function (m) {
    var opt = document.createElement("option");
    opt.value = m;
    list.appendChild(opt);
  });
  $("modelInput").placeholder = p.defaultModel
    ? "Default: " + p.defaultModel + " (blank uses it)"
    : "Model name (required for custom providers)";
  $("customBaseRow").hidden = settings.provider !== "custom";
  updateGenerationSetup();
}

var progressCallbacks = {};
// Active fill-session routing (set while a session runs; see runFillFlow).
var fillRunHandlers = null;
if (chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener(function (msg, sender) {
    if (msg && msg.type === "LLM_PROGRESS" && msg.requestId && progressCallbacks[msg.requestId]) {
      try { progressCallbacks[msg.requestId](msg.delta || ""); } catch (e) { /* keep streaming */ }
    }
    if (!msg || !fillRunHandlers) return;
    var senderFrameId = sender && typeof sender.frameId === "number" ? sender.frameId : null;
    try {
      if (msg.type === "REZI_FILL_PROGRESS" && fillRunHandlers.onProgress) fillRunHandlers.onProgress(msg, senderFrameId);
      else if (msg.type === "REZI_NEW_FIELDS" && fillRunHandlers.onNewFields) fillRunHandlers.onNewFields(msg, senderFrameId);
      else if (msg.type === "REZI_FILL_RESULT" && fillRunHandlers.onResult) fillRunHandlers.onResult(msg, senderFrameId);
      else if (msg.type === "REZI_FILL_CANCELLED" && fillRunHandlers.onCancelled) fillRunHandlers.onCancelled(msg, senderFrameId);
    } catch (e) { /* a bad progress message must not kill the session */ }
  });
}

function llm(messages, options) {
  options = options || {};
  if (chrome.runtime && chrome.runtime.connect) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var signal = options.signal;
      if (signal && signal.aborted) { reject(signal.reason); return; }
      var port = chrome.runtime.connect({ name: "llm-chat" });
      function finish(callback, value) {
        if (settled) return;
        settled = true;
        if (signal) signal.removeEventListener("abort", cancel);
        try { port.disconnect(); } catch (e) { /* already disconnected */ }
        callback(value);
      }
      function cancel() { finish(reject, signal.reason); }
      if (signal) signal.addEventListener("abort", cancel, { once: true });
      port.onMessage.addListener(function (msg) {
        if (!msg || settled) return;
        if (msg.type === "delta" && options.onDelta) {
          try { options.onDelta(msg.delta || ""); } catch (e) { /* keep streaming */ }
        } else if (msg.type === "done") {
          finish(resolve, msg.text);
        } else if (msg.type === "error") {
          finish(reject, new Error(msg.error || "Provider call failed."));
        }
      });
      port.onDisconnect.addListener(function () {
        if (settled) return;
        var errMsg = chrome.runtime.lastError ? chrome.runtime.lastError.message : "Connection to background script closed.";
        finish(reject, new Error(errMsg));
      });
      port.postMessage({
        type: "LLM_CHAT",
        messages: messages,
        temperature: options.temperature,
        maxTokens: options.maxTokens
      });
    });
  }
  var requestId = "req_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
  if (options.onDelta) progressCallbacks[requestId] = options.onDelta;
  return new Promise(function (resolve, reject) {
    chrome.runtime.sendMessage(
      {
        type: "LLM_CHAT",
        requestId: requestId,
        messages: messages,
        temperature: options.temperature,
        maxTokens: options.maxTokens
      },
      function (resp) {
        delete progressCallbacks[requestId];
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        if (!resp) return reject(new Error("No reply from the extension background script."));
        if (!resp.ok) return reject(new Error(resp.error || "Provider call failed."));
        resolve(resp.text);
      }
    );
  });
}

function activeTab() {
  return chrome.tabs.query({ active: true, currentWindow: true }).then(function (tabs) {
    if (!tabs || !tabs[0]) throw new Error("No active tab found.");
    return tabs[0];
  });
}

function tabMessage(msg, frameId) {
  return activeTab().then(function (tab) {
    if (typeof frameId === "number") return chrome.tabs.sendMessage(tab.id, msg, { frameId: frameId });
    return chrome.tabs.sendMessage(tab.id, msg);
  });
}

function frameMessage(tab, frameId, msg) {
  return chrome.tabs.sendMessage(tab.id, msg, { frameId: frameId });
}

// Ask the background worker to ping/inject the content script in every frame
// of the tab (embedded ATS forms live in subframes; tabs opened before the
// extension loaded have no script at all). Falls back to frame 0.
function ensureTabFrames(tab) {
  return chrome.runtime.sendMessage({ type: "ENSURE_CONTENT", tabId: tab.id })
    .then(function (resp) { return resp && resp.frames && resp.frames.length ? resp.frames : [0]; })
    .catch(function () { return [0]; });
}

// Read form fields from every ready frame; each field is tagged with the
// frameId that owns it so fills can be routed back to the right frame.
function scrapeAllFrames(tab, frameIds) {
  return Promise.all((frameIds || []).map(function (frameId) {
    return frameMessage(tab, frameId, { type: "GET_FORM_FIELDS" })
      .catch(function () { return null; })
      .then(function (resp) {
        return { frameId: frameId, fields: resp && resp.ok && resp.fields ? resp.fields : [] };
      });
  }));
}

function harvestAllFrames(tab, frameIds) {
  var merged = {};
  return Promise.all((frameIds || []).map(function (frameId) {
    return frameMessage(tab, frameId, { type: "GET_FIELD_VALUES" })
      .catch(function () { return null; })
      .then(function (resp) {
        if (resp && resp.ok && resp.values) Object.assign(merged, resp.values);
      });
  })).then(function () { return merged; });
}

function fillJobFields(job) {
  if (!job) return;
  $("keywordResults").replaceChildren();
  var map = {
    title: "jobTitleInput", company: "jobCompanyInput", location: "jobLocationInput",
    url: "jobUrlInput", description: "jobDescArea", salary: "jobSalaryInput",
    datePosted: "jobPostedInput", employmentType: "jobTypeInput", workType: "jobWorkTypeInput"
  };
  Object.keys(map).forEach(function (k) {
    $(map[k]).value = job[k] || "";
  });
  updateActiveJobBar();
}

function refreshJob(silent) {
  return tabMessage({ type: "GET_JOB" })
    .then(function (resp) {
      if (!resp || !resp.ok || !resp.job) throw new Error("Could not read this page.");
      var job = resp.job;
      if (!job.description && !job.title) {
        if (!silent) setStatus("No job found on this tab. Open a posting, or paste the description below the job fields.", "error");
        return;
      }
      if (silent && hasJobDraft) return;
      fillJobFields(job);
      if (!silent) saveJob();
      if (!silent) setStatus("Job captured from this tab. Edit the fields if anything looks off.", "ok");
    })
    .catch(function (err) {
      if (!silent) {
        setStatus("Could not read this tab (" + err.message + "). Chrome blocks some pages — paste the job description manually.", "error");
      }
    });
}

function requireApiKey() {
  if (!String($("apiKeyInput").value || "").trim()) {
    throw new Error("Add your API key in Provider first.");
  }
}

function requireJobAndResume(needResume) {
  var job = gatherJob();
  if (!job.description.trim()) throw new Error("Add a job description first (capture the tab or paste it).");
  if (needResume && !$("resumeArea").value.trim()) throw new Error("Add your resume in Profile first.");
  return job;
}

function setBusy(busy) {
  generationBusy = busy;
  var main = $("main");
  if (main) main.setAttribute("aria-busy", String(busy && !generationRequest));
  [
    "prepareApplicationBtn", "fillBtn", "testBtn", "extractProfileBtn",
    "roleSearchBtn", "fetchBoardsBtn", "saveManualBtn", "useManualOnceBtn",
    "rememberPageBtn", "importProfileBtn", "markAppliedBtn", "resumeFile"
  ].forEach(function (id) {
    var el = $(id);
    if (!el) return;
    el.disabled = busy;
    if (busy) el.setAttribute("aria-busy", "true");
    else el.removeAttribute("aria-busy");
  });
  updateGenerationSetup();
  updateGenerationEditor();
}

/* Tabs: one panel in view at a time. Hidden panels keep their values and
   listeners; only display toggles. Arrow/Home/End move between tabs
   (automatic activation, roving tabindex) per the ARIA tabs pattern. */
function collectTabs() {
  return Array.prototype.slice.call(document.querySelectorAll('[role="tab"]'));
}

// Scroll only the tab rail so the active tab is fully visible.
// (scrollIntoView would also pan the whole page sideways.)
function revealTabInRail(tab) {
  var list = tab.closest ? tab.closest('[role="tablist"]') : null;
  if (!list) {
    if (tab.scrollIntoView) tab.scrollIntoView({ block: "nearest", inline: "nearest" });
    return;
  }
  var pad = 4; /* tablist padding: var(--space-2xs) */
  var rail = list.getBoundingClientRect();
  var rect = tab.getBoundingClientRect();
  if (rect.left < rail.left + pad) list.scrollLeft -= rail.left + pad - rect.left;
  else if (rect.right > rail.right - pad) list.scrollLeft += rect.right - (rail.right - pad);
}

function activateTab(tabId, focusTab) {
  var target = null;
  collectTabs().forEach(function (tab) {
    var active = tab.id === tabId;
    tab.setAttribute("aria-selected", active ? "true" : "false");
    tab.tabIndex = active ? 0 : -1;
    var panel = document.getElementById(tab.getAttribute("aria-controls"));
    if (panel) panel.hidden = !active;
    if (active) target = tab;
  });
  if (target) {
    if (tabId === "tab-tracker") renderTracker();
    if (tabId === "tab-generate") openLatestForCurrentJob();
    if (tabId === "tab-find") {
      updateFilterLabel();
      if (currentBoardJobs.length) renderBoardResults();
    }
    revealTabInRail(target);
    if (focusTab) target.focus();
  }
  return target;
}

function saveTab(tabId) {
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
    saveSoon({ uiTab: tabId });
  }
}

function userActivateTab(tabId, focusTab) {
  if (!activateTab(tabId, focusTab)) return;
  window.scrollTo(0, 0);
  saveTab(tabId);
}

collectTabs().forEach(function (tab) {
  tab.addEventListener("click", function () { userActivateTab(tab.id, false); });
});

var tabListEl = document.getElementById("panelTabs");
if (tabListEl) {
  tabListEl.addEventListener("keydown", function (event) {
    var tabs = collectTabs();
    var current = tabs.indexOf(event.target);
    if (current < 0) return;
    var next = null;
    if (event.key === "ArrowRight") next = tabs[(current + 1) % tabs.length];
    else if (event.key === "ArrowLeft") next = tabs[(current - 1 + tabs.length) % tabs.length];
    else if (event.key === "Home") next = tabs[0];
    else if (event.key === "End") next = tabs[tabs.length - 1];
    if (next) { event.preventDefault(); userActivateTab(next.id, true); }
  });

  /* Scrolling the overflowing rail: a vertical mouse wheel does not move a
     horizontal rail, and macOS overlay scrollbars are easy to miss, so
     translate wheel-over-rail to sideways scroll (releasing to the page at
     either end) and allow click-drag scrolling. Trackpad horizontal swipes
     and touch pans already scroll natively. */
  tabListEl.addEventListener("wheel", function (event) {
    if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    var max = tabListEl.scrollWidth - tabListEl.clientWidth;
    if (max <= 0) return;
    var unit = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? tabListEl.clientHeight : 1;
    var nextLeft = Math.min(max, Math.max(0, tabListEl.scrollLeft + event.deltaY * unit));
    if (nextLeft === tabListEl.scrollLeft) return; /* at that end: let the page scroll */
    event.preventDefault();
    tabListEl.scrollLeft = nextLeft;
  }, { passive: false });

  var tabDrag = null;
  var suppressTabClickUntil = 0;
  tabListEl.addEventListener("pointerdown", function (event) {
    suppressTabClickUntil = 0; /* a new press starts a fresh click */
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    if (tabListEl.scrollWidth <= tabListEl.clientWidth) return;
    tabDrag = { startX: event.clientX, startLeft: tabListEl.scrollLeft, moved: false };
  });
  tabListEl.addEventListener("pointermove", function (event) {
    if (!tabDrag) return;
    var dx = tabDrag.startX - event.clientX;
    if (!tabDrag.moved && Math.abs(dx) < 6) return;
    if (!tabDrag.moved) {
      tabDrag.moved = true;
      try { tabListEl.setPointerCapture(event.pointerId); } catch (e) { /* keep receiving moves on the rail */ }
    }
    tabListEl.scrollLeft = tabDrag.startLeft + dx;
  });
  function endTabDrag() {
    if (tabDrag && tabDrag.moved) suppressTabClickUntil = Date.now() + 500;
    tabDrag = null;
  }
  tabListEl.addEventListener("pointerup", endTabDrag);
  tabListEl.addEventListener("pointercancel", endTabDrag);
  /* A drag ending on a tab fires click on it afterwards; swallow that one
     click so dragging the rail never switches panels. */
  tabListEl.addEventListener("click", function (event) {
    if (Date.now() > suppressTabClickUntil) return;
    suppressTabClickUntil = 0;
    event.preventDefault();
    event.stopPropagation();
  }, true);
}

/* Find jobs: builds ready-to-open search links (direct site searches where
   supported, Google site: searches for ATS boards). Nothing is scraped and
   no provider key is needed; the user reviews results on the sites and
   captures a posting with the Job tab. */
var SEARCH_SITES = [
  { id: "indeed", label: "Indeed", domain: "site:indeed.com", kind: "direct", elId: "searchSiteIndeed" },
  { id: "linkedin", label: "LinkedIn", domain: "site:linkedin.com/jobs", kind: "direct", elId: "searchSiteLinkedin" },
  { id: "lever", label: "Lever jobs", domain: "site:jobs.lever.co", kind: "google", elId: "searchSiteLever" },
  { id: "greenhouse", label: "Greenhouse", domain: "site:boards.greenhouse.io", kind: "google", elId: "searchSiteGreenhouse" },
  { id: "glassdoor", label: "Glassdoor", domain: "site:glassdoor.com", kind: "direct", elId: "searchSiteGlassdoor" },
  { id: "wellfound", label: "Wellfound", domain: "site:wellfound.com/jobs", kind: "direct", elId: "searchSiteWellfound" },
  { id: "ashby", label: "Ashby", domain: "site:jobs.ashbyhq.com", kind: "google", elId: "searchSiteAshby" }
];

function selectedSites() {
  return SEARCH_SITES.filter(function (s) {
    var el = $(s.elId);
    return el && el.checked;
  });
}

var SEARCH_LEVELS = [
  { id: "internship", elId: "searchLevelInternship" },
  { id: "entry", elId: "searchLevelEntry" },
  { id: "fresher", elId: "searchLevelFresher" }
];

function selectedLevels() {
  return SEARCH_LEVELS.filter(function (lv) {
    var el = $(lv.elId);
    return el && el.checked;
  }).map(function (lv) { return lv.id; });
}

function readSearchInput() {
  var phrases = Core.searchPhrases($("searchKeywordsInput").value);
  if (!phrases.length) {
    setStatus("Type a role or keyword first, e.g. Full stack developer.", "error");
    $("searchKeywordsInput").focus();
    return null;
  }
  var sites = selectedSites();
  if (!sites.length) {
    setStatus("Choose at least one site to search.", "error");
    return null;
  }
  return {
    phrases: phrases,
    location: $("searchLocationInput").value.trim(),
    recency: $("searchRecencySelect").value,
    levels: selectedLevels(),
    sites: sites
  };
}

// Level wordings appended to direct-site keyword searches (Indeed, Glassdoor,
// Wellfound have no experience parameter we can rely on, so the words go
// into the keywords; LinkedIn gets its native f_E filter instead).
function levelKeywordSuffix(levels) {
  var terms = Core.experienceTerms(levels);
  if (!terms.length) return "";
  return " " + terms.map(function (t) {
    return /[\s-]/.test(t) ? '"' + t + '"' : t;
  }).join(" OR ");
}

function linkedInLevelCodes(levels) {
  var codes = [];
  (levels || []).forEach(function (id) {
    var lv = Core.EXPERIENCE_LEVELS[id];
    if (lv && codes.indexOf(lv.linkedIn) < 0) codes.push(lv.linkedIn);
  });
  return codes.join(",");
}

function googleSearchUrl(query, recency) {
  var url = "https://www.google.com/search?q=" + encodeURIComponent(query);
  if (recency === "day") url += "&tbs=qdr:d";
  else if (recency === "3days") {
    // Google has no "past 3 days" qdr preset; use a custom date range
    // (cdr:1,cd2:<start>,cd3:<end>) from 3 days ago through today.
    function fmt(d) { return (d.getMonth() + 1) + "/" + d.getDate() + "/" + d.getFullYear(); }
    var now = new Date();
    url += "&tbs=cdr:1,cd2:" + fmt(new Date(now.getTime() - 3 * 86400000)) + ",cd3:" + fmt(now);
  } else if (recency === "week") url += "&tbs=qdr:w";
  else if (recency === "month") url += "&tbs=qdr:m";
  return url;
}

function directSearchUrl(site, keywords, location, recency, levels) {
  var k = encodeURIComponent(site.id === "linkedin" ? keywords : keywords + levelKeywordSuffix(levels));
  var url;
  switch (site.id) {
    case "indeed":
      url = "https://www.indeed.com/jobs?q=" + k;
      if (location) url += "&l=" + encodeURIComponent(location);
      url += "&sort=date";
      if (recency !== "any") url += "&fromage=" + (recency === "day" ? 1 : recency === "3days" ? 3 : recency === "week" ? 7 : 30);
      return url;
    case "linkedin":
      url = "https://www.linkedin.com/jobs/search/?keywords=" + k;
      var levelCodes = linkedInLevelCodes(levels);
      if (levelCodes) url += "&f_E=" + encodeURIComponent(levelCodes);
      if (location) url += "&location=" + encodeURIComponent(location);
      if (recency !== "any") url += "&f_TPR=" + (recency === "day" ? "r86400" : recency === "3days" ? "r259200" : recency === "week" ? "r604800" : "r2592000");
      return url;
    case "glassdoor":
      url = "https://www.glassdoor.com/Job/jobs.htm?sc.keyword=" + k + "&sortBy=date";
      if (location) url += "&locKeyword=" + encodeURIComponent(location);
      if (recency !== "any") url += "&fromAge=" + (recency === "day" ? 1 : recency === "3days" ? 3 : recency === "week" ? 7 : 30);
      return url;
    case "wellfound":
      url = "https://wellfound.com/jobs?search=" + k;
      if (location) url += "&location=" + encodeURIComponent(location);
      return url;
    default:
      return null;
  }
}

function buildSearchLinks(input) {
  var links = [];
  if (input.sites.length > 1) {
    links.push({
      label: "Google — all selected sites",
      url: googleSearchUrl(Core.googleJobQuery(input.sites, input.phrases, input.location, input.levels), input.recency)
    });
  }
  input.sites.forEach(function (site) {
    links.push({
      label: site.label + (site.kind === "google" ? " (via Google)" : ""),
      url: site.kind === "google"
        ? googleSearchUrl(Core.googleJobQuery([site], input.phrases, input.location, input.levels), input.recency)
        : directSearchUrl(site, input.phrases.join(" "), input.location, input.recency, input.levels)
    });
  });
  return links;
}

function appendSearchLink(list, label, url) {
  var item = document.createElement("li");
  var anchor = document.createElement("a");
  anchor.href = url;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  anchor.textContent = label;
  anchor.appendChild(panelEl("span", "visually-hidden", " (opens in new tab)"));
  item.appendChild(anchor);
  list.appendChild(item);
}

function clearSearchResults() {
  $("searchResults").replaceChildren();
  $("individualSearchLinks").replaceChildren();
  $("individualSearches").hidden = true;
}

function renderSearchResults() {
  var input = readSearchInput();
  clearSearchResults();
  if (!input) return;
  var links = buildSearchLinks(input);
  var levelLabels = input.levels.map(function (id) { return Core.EXPERIENCE_LEVELS[id].label; }).join(", ");
  var suffix = " — " + input.phrases.join(", ") + (levelLabels ? " · " + levelLabels : "");
  links.forEach(function (link) {
    appendSearchLink($("searchResults"), link.label + suffix, link.url);
  });
  if (input.phrases.length > 1) {
    $("individualSearches").hidden = false;
    input.phrases.forEach(function (phrase) {
      var query = Core.googleJobQuery(input.sites, [phrase], input.location, input.levels);
      appendSearchLink($("individualSearchLinks"), phrase, googleSearchUrl(query, input.recency));
    });
  }
  var count = links.length + (input.phrases.length > 1 ? input.phrases.length : 0);
  setStatus(count + (count === 1 ? " search" : " searches") + " ready below — open one, then capture the posting in the Job tab.", "ok");
}

function refreshSuggestionChips() {
  var active = new Set(Core.searchPhrases($("searchKeywordsInput").value).map(Core.searchPhraseKey));
  ["roleSuggestions", "keywordSuggestions"].forEach(function (id) {
    var list = $(id);
    if (!list) return;
    Array.prototype.forEach.call(list.querySelectorAll("button"), function (btn) {
      btn.setAttribute("aria-pressed", String(active.has(Core.searchPhraseKey(btn.getAttribute("data-keyword")))));
    });
  });
}

// Roles and keywords toggle the same way: click adds the phrase to the
// search box, click again removes it -- so several roles (and keywords) can
// be selected together. Selecting a role also fills Location from the
// resume when that is still blank. Links rebuild on every toggle.
function toggleSearchPhrase(phrase, btn) {
  var input = $("searchKeywordsInput");
  var phrases = Core.searchPhrases(input.value);
  var key = Core.searchPhraseKey(phrase);
  var index = phrases.map(Core.searchPhraseKey).indexOf(key);
  if (index >= 0) {
    phrases.splice(index, 1);
  } else {
    phrases.push(/[,;]/.test(phrase) ? '"' + phrase.replace(/"/g, "") + '"' : phrase);
    if (btn && btn.getAttribute("data-role") === "true" && lastRoleSearch.location && !$("searchLocationInput").value.trim()) {
      $("searchLocationInput").value = lastRoleSearch.location;
    }
  }
  input.value = phrases.join(", ");
  saveJobSearch();
  refreshSuggestionChips();
  if (input.value.trim()) renderSearchResults();
  else clearSearchResults();
}

function toggleSuggestedKeyword(keyword, btn) {
  toggleSearchPhrase(keyword, btn);
}

function toggleSuggestedRole(role, btn) {
  toggleSearchPhrase(role, btn);
}

function renderRoleSuggestions(suggested) {
  lastRoleSearch = suggested || { roles: [], keywords: [], location: "" };
  var box = $("roleSearchResults");
  var rolesList = $("roleSuggestions");
  var chipsList = $("keywordSuggestions");
  if (!box || !rolesList || !chipsList) return;
  rolesList.replaceChildren();
  chipsList.replaceChildren();
  box.hidden = !(lastRoleSearch.roles.length || lastRoleSearch.keywords.length);
  lastRoleSearch.roles.forEach(function (role) {
    var item = document.createElement("li");
    var btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = role;
    btn.setAttribute("data-keyword", role);
    btn.setAttribute("data-role", "true");
    btn.addEventListener("click", function () { toggleSuggestedRole(role, btn); });
    item.appendChild(btn);
    rolesList.appendChild(item);
  });
  lastRoleSearch.keywords.forEach(function (keyword) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = keyword;
    btn.setAttribute("data-keyword", keyword);
    btn.addEventListener("click", function () { toggleSuggestedKeyword(keyword, btn); });
    chipsList.appendChild(btn);
  });
  refreshSuggestionChips();
  var note = $("roleSearchNote");
  if (note) {
    note.textContent = lastRoleSearch.location
      ? "Location from your resume: " + lastRoleSearch.location + " (used when you select a role and Location is blank). Click roles and keywords to select several at once; click again to remove. Suggestions are saved locally and restored next time."
      : "Click roles and keywords to select several at once; click again to remove. Suggestions are saved locally and restored next time.";
  }
  saveSoon({ roleSearch: lastRoleSearch });
}

$("roleSearchBtn").addEventListener("click", function () {
  try {
    requireApiKey();
    if (!$("resumeArea").value.trim()) {
      throw new Error("Paste or import your resume in Profile first.");
    }
  } catch (e) { setStatus(e.message, "error"); return; }

  setBusy(true);
  setStatus("Reading your resume text and suggesting roles/keywords…");
  llm(Core.roleSearchMessages(ctx()), { temperature: 0.2, maxTokens: 1024 })
    .then(function (text) {
      var suggested = Core.normalizeRoleSearch(Core.parseJsonLoose(text));
      if (!suggested.roles.length && !suggested.keywords.length) {
        throw new Error("The provider returned no usable roles/keywords. Try again with a stronger model.");
      }
      renderRoleSuggestions(suggested);
      if (suggested.location && !$("searchLocationInput").value.trim()) {
        $("searchLocationInput").value = suggested.location;
        saveJobSearch();
      }
      setStatus("Suggestions ready below, from your resume text. Click to select one or more roles/keywords — search links rebuild as you pick.", "ok");
    })
    .catch(function (err) { setStatus(err.message, "error"); })
    .finally(function () { setBusy(false); });
});

$("searchJobsBtn").addEventListener("click", renderSearchResults);

$("copyQueryBtn").addEventListener("click", function () {
  var input = readSearchInput();
  if (!input) return;
  var query = Core.googleJobQuery(input.sites, input.phrases, input.location, input.levels);
  navigator.clipboard.writeText(query)
    .then(function () { setStatus("Google query copied — paste it into Google.", "ok"); })
    .catch(function () { setStatus("Clipboard blocked — press Search jobs and copy the Google link instead.", "error"); });
});

// Live company boards: public Greenhouse/Lever/Ashby APIs. "Auto" tries each
// board type per slug until one returns that provider's JSON shape.
var currentBoardJobs = [];
var boardTypeCache = Object.create(null);
var filterTimer;

function renderBoardResults() {
  var list = $("boardResults");
  if (!list) return;
  list.replaceChildren();
  var trackedUrls = new Set(savedJobs.map(function (job) { return Core.normalizeJobUrl(job.url); }));
  var withoutUrl = savedJobs.filter(function (job) { return !job.url; });
  function isTracked(job) {
    if (job.url && trackedUrls.has(Core.normalizeJobUrl(job.url))) return true;
    var candidates = job.url ? withoutUrl : savedJobs;
    return candidates.some(function (record) { return Core.sameSavedJob(record, job); });
  }
  var matches = Core.filterBoardJobs(currentBoardJobs, $("searchKeywordsInput").value,
    $("searchLocationInput").value, selectedLevels());
  if ($("boardRemote").checked) {
    matches = matches.filter(function (job) {
      return /\bremote\b/i.test(job.workType || job.location || "");
    });
  }
  if ($("boardNew").checked) {
    matches = matches.filter(function (job) { return !isTracked(job); });
  }
  $("boardFilters").hidden = !currentBoardJobs.length;
  $("boardCount").textContent = matches.length
    ? "Showing " + Math.min(100, matches.length) + " of " + matches.length + " matches"
    : "No matches. Try clearing a filter.";
  matches.slice(0, 100).forEach(function (job) {
    var li = document.createElement("li");
    var card = panelEl("div", "tracker-card");
    if (/^https?:\/\//i.test(job.url || "")) {
      var a = panelEl("a", "tracker-title", job.title || "(untitled)");
      a.href = job.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      card.appendChild(a);
    } else {
      card.appendChild(panelEl("p", "tracker-title", job.title || "(untitled)"));
    }
    var meta = [
      job.company, job.location, job.workType, job.employmentType, job.salary,
      job.datePosted ? "posted " + fmtDate(job.datePosted) : "",
      "via " + job.source + (job.boardToken ? " · " + job.boardToken : "")
    ].filter(Boolean).join(" · ");
    card.appendChild(panelEl("p", "tracker-meta", meta));
    var acts = panelEl("div", "actions");
    var loadBtn = panelEl("button", "btn-secondary tracker-out", "Load in Job tab");
    loadBtn.type = "button";
    loadBtn.addEventListener("click", function () {
      fillJobFields(job);
      saveJob();
      userActivateTab("tab-job", false);
      setStatus("Loaded “" + (job.title || "job") + "” — review it, then Save to Tracker or generate.", "ok");
    });
    acts.appendChild(loadBtn);
    var saved = isTracked(job);
    var saveBtn = panelEl("button", "btn-secondary tracker-out", saved ? "Saved ✓" : "Save to Tracker");
    saveBtn.type = "button";
    saveBtn.disabled = saved;
    saveBtn.addEventListener("click", function () {
      var res = Core.upsertSavedJob(savedJobs, job, Date.now());
      savedJobs = res.jobs;
      activeJobId = res.job.id;
      persistSavedJobs();
      renderTracker();
      renderBoardResults();
      setStatus("Saved to Tracker.", "ok");
    });
    acts.appendChild(saveBtn);
    card.appendChild(acts);
    li.appendChild(card);
    list.appendChild(li);
  });
}

$("boardRemote").addEventListener("change", renderBoardResults);
$("boardNew").addEventListener("change", renderBoardResults);

function fetchBoardJobs(type, token) {
  var url = Core.boardApiUrl(type, token);
  var controller = new AbortController();
  var timer = setTimeout(function () { controller.abort(); }, 15000);
  return fetch(url, { signal: controller.signal })
    .then(function (resp) {
      clearTimeout(timer);
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      return resp.json();
    })
    .catch(function (e) { clearTimeout(timer); throw e; })
    .then(function (json) {
      var jobs = Core.normalizeBoardJobs(type, json, token);
      if (jobs == null) throw new Error("not a " + type + " board shape");
      return jobs;
    });
}

$("fetchBoardsBtn").addEventListener("click", function () {
  var tokens = Core.parseBoardTokens($("boardTokensInput").value);
  if (!tokens.length) {
    setStatus("Enter at least one company board name, e.g. stripe, figma.", "error");
    $("boardTokensInput").focus();
    return;
  }
  var type = $("boardTypeSelect").value;
  var boardInput = $("boardTokensInput").value;
  setBusy(true);
  $("boardErrors").textContent = "";
  setStatus("Fetching live listings from " + tokens.length + " board(s)…");
  var attempts = tokens.map(function (token) {
    var cached = boardTypeCache[token];
    var types = type === "auto"
      ? (cached ? [cached].concat(["greenhouse", "lever", "ashby"].filter(function (x) { return x !== cached; })) : ["greenhouse", "lever", "ashby"])
      : [type];
    var chain = Promise.reject(new Error("no board found"));
    types.forEach(function (t) {
      chain = chain.catch(function () {
        return fetchBoardJobs(t, token).then(function (jobs) {
          boardTypeCache[token] = t;
          return jobs;
        });
      });
    });
    return chain.then(function (jobs) {
      return { token: token, jobs: jobs, error: null };
    }).catch(function (e) {
      return { token: token, jobs: [], error: e && e.message ? e.message : String(e) };
    });
  });
  Promise.all(attempts).then(function (results) {
    if (boardInput !== $("boardTokensInput").value || type !== $("boardTypeSelect").value) {
      setStatus("Boards changed. Fetch again to load the new selection.");
      return;
    }
    var all = [];
    var failed = [];
    results.forEach(function (r) {
      if (r.error) failed.push(r.token + " (" + r.error + ")");
      all = all.concat(r.jobs);
    });
    currentBoardJobs = all;
    renderBoardResults();
    if (failed.length) {
      $("boardErrors").textContent = "Could not load: " + failed.join(", ") +
        ". Check the board name/type — the slug is the part after the site's board URL (e.g. boards.greenhouse.io/<slug>).";
    }
    setStatus(all.length ? "Loaded " + all.length + " openings. Adjust filters to narrow the list."
      : "No openings returned for these boards.", all.length ? "ok" : "");
  }).catch(function (e) {
    setStatus("Board fetch failed: " + e.message, "error");
  }).finally(function () { setBusy(false); });
});

function gatherJobSearch() {
  return {
    phraseList: true,
    keywords: $("searchKeywordsInput").value,
    location: $("searchLocationInput").value,
    recency: $("searchRecencySelect").value,
    levels: selectedLevels(),
    sites: selectedSites().map(function (s) { return s.id; }),
    boards: $("boardTokensInput").value,
    boardType: $("boardTypeSelect").value
  };
}

function updateFilterLabel() {
  var count = selectedSites().length;
  var levels = selectedLevels().length;
  $("searchFiltersLabel").textContent = "Filters · " + count + (count === 1 ? " site" : " sites") +
    (levels ? " · " + levels + (levels === 1 ? " level" : " levels") : "");
}

function saveJobSearch(event) {
  if (event && event.target === $("searchKeywordsInput")) refreshSuggestionChips();
  updateFilterLabel();
  if (event && $("searchResults").children.length) {
    if ($("searchKeywordsInput").value.trim() && selectedSites().length) renderSearchResults();
    else clearSearchResults();
  }
  if (event && (event.target === $("boardTokensInput") || event.target === $("boardTypeSelect"))) {
    currentBoardJobs = [];
    $("boardErrors").textContent = "";
    renderBoardResults();
  } else if (currentBoardJobs.length) {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(renderBoardResults, 200);
  }
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
    saveSoon({ jobSearch: gatherJobSearch() });
  }
}

["searchKeywordsInput", "searchLocationInput", "searchRecencySelect", "boardTokensInput", "boardTypeSelect"].forEach(function (id) {
  $(id).addEventListener("input", saveJobSearch);
  $(id).addEventListener("change", saveJobSearch);
});
SEARCH_SITES.forEach(function (site) {
  var el = $(site.elId);
  if (el) el.addEventListener("change", saveJobSearch);
});
SEARCH_LEVELS.forEach(function (lv) {
  var el = $(lv.elId);
  if (el) el.addEventListener("change", function () {
    saveJobSearch();
    if ($("searchKeywordsInput").value.trim() && selectedSites().length) renderSearchResults();
  });
});

function outputLabel(kind) {
  return Object.hasOwn(OUTPUT_LABELS, kind) ? OUTPUT_LABELS[kind] : "Saved output";
}

function labeledOutputs(record) {
  var counts = new Map();
  return (record ? record.outputs : []).filter(function (out) {
    return out && typeof out.text === "string" && out.text.trim();
  }).map(function (out) {
    var version = (counts.get(out.kind) || 0) + 1;
    counts.set(out.kind, version);
    return { output: out, label: outputLabel(out.kind) + " " + version +
      (out.createdAt ? " · " + fmtDate(out.createdAt) : "") };
  }).reverse();
}

function updateGenerationHistory(record) {
  var versions = labeledOutputs(record);
  var select = $("generationVersion");
  var previous = select.selectedOptions[0];
  var previousId = previous && previous.dataset.outputId;
  $("generationHistory").hidden = !versions.length;
  $("generationHistory").querySelector("summary").textContent = "Saved materials (" + versions.length + ")";
  select.replaceChildren();
  var groups = new Map();
  versions.forEach(function (entry, index) {
    var kind = entry.output.kind;
    if (!groups.has(kind)) {
      var group = document.createElement("optgroup");
      group.label = outputLabel(kind);
      groups.set(kind, group);
      select.appendChild(group);
    }
    var current = !!entry.output.id && entry.output.id === outputVersionId && outputJob && outputJob.id === record.id;
    var option = panelEl("option", null, entry.label + (current ? " · Open" : ""));
    option.value = index;
    option.dataset.outputId = entry.output.id || "";
    groups.get(kind).appendChild(option);
    if (entry.output.id && entry.output.id === previousId) option.selected = true;
  });
  if (!versions.length) $("generationHistory").open = false;
}

$("openGenerationVersion").addEventListener("click", function () {
  if (!canReplaceOutput()) return;
  var record = trackedJob(gatherJob());
  var entry = labeledOutputs(record)[$("generationVersion").value];
  if (!entry) return;
  showSavedOutput(entry.output, record);
  $("outputArea").focus();
  setStatus("Opened " + entry.label + ".", "ok");
});

function updateGenerationSetup() {
  var hasJob = !!$("jobDescArea").value.trim();
  var hasResume = !!$("resumeArea").value.trim();
  var settings = gatherSettings();
  var providerProblem = "";
  var providerField = "apiKeyInput";
  if (!settings.apiKey.trim()) providerProblem = "Add an API key to generate with " + Core.providerFor(settings).label + ".";
  else if (settings.provider === "custom") {
    if (!settings.model.trim()) {
      providerProblem = "Enter the custom provider’s model name.";
      providerField = "modelInput";
    } else {
      var baseUrl = URL.canParse(settings.customBaseUrl) && new URL(settings.customBaseUrl);
      if (!baseUrl || (baseUrl.protocol !== "https:" &&
          !(baseUrl.protocol === "http:" && ["localhost", "127.0.0.1"].includes(baseUrl.hostname)))) {
        providerProblem = "Enter an HTTPS base URL or a local HTTP URL.";
        providerField = "customBaseInput";
      }
    }
  }
  var missing = [];
  if (!hasJob) missing.push("a job description");
  if (!hasResume) missing.push("your resume");
  $("generationSetup").hidden = !missing.length && !providerProblem;
  $("generationSetupHint").textContent =
    (missing.length ? "Add " + missing.join(" and ") + " to prepare materials." : "") +
    (missing.length && providerProblem ? " " : "") + providerProblem;
  $("generationJobBtn").hidden = hasJob;
  $("generationResumeBtn").hidden = hasResume;
  $("generationProviderBtn").hidden = !providerProblem;
  $("generationProviderBtn").dataset.field = providerField;
  ["tailorBtn", "coverBtn", "analyzeBtn"].forEach(function (id) {
    $(id).disabled = generationBusy || !hasJob || !hasResume || !!providerProblem;
  });
  $("keywordBtn").disabled = !!generationRequest || !hasJob || !hasResume;
  $("answersBtn").disabled = generationBusy || !hasJob || !!providerProblem;
  $("openGenerationVersion").disabled = generationBusy;
  $("generationVersion").disabled = generationBusy;
}

[
  ["generationJobBtn", "tab-job", "jobDescArea"],
  ["generationResumeBtn", "tab-profile", "resumeArea"],
  ["generationProviderBtn", "tab-provider"]
].forEach(function (target) {
  $(target[0]).addEventListener("click", function () {
    userActivateTab(target[1], false);
    $(target[2] || this.dataset.field).focus();
  });
});

function updateResumeReference() {
  var resume = $("resumeArea").value;
  $("profileShortcut").textContent = resume.trim() ? "Review your resume" : "Add your resume";
  var reference = $("resumeReference");
  reference.hidden = lastAction !== "tailored-resume" || !resume.trim() || !!generationRequest;
  $("resumeReferenceText").value = reference.hidden ? "" : resume;
  updateGenerationSetup();
}

function canSaveOutput() {
  return !!outputJob && ["tailored-resume", "cover-letter", "match-analysis"].includes(lastAction);
}

function rememberOutputEdits() {
  var text = $("outputArea").value;
  if (canSaveOutput() && text !== originalOutputText) {
    if (text.length > OUTPUT_LIMIT || originalOutputText.length > OUTPUT_LIMIT) return;
    hasLocalOutputEdits = true;
    var job = Core.cleanJobFields(outputJob);
    if (outputJob.id) job.id = outputJob.id;
    saveSoon({ generationEdits: { kind: lastAction, job: job, text: text, original: originalOutputText, versionId: outputVersionId } });
  } else if (hasLocalOutputEdits) {
    hasLocalOutputEdits = false;
    saveSoon({ generationEdits: null });
  }
}

function restoreOutputEdits(draft) {
  if (!draft || !draft.job || !["tailored-resume", "cover-letter", "match-analysis"].includes(draft.kind) ||
      typeof draft.text !== "string" || typeof draft.original !== "string" || draft.text === draft.original ||
      draft.text.length > OUTPUT_LIMIT || draft.original.length > OUTPUT_LIMIT) return;
  showOutput(draft.kind, draft.text, draft.job, draft.versionId);
  originalOutputText = draft.original;
  hasLocalOutputEdits = true;
  updateGenerationEditor();
}

function canReplaceOutput() {
  if ($("outputArea").value === originalOutputText) return true;
  if ($("panel-generate").hidden) userActivateTab("tab-generate", false);
  $("outputArea").focus();
  setStatus(canSaveOutput()
    ? "Save a version or revert your edits before opening another output."
    : "Copy or download your edits, then choose Revert edits to open another output.", "error");
  return false;
}

function updateGenerationEditor() {
  var area = $("outputArea");
  var hint = $("resumeReviewHint");
  var text = area.value.trim();
  var isResume = lastAction === "tailored-resume";
  var tracked = outputJob && findSavedJob(outputJob.id);
  var edited = area.value !== originalOutputText;
  var ready = !generationRequest && !!text;
  var label = !generationRequest && outputJob && ([outputJob.title, outputJob.company].filter(Boolean).join(" at ") || "Pasted posting");
  var notes = [];
  if (label) notes.push((Core.sameSavedJob(outputJob, gatherJob()) ? "" : "Draft for a different job: ") + label + ".");
  if (edited && !generationRequest) notes.push("Unsaved edits.");
  if (ready && area.value.length > OUTPUT_LIMIT) notes.push("This text exceeds the 100,000-character save limit. Copy or download it to keep a full copy.");
  if (isResume && ready) {
    notes.push(hasResumeDocument(text)
      ? "Check the facts before exporting."
      : "The LaTeX appears incomplete. Check the beginning and end before exporting.");
  }
  if (ready && lastAction === "cover-letter") {
    var words = text.split(/\s+/).length;
    notes.push(words + (words === 1 ? " word." : " words.") + (words > 350 ? " Aim for 350 words or fewer." : ""));
  }
  if (ready && lastAction === "match-analysis") {
    var score = Core.parseMatchScore(text);
    if (score !== null) notes.push("AI match estimate " + score + "/100.");
  }
  if (ready && /\[ADD\s*:/i.test(text)) {
    notes.push("Review the marked placeholders before exporting.");
  }
  hint.textContent = notes.join(" ");
  hint.hidden = !notes.length;
  area.readOnly = generationBusy;
  area.spellcheck = !generationRequest && ["cover-letter", "match-analysis"].includes(lastAction);
  area.classList.toggle("prose-output", !generationRequest && !isResume);
  area.setAttribute("aria-busy", String(!!generationRequest));
  $("generationEditor").hidden = lastAction === "output" && !generationRequest;
  $("outputHeading").textContent = generationRequest ? generationRequest.label : outputLabel(lastAction);
  var versionLabel = $("outputVersionLabel");
  versionLabel.hidden = !ready || !outputJob;
  versionLabel.textContent = edited ? "Working draft" : outputVersionId ? "Saved in Tracker" : "";
  $("generationProgress").hidden = !generationRequest;
  $("cancelGenerationBtn").hidden = !generationRequest || !generationRequest.controller;
  $("cancelGenerationBtn").disabled = !!(generationRequest && generationRequest.saving);
  $("copyBtn").disabled = generationBusy || !ready;
  $("downloadBtn").disabled = generationBusy || !ready;
  $("downloadBtn").textContent = isResume ? "Download .tex" : "Download .txt";
  $("copyBtn").parentElement.hidden = !ready;
  $("previewBtn").hidden = !ready || (!isResume && lastAction !== "cover-letter");
  $("previewBtn").disabled = generationBusy;
  $("revertOutputBtn").hidden = !edited || !!generationRequest;
  $("revertOutputBtn").disabled = generationBusy;
  $("saveResumeEditsBtn").hidden = !ready || !canSaveOutput() || !edited;
  $("saveResumeEditsBtn").disabled = generationBusy || text.length > OUTPUT_LIMIT;
  $("generationEdits").hidden = !edited || !!generationRequest;
  $("continueToFillBtn").hidden = !ready || !isResume || !tracked || !Core.sameSavedJob(outputJob, gatherJob());
  $("continueToFillBtn").disabled = generationBusy || text.length > OUTPUT_LIMIT;
  $("continueToFillBtn").textContent = edited ? "Save & continue to Fill" : "Continue to Fill";
}

function hasResumeDocument(text) {
  return /^\s*\\documentclass\b/.test(text) && /\\begin\{document\}[\s\S]*\\end\{document\}/.test(text);
}

function showOutput(kind, text, job, versionId) {
  var wasResume = lastAction === "tailored-resume";
  lastAction = kind;
  outputJob = job || null;
  outputVersionId = versionId || "";
  $("outputArea").value = text;
  originalOutputText = $("outputArea").value;
  $("resumeReference").open = false;
  updateResumeReference();
  updateGenerationEditor();
  updateGenerationHistory(trackedJob(gatherJob()));
  if (wasResume || kind === "tailored-resume") refreshKeywordReport();
}

function showSavedOutput(output, job) {
  showOutput(output.kind, output.text, job, output.id);
}

function openLatestForCurrentJob() {
  if (generationBusy || $("outputArea").value !== originalOutputText) return;
  var record = trackedJob(gatherJob());
  if (!record || (outputJob && Core.sameSavedJob(outputJob, record))) return;
  var latest = labeledOutputs(record)[0];
  if (latest) showSavedOutput(latest.output, record);
}

$("outputArea").addEventListener("input", function () {
  if (lastAction === "tailored-resume" && $("keywordResults").childElementCount) {
    clearTimeout(keywordRefreshTimer);
    keywordRefreshTimer = setTimeout(refreshKeywordReport, 250);
  }
  updateGenerationEditor();
  rememberOutputEdits();
});

$("revertOutputBtn").addEventListener("click", function () {
  if (!originalOutputText && outputJob) {
    showOutput("output", "");
    rememberOutputEdits();
    ($("tailorBtn").disabled ? $("tab-generate") : $("tailorBtn")).focus();
    setStatus("Cleared the unsaved output.");
    return;
  }
  $("outputArea").value = originalOutputText;
  if (lastAction === "tailored-resume") refreshKeywordReport();
  updateGenerationEditor();
  rememberOutputEdits();
  $("outputArea").focus();
  setStatus("Restored the original text.");
});

function latestResume(record) {
  return record && record.outputs.findLast(function (out) {
    return out && out.kind === "tailored-resume" && typeof out.text === "string" && out.text.trim();
  });
}

function prepareApplication() {
  var job = gatherJob();
  var saved = trackedJob(job);
  var tailored = latestResume(saved);
  if (outputJob && Core.sameSavedJob(outputJob, job) && lastAction === "tailored-resume" && $("outputArea").value.trim()) {
    userActivateTab("tab-generate", false);
    $("outputArea").focus();
    setStatus("");
    return;
  }
  if (!canReplaceOutput()) return;
  if (!tailored && !job.description.trim()) {
    setStatus("Capture a job or paste its description to prepare the application.", "error");
    $("jobDescArea").focus();
    return;
  }
  if (!tailored && !$("resumeArea").value.trim()) {
    userActivateTab("tab-profile", false);
    $("resumeArea").focus();
    setStatus("Add your resume, then return to Job to prepare this application.");
    return;
  }
  if (tailored) showSavedOutput(tailored, saved);
  else showOutput("output", "");
  userActivateTab("tab-generate", false);
  $(tailored ? "outputArea" : ($("tailorBtn").disabled ? "generationProviderBtn" : "tailorBtn")).focus();
  setStatus(tailored ? "Loaded the latest tailored resume for this job." : "");
}

$("prepareApplicationBtn").addEventListener("click", prepareApplication);

async function storeOutput(kind, text, job) {
  if (text.length > OUTPUT_LIMIT) throw new Error("Tracker accepts up to 100,000 characters per output.");
  var now = Date.now();
  var record = job.id ? findSavedJob(job.id) : trackedJob(job);
  var jobs = savedJobs;
  if (!record) {
    if (job.id) throw new Error("This job was removed from Tracker.");
    var inserted = Core.upsertSavedJob(jobs, job, now);
    jobs = inserted.jobs;
    record = inserted.job;
  }
  var appended = Core.appendSavedOutput(jobs, record.id, { kind: kind, text: text }, now);
  if (!appended.changed) throw new Error("Add text before saving this version.");
  var updated = appended.jobs.find(function (item) { return item.id === record.id; });
  if (kind === "match-analysis") {
    var score = Core.parseMatchScore(text);
    if (score != null) updated.score = score;
  }
  var trackerControls = [$("panel-tracker"), $("panel-job"), $("boardResults")];
  trackerControls.forEach(function (element) { element.inert = true; });
  try {
    await chrome.storage.local.set({ savedJobs: appended.jobs });
    savedJobs = appended.jobs;
    return updated;
  } finally {
    trackerControls.forEach(function (element) { element.inert = false; });
  }
}

async function saveOutputEdits() {
  var area = $("outputArea");
  if (!canSaveOutput() || !area.value.trim()) return false;
  if (area.value === originalOutputText) return true;
  setBusy(true);
  try {
    outputJob = await storeOutput(lastAction, area.value.trim(), outputJob);
    area.value = area.value.trim();
    originalOutputText = area.value;
    outputVersionId = outputJob.outputs.at(-1).id;
    rememberOutputEdits();
    renderTracker();
    setStatus("Saved a new version in Tracker.", "ok");
    return true;
  } catch (err) {
    setStatus("Could not save your edits. " + err.message, "error");
    return false;
  } finally {
    setBusy(false);
  }
}

$("saveResumeEditsBtn").addEventListener("click", async function () {
  if (await saveOutputEdits()) $("outputArea").focus();
});

$("continueToFillBtn").addEventListener("click", async function () {
  if (!(await saveOutputEdits()) || !Core.sameSavedJob(outputJob, gatherJob())) return;
  userActivateTab("tab-autofill", false);
  $("fillBtn").focus();
  setStatus("Open the application form in the browser tab, then choose Fill this page.");
});

function createBufferedOutputWriter(area) {
  var pending = "";
  var rafId = 0;
  function flush() {
    rafId = 0;
    if (!pending) return;
    area.value += pending;
    pending = "";
  }
  return {
    append: function (delta) {
      if (!delta) return;
      pending += delta;
      if (!rafId && typeof requestAnimationFrame === "function") {
        rafId = requestAnimationFrame(flush);
      } else if (!rafId) {
        flush();
      }
    },
    flush: function () {
      if (rafId && typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
      flush();
    }
  };
}

$("cancelGenerationBtn").addEventListener("click", function () {
  if (generationRequest && generationRequest.controller) generationRequest.controller.abort();
});

async function runGeneration(kind, buildMessages, options) {
  if (!canReplaceOutput()) return;
  var generationContext = ctx();
  var tracked = trackedJob(generationContext.job);
  if (tracked) generationContext.job.id = tracked.id;
  var messages = buildMessages(generationContext);
  var outArea = $("outputArea");
  var previousText = outArea.value;
  var trigger = document.activeElement;
  var controller = new AbortController();
  var writer = createBufferedOutputWriter(outArea);
  var canCancel = !!(chrome.runtime && chrome.runtime.connect);
  var hasDelta = false;
  var progress = $("generationProgress");
  generationRequest = { label: outputLabel(kind), controller: canCancel ? controller : null };
  outArea.value = "";
  progress.textContent = "Waiting for " + Core.PROVIDERS[activeProvider].label + "…";
  setStatus("");
  setBusy(true);
  updateResumeReference();
  $(canCancel ? "cancelGenerationBtn" : "outputArea").focus();
  try {
    var text = await llm(messages, Object.assign({}, options, {
      signal: controller.signal,
      onDelta: function (delta) {
        if (!hasDelta && delta) {
          hasDelta = true;
          progress.textContent = "Drafting " + outputLabel(kind).toLowerCase() + "…";
        }
        writer.append(delta);
      }
    }));
    writer.flush();
    text = kind === "tailored-resume" ? Core.stripCodeFence(text) : String(text || "").trim();
    if (!text) throw new Error("The provider returned an empty reply. Try again.");
    if (kind === "tailored-resume" && !hasResumeDocument(text)) {
      if (document.activeElement === $("cancelGenerationBtn")) outArea.focus();
      generationRequest = null;
      showOutput(kind, text, generationContext.job);
      originalOutputText = "";
      rememberOutputEdits();
      setStatus("The provider returned incomplete LaTeX. Finish the draft in the editor or download it for review.", "error");
      return;
    }
    generationRequest.saving = true;
    progress.textContent = "Saving version to Tracker…";
    if (document.activeElement === $("cancelGenerationBtn")) outArea.focus();
    updateGenerationEditor();
    var record;
    try {
      record = await storeOutput(kind, text, generationContext.job);
    } catch (err) {
      // Keep the completed draft available for download or a later save.
      generationRequest = null;
      showOutput(kind, text, generationContext.job);
      originalOutputText = "";
      rememberOutputEdits();
      setStatus("Your draft is ready. Tracker could not save it. " + err.message, "error");
      return;
    }
    generationRequest = null;
    showSavedOutput(record.outputs.at(-1), record);
    renderTracker();
    setStatus(outputLabel(kind) + " ready for review and saved to Tracker.", "ok");
  } catch (err) {
    writer.flush();
    outArea.value = previousText;
    setStatus(controller.signal.aborted ? "Generation cancelled." : err.message,
      controller.signal.aborted ? "" : "error");
  } finally {
    var cancelledWithFocus = document.activeElement === $("cancelGenerationBtn");
    generationRequest = null;
    updateResumeReference();
    setBusy(false);
    if (cancelledWithFocus) {
      if (lastAction !== "output") outArea.focus();
      else if (trigger && !trigger.disabled) trigger.focus();
      else $("tab-generate").focus();
    }
  }
}

$("testBtn").addEventListener("click", function () {
  saveSettings();
  setBusy(true);
  setStatus("Testing connection…");
  llm([{ role: "user", content: "Reply with exactly: OK" }], { temperature: 0, maxTokens: 512 })
    .then(function (text) {
      setStatus("Connected. Provider replied: " + String(text).trim().slice(0, 80), "ok");
    })
    .catch(function (err) { setStatus(err.message, "error"); })
    .finally(function () { setBusy(false); });
});

$("analyzeBtn").addEventListener("click", function () {
  try { requireApiKey(); requireJobAndResume(true); } catch (e) { setStatus(e.message, "error"); return; }
  runGeneration("match-analysis", Core.analyzeMessages, { temperature: 0.2 });
});

$("tailorBtn").addEventListener("click", function () {
  try { requireApiKey(); requireJobAndResume(true); } catch (e) { setStatus(e.message, "error"); return; }
  runGeneration("tailored-resume", Core.tailorMessages, { temperature: 0.4 });
});

$("coverBtn").addEventListener("click", function () {
  try { requireApiKey(); requireJobAndResume(true); } catch (e) { setStatus(e.message, "error"); return; }
  runGeneration("cover-letter", Core.coverMessages, { temperature: 0.5 });
});

// Deterministic ATS check: no provider call. Compares JD terms against the
// resume text and lists present vs missing, weighted by JD frequency.
function renderKeywordReport() {
  var job = gatherJob();
  var resume = $("resumeArea").value;
  var box = $("keywordResults");
  var previousTerms = box.querySelector("details");
  var expanded = !!(previousTerms && previousTerms.open);
  box.replaceChildren();
  var original = Core.keywordCoverage(resume, job.description);
  if (!original.checked.length) {
    box.appendChild(panelEl("p", "hint", "Add a more detailed posting to check keywords."));
    return false;
  }
  var heading = panelEl("h3", null, "ATS keyword coverage");
  heading.tabIndex = -1;
  box.appendChild(heading);
  var draftNote;
  var cov = original;
  if (lastAction === "tailored-resume" && outputJob && Core.sameSavedJob(outputJob, job) && $("outputArea").value.trim()) {
    try {
      var blocks = Core.resumePrintBlocks($("outputArea").value);
      var draftText = blocks.map(function (block) { return block.text; }).join("\n");
      cov = Core.keywordCoverage(draftText, job.description);
    } catch (err) {
      draftNote = "Use the Hasslifi LaTeX template to include this draft in the comparison.";
    }
  }
  var meters = panelEl("div", "keyword-meters");
  function coverageMeter(label, result) {
    var card = panelEl("div", "keyword-meter");
    card.appendChild(panelEl("p", "tracker-meta", label));
    card.appendChild(panelEl("p", "kw-coverage", result.coverage + "%"));
    var meter = document.createElement("progress");
    meter.max = 100;
    meter.value = result.coverage;
    meter.setAttribute("aria-label", label + " keyword coverage");
    card.appendChild(meter);
    card.appendChild(panelEl("p", "tracker-meta", result.present.length + " of " + result.checked.length + " terms"));
    meters.appendChild(card);
  }
  coverageMeter("Profile resume", original);
  if (cov !== original) coverageMeter("Tailored draft", cov);
  box.appendChild(meters);
  box.appendChild(panelEl("p", "hint", draftNote || "Terms come from the posting and are weighted by frequency."));
  function kwList(container, heading, terms, cls) {
    if (!terms.length) return;
    container.appendChild(panelEl("p", "tracker-meta", heading));
    var wrap = panelEl("div", "chips");
    terms.forEach(function (t) { wrap.appendChild(panelEl("span", "kw-chip " + cls, t)); });
    container.appendChild(wrap);
  }
  if (cov !== original) {
    var added = cov.present.filter(function (term) { return !original.present.includes(term); });
    var dropped = original.present.filter(function (term) { return !cov.present.includes(term); });
    kwList(box, "New matches in draft", added, "kw-present");
    kwList(box, "Profile matches lost in draft", dropped, "kw-missing");
    if (!added.length && !dropped.length) box.appendChild(panelEl("p", "hint", "The draft matches the same terms as your profile resume."));
  }
  var terms = panelEl("details", "details-box");
  terms.open = expanded;
  terms.appendChild(panelEl("summary", null, "Keywords (" + cov.present.length + " matched, " + cov.missing.length + " missing)"));
  kwList(terms, cov === original ? "In your profile" : "In your draft", cov.present, "kw-present");
  kwList(terms, "Missing · add only if accurate", cov.missing, "kw-missing");
  box.appendChild(terms);
  return true;
}

function refreshKeywordReport() {
  if (!generationRequest && $("keywordResults").childElementCount) renderKeywordReport();
}

$("keywordBtn").addEventListener("click", function () {
  clearTimeout(keywordRefreshTimer);
  if (renderKeywordReport()) {
    $("keywordResults").querySelector("h3").focus();
    setStatus("Keyword coverage checked locally.", "ok");
  } else {
    setStatus("Add a more detailed posting to check keywords.", "error");
  }
});

// Turn the flat field list from the content script into answer units the
// provider can actually answer: a radio/checkbox GROUP is one question whose
// options are its choices (not one "question" per option -- "Yes", "No" or
// "Construction" on their own mean nothing, and deduping by option label
// collapsed every Yes/No group into a single question). Each unit carries a
// stable id (field/group name) that saved answers are keyed by, the human
// question (group question or surrounding context when the field itself is
// unlabelled), and its options where applicable.
function buildQuestionUnits(fields) {
  var units = [];
  var choiceByKey = Object.create(null);
  var textById = Object.create(null);
  (fields || []).forEach(function (f) {
    var type = f.type || "";
    if (type === "radio" || type === "checkbox") {
      if (f.groupLabel && Core.isSensitiveLabel(f.groupLabel)) return;
      var gid = f.groupKey || f.name || f.groupLabel || f.label;
      if (!gid) return;
      var unit = choiceByKey[gid];
      if (!unit) {
        unit = {
          id: gid,
          type: type,
          name: f.name || "",
          label: "",
          groupLabel: f.groupLabel || "",
          question: f.groupLabel || f.context || f.label,
          context: f.context || "",
          options: []
        };
        choiceByKey[gid] = unit;
        units.push(unit);
      }
      if (f.groupLabel) { unit.question = f.groupLabel; unit.groupLabel = f.groupLabel; }
      else if (!unit.groupLabel && f.context && !unit.context) unit.question = f.context;
      if (f.context && !unit.context) unit.context = f.context;
      var optText = String(f.label || "").trim();
      if (optText && !Core.isSensitiveLabel(optText) && unit.options.indexOf(optText) < 0) {
        unit.options.push(optText);
      }
      return;
    }
    if (type === "password" || type === "file" || type === "hidden") return;
    if (Core.isSensitiveLabel(f.label || "") || Core.isSensitiveLabel(f.groupLabel || "")) return;
    var qid = f.groupKey || f.name || f.id || f.label;
    if (!qid) return;
    var question = f.label || f.groupLabel || f.context || qid;
    // Machine field names (cards[...][field0]) are not questions -- ask the
    // surrounding question/context instead; the stable id still keys the answer.
    if (/(\[|field\d)/i.test(question)) question = f.groupLabel || f.context || question;
    if (f.section && Core.resolveNameField(question, {}, {}, f) !== undefined) question = f.section + " — " + question;
    var textUnit = {
      id: qid,
      type: f.tag === "select" ? "select" : type,
      name: f.name || "",
      elId: f.id || "",
      section: f.section || "",
      label: f.label || "",
      groupLabel: f.groupLabel || "",
      question: question,
      context: f.context && f.context !== question ? f.context : "",
      autocomplete: f.autocomplete || "",
      placeholder: f.placeholder || "",
      pattern: f.pattern || "",
      maxLength: f.maxLength,
      options: f.options || undefined
    };
    if (textById[qid]) {
      if (Core.requiresAnswerReview(textUnit)) textById[qid].reviewRequired = true;
      return;
    }
    textById[qid] = textUnit;
    units.push(textUnit);
  });
  return units.filter(function (u) { return u.question && String(u.question).trim(); });
}

function generateAnswers(units, onDelta) {
  return llm(Core.answersMessages(ctx(), units), {
    temperature: 0.2,
    // Short answers, but enough room that a long form's JSON is not truncated.
    maxTokens: Math.max(1024, Math.min(4096, units.length * 250)),
    onDelta: onDelta
  }).then(function (text) {
    return Core.partitionGeneratedAnswers(Core.answersToMap(Core.parseJsonLoose(text)), units);
  });
}

function sameAnswerPage(a, b) {
  return !!a && !!b && a.id === b.id && a.url === b.url;
}

function reviewForPage(tab) {
  return answerReview && sameAnswerPage(tab, answerReview.tab) ? answerReview.suggestions : Object.create(null);
}

function checkAnswerPage() {
  return activeTab().then(function (tab) {
    if (answerPage && !sameAnswerPage(tab, answerPage)) {
      throw new Error("Return to the application page for these questions, or press Fill to read this page.");
    }
    return tab;
  });
}

// Is this unit already answerable from saved answers or the profile?
// Mirrors the content script's lookup order (stable id, question text,
// group question, then profile rules on the group/label question).
function unitCovered(u, answers, profile) {
  if (!u) return false;
  var personalName = Core.resolveNameField(u.label || u.question, profile, answers, u);
  if (personalName !== undefined) return !!personalName;
  answers = answers || {};
  if (answers[u.id] && String(answers[u.id]).trim()) return true;
  if (Core.matchField(u.id, {}, answers)) return true;
  if (Core.matchField(u.question, {}, answers)) return true;
  if (u.groupLabel && Core.matchField(u.groupLabel, {}, answers)) return true;
  if (u.groupLabel && Core.matchField(u.groupLabel, profile, {})) return true;
  if (u.label && Core.matchField(u.label, profile, {})) return true;
  return false;
}

// Merge id-keyed answers (from the AI, the user in this panel, or values the
// user typed on the page) into the saved set, also keying each by its
// question text so the same question on another site reuses the answer.
// Returns the merged map and how many ids actually changed.
function learnAnswers(baseAnswers, byIdMap, units) {
  var merged = Object.assign(Object.create(null), baseAnswers || {});
  var byId = Object.create(null);
  (units || []).forEach(function (u) { byId[u.id] = u; });
  var changed = 0;
  Object.keys(byIdMap || {}).forEach(function (id) {
    var val = String(byIdMap[id] || "").trim();
    if (!val || /^\[add[:\]]/i.test(val) || Core.isSensitiveLabel(id)) return;
    if (merged[id] !== val) changed++;
    merged[id] = val;
    var u = byId[id];
    if (u && u.question && u.question !== id && !Core.isSensitiveLabel(u.question)) merged[u.question] = val;
  });
  return { answers: merged, changed: changed };
}

// Values currently typed/picked on the application page, so manual page
// fills are remembered exactly like panel answers are.
function harvestPageAnswers() {
  return checkAnswerPage()
    .then(function (tab) {
      return ensureTabFrames(tab).then(function (frameIds) {
        return harvestAllFrames(tab, frameIds);
      });
    });
}

// Choice units whose stored answer matches none of their options (e.g. an
// AI sentence where an exact option was required): the user must be asked.
function badChoiceUnits(units, answers, profile) {
  var notes = {};
  var bad = [];
  (units || []).forEach(function (u) {
    if (u.choiceVerified || !u.options || !u.options.length) return;
    if (u.type !== "radio" && u.type !== "checkbox" && u.type !== "select" && u.type !== "combobox") return;
    function matches(value) {
      return u.type === "select" || u.type === "combobox" ? Core.dropdownMatch(value, u.options, u.question) >= 0 : Core.answerMatchesOptions(u.options, value);
    }
    var profileAns =
      (u.groupLabel && Core.matchField(u.groupLabel, profile, {})) ||
      (u.label && Core.matchField(u.label, profile, {}));
    if (profileAns && matches(profileAns)) return;
    var ans =
      (answers[u.id] && String(answers[u.id]).trim()) ||
      (answers[u.question] && String(answers[u.question]).trim()) ||
      Core.matchField(u.question, {}, answers) ||
      (u.groupLabel && Core.matchField(u.groupLabel, {}, answers)) ||
      "";
    ans = String(ans || "").trim();
    if (ans && !matches(ans)) {
      bad.push(u);
      notes[u.id] = ans;
    }
  });
  return { units: bad, notes: notes };
}

function recordDropdownResults(skipped, verified) {
  lastUnits.forEach(function (unit) {
    if (unit.type !== "combobox" && unit.type !== "select") return;
    var failure = skipped.find(function (item) {
      return item.id === unit.id && (item.reason === "no-matching-option" || item.reason === "verify-failed");
    });
    unit.needsChoice = !!failure;
    unit.choiceVerified = !failure && verified.includes(unit.id);
    if (failure && Array.isArray(failure.options)) unit.options = failure.options;
  });
}

function unansweredUnits(units, answers, profile, suggestions) {
  var missing = (units || []).filter(function (u) {
    return u.needsChoice || (suggestions && suggestions[u.id]) || (!u.choiceVerified && !unitCovered(u, answers, profile));
  });
  var bad = badChoiceUnits(units, answers, profile);
  var seen = {};
  var notes = {};
  missing.forEach(function (u) { seen[u.id] = true; });
  bad.units.forEach(function (u) {
    notes[u.id] = bad.notes[u.id];
    if (!seen[u.id]) { seen[u.id] = true; missing.push(u); }
  });
  return { units: missing, notes: notes };
}

function panelEl(tag, cls, text) {
  var el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

// Ask the user, in the panel, every question the AI/profile/saved answers
// could not answer. Text questions get a text box, choice questions get
// their actual options to pick from, and each question can instead be
// filled directly on the application page (highlighted there).
function renderUnanswered(units, notes, suggestions) {
  lastUnanswered = units || [];
  var box = $("unansweredBox");
  var list = $("unansweredList");
  if (!box || !list) return;
  list.replaceChildren();
  box.hidden = !lastUnanswered.length;
  lastUnanswered.forEach(function (u, i) {
    var wrap = panelEl("div", "user-q");
    wrap.setAttribute("data-unit-id", u.id);
    wrap.setAttribute("data-unit-type", u.type || "text");
    var opts = u.options || [];
    var isChoiceGroup = (u.type === "radio" || u.type === "checkbox") && opts.length;
    var suggestion = suggestions && suggestions[u.id];
    if (!isChoiceGroup) {
      wrap.appendChild(panelEl("p", "user-q-text", u.question || u.id));
      if (u.context && u.context !== u.question) {
        wrap.appendChild(panelEl("p", "user-q-context", u.context));
      }
      if (notes && notes[u.id]) {
        wrap.appendChild(panelEl("p", "user-q-note", "Saved answer didn't match any option (" + notes[u.id] + ") — please pick or type your answer:"));
      }
    }
    if (isChoiceGroup) {
      var fs = panelEl("fieldset", "user-q-group");
      fs.appendChild(panelEl("legend", "user-q-text", u.question || u.id));
      if (u.context && u.context !== u.question) {
        fs.appendChild(panelEl("p", "user-q-context", u.context));
      }
      if (notes && notes[u.id]) {
        fs.appendChild(panelEl("p", "user-q-note", "Saved answer didn't match any option (" + notes[u.id] + ") — please pick or type your answer:"));
      }
      opts.forEach(function (opt) {
        var lab = panelEl("label", "check");
        var inp = document.createElement("input");
        inp.type = u.type;
        inp.value = opt;
        inp.name = "manual_q_" + i;
        lab.appendChild(inp);
        lab.appendChild(document.createTextNode(opt));
        fs.appendChild(lab);
      });
      wrap.appendChild(fs);
    } else if ((u.type === "select" || u.type === "combobox") && opts.length) {
      var sel = document.createElement("select");
      sel.setAttribute("aria-label", u.question || u.id);
      var ph = document.createElement("option");
      ph.value = "";
      ph.textContent = "Choose…";
      sel.appendChild(ph);
      opts.forEach(function (opt) {
        var o = document.createElement("option");
        o.value = opt;
        o.textContent = opt;
        sel.appendChild(o);
      });
      wrap.appendChild(sel);
    } else if (u.type === "textarea") {
      var ta = document.createElement("textarea");
      ta.rows = 3;
      ta.setAttribute("aria-label", u.question || u.id);
      wrap.appendChild(ta);
    } else {
      var inp2 = document.createElement("input");
      inp2.type = "text";
      inp2.setAttribute("aria-label", u.question || u.id);
      wrap.appendChild(inp2);
    }
    var actions = panelEl("div", "actions");
    if (suggestion) {
      wrap.appendChild(panelEl("p", "user-q-note", "AI suggestion for review: " + suggestion));
      var textField = wrap.querySelector("input[type='text'], textarea");
      if (textField) {
        var useBtn = panelEl("button", "btn-secondary", "Use suggestion");
        useBtn.type = "button";
        useBtn.addEventListener("click", function () { textField.value = suggestion; textField.focus(); });
        actions.appendChild(useBtn);
      }
    }
    var focusBtn = panelEl("button", "btn-secondary user-q-focus", "Fill this on the page");
    focusBtn.type = "button";
    focusBtn.addEventListener("click", function () { focusFieldOnPage(u); });
    actions.appendChild(focusBtn);
    wrap.appendChild(actions);
    list.appendChild(wrap);
  });
}

function focusFieldOnPage(unit) {
  checkAnswerPage()
    .then(function (tab) {
      return ensureTabFrames(tab).then(function (frameIds) {
        return Promise.all(frameIds.map(function (fid) {
          return frameMessage(tab, fid, {
            type: "FOCUS_FIELD",
            groupKey: unit.id,
            question: unit.question || "",
            label: unit.label || "",
            groupLabel: unit.groupLabel || "",
            fieldType: unit.type || "",
            name: unit.name || "",
            elId: unit.elId || ""
          }).catch(function () { return null; });
        }));
      });
    })
    .then(function (results) {
      var resp = (results || []).filter(function (r) { return r && r.ok && r.found; })[0] || null;
      if (resp) {
        setStatus("Highlighted on the page. Fill it there, then press \"Remember what I filled on the page\" — or just press Fill again — and I'll save that answer.", "ok");
      } else {
        setStatus("Couldn't find that field on the page any more (the page may have changed) — press Fill again to refresh the list.", "error");
      }
    })
    .catch(function (err) {
      setStatus("Couldn't highlight that field (" + err.message + "). Fill it on the page yourself, then press Remember/Fill to save it.", "error");
    });
}

// The user's panel answers, keyed by stable unit id. Choice answers are the
// exact option text(s) the user picked.
function readManualAnswers() {
  var map = {};
  var list = $("unansweredList");
  if (!list) return map;
  Array.prototype.forEach.call(list.querySelectorAll(".user-q"), function (wrap) {
    var id = wrap.getAttribute("data-unit-id");
    var type = wrap.getAttribute("data-unit-type");
    var val = "";
    if (type === "radio") {
      var checked = wrap.querySelector('input[type="radio"]:checked');
      val = checked ? checked.value : "";
    } else if (type === "checkbox") {
      val = Array.prototype.map.call(
        wrap.querySelectorAll('input[type="checkbox"]:checked'),
        function (c) { return c.value; }
      ).join(", ");
    } else {
      var field = wrap.querySelector("input, select, textarea");
      val = field ? String(field.value || "").trim() : "";
    }
    if (id && val) map[id] = val;
  });
  return map;
}

function renderFillResult(result, note) {
  var r = result || { filled: [], skipped: [] };
  var lines = [];
  if (note) lines.push(note, "");
  lines.push("Filled (" + r.filled.length + "): " + (r.filled.join(", ") || "none"));
  // Options the answer deliberately did not pick are not tasks for the user.
  var todoSkipped = r.skipped.filter(function (s) { return s.reason !== "not-selected"; });
  var notSelected = r.skipped.filter(function (s) { return s.reason === "not-selected"; });
  if (todoSkipped.length) {
    lines.push("", "Skipped — do these yourself:");
    todoSkipped.slice(0, 40).forEach(function (s) { lines.push("- " + s.label + " [" + s.reason + "]"); });
    if (todoSkipped.length > 40) lines.push("- …and " + (todoSkipped.length - 40) + " more");
  }
  if (notSelected.length) {
    lines.push("", "Not selected (" + notSelected.length + "): " + notSelected.map(function (s) { return s.label; }).join(", "));
  }
  var needsYou = todoSkipped.some(function (s) { return s.reason === "no-answer" || s.reason === "no-matching-option"; });
  if (needsYou) {
    lines.push("", "Still unanswered? Answer under \"Needs your answer\" below, or fill it on the page — either way I'll remember it.");
  }
  lines.push("", "Nothing was submitted. Review the page, attach your tailored resume file yourself, then press Next/Submit on the page. If you edited fields yourself, press Fill/Remember before Next so those answers are saved too.");
  $("fillSummary").textContent = lines.join("\n");
}

// Fill the page with the given answers, show the summary, and re-ask about
// whatever is still unanswered. Sent to every frame: embedded application
// forms (e.g. Ashby in an iframe) are not in the top frame.
function fillAndShow(tab, answers, note, onceAnswers) {
  return ensureTabFrames(tab)
    .then(function (frameIds) {
      return Promise.all(frameIds.map(function (fid) {
        return frameMessage(tab, fid, { type: "FILL_FORM", profile: gatherProfile(), answers: answers, onceAnswers: onceAnswers || {} })
          .catch(function () { return null; });
      }));
    })
    .then(function (results) {
      var merged = { filled: [], skipped: [] };
      var anyOk = false;
      (results || []).forEach(function (resp) {
        if (!resp || !resp.ok || !resp.result) return;
        anyOk = true;
        (resp.result.filled || []).forEach(function (x) { merged.filled.push(x); });
        (resp.result.skipped || []).forEach(function (x) { merged.skipped.push(x); });
      });
      if (!anyOk) throw new Error("Could not fill this page. Make sure the extension can run on this site (chrome:// and Web Store pages are blocked by Chrome).");
      recordDropdownResults(merged.skipped, results.flatMap(function (r) { return r && r.result && r.result.verified || []; }));
      renderFillResult(merged, note);
      var suggestions = reviewForPage(tab);
      var ua = unansweredUnits(lastUnits, answers, gatherProfile(), suggestions);
      renderUnanswered(ua.units, ua.notes, suggestions);
      if (ua.units.length) {
        setStatus(ua.units.length + " field(s) still need your answer — see \"Needs your answer\" below.");
      } else {
        setStatus("Fill finished. Review every field before continuing.", "ok");
      }
    });
}

function applyManualAnswers(remember) {
  var manual = readManualAnswers();
  if (!Object.keys(manual).length) {
    setStatus("Answer at least one question above first — or use \"Fill this on the page\", type there, then press \"Remember what I filled on the page\".", "error");
    return;
  }
  setBusy(true);
  setStatus(remember ? "Saving your answers and filling the page…" : "Filling this page with your answers…");
  checkAnswerPage()
    .then(function (tab) {
      return chrome.storage.local.get("answers").then(function (stored) {
        var learned = learnAnswers(stored.answers || {}, manual, lastUnits);
        return (remember ? chrome.storage.local.set({ answers: learned.answers }) : Promise.resolve()).then(function () {
          var suggestions = reviewForPage(tab);
          Object.keys(manual).forEach(function (id) { delete suggestions[id]; });
          return fillAndShow(
            tab, learned.answers,
            remember ? "Saved the answers you selected." : "Used your answers on this page.", remember ? null : manual
          );
        });
      });
    })
    .catch(function (err) { setStatus(err.message, "error"); })
    .finally(function () { setBusy(false); });
}
$("saveManualBtn").addEventListener("click", function () { applyManualAnswers(true); });
$("useManualOnceBtn").addEventListener("click", function () { applyManualAnswers(false); });

$("rememberPageBtn").addEventListener("click", function () {
  setBusy(true);
  setStatus("Reading what you filled on the page…");
  harvestPageAnswers()
    .then(function (values) {
      if (!Object.keys(values).length) {
        setStatus("Nothing filled on the page yet. Type/pick your answers on the page (or in the questions above), then press this again.", "error");
        return null;
      }
      return chrome.storage.local.get("answers").then(function (stored) {
        var learned = learnAnswers(stored.answers || {}, values, lastUnits);
        saveSoon({ answers: learned.answers });
        var suggestions = reviewForPage(answerPage);
        Object.keys(values).forEach(function (id) { delete suggestions[id]; });
        var ua = unansweredUnits(lastUnits, learned.answers, gatherProfile(), suggestions);
        renderUnanswered(ua.units, ua.notes, suggestions);
        setStatus(
          learned.changed
            ? "Remembered " + learned.changed + " answer(s) from this page — they'll be reused next time. The page already shows them, so no refill was needed."
            : "Those page answers were already remembered.",
          "ok"
        );
      });
    })
    .catch(function (err) { setStatus(err.message, "error"); })
    .finally(function () { setBusy(false); });
});

$("answersBtn").addEventListener("click", function () {
  var units;
  var answerTab;
  try { requireApiKey(); requireJobAndResume(false); }
  catch (e) { setStatus(e.message, "error"); return; }

  if (!canReplaceOutput()) return;
  setBusy(true);
  setStatus("Reading form fields on this tab…");
  activeTab()
    .then(function (tab) {
      answerTab = tab;
      return ensureTabFrames(tab).then(function (frameIds) {
        return scrapeAllFrames(tab, frameIds);
      });
    })
    .then(function (scraped) {
      var fields = [];
      (scraped || []).forEach(function (s) {
        (s.fields || []).forEach(function (f) { fields.push(f); });
      });
      units = buildQuestionUnits(fields);
      if (!units.length) {
        throw new Error("No answerable fields found on this tab. Open the application form page first, then try again.");
      }
      setStatus("Asking your provider to answer " + units.length + " question(s) (each radio/checkbox group counts once, with its options)…");
      return generateAnswers(units);
    })
    .then(function (generated) {
      var savedCount = Object.keys(generated.accepted).length;
      var reviewCount = Object.keys(generated.review).length;
      if (!savedCount && !reviewCount) throw new Error("The provider reply had no usable answers. Try again with a stronger model.");
      return chrome.storage.local.get("answers").then(function (stored) {
        var learned = learnAnswers(stored.answers || {}, generated.accepted, units);
        if (savedCount) saveSoon({ answers: learned.answers });
        answerPage = answerTab;
        lastUnits = units;
        var suggestions = Object.assign(reviewForPage(answerTab), generated.review);
        answerReview = { tab: answerTab, suggestions: suggestions };
        var ua = unansweredUnits(units, learned.answers, gatherProfile(), suggestions);
        renderUnanswered(ua.units, ua.notes, suggestions);
        var text = units.map(function (u) {
          var q = u.question + (u.options && u.options.length ? " (options: " + u.options.join(", ") + ")" : "");
          var answer = generated.accepted[u.id] || "(no answer generated)";
          if (generated.review[u.id]) answer = "(available for review in Fill)";
          return "Q: " + q + "\nA: " + answer;
        }).join("\n\n");
        showOutput("screening-answers", text);
        setStatus("Saved " + savedCount + " answer(s) locally." +
          (reviewCount ? " Review " + reviewCount + " AI suggestion(s) in the Fill tab." : " Open the Fill tab to use them."), "ok");
      });
    })
    .catch(function (err) { setStatus(err.message, "error"); })
    .finally(function () { setBusy(false); });
});

// Session flow for one page (all frames):
//  1. Assure + scrape every frame; remember anything already filled on-page.
//  2. Start a fill session per frame with profile/saved answers -- covered
//     fields fill immediately, on the page, with progress.
//  3. Ask the provider only for uncovered fields, in parallel; answers
//     stream back into the running session via FILL_MORE.
//  4. Fields that appear mid-session (REZI_NEW_FIELDS) join the same flow.
//  5. When the page is quiet and no AI call is pending, end the sessions,
//     merge their results, and ask the user about whatever remains.
function fillCurrentStepOnce(initialAnswers) {
  var noteParts = [];
  var answers = initialAnswers || {};
  var tab = null;
  var suggestions = Object.create(null);
  var frameIdsWithFields = [];
  var allFrameIds = [];
  var sessionFrameIds = [];
  function waitMs(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  var sessionId = "fill_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
  var lastNewAt = Date.now();
  var pendingNewUnits = [];
  var newUnitsTimer = null;
  var llmPending = 0;
  var sessionDone = false;
  var userCancelled = false;
  var frameResults = {};
  var resultResolvers = {};

  function sendFillMore() {
    if (!tab || !frameIdsWithFields.length) return;
    var payload = { type: "FILL_MORE", sessionId: sessionId, profile: gatherProfile(), answers: answers };
    frameIdsWithFields.forEach(function (fid) {
      frameMessage(tab, fid, payload).catch(function () { return null; });
    });
  }

  function applyGeneratedAnswers(generated) {
    Object.assign(suggestions, generated.review);
    var count = Object.keys(generated.accepted).length;
    if (count) {
      var learned = learnAnswers(answers, generated.accepted, lastUnits);
      answers = learned.answers;
      saveSoon({ answers: answers });
      sendFillMore();
    }
    return count;
  }

  function flushPendingNewUnits() {
    newUnitsTimer = null;
    if (!pendingNewUnits.length || sessionDone) return;
    var units = pendingNewUnits;
    pendingNewUnits = [];
    try { requireApiKey(); } catch (e) { return; }
    llmPending++;
    setStatus("Asking your provider about " + units.length + " newly appeared field(s)…");
    generateAnswers(units)
      .then(function (generated) {
        if (sessionDone || userCancelled) return;
        var count = applyGeneratedAnswers(generated);
        if (count) noteParts.push("AI answered " + count + " newly appeared field(s).");
      })
      .catch(function () { /* unanswered below */ })
      .then(function () { llmPending--; lastNewAt = Date.now(); });
  }

  function onNewFields(msg, senderFrameId) {
    lastNewAt = Date.now();
    if (senderFrameId != null && frameIdsWithFields.indexOf(senderFrameId) < 0) {
      frameIdsWithFields.push(senderFrameId);
    }
    var fields = (msg.fields || []).map(function (f) {
      return Object.assign({}, f, { frameId: senderFrameId != null ? senderFrameId : (frameIdsWithFields[0] || 0) });
    });
    var units = buildQuestionUnits(fields);
    var known = Object.create(null);
    lastUnits.forEach(function (u) { known[u.id] = u; });
    units.forEach(function (u) {
      if (known[u.id]) {
        if (Core.requiresAnswerReview(u) || Core.requiresAnswerReview(known[u.id])) {
          u.reviewRequired = true;
          known[u.id].reviewRequired = true;
        }
      } else {
        lastUnits.push(u);
        known[u.id] = u;
      }
    });
    var profile = gatherProfile();
    var queued = {};
    pendingNewUnits.forEach(function (u) { queued[u.id] = true; });
    units.forEach(function (u) {
      if (!unitCovered(u, answers, profile) && !queued[u.id] && !suggestions[u.id]) pendingNewUnits.push(u);
    });
    if (pendingNewUnits.length) {
      if (newUnitsTimer) clearTimeout(newUnitsTimer);
      newUnitsTimer = setTimeout(flushPendingNewUnits, 900);
    }
  }

  function onResult(msg, senderFrameId) {
    var fid = senderFrameId;
    if (fid == null || frameIdsWithFields.indexOf(fid) < 0 || frameResults[fid]) {
      fid = null;
      for (var i = 0; i < frameIdsWithFields.length; i++) {
        if (!frameResults[frameIdsWithFields[i]]) { fid = frameIdsWithFields[i]; break; }
      }
      if (fid == null) return;
    }
    frameResults[fid] = msg.result || { filled: [], skipped: [] };
    if (resultResolvers[fid]) { var r = resultResolvers[fid]; delete resultResolvers[fid]; r(frameResults[fid]); }
  }

  function waitFrameResult(fid, timeoutMs) {
    if (frameResults[fid]) return Promise.resolve(frameResults[fid]);
    return new Promise(function (resolve) {
      resultResolvers[fid] = resolve;
      setTimeout(function () {
        if (resultResolvers[fid]) { delete resultResolvers[fid]; frameMessage(tab, fid, { type: "CANCEL_FILL_SESSION", sessionId: sessionId }).catch(function () {}); resolve({ filled: [], skipped: [{ label: "Application form", reason: "verify-failed" }] }); }
      }, timeoutMs);
    });
  }

  function waitQuiet() {
    return new Promise(function (resolve) {
      var deadline = Date.now() + 150000;
      (function poll() {
        if (sessionDone || userCancelled) return resolve();
        if (!llmPending && !pendingNewUnits.length && Date.now() - lastNewAt > 2500) return resolve();
        if (Date.now() > deadline) return resolve();
        setTimeout(poll, 400);
      })();
    });
  }

  function cleanup() {
    sessionDone = true;
    fillRunHandlers = null;
    if (newUnitsTimer) clearTimeout(newUnitsTimer);
  }

  return activeTab()
    .then(function (t) {
      tab = t;
      suggestions = Object.assign(Object.create(null), reviewForPage(tab));
      return ensureTabFrames(tab);
    })
    .then(function (frameIds) {
      allFrameIds = frameIds;
      // Sessions start in every ensured frame, not only frames that already
      // show fields: embedded forms (e.g. Ashby in an iframe) often render
      // their fields after this scrape, and their session reports them via
      // REZI_NEW_FIELDS instead of being missed entirely.
      sessionFrameIds = frameIds.slice();
      return scrapeAllFrames(tab, frameIds);
    })
    .then(function (scraped) {
      function collect(list) {
        var allFields = [];
        frameIdsWithFields = [];
        list.forEach(function (s) {
          if (s.fields && s.fields.length) frameIdsWithFields.push(s.frameId);
          (s.fields || []).forEach(function (f) { allFields.push(Object.assign({}, f, { frameId: s.frameId })); });
        });
        lastUnits = buildQuestionUnits(allFields);
      }
      collect(scraped);
      if (lastUnits.length) return harvestAllFrames(tab, frameIdsWithFields);
      return waitMs(2500).then(function () {
        return scrapeAllFrames(tab, allFrameIds);
      }).then(function (scraped2) {
        collect(scraped2);
        if (!lastUnits.length) {
          throw new Error("No answerable fields found on this tab (checked every frame). Open the application form first, then try again.");
        }
        return harvestAllFrames(tab, frameIdsWithFields);
      });
    })
    .then(function (harvested) {
      if (Object.keys(harvested).length) {
        Object.keys(harvested).forEach(function (id) { delete suggestions[id]; });
        var learnedPage = learnAnswers(answers, harvested, lastUnits);
        answers = learnedPage.answers;
        if (learnedPage.changed) {
          saveSoon({ answers: answers });
          noteParts.push("Remembered " + learnedPage.changed + " answer(s) you filled on this page.");
        }
      }
      var profile = gatherProfile();
      fillRunHandlers = {
        onProgress: function (msg) {
          setStatus("Filling… " + (msg.processed || 0) + "/" + (msg.total || 0) +
            (msg.current ? " — " + msg.current : ""));
        },
        onNewFields: onNewFields,
        onResult: onResult,
        onCancelled: function () {
          userCancelled = true;
          sessionFrameIds.forEach(function (fid) {
            frameMessage(tab, fid, { type: "CANCEL_FILL_SESSION", sessionId: sessionId }).catch(function () { return null; });
          });
        }
      };
      return Promise.all(sessionFrameIds.map(function (fid) {
        return frameMessage(tab, fid, {
          type: "START_FILL_SESSION", sessionId: sessionId, profile: profile, answers: answers
        }).catch(function () { return null; });
      }));
    })
    .then(function () {
      // Covered fields are already filling on the page; ask the provider
      // about the rest in parallel and stream the answers in.
      var profile = gatherProfile();
      var missing = lastUnits.filter(function (u) { return !unitCovered(u, answers, profile) && !suggestions[u.id]; });
      var aiReady;
      try { requireApiKey(); }
      catch (e) {
        noteParts.push("AI answers skipped: " + e.message);
        aiReady = Promise.resolve();
      }
      if (!aiReady) {
        if (!missing.length) {
          aiReady = Promise.resolve();
        } else {
          llmPending++;
          setStatus("Filling covered fields now; asking your provider about " + missing.length + " more field(s)…");
          aiReady = generateAnswers(missing)
            .then(function (generated) {
              if (sessionDone || userCancelled) return;
              var count = applyGeneratedAnswers(generated);
              if (!count && !Object.keys(generated.review).length) {
                noteParts.push("AI returned no usable answers for " + missing.length + " field(s) — I'll ask you about those below.");
                return;
              }
              if (count) noteParts.push("AI answered " + count + " field(s) on this page (including radio/checkbox groups).");
            })
            .catch(function (err) {
              noteParts.push("AI answers failed (" + err.message + "); I'll ask you about anything still uncovered below.");
            })
            .then(function () { llmPending--; lastNewAt = Date.now(); });
        }
      }
      return aiReady;
    })
    .then(function () { return waitQuiet(); })
    .then(function () {
      return Promise.all(sessionFrameIds.map(function (fid) {
        return frameMessage(tab, fid, { type: "FILL_END", sessionId: sessionId }).catch(function () { return null; });
      }));
    })
    .then(function () {
      return Promise.all(frameIdsWithFields.map(function (fid) { return waitFrameResult(fid, Math.max(20000, lastUnits.length * 7500)); }));
    })
    .then(function (results) {
      var merged = { filled: [], skipped: [] };
      results.forEach(function (r) {
        (r.filled || []).forEach(function (x) { merged.filled.push(x); });
        (r.skipped || []).forEach(function (x) { merged.skipped.push(x); });
      });
      cleanup();
      recordDropdownResults(merged.skipped, results.flatMap(function (r) { return r.verified || []; }));
      answerPage = tab;
      answerReview = { tab: tab, suggestions: suggestions };
      var ua = unansweredUnits(lastUnits, answers, gatherProfile(), suggestions);
      return {
        merged: merged, answers: answers, tab: tab,
        cancelled: userCancelled,
        note: noteParts.join(" "), unanswered: ua.units.length
      };
    })
    .catch(function (err) {
      cleanup();
      var cancelIds = sessionFrameIds.length ? sessionFrameIds : frameIdsWithFields;
      if (tab && cancelIds.length) {
        cancelIds.forEach(function (fid) {
          frameMessage(tab, fid, { type: "CANCEL_FILL_SESSION", sessionId: sessionId }).catch(function () { return null; });
        });
      }
      throw err;
    });
}

// Opt-in step advance: after a verified, fully answered fill, the panel may
// press the page's Next/Continue itself (never the final Submit) and refill
// the next step. Off by default; stops on unanswered/unverified fields,
// validation errors, an unchanged page, or after 10 steps.
function autoAdvanceEnabled() {
  var el = $("autoAdvanceInput");
  return !!(el && el.checked);
}

function advanceInFrames(tab) {
  return ensureTabFrames(tab)
    .then(function (frameIds) {
      return Promise.all(frameIds.map(function (fid) {
        return frameMessage(tab, fid, { type: "ADVANCE_STEP" }).catch(function () { return null; });
      }));
    })
    .then(function (results) {
      var adv = { advanced: false, stepChanged: false, errors: [], label: "" };
      (results || []).forEach(function (r) {
        if (!r || !r.advanced) return;
        adv.advanced = true;
        if (r.label && !adv.label) adv.label = r.label;
        if (r.stepChanged) adv.stepChanged = true;
        (r.errors || []).forEach(function (e) {
          if (adv.errors.indexOf(e) < 0) adv.errors.push(e);
        });
      });
      return adv;
    });
}

function runFillFlow() {
  var allMerged = { filled: [], skipped: [] };
  var notes = [];
  var finalAnswers = {};
  return chrome.storage.local.get("answers")
    .then(function (stored) {
      var answers = stored.answers || {};
      var stepNum = 0;
      function oneStep() {
        return fillCurrentStepOnce(answers).then(function (res) {
          answers = res.answers;
          finalAnswers = res.answers;
          (res.merged.filled || []).forEach(function (x) { allMerged.filled.push(x); });
          (res.merged.skipped || []).forEach(function (x) { allMerged.skipped.push(x); });
          if (res.note) notes.push(res.note);
          if (res.cancelled) {
            notes.push("Fill stopped.");
            return res;
          }
          if (!autoAdvanceEnabled()) return res;
          if (res.unanswered > 0) {
            notes.push("Auto-advance stopped: " + res.unanswered + " field(s) still need your answer.");
            return res;
          }
          var bad = (res.merged.skipped || []).filter(function (s) {
            return s.reason === "verify-failed" || s.reason === "no-matching-option" || s.reason === "error";
          });
          if (bad.length) {
            notes.push("Auto-advance stopped: " + bad.length + " field(s) could not be verified on the page.");
            return res;
          }
          if (stepNum >= 10) {
            notes.push("Auto-advance stopped after 10 steps.");
            return res;
          }
          setStatus("Filled. Advancing to the next step…");
          return advanceInFrames(res.tab).then(function (adv) {
            if (!adv.advanced) {
              notes.push("Auto-advance: no Next/Continue button found — stopped here for your review.");
              return res;
            }
            if (adv.errors.length) {
              notes.push("Auto-advance stopped: the page reports " + adv.errors.join("; "));
              return res;
            }
            if (!adv.stepChanged) {
              notes.push("Auto-advance pressed " + (adv.label || "Next") + " but the page did not change — stopped for your review.");
              return res;
            }
            stepNum++;
            notes.push("Advanced past step " + stepNum + (adv.label ? " (" + adv.label + ")" : "") + ".");
            return new Promise(function (r) { setTimeout(r, 700); }).then(oneStep);
          });
        });
      }
      return oneStep();
    })
    .then(function () {
      renderFillResult(allMerged, notes.join(" "));
      var suggestions = reviewForPage(answerPage);
      var ua = unansweredUnits(lastUnits, finalAnswers, gatherProfile(), suggestions);
      renderUnanswered(ua.units, ua.notes, suggestions);
      if (ua.units.length) {
        setStatus(ua.units.length + " field(s) still need your answer — see \"Needs your answer\" below.");
      } else if (autoAdvanceEnabled()) {
        setStatus("Auto-advance finished. Review the page before submitting — the final Submit is always yours.", "ok");
      } else {
        setStatus("Fill finished. Review every field before continuing.", "ok");
      }
      return allMerged;
    });
}

if ($("autoAdvanceInput")) {
  $("autoAdvanceInput").addEventListener("change", function () {
    saveSoon({ autoAdvance: !!this.checked });
  });
}

$("fillBtn").addEventListener("click", function () {
  setBusy(true);
  setStatus("Reading form fields on this tab (all frames)…");
  saveProfile();
  runFillFlow()
    .catch(function (err) { setStatus(err.message, "error"); })
    .finally(function () { setBusy(false); });
});

$("refreshJobBtn").addEventListener("click", function () { refreshJob(false); });

$("copyBtn").addEventListener("click", function () {
  var text = $("outputArea").value;
  if (!text.trim()) { setStatus("Nothing to copy yet — generate something first.", "error"); return; }
  navigator.clipboard.writeText(text)
    .then(function () { setStatus("Copied to clipboard.", "ok"); })
    .catch(function () {
      $("outputArea").select();
      setStatus("Clipboard blocked — output is selected, press Ctrl/Cmd+C.", "error");
    });
});

function downloadOutput(text, extension) {
  var blob = new Blob([text], { type: (extension === "tex" ? "text/x-tex" : "text/plain") + ";charset=utf-8" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  var jobName = outputJob && [outputJob.company, outputJob.title].filter(Boolean).join("-");
  var slug = jobName && jobName.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  var filename = Object.hasOwn(OUTPUT_LABELS, lastAction) ? lastAction : "output";
  a.download = [slug, filename].filter(Boolean).join("-") + "." + extension;
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
}

$("downloadBtn").addEventListener("click", function () {
  var text = $("outputArea").value;
  if (text.trim()) {
    var isTex = lastAction === "tailored-resume";
    downloadOutput(isTex ? Core.stripCodeFence(text) : text, isTex ? "tex" : "txt");
  }
});

var previewResumeBlocks = [];
var previewScroll = 0;

$("previewBtn").addEventListener("click", function () {
  var text = $("outputArea").value.trim();
  var paper = $("printPaper");
  paper.replaceChildren();
  try {
    if (lastAction === "tailored-resume") {
      previewResumeBlocks = Core.resumePrintBlocks(text);
      var list = null;
      previewResumeBlocks.forEach(function (block) {
        if (block.kind === "item") {
          if (!list) {
            list = panelEl("ul", "doc-items");
            paper.appendChild(list);
          }
          list.appendChild(panelEl("li", "doc-item", block.text));
        } else {
          list = null;
          var tag = block.kind === "header" ? "h3" : block.kind === "name" ? "h2" : "p";
          paper.appendChild(panelEl(tag, "doc-" + block.kind, block.text));
        }
      });
    } else {
      paper.appendChild(panelEl("p", "doc-letter", text));
    }
  } catch (err) {
    setStatus(err.message, "error");
    $("statusMsg").scrollIntoView({ block: "nearest" });
    return;
  }
  $("downloadPlainResumeBtn").hidden = lastAction !== "tailored-resume";
  previewScroll = window.scrollY;
  $("main").hidden = true;
  $("appHeader").hidden = true;
  $("printView").hidden = false;
  $("closePreviewBtn").focus();
  window.scrollTo(0, 0);
});

function closePreview() {
  $("printView").hidden = true;
  $("printPaper").replaceChildren();
  previewResumeBlocks = [];
  $("appHeader").hidden = false;
  $("main").hidden = false;
  $("previewBtn").focus({ preventScroll: true });
  window.scrollTo(0, previewScroll);
}

$("closePreviewBtn").addEventListener("click", closePreview);
$("printBtn").addEventListener("click", function () { window.print(); });
$("downloadPlainResumeBtn").addEventListener("click", function () {
  var text = previewResumeBlocks.map(function (block, index) {
    if (block.kind === "item") return "- " + block.text;
    return (block.kind === "header" && index ? "\n" : "") + block.text;
  }).join("\n");
  if (text) downloadOutput(text + "\n", "txt");
});
document.addEventListener("keydown", function (event) {
  if (event.key === "Escape" && !$("printView").hidden) closePreview();
});

async function readWordResume(file) {
  var part = Core.wordDocumentPart(await file.arrayBuffer());
  var bytes = part.bytes;
  if (part.compressed) {
    var reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    bytes = new Uint8Array(part.size);
    var offset = 0;
    while (true) {
      var chunk = await reader.read();
      if (chunk.done) break;
      if (offset + chunk.value.length > part.size) {
        await reader.cancel();
        throw new Error("Unexpected document size.");
      }
      bytes.set(chunk.value, offset);
      offset += chunk.value.length;
    }
    if (offset !== part.size) throw new Error("Incomplete document.");
  }
  var xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Unsupported Word document.");
  var doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("Invalid Word document.");
  var lines = [];
  var paragraphs = doc.getElementsByTagNameNS("*", "p");
  for (var i = 0; i < paragraphs.length; i++) {
    var line = "";
    var parts = paragraphs[i].getElementsByTagNameNS("*", "*");
    for (var j = 0; j < parts.length; j++) {
      var node = parts[j];
      if (node.localName === "p") throw new Error("Unsupported nested Word paragraphs.");
      if (node.localName === "t") line += node.textContent;
      else if (node.localName === "tab" || node.localName === "br") line += " ";
    }
    if (line.trim()) lines.push(line.trim());
  }
  return lines.join("\n");
}

$("resumeFile").addEventListener("change", async function () {
  var file = this.files && this.files[0];
  if (!file) return;
  this.value = "";
  if (!/\.(docx|txt|md)$/i.test(file.name) || file.size > 10 * 1024 * 1024) {
    setStatus("Choose a .docx, .txt or .md file up to 10 MB.", "error");
    return;
  }
  var previous = $("resumeArea").value;
  setBusy(true);
  try {
    var text = /\.docx$/i.test(file.name) ? await readWordResume(file) : await file.text();
    if (!text.trim() || text.includes("\0")) throw new Error("No readable text.");
    if (previous !== $("resumeArea").value) {
      setStatus("Your resume changed during import. Choose the file again to replace it.", "error");
      return;
    }
    $("resumeArea").value = text.slice(0, 60000);
    saveResume();
    setStatus(text.length > 60000 ? "Imported the first 60,000 characters. Review the text before extracting."
      : "Imported " + file.name + ". Review the text before extracting your profile.", "ok");
  } catch (err) {
    setStatus("Could not read this file. Try an unencrypted Word document or paste the text.", "error");
  } finally {
    setBusy(false);
  }
});

$("extractProfileBtn").addEventListener("click", function () {
  try {
    requireApiKey();
    if (!$("resumeArea").value.trim()) throw new Error("Paste or import your resume first.");
  } catch (e) { setStatus(e.message, "error"); return; }

  if (!canReplaceOutput()) return;
  setBusy(true);
  setStatus("Extracting profile fields from your resume…");
  llm(Core.profileExtractMessages($("resumeArea").value), { temperature: 0.1 })
    .then(function (text) {
      var extracted = Core.normalizeProfile(Core.parseJsonLoose(text));
      var filled = [];
      PROFILE_FIELDS.forEach(function (k) {
        var el = $("p_" + k);
        if (el && extracted[k]) { el.value = extracted[k]; filled.push(k); }
      });
      saveProfile();
      $("profileDetails").open = true;
      showOutput("extracted-profile", JSON.stringify(extracted, null, 2));
      if (filled.length) {
        setStatus("Filled " + filled.length + " profile field(s) from your resume: " + filled.join(", ") + ". Review them above — fields not stated in the resume were left unchanged.", "ok");
      } else {
        setStatus("No profile fields were found in that resume text. Check the JSON in Output, or fill the profile manually.", "error");
      }
    })
    .catch(function (err) { setStatus(err.message, "error"); })
    .finally(function () { setBusy(false); });
});

function renderSavedAnswers(answersMap) {
  var list = $("savedAnswersList");
  var countEl = $("savedAnswersCount");
  if (!list || !countEl) return;
  var answers = answersMap || {};
  var keys = Object.keys(answers).sort();
  countEl.textContent = String(keys.length);
  var filterEl = $("savedAnswersFilter");
  var q = filterEl ? filterEl.value.trim().toLowerCase() : "";
  var shown = q
    ? keys.filter(function (k) {
        return k.toLowerCase().indexOf(q) >= 0 || String(answers[k] || "").toLowerCase().indexOf(q) >= 0;
      })
    : keys;
  list.replaceChildren();
  if (!shown.length) {
    list.appendChild(panelEl("p", "hint", keys.length ? "No saved answers match that filter." : "No saved screening answers yet."));
    return;
  }
  shown.slice(0, 100).forEach(function (k) {
    var row = panelEl("div", "saved-answer-row");
    row.appendChild(panelEl("p", "saved-answer-key", k));
    var wrap = panelEl("div", "input-with-action");
    var inp = document.createElement("input");
    inp.type = "text";
    inp.value = String(answers[k] == null ? "" : answers[k]);
    inp.setAttribute("aria-label", "Saved answer for " + k);
    inp.addEventListener("change", function () {
      chrome.storage.local.get("answers").then(function (stored) {
        var next = Object.assign({}, stored.answers || {});
        var v = inp.value.trim();
        if (v) next[k] = v;
        else delete next[k];
        saveSoon({ answers: next });
        renderSavedAnswers(next);
        setStatus(v ? "Updated saved answer." : "Removed empty saved answer.", "ok");
      });
    });
    var delBtn = panelEl("button", "btn-secondary btn-compact tracker-delete", "Delete");
    delBtn.type = "button";
    delBtn.setAttribute("aria-label", "Delete saved answer for " + k);
    delBtn.addEventListener("click", function () {
      chrome.storage.local.get("answers").then(function (stored) {
        var next = Object.assign({}, stored.answers || {});
        delete next[k];
        saveSoon({ answers: next });
        renderSavedAnswers(next);
        setStatus("Deleted saved answer.", "ok");
      });
    });
    wrap.appendChild(inp);
    wrap.appendChild(delBtn);
    row.appendChild(wrap);
    list.appendChild(row);
  });
}

function refreshSavedAnswers() {
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get("answers").then(function (stored) {
      renderSavedAnswers((stored && stored.answers) || {});
    });
  }
}

if ($("savedAnswersFilter")) {
  $("savedAnswersFilter").addEventListener("input", refreshSavedAnswers);
}
if ($("clearAnswersBtn")) {
  var clearArmed = false;
  $("clearAnswersBtn").addEventListener("click", function () {
    if (!clearArmed) {
      clearArmed = true;
      this.textContent = "Click again to confirm clear all";
      var btn = this;
      setTimeout(function () {
        clearArmed = false;
        btn.textContent = "Clear all saved answers";
      }, 4000);
      return;
    }
    clearArmed = false;
    this.textContent = "Clear all saved answers";
    saveSoon({ answers: {} });
    renderSavedAnswers({});
    setStatus("Cleared all saved screening answers.", "ok");
  });
}
if ($("exportProfileBtn")) {
  $("exportProfileBtn").addEventListener("click", function () {
    chrome.storage.local.get("answers").then(function (stored) {
      var payload = {
        version: 1,
        exportedAt: new Date().toISOString(),
        profile: gatherProfile(),
        resumeText: $("resumeArea").value,
        answers: (stored && stored.answers) || {},
        jobDraft: gatherJob(),
        savedJobs: savedJobs,
        activeJobId: activeJobId
      };
      var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "hasslifi-workspace-backup.json";
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      setStatus("Exported your workspace backup.", "ok");
    }).catch(function (err) { setStatus("Could not export backup. " + err.message, "error"); });
  });
}

function confirmWorkspaceRestore(backup) {
  var dialog = $("restoreBackupDialog");
  var parts = [];
  if (backup.profile) parts.push("profile");
  if (backup.resumeText !== undefined) parts.push("resume");
  if (backup.answers) parts.push("screening answers");
  if (backup.jobDraft) parts.push("job draft");
  if (backup.savedJobs) parts.push("Tracker jobs and outputs");
  $("restoreBackupSummary").textContent = "This will replace the following in this browser: " + parts.join(", ") + ".";
  return new Promise(function (resolve) {
    dialog.returnValue = "";
    dialog.showModal();
    dialog.addEventListener("close", function () { resolve(dialog.returnValue === "restore"); }, { once: true });
  });
}

if ($("importProfileBtn") && $("importProfileFile")) {
  $("importProfileBtn").addEventListener("click", function () { $("importProfileFile").click(); });
  $("importProfileFile").addEventListener("change", function () {
    var file = this.files && this.files[0];
    this.value = "";
    if (!file) return;
    $("importProfileBtn").disabled = true;
    file.text().then(function (raw) {
      return Core.normalizeWorkspaceBackup(JSON.parse(raw));
    }).then(function (backup) {
      return confirmWorkspaceRestore(backup).then(function (confirmed) {
        if (!confirmed) return null;
        return chrome.storage.local.set(backup).then(function () { return backup; });
      });
    }).then(function (backup) {
      if (!backup) return;
      if (backup.profile) {
        PROFILE_FIELDS.forEach(function (k) {
          var el = $("p_" + k);
          if (el) el.value = backup.profile[k] || "";
        });
      }
      if (backup.resumeText !== undefined) {
        $("keywordResults").replaceChildren();
        $("resumeArea").value = backup.resumeText;
        updateResumeReference();
      }
      if (backup.answers) {
        answerReview = null;
        answerPage = null;
        lastUnits = [];
        renderUnanswered([]);
        renderSavedAnswers(backup.answers);
      }
      if (backup.jobDraft) {
        hasJobDraft = true;
        fillJobFields(backup.jobDraft);
      }
      if (backup.savedJobs) {
        savedJobs = backup.savedJobs;
        activeJobId = backup.activeJobId;
        renderTracker();
        renderBoardResults();
      }
      setStatus("Restored backup from " + file.name + ".", "ok");
    }).catch(function (err) {
      setStatus("Could not restore backup. " + err.message, "error");
    }).finally(function () { $("importProfileBtn").disabled = false; });
  });
}

["apiKeyInput", "modelInput", "customBaseInput"].forEach(function (id) {
  $(id).addEventListener("input", function () { renderProviderOptions(); saveSettings(); });
  $(id).addEventListener("change", function () { renderProviderOptions(); saveSettings(); });
});
if ($("toggleApiKeyBtn")) {
  $("toggleApiKeyBtn").addEventListener("click", function () {
    var inp = $("apiKeyInput");
    var show = inp.type === "password";
    inp.type = show ? "text" : "password";
    this.setAttribute("aria-pressed", show ? "true" : "false");
    this.setAttribute("aria-label", show ? "Hide API key" : "Show API key");
    this.textContent = show ? "Hide" : "Show";
  });
}
// Switching provider: save the outgoing provider's inputs under its own slot
// first, then load the incoming provider's saved key/model/base URL.
$("providerSelect").addEventListener("change", function () {
  var next = this.value;
  if (next === activeProvider) { renderProviderOptions(); return; }
  providerSlots[activeProvider] = slotFromInputs();
  activeProvider = next;
  applySlotToInputs(providerSlots[next]);
  saveSettings();
  renderProviderOptions();
});
PROFILE_FIELDS.forEach(function (k) {
  var el = $("p_" + k);
  if (el) el.addEventListener("input", saveProfile);
});
$("resumeArea").addEventListener("input", saveResume);
["jobTitleInput", "jobCompanyInput", "jobLocationInput", "jobUrlInput", "jobDescArea", "jobSalaryInput", "jobPostedInput", "jobTypeInput", "jobWorkTypeInput"].forEach(function (id) {
  $(id).addEventListener("input", saveJob);
});

if (chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area !== "local") return;
    if (changes.answers) renderSavedAnswers(changes.answers.newValue || {});
    if (!changes.latestCapturedJob || hasJobDraft) return;
    var incoming = changes.latestCapturedJob.newValue;
    if (incoming && incoming.url && !$("jobUrlInput").value && incoming.description) {
      fillJobFields(incoming);
    }
  });
}

if (!document.querySelector('[role="tab"][aria-selected="true"]')) activateTab("tab-provider", false);

if (chrome.storage && chrome.storage.local) {
  chrome.storage.local.get(["settings", "settingsByProvider", "profile", "resumeText", "jobDraft", "capturedJob", "latestCapturedJob", "uiTab", "jobSearch", "roleSearch", "savedJobs", "activeJobId", "autoAdvance", "generationEdits"], function (stored) {
    stored = stored || {};
    if ($("autoAdvanceInput") && stored.autoAdvance != null) $("autoAdvanceInput").checked = !!stored.autoAdvance;
    // Per-provider slots; the legacy flat settings seed their provider's slot
    // on first load after upgrading (see Core.normalizeSettingsByProvider).
    providerSlots = Core.normalizeSettingsByProvider(stored.settingsByProvider, stored.settings || {});
    activeProvider = stored.settings && Core.PROVIDERS[stored.settings.provider]
      ? stored.settings.provider
      : "groq";
    $("providerSelect").value = activeProvider;
    applySlotToInputs(providerSlots[activeProvider]);
    renderProviderOptions();
    var savedTabEl = stored.uiTab ? document.getElementById(stored.uiTab) : null;
    if (savedTabEl && savedTabEl.getAttribute("role") === "tab") {
      activateTab(stored.uiTab, false);
    } else if (String($("apiKeyInput").value || "").trim()) {
      activateTab("tab-find", false);
    }
    if (stored.profile) {
      PROFILE_FIELDS.forEach(function (k) {
        var el = $("p_" + k);
        if (el && stored.profile[k]) el.value = stored.profile[k];
      });
    }
    if (stored.resumeText) $("resumeArea").value = stored.resumeText;
    updateResumeReference();
    var initialJob = stored.jobDraft || stored.capturedJob || stored.latestCapturedJob;
    if (!hasJobDraft) {
      if (initialJob) fillJobFields(initialJob);
      hasJobDraft = !!stored.jobDraft;
      if (!hasJobDraft && stored.capturedJob && !stored.capturedJob.capturedAt) saveJob();
    }
    var suggestions = stored.roleSearch && Core.normalizeRoleSearch(stored.roleSearch);
    if (stored.jobSearch) {
      var savedSearch = stored.jobSearch;
      if (typeof savedSearch.keywords === "string") {
        $("searchKeywordsInput").value = savedSearch.phraseList ? savedSearch.keywords
          : Core.restoreSearchPhrases(savedSearch.keywords, suggestions);
      }
      if (savedSearch.location) $("searchLocationInput").value = savedSearch.location;
      if (["any", "day", "3days", "week", "month"].indexOf(savedSearch.recency) >= 0) {
        $("searchRecencySelect").value = savedSearch.recency;
      }
      if (Array.isArray(savedSearch.sites)) {
        SEARCH_SITES.forEach(function (site) {
          var el = $(site.elId);
          if (el) el.checked = savedSearch.sites.indexOf(site.id) >= 0;
        });
      }
      if (Array.isArray(savedSearch.levels)) {
        SEARCH_LEVELS.forEach(function (lv) {
          var el = $(lv.elId);
          if (el) el.checked = savedSearch.levels.indexOf(lv.id) >= 0;
        });
      }
      if (savedSearch.boards) $("boardTokensInput").value = savedSearch.boards;
      if (["auto", "greenhouse", "lever", "ashby"].indexOf(savedSearch.boardType) >= 0) {
        $("boardTypeSelect").value = savedSearch.boardType;
      }
    }
    updateFilterLabel();
    if (suggestions) renderRoleSuggestions(suggestions);
    if (Array.isArray(stored.savedJobs)) {
      savedJobs = stored.savedJobs.filter(function (j) { return j && typeof j === "object"; })
        .map(function (j) {
          j.outputs = Array.isArray(j.outputs) ? j.outputs : [];
          if (Core.JOB_STATUSES.indexOf(j.status) < 0) j.status = "saved";
          return j;
        });
    }
    activeJobId = String(stored.activeJobId || "");
    restoreOutputEdits(stored.generationEdits);
    if (!$("panel-generate").hidden) openLatestForCurrentJob();
    updateActiveJobBar();
    renderTracker();
    refreshSavedAnswers();
    if (!hasJobDraft && !initialJob) refreshJob(true);
  });
} else {
  updateActiveJobBar();
  renderProviderOptions();
}
