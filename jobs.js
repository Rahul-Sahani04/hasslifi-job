"use strict";

function experienceFilters() {
  return {
    hideAbove: $("hideAbove").checked,
    includeUnknown: $("includeUnknown").checked,
    includeStretch: $("includeStretch").checked
  };
}

function updateCompanySelection() {
  var selected = Core.parseBoardTokens($("boardTokensInput").value);
  var buttons = $("companyChoices").querySelectorAll("button");
  buttons.forEach(function (button) {
    button.setAttribute("aria-pressed", String(selected.includes(button.dataset.token)));
  });
  $("companyCount").textContent = buttons.length
    ? "Select up to 20 boards, then fetch listings. " + selected.length + " selected."
    : "No companies found. Try another name or set Board type to Auto.";
}

function renderCompanyDirectory() {
  var list = $("companyChoices");
  list.replaceChildren();
  Core.searchBoardDirectory($("companySearch").value, $("boardTypeSelect").value).forEach(function (board) {
    var button = panelEl("button", "", board.name);
    button.type = "button";
    button.dataset.token = board.token;
    button.appendChild(panelEl("span", "", board.type));
    button.addEventListener("click", function () {
      var input = $("boardTokensInput");
      var selected = Core.parseBoardTokens(input.value);
      if (selected.includes(board.token)) {
        input.value = input.value.split(/[\s,;]+/).filter(function (item) {
          return item && Core.parseBoardTokens(item)[0] !== board.token;
        }).join(", ");
      } else if (selected.length >= 20) {
        setStatus("Remove a company before adding another. You can fetch up to 20 boards.", "error");
        return;
      } else {
        input.value = (input.value.trim() ? input.value.trim() + ", " : "") + board.token;
      }
      input.dispatchEvent(new Event("input"));
    });
    list.appendChild(button);
  });
  updateCompanySelection();
}

$("companySearch").addEventListener("input", renderCompanyDirectory);
$("boardTypeSelect").addEventListener("change", renderCompanyDirectory);
$("boardTokensInput").addEventListener("input", updateCompanySelection);
var currentBoardJobs = [];
var boardExperience = new WeakMap();
var boardTypeCache = Object.create(null);
var filterTimer;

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

    if (failed.length) {
      $("boardErrors").textContent = "Could not load: " + failed.join(", ") +
        ". Check the board name/type — the slug is the part after the site's board URL (e.g. boards.greenhouse.io/<slug>).";
    }
    setStatus("");
    if (failed.length === tokens.length) return;
    currentBoardJobs = all;
    boardSource = { boards: boardInput, boardType: type };
    saveSearch(boardSource);
    $("editCompanies").textContent = "Companies (" + tokens.length + ")";
    showPicker(false);
    filterListings(true);
    $("searchKeywordsInput").focus();
  }).catch(function (e) {
    setStatus("Board fetch failed: " + e.message, "error");
  }).finally(function () { setBusy(false); });
});

var boardSource = null;
var savedJobs = [];
var matches = [];
var page = 1;
var visibleJobs = [];
var selectedJob = null;
var hiddenCount = 0;
var narrow = matchMedia("(max-width: 48rem)");

function setStatus(text, kind) {
  $("boardStatus").className = "msg " + (kind || "");
  $("boardStatus").textContent = text;
}

function setBusy(busy) {
  $("main").setAttribute("aria-busy", String(busy));
  ["fetchBoardsBtn", "refreshBoards", "editCompanies", "cancelCompanies"].forEach(function (id) {
    $(id).disabled = busy;
  });
}

function showPicker(show) {
  $("companyPicker").hidden = !show;
  $("workspace").hidden = show;
  $("editCompanies").hidden = show;
  $("refreshBoards").hidden = show;
  $("cancelCompanies").hidden = !boardSource;
  setStatus("");
  if (show) {
    $("companySearch").value = "";
    renderCompanyDirectory();
    $("companySearch").focus();
  }
}

$("editCompanies").addEventListener("click", function () { showPicker(true); });
$("cancelCompanies").addEventListener("click", function () {
  $("boardTokensInput").value = boardSource.boards;
  $("boardTypeSelect").value = boardSource.boardType;
  $("boardErrors").textContent = "";
  showPicker(false);
  $("editCompanies").focus();
});
$("refreshBoards").addEventListener("click", function () { $("fetchBoardsBtn").click(); });

function requirements(job) {
  if (!boardExperience.has(job)) boardExperience.set(job, Core.experienceRequirements(job));
  return boardExperience.get(job);
}

