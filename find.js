"use strict";

// Shared controls for quick searches and the full-page company board.
var $ = function (id) { return document.getElementById(id); };
var Core = window.ReziCore;

function panelEl(tag, cls, text) {
  var el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

var dateFormatter = typeof Intl !== "undefined" && Intl.DateTimeFormat
  ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" })
  : null;

function fmtDate(v) {
  if (v == null || v === "") return "";
  var d = new Date(v);
  if (isNaN(d.getTime())) return String(v);
  return dateFormatter ? dateFormatter.format(d) : d.toLocaleDateString();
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

function experienceLimit() {
  var value = $("experienceLimit").value;
  if (value === "custom") {
    var custom = $("customLimit");
    return custom.value && custom.validity.valid ? custom.valueAsNumber : null;
  }
  return value ? Number(value) : null;
}

function experienceNote(requirements, limit) {
  var fit = Core.experienceFit(requirements, limit);
  var note = panelEl("div", "experience-check " + fit);
  var required = requirements.required;
  var preferred = requirements.preferred;
  var labels = {
    above: "Above your limit", within: "Within your limit", stretch: "Stretch",
    unknown: "Minimum unclear", listed: "Experience"
  };
  function years(n) { return n + (n === 1 ? " year" : " years"); }
  var parts = [labels[fit]];
  if (required) parts.push(required.minimum ? years(required.minimum) + " minimum" : "No minimum");
  if (preferred) parts.push(years(preferred.minimum) + " preferred");
  if (limit != null && (fit === "above" || fit === "stretch")) parts[0] += " (" + years(limit) + " limit)";
  note.appendChild(panelEl("strong", "", parts.join(" · ")));
  var source = fit === "stretch" ? preferred : required || preferred;
  if (source) note.appendChild(panelEl("span", "", source.evidence));
  return note;
}

// Both extension views share search criteria. Ignore our own change events so
// an earlier save cannot move the caret or undo the next keystroke.
var searchWriter = crypto.randomUUID();
var lastSearch = {};

function saveSearch(fields) {
  lastSearch = Object.assign({}, lastSearch, fields, {
    writer: searchWriter,
    phraseList: true,
    locationList: true,
    keywords: $("searchKeywordsInput").value,
    location: $("searchLocationInput").value,
    experienceLimit: $("experienceLimit").value,
    customLimit: $("customLimit").value,
    levels: selectedLevels()
  });
  chrome.storage.local.set({ jobSearch: lastSearch }).catch(function (error) {
    setStatus("Could not save search settings. " + error.message, "error");
  });
}

function restoreSearch(search, suggestions) {
  lastSearch = search;
  if (typeof search.keywords === "string") {
    $("searchKeywordsInput").value = search.phraseList ? search.keywords
      : Core.restoreSearchPhrases(search.keywords, suggestions);
  }
  $("searchLocationInput").value = !search.locationList && suggestions && suggestions.location === search.location
    ? Core.locationFromSuggestion(suggestions.location) : search.location || "";
  $("experienceLimit").value = ["0", "1", "2", "3", "custom"].includes(search.experienceLimit)
    ? search.experienceLimit : "";
  if (typeof search.customLimit === "string") $("customLimit").value = search.customLimit;
  SEARCH_LEVELS.forEach(function (level) {
    $(level.elId).checked = Array.isArray(search.levels) && search.levels.includes(level.id);
  });
}

function updateCustomLimit() {
  $("customLimitLabel").hidden = $("experienceLimit").value !== "custom";
  $("customLimitError").hidden = $("customLimitLabel").hidden || experienceLimit() != null;
  $("customLimit").setAttribute("aria-invalid", String(!$("customLimitError").hidden));
}
