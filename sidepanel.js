"use strict";

var $ = function (id) { return document.getElementById(id); };
var Core = window.ReziCore;

var PROFILE_FIELDS = [
  "fullName", "email", "phone", "location", "country", "currentCompany",
  "linkedin", "github", "portfolio", "yearsExperience", "expectedSalary",
  "noticePeriod", "workAuthorization", "sponsorship"
];

var lastAction = "output";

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
    description: $("jobDescArea").value
  };
}

function ctx() {
  return { profile: gatherProfile(), resumeText: $("resumeArea").value, job: gatherJob() };
}

function saveSoon(patch) {
  chrome.storage.local.set(patch, function () {
    if (chrome.runtime.lastError) console.warn(chrome.runtime.lastError.message);
  });
}

function saveSettings() { saveSoon({ settings: gatherSettings() }); }
function saveProfile() { saveSoon({ profile: gatherProfile() }); }
function saveResume() { saveSoon({ resumeText: $("resumeArea").value }); }
function saveJob() { saveSoon({ capturedJob: gatherJob() }); }

function renderProviderOptions() {
  var settings = gatherSettings();
  var p = Core.providerFor(settings);
  var list = $("modelList");
  list.innerHTML = "";
  (p.models || []).forEach(function (m) {
    var opt = document.createElement("option");
    opt.value = m;
    list.appendChild(opt);
  });
  $("modelInput").placeholder = p.defaultModel
    ? "Default: " + p.defaultModel + " (blank uses it)"
    : "Model name (required for custom providers)";
  $("customBaseRow").hidden = settings.provider !== "custom";
}

var progressCallbacks = {};
if (chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener(function (msg) {
    if (msg && msg.type === "LLM_PROGRESS" && msg.requestId && progressCallbacks[msg.requestId]) {
      try { progressCallbacks[msg.requestId](msg.delta || ""); } catch (e) { /* keep streaming */ }
    }
  });
}

function llm(messages, options) {
  options = options || {};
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

function tabMessage(msg) {
  return activeTab().then(function (tab) {
    return chrome.tabs.sendMessage(tab.id, msg);
  });
}

function fillJobFields(job) {
  if (!job) return;
  if (job.title) $("jobTitleInput").value = job.title;
  if (job.company) $("jobCompanyInput").value = job.company;
  if (job.location) $("jobLocationInput").value = job.location;
  if (job.url) $("jobUrlInput").value = job.url;
  if (job.description) $("jobDescArea").value = job.description;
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
      fillJobFields(job);
      saveJob();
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
    throw new Error("Add your Groq / NVIDIA API key in the AI provider section first.");
  }
}

function requireJobAndResume(needResume) {
  var job = gatherJob();
  if (!job.description.trim()) throw new Error("Add a job description first (capture the tab or paste it).");
  if (needResume && !$("resumeArea").value.trim()) throw new Error("Add your resume text first (paste it or upload a .txt/.md file).");
  return job;
}

function setBusy(busy) {
  ["analyzeBtn", "tailorBtn", "coverBtn", "answersBtn", "fillBtn", "testBtn", "extractProfileBtn"].forEach(function (id) {
    $(id).disabled = busy;
  });
}

/* Tabs: one panel in view at a time. Hidden panels keep their values and
   listeners; only display toggles. Arrow/Home/End move between tabs
   (automatic activation, roving tabindex) per the ARIA tabs pattern. */
function collectTabs() {
  return Array.prototype.slice.call(document.querySelectorAll('[role="tab"]'));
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
  if (target && focusTab) target.focus();
  return target;
}

function saveTab(tabId) {
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
    saveSoon({ uiTab: tabId });
  }
}