function filterListings(reset) {
  clearTimeout(filterTimer);
  var limit = experienceLimit();
  var filters = experienceFilters();
  var trackedUrls = new Set(savedJobs.map(function (job) { return Core.normalizeJobUrl(job.url); }));
  var withoutUrl = savedJobs.filter(function (job) { return !job.url; });
  var remote = $("boardRemote").checked;
  var onlyNew = $("boardNew").checked;
  hiddenCount = 0;
  matches = Core.filterBoardJobs(currentBoardJobs, $("searchKeywordsInput").value,
    $("searchLocationInput").value, selectedLevels(), $("titlesOnly").checked).filter(function (job) {
    if (remote && !/\bremote\b/i.test(job.workType || job.location || "")) return false;
    if (onlyNew && ((job.url && trackedUrls.has(Core.normalizeJobUrl(job.url))) ||
        (job.url ? withoutUrl : savedJobs).some(function (item) { return Core.sameSavedJob(item, job); }))) return false;
    if (limit != null && !Core.includeExperience(Core.experienceFit(requirements(job), limit), filters)) {
      hiddenCount++;
      return false;
    }
    return true;
  });
  renderPage(reset ? 1 : page, reset ? null : selectedJob);
}

function tracked(job) {
  return savedJobs.some(function (item) { return Core.sameSavedJob(item, job); });
}

function renderPage(requested, keep) {
  var slice = Core.boardPage(matches, requested);
  visibleJobs = slice.jobs;
  page = slice.page;
  var list = $("boardResults");
  list.replaceChildren();
  var count = matches.length ? (slice.start + 1) + "–" + (slice.start + slice.jobs.length) + " of " + matches.length : "0 matches";
  $("boardCount").textContent = count + (hiddenCount ? " · " + hiddenCount + " hidden by experience" : "");
  $("paging").hidden = slice.pages < 2;
  $("pageNumber").textContent = page + " / " + slice.pages;
  $("previousPage").disabled = page <= 1;
  $("nextPage").disabled = page >= slice.pages;
  $("emptyState").hidden = !!matches.length;
  slice.jobs.forEach(function (job) {
    var item = panelEl("li");
    var row = panelEl("button", "listing");
    row.type = "button";
    row.appendChild(panelEl("strong", "", job.title || "Untitled opening"));
    var company = job.company || job.boardToken;
    row.appendChild(panelEl("span", "", [company, job.location || job.workType].filter(Boolean).join(" · ")));
    var req = requirements(job);
    var fit = Core.experienceFit(req, experienceLimit());
    var tag = req.required ? (req.required.minimum ? req.required.minimum + "+ yrs" : "0 yrs") : "Years unclear";
    if (fit === "stretch") tag = "Stretch";
    if (fit === "above") tag = "Above limit";
    row.appendChild(panelEl("small", fit, (tracked(job) ? "Saved · " : "") + tag));
    row.addEventListener("click", function () {
      selectJob(job);
      if (narrow.matches) {
        $("panes").classList.add("reading");
        $("previewTitle").focus();
      }
    });
    item.appendChild(row);
    list.appendChild(item);
  });
  list.scrollTop = 0;
  if (!keep || !slice.jobs.includes(keep)) $("panes").classList.remove("reading");
  selectJob(slice.jobs.includes(keep) ? keep : slice.jobs[0]);
}

function selectJob(job) {
  var changed = job !== selectedJob;
  selectedJob = job;
  $("preview").hidden = !job;
  if (!job) return;
  var rows = $("boardResults").querySelectorAll("button");
  rows.forEach(function (row, i) {
    row.setAttribute("aria-pressed", String(job === visibleJobs[i]));
  });
  $("previewTitle").textContent = job.title || "Untitled opening";
  $("previewCompany").textContent = [job.company || job.boardToken, job.location].filter(Boolean).join(" · ");
  $("previewMeta").textContent = [job.workType, job.employmentType, job.salary,
    job.datePosted && "Posted " + fmtDate(job.datePosted), "via " + job.source].filter(Boolean).join(" · ");
  $("previewFit").replaceChildren(experienceNote(requirements(job), experienceLimit()));
  var saved = tracked(job);
  $("saveListing").disabled = saved;
  $("saveListing").textContent = saved ? "Saved to Tracker" : "Save to Tracker";
  $("posting").hidden = !/^https?:\/\//i.test(job.url);
  if ($("posting").hidden) $("posting").removeAttribute("href");
  else $("posting").href = job.url;
  if (changed) {
    $("preview").scrollTop = 0;
    $("description").textContent = job.description || "No description supplied. Check the original posting for details.";
    $("description").scrollTop = 0;
    setStatus("");
  }
}