function userActivateTab(tabId, focusTab) {
  if (activateTab(tabId, focusTab)) saveTab(tabId);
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

function readSearchInput() {
  var keywords = $("searchKeywordsInput").value.trim();
  if (!keywords) {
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
    keywords: keywords,
    location: $("searchLocationInput").value.trim(),
    recency: $("searchRecencySelect").value,
    sites: sites
  };
}

function quotedKeywords(keywords) {
  return keywords.indexOf('"') >= 0 ? keywords : '"' + keywords + '"';
}

function googleQueryFor(sites, keywords, location) {
  var query = sites.map(function (s) { return s.domain; }).join(" OR ") + " " + quotedKeywords(keywords);
  if (location) query += " " + location;
  return query;
}

function googleSearchUrl(query, recency) {
  var url = "https://www.google.com/search?q=" + encodeURIComponent(query);
  if (recency === "day") url += "&tbs=qdr:d";
  else if (recency === "week") url += "&tbs=qdr:w";
  else if (recency === "month") url += "&tbs=qdr:m";
  return url;
}

function directSearchUrl(site, keywords, location, recency) {
  var k = encodeURIComponent(keywords);
  var url;
  switch (site.id) {
    case "indeed":
      url = "https://www.indeed.com/jobs?q=" + k;
      if (location) url += "&l=" + encodeURIComponent(location);
      url += "&sort=date";
      if (recency !== "any") url += "&fromage=" + (recency === "day" ? 1 : recency === "week" ? 7 : 30);
      return url;
    case "linkedin":
      url = "https://www.linkedin.com/jobs/search/?keywords=" + k;
      if (location) url += "&location=" + encodeURIComponent(location);
      if (recency !== "any") url += "&f_TPR=" + (recency === "day" ? "r86400" : recency === "week" ? "r604800" : "r2592000");
      return url;
    case "glassdoor":
      url = "https://www.glassdoor.com/Job/jobs.htm?sc.keyword=" + k + "&sortBy=date";
      if (recency !== "any") url += "&fromAge=" + (recency === "day" ? 1 : recency === "week" ? 7 : 30);
      return url;
    case "wellfound":
      return "https://wellfound.com/jobs?search=" + k;
    default:
      return null;
  }
}

function buildSearchLinks(input) {
  var links = [];
  if (input.sites.length > 1) {
    links.push({
      label: "Google — all selected sites",
      url: googleSearchUrl(googleQueryFor(input.sites, input.keywords, input.location), input.recency)
    });
  }
  input.sites.forEach(function (site) {
    var phrase = quotedKeywords(input.keywords) + (input.location ? " " + input.location : "");
    links.push({
      label: site.label + (site.kind === "google" ? " (via Google)" : ""),
      url: site.kind === "google"
        ? googleSearchUrl(site.domain + " " + phrase, input.recency)
        : directSearchUrl(site, input.keywords, input.location, input.recency)
    });
  });
  return links;
}

function renderSearchResults() {
  var input = readSearchInput();
  if (!input) return;
  var links = buildSearchLinks(input);
  var list = $("searchResults");
  list.innerHTML = "";
  links.forEach(function (link) {
    var item = document.createElement("li");
    var anchor = document.createElement("a");
    anchor.href = link.url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.textContent = link.label + " — " + input.keywords;
    var hint = document.createElement("span");
    hint.className = "visually-hidden";
    hint.textContent = " (opens in new tab)";
    anchor.appendChild(hint);
    item.appendChild(anchor);
    list.appendChild(item);
  });
  setStatus(links.length + (links.length === 1 ? " search" : " searches") + " ready below — open one, then capture the posting in the Job tab.", "ok");
}

$("searchJobsBtn").addEventListener("click", renderSearchResults);

$("copyQueryBtn").addEventListener("click", function () {
  var input = readSearchInput();
  if (!input) return;
  var query = googleQueryFor(input.sites, input.keywords, input.location);
  navigator.clipboard.writeText(query)
    .then(function () { setStatus("Google query copied — paste it into Google.", "ok"); })
    .catch(function () { setStatus("Clipboard blocked — press Search jobs and copy the Google link instead.", "error"); });
});

function gatherJobSearch() {
  return {
    keywords: $("searchKeywordsInput").value,
    location: $("searchLocationInput").value,
    recency: $("searchRecencySelect").value,
    sites: selectedSites().map(function (s) { return s.id; })
  };
}

function saveJobSearch() {
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
    saveSoon({ jobSearch: gatherJobSearch() });
  }
}

["searchKeywordsInput", "searchLocationInput", "searchRecencySelect"].forEach(function (id) {
  $(id).addEventListener("input", saveJobSearch);
  $(id).addEventListener("change", saveJobSearch);
});
SEARCH_SITES.forEach(function (site) {
  var el = $(site.elId);
  if (el) el.addEventListener("change", saveJobSearch);
});

function runGeneration(kind, messages, options) {
  options = options || {};
  setBusy(true);
  lastAction = kind;
  $("outputArea").value = "";
  setStatus("Calling your provider... streaming reply below (free tiers can be slow or rate-limited)");
  var callerOnDelta = options.onDelta;
  var streamOptions = Object.assign({}, options, {
    onDelta: function (delta) {
      $("outputArea").value += delta;
      if (callerOnDelta) callerOnDelta(delta);
    }
  });
  return llm(messages, streamOptions)
    .then(function (text) {
      $("outputArea").value = text;
      lastAction = kind;
      setStatus("Done. Read and edit the output before using it.", "ok");
      return text;
    })
    .catch(function (err) {
      setStatus(err.message, "error");
      throw err;
    })
    .finally(function () { setBusy(false); });
}

$("testBtn").addEventListener("click", function () {
  saveSettings();
  setBusy(true);
  setStatus("Testing connection...");
  llm([{ role: "user", content: "Reply with exactly: OK" }], { temperature: 0, maxTokens: 512 })
    .then(function (text) {
      setStatus("Connected. Provider replied: " + String(text).trim().slice(0, 80), "ok");
    })
    .catch(function (err) { setStatus(err.message, "error"); })
    .finally(function () { setBusy(false); });
});

$("analyzeBtn").addEventListener("click", function () {
  try { requireApiKey(); requireJobAndResume(true); } catch (e) { setStatus(e.message, "error"); return; }
  runGeneration("match-analysis", Core.analyzeMessages(ctx()), { temperature: 0.2 });
});

$("tailorBtn").addEventListener("click", function () {
  try { requireApiKey(); requireJobAndResume(true); } catch (e) { setStatus(e.message, "error"); return; }
  runGeneration("tailored-resume", Core.tailorMessages(ctx()), { temperature: 0.4 });
});

$("coverBtn").addEventListener("click", function () {
  try { requireApiKey(); requireJobAndResume(true); } catch (e) { setStatus(e.message, "error"); return; }
  runGeneration("cover-letter", Core.coverMessages(ctx()), { temperature: 0.5 });
});

$("answersBtn").addEventListener("click", function () {
  var questions;
  try { requireApiKey(); requireJobAndResume(false); }
  catch (e) { setStatus(e.message, "error"); return; }

  setBusy(true);
  setStatus("Reading form fields on this tab...");
  tabMessage({ type: "GET_FORM_FIELDS" })
    .then(function (resp) {
      if (!resp || !resp.ok) throw new Error("Could not read form fields on this tab. Open the application form first.");
      var seen = {};
      questions = [];
      (resp.fields || []).forEach(function (f) {
        var label = String(f.label || "").trim();
        if (!label || seen[label.toLowerCase()]) return;
        if (Core.isSensitiveLabel(label)) return;
        if (f.type === "password" || f.type === "file" || f.type === "hidden") return;
        seen[label.toLowerCase()] = true;
        questions.push(label);
      });
      if (!questions.length) {
        throw new Error("No answerable fields found on this tab. Open the application form page first, then try again.");
      }
      setStatus("Asking your provider to answer " + questions.length + " question(s)...");
      $("outputArea").value = "";
      return llm(Core.answersMessages(ctx(), questions), {
        temperature: 0.2,
        onDelta: function (delta) { $("outputArea").value += delta; }
      });
    })
    .then(function (text) {
      var parsed = Core.parseJsonLoose(text);
      var map = Core.answersToMap(parsed);
      if (!Object.keys(map).length) throw new Error("The provider reply had no usable answers. Try again with a stronger model.");
      return chrome.storage.local.get("answers").then(function (stored) {
        var merged = Object.assign({}, stored.answers || {}, map);
        saveSoon({ answers: merged });
        $("outputArea").value = questions.map(function (q) {
          return "Q: " + q + "\nA: " + (map[q] || "(no answer generated)");
        }).join("\n\n");
        lastAction = "screening-answers";
        setStatus("Saved " + Object.keys(map).length + " answer(s) locally. Press Fill application to use them.", "ok");
      });
    })
    .catch(function (err) { setStatus(err.message, "error"); })
    .finally(function () { setBusy(false); });
});