$("backToList").addEventListener("click", function () {
  $("panes").classList.remove("reading");
  $("boardResults").querySelector('[aria-pressed="true"]').focus();
});
function movePage(step) {
  renderPage(page + step);
  var first = $("boardResults").querySelector("button");
  if (first) first.focus();
}
$("previousPage").addEventListener("click", function () { movePage(-1); });
$("nextPage").addEventListener("click", function () { movePage(1); });

$("saveListing").addEventListener("click", async function () {
  var job = selectedJob;
  if (!job) return;
  $("saveListing").disabled = true;
  try {
    var latest = await chrome.storage.local.get("savedJobs");
    var result = Core.upsertSavedJob(latest.savedJobs, job, Date.now());
    if (result.inserted) {
      await chrome.storage.local.set({ savedJobs: result.jobs, boardSave: Date.now() });
    } else {
      savedJobs = latest.savedJobs;
      filterListings(false);
    }
    setStatus("Saved to Tracker.", "ok");
  } catch (error) {
    $("saveListing").disabled = false;
    setStatus("Could not save this listing. " + error.message, "error");
  }
});

$("loadListing").addEventListener("click", async function () {
  if (!selectedJob) return;
  var job = Core.cleanJobFields(selectedJob);
  var opened = chrome.sidePanel.open({ windowId: chrome.windows.WINDOW_ID_CURRENT }).then(function () {
    return true;
  }).catch(function () { return false; });
  try {
    await chrome.storage.local.set({ jobDraft: job, uiTab: "tab-job", boardLoad: Date.now() });
    setStatus(await opened ? "Loaded in Job." : "Loaded in Job. Open the extension panel to view it.", "ok");
  } catch (error) {
    setStatus("Could not load this listing. " + error.message, "error");
  }
});

function updateControls() {
  updateCustomLimit();
  $("experienceFilters").hidden = experienceLimit() == null;
  var count = $("filters").querySelectorAll('input:checked:not(#experienceFilters input)').length;
  if (!$("experienceFilters").hidden) count += $("experienceFilters").querySelectorAll("input:not(:checked)").length;
  $("filterButton").textContent = count ? "Filters (" + count + ")" : "Filters";
}

function changeFilters() {
  updateControls();
  saveSearch({
    experienceFilters: experienceFilters(), titlesOnly: $("titlesOnly").checked,
    remote: $("boardRemote").checked, hideTracked: $("boardNew").checked
  });
  clearTimeout(filterTimer);
  filterTimer = setTimeout(function () { filterListings(true); }, 150);
}
$("criteria").addEventListener("input", changeFilters);
$("clearFilters").addEventListener("click", function () {
  $("searchKeywordsInput").value = "";
  $("searchLocationInput").value = "";
  $("experienceLimit").value = "";
  $("filters").querySelectorAll("input").forEach(function (input) { input.checked = input.defaultChecked; });
  changeFilters();
});

chrome.storage.onChanged.addListener(function (changes, area) {
  if (area !== "local") return;
  if (changes.savedJobs) {
    savedJobs = changes.savedJobs.newValue || [];
    filterListings(false);
  }
  if (changes.jobSearch && changes.jobSearch.newValue && changes.jobSearch.newValue.writer !== searchWriter) {
    restoreSearch(changes.jobSearch.newValue);
    updateControls();
    filterListings(true);
  }
});

chrome.storage.local.get(["jobSearch", "roleSearch", "savedJobs"]).then(function (stored) {
  var search = stored.jobSearch || {};
  restoreSearch(search, stored.roleSearch && Core.normalizeRoleSearch(stored.roleSearch));
  savedJobs = stored.savedJobs || [];
  $("titlesOnly").checked = !!search.titlesOnly;
  $("boardRemote").checked = !!search.remote;
  $("boardNew").checked = !!search.hideTracked;
  $("boardTokensInput").value = search.boards || "";
  if (["greenhouse", "lever", "ashby"].includes(search.boardType)) $("boardTypeSelect").value = search.boardType;
  Object.keys(experienceFilters()).forEach(function (id) {
    if (search.experienceFilters && typeof search.experienceFilters[id] === "boolean") $(id).checked = search.experienceFilters[id];
  });
  renderCompanyDirectory();
  updateControls();
}).catch(function (error) { setStatus(error.message, "error"); });