$("fillBtn").addEventListener("click", function () {
  setBusy(true);
  setStatus("Filling this page...");
  saveProfile();
  chrome.storage.local.get("answers")
    .then(function (stored) {
      return tabMessage({ type: "FILL_FORM", profile: gatherProfile(), answers: stored.answers || {} });
    })
    .then(function (resp) {
      if (!resp || !resp.ok) throw new Error("Could not fill this page. Make sure the extension can run on this site (chrome:// and Web Store pages are blocked by Chrome).");
      var r = resp.result || { filled: [], skipped: [] };
      var lines = [];
      lines.push("Filled (" + r.filled.length + "): " + (r.filled.join(", ") || "none"));
      if (r.skipped.length) {
        lines.push("", "Skipped — do these yourself:");
        r.skipped.slice(0, 40).forEach(function (s) { lines.push("- " + s.label + " [" + s.reason + "]"); });
        if (r.skipped.length > 40) lines.push("- ...and " + (r.skipped.length - 40) + " more");
      }
      lines.push("", "Nothing was submitted. Review the page, attach your tailored resume file yourself, then press Next/Submit on the page.");
      $("fillSummary").textContent = lines.join("\n");
      setStatus("Fill finished. Review every field before continuing.", "ok");
    })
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

$("downloadBtn").addEventListener("click", function () {
  var text = $("outputArea").value;
  if (!text.trim()) { setStatus("Nothing to download yet — generate something first.", "error"); return; }
  var blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = lastAction + ".txt";
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
});

$("resumeFile").addEventListener("change", function () {
  var file = this.files && this.files[0];
  if (!file) return;
  file.text()
    .then(function (text) {
      $("resumeArea").value = text.slice(0, 60000);
      saveResume();
      setStatus("Resume loaded from " + file.name + ". Review it, then generate.", "ok");
    })
    .catch(function () { setStatus("Could not read that file. Paste the resume text instead.", "error"); });
});

$("extractProfileBtn").addEventListener("click", function () {
  try {
    requireApiKey();
    if (!$("resumeArea").value.trim()) throw new Error("Paste your resume text (or upload a .txt/.md file) first, then extract.");
  } catch (e) { setStatus(e.message, "error"); return; }

  setBusy(true);
  $("outputArea").value = "";
  setStatus("Extracting profile fields from your resume...");
  llm(Core.profileExtractMessages($("resumeArea").value), {
    temperature: 0.1,
    onDelta: function (delta) { $("outputArea").value += delta; }
  })
    .then(function (text) {
      var extracted = Core.normalizeProfile(Core.parseJsonLoose(text));
      var filled = [];
      PROFILE_FIELDS.forEach(function (k) {
        var el = $("p_" + k);
        if (el && extracted[k]) { el.value = extracted[k]; filled.push(k); }
      });
      saveProfile();
      $("outputArea").value = JSON.stringify(extracted, null, 2);
      lastAction = "extracted-profile";
      if (filled.length) {
        setStatus("Filled " + filled.length + " profile field(s) from your resume: " + filled.join(", ") + ". Review them above — fields not stated in the resume were left unchanged.", "ok");
      } else {
        setStatus("No profile fields were found in that resume text. Check the JSON in Output, or fill the profile manually.", "error");
      }
    })
    .catch(function (err) { setStatus(err.message, "error"); })
    .finally(function () { setBusy(false); });
});

["providerSelect", "apiKeyInput", "modelInput", "customBaseInput"].forEach(function (id) {
  $(id).addEventListener("input", function () { renderProviderOptions(); saveSettings(); });
  $(id).addEventListener("change", function () { renderProviderOptions(); saveSettings(); });
});
PROFILE_FIELDS.forEach(function (k) {
  var el = $("p_" + k);
  if (el) el.addEventListener("input", saveProfile);
});
$("resumeArea").addEventListener("input", saveResume);
["jobTitleInput", "jobCompanyInput", "jobLocationInput", "jobUrlInput", "jobDescArea"].forEach(function (id) {
  $(id).addEventListener("input", saveJob);
});

if (chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area !== "local" || !changes.capturedJob) return;
    var incoming = changes.capturedJob.newValue;
    var currentUrl = $("jobUrlInput").value;
    if (incoming && incoming.url && incoming.url !== currentUrl && incoming.description) {
      fillJobFields(incoming);
    }
  });
}

if (!document.querySelector('[role="tab"][aria-selected="true"]')) activateTab("tab-provider", false);

if (chrome.storage && chrome.storage.local) {
  chrome.storage.local.get(["settings", "profile", "resumeText", "capturedJob", "uiTab", "jobSearch"], function (stored) {
    stored = stored || {};
    if (stored.settings) {
      $("providerSelect").value = stored.settings.provider || "groq";
      $("apiKeyInput").value = stored.settings.apiKey || "";
      $("modelInput").value = stored.settings.model || "";
      $("customBaseInput").value = stored.settings.customBaseUrl || "";
    }
    renderProviderOptions();
    var savedTabEl = stored.uiTab ? document.getElementById(stored.uiTab) : null;
    if (savedTabEl && savedTabEl.getAttribute("role") === "tab") {
      activateTab(stored.uiTab, false);
    } else if (stored.settings && String(stored.settings.apiKey || "").trim()) {
      activateTab("tab-find", false);
    }
    if (stored.profile) {
      PROFILE_FIELDS.forEach(function (k) {
        var el = $("p_" + k);
        if (el && stored.profile[k]) el.value = stored.profile[k];
      });
    }
    if (stored.resumeText) $("resumeArea").value = stored.resumeText;
    if (stored.capturedJob) fillJobFields(stored.capturedJob);
    if (stored.jobSearch) {
      var savedSearch = stored.jobSearch;
      if (savedSearch.keywords) $("searchKeywordsInput").value = savedSearch.keywords;
      if (savedSearch.location) $("searchLocationInput").value = savedSearch.location;
      if (["any", "day", "week", "month"].indexOf(savedSearch.recency) >= 0) {
        $("searchRecencySelect").value = savedSearch.recency;
      }
      if (Array.isArray(savedSearch.sites)) {
        SEARCH_SITES.forEach(function (site) {
          var el = $(site.elId);
          if (el) el.checked = savedSearch.sites.indexOf(site.id) >= 0;
        });
      }
    }
    refreshJob(true);
  });
} else {
  renderProviderOptions();
}
