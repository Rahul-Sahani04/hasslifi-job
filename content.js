(function () {
  "use strict";
  if (window.__reziRebuiltLoaded) return;
  window.__reziRebuiltLoaded = true;

  var Core = window.ReziCore || {};

  function textOf(el) {
    return el ? (el.innerText || el.textContent || "").trim() : "";
  }

  function stripHtml(html) {
    if (!html) return "";
    if (typeof DOMParser !== "undefined") {
      var doc = new DOMParser().parseFromString(String(html), "text/html");
      // Keep qualification headings separate from required/preferred bullets.
      doc.querySelectorAll("p, div, br, li, h1, h2, h3, h4, h5, h6").forEach(function (node) {
        node.after("\n");
      });
      return (doc.body && doc.body.textContent ? doc.body.textContent : "").trim();
    }
    return String(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  }

  function firstText(selectors) {
    for (var i = 0; i < selectors.length; i++) {
      var el = document.querySelector(selectors[i]);
      var t = textOf(el);
      if (t && t.length <= 300) return t;
    }
    return "";
  }

  function jsonLdJob() {
    var scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < scripts.length; i++) {
      var data;
      try { data = JSON.parse(scripts[i].textContent || ""); } catch (e) { continue; }
      var items = Array.isArray(data) ? data : [data];
      if (data && Array.isArray(data["@graph"])) items = items.concat(data["@graph"]);
      for (var j = 0; j < items.length; j++) {
        var it = items[j];
        if (it && (it["@type"] === "JobPosting" || (Array.isArray(it["@type"]) && it["@type"].indexOf("JobPosting") >= 0))) {
          return it;
        }
      }
    }
    return null;
  }

  function locationFromLd(ld) {
    if (!ld || !ld.jobLocation) return "";
    var loc = Array.isArray(ld.jobLocation) ? ld.jobLocation[0] : ld.jobLocation;
    if (!loc) return "";
    if (typeof loc === "string") return loc;
    var addr = loc.address || {};
    if (typeof addr === "string") return addr;
    return [addr.addressLocality, addr.addressRegion, addr.addressCountry]
      .filter(Boolean).join(", ");
  }

  function longestText(selectors) {
    var best = "";
    selectors.forEach(function (sel) {
      document.querySelectorAll(sel).forEach(function (el) {
        var t = textOf(el);
        if (t.length > best.length) best = t;
      });
    });
    return best;
  }

  function extractJob() {
    var ld = jsonLdJob();
    var title =
      (ld && ld.title) ||
      firstText(['meta[property="og:title"]']) ||
      firstText(["h1"]) ||
      document.title.replace(/\s*[-|].*$/, "").trim();
    var company =
      (ld && ld.hiringOrganization && ld.hiringOrganization.name) ||
      firstText([
        ".topcard__org-name-link",
        ".jobsearch-CompanyInfoContainer a",
        '[data-company]',
        '[class*="companyName"]',
        '[class*="employer-name"]'
      ]);
    var location =
      locationFromLd(ld) ||
      firstText(['[class*="jobLocation"]', '[class*="location"]']);
    var description =
      (ld && ld.description ? stripHtml(ld.description) : "") ||
      longestText([
        "#jobDescriptionText",
        ".showmore-content",
        '[class*="job-description"]',
        '[class*="jobDescription"]',
        '[id*="job-description"]',
        '[data-testid*="job"]',
        "article",
        "main"
      ]);
    if (!description) description = textOf(document.body).slice(0, 16000);
    var typeRaw = (ld && ld.employmentType) || "";
    var employmentType = (Array.isArray(typeRaw) ? typeRaw.join(", ") : String(typeRaw || ""))
      .replace(/_/g, " ").replace(/\s+/g, " ").trim();
    var workTypeRaw = String((ld && ld.jobLocationType) || "").trim();
    var workType = workTypeRaw || (ld && ld.applicantLocationRequirements ? "Remote" : "");
    var salary = "";
    if (Core.formatSalary && ld && ld.baseSalary != null) {
      try { salary = Core.formatSalary(ld.baseSalary); } catch (e) { salary = ""; }
    }
    return {
      title: String(title || "").slice(0, 300),
      company: String(company || "").slice(0, 200),
      location: String(location || "").slice(0, 200),
      url: (ld && ld.url) || window.location.href || "",
      description: String(description || "").slice(0, 20000),
      salary: String(salary || "").slice(0, 120),
      datePosted: String((ld && ld.datePosted) || "").slice(0, 60),
      employmentType: employmentType.slice(0, 120),
      workType: String(workType || "").slice(0, 120)
    };
  }

  function prettyName(el) {
    var raw = el.getAttribute("aria-label") || el.name || el.id || el.placeholder || "";
    return raw.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  }

  function collapseWs(t) {
    return String(t || "").replace(/\s+/g, " ").trim();
  }

  // A usable human question/label. Rejects machine names such as
  // "cards[000adbe5-...][field0]" -- those carry no meaning for the AI and
  // must not be asked as if they were the question.
  function plausibleText(t) {
    t = collapseWs(t);
    if (t.length < 3 || t.length > 300) return "";
    if (!/[a-z]/i.test(t)) return "";
    if (/\[[^\]]*\bfield\s*\d+\b/i.test(t)) return "";
    if (/^[0-9a-f\s\-]{24,}$/i.test(t.replace(/[\[\]]/g, " "))) return "";
    if (/^(field|input|textbox|text\s*input)\s*\d+$/i.test(t)) return "";
    return t;
  }

  function findByIdInRoot(el, id) {
    if (!id) return null;
    var root = elRoot(el);
    if (root && root !== document) {
      if (root.getElementById) {
        var rEl = root.getElementById(id);
        if (rEl) return rEl;
      }
      try {
        var qEl = root.querySelector("#" + CSS.escape(id));
        if (qEl) return qEl;
      } catch (e) { /* noop */ }
    }
    return document.getElementById(id);
  }

  function findLabelForId(el, id) {
    if (!id) return null;
    var sel = 'label[for="' + CSS.escape(id) + '"]';
    var root = elRoot(el);
    if (root && root !== document && root.querySelector) {
      var rLab = root.querySelector(sel);
      if (rLab) return rLab;
    }
    return document.querySelector(sel);
  }

  // Original label behaviour: for checkboxes/radios this is the OPTION text
  // (the wrapping <label>), for other inputs the associated label if any.
  function labelFor(el) {
    var aria = el.getAttribute("aria-labelledby");
    if (aria) {
      var parts = aria.split(/\s+/).map(function (id) {
        var n = findByIdInRoot(el, id);
        return n ? textOf(n) : "";
      }).filter(Boolean);
      if (parts.length) return parts.join(" ");
    }
    if (el.id) {
      var lab = findLabelForId(el, el.id);
      if (lab) return textOf(lab);
    }
    var wrap = el.closest("label");
    if (wrap) {
      var cloneText = textOf(wrap);
      var own = el.type === "checkbox" || el.type === "radio" ? textOf(wrap) : "";
      return own || cloneText || prettyName(el);
    }
    var group = el.closest("fieldset");
    if (group) {
      var legend = group.querySelector("legend");
      if (legend) return textOf(legend);
    }
    // ARIA choice controls usually carry their option text as their own text.
    var role = el.getAttribute ? el.getAttribute("role") : null;
    if (role === "radio" || role === "checkbox" || role === "switch") {
      var own = collapseWs(textOf(el));
      if (own && own.length <= 120) return own;
    }
    return prettyName(el);
  }

  // The question governing a field/group: a fieldset legend, else the text of
  // a preceding sibling/heading at some ancestor level (form builders often
  // render the question as a <div>/<span> next to the input with no <label>
  // association at all). Siblings containing other form controls are skipped
  // so a checkbox group does not mistake a neighbouring option for the
  // question.
  function questionFromSiblings(el) {
    var node = el;
    for (var depth = 0; depth < 6 && node && node.parentElement; depth++) {
      var parent = node.parentElement;
      var sib = node.previousElementSibling;
      while (sib) {
        var sibIsField = (sib.matches && sib.matches("input, select, textarea, [contenteditable], [role='combobox'], [role='radio'], [role='checkbox'], [role='switch']")) ||
          (sib.querySelector && sib.querySelector("input, select, textarea, [contenteditable], [role='combobox'], [role='radio'], [role='checkbox'], [role='switch']"));
        if (!sibIsField) {
          var t = plausibleText(textOf(sib));
          if (t) return t;
        }
        sib = sib.previousElementSibling;
      }
      var heads = parent.querySelectorAll("legend, h1, h2, h3, h4, h5, h6");
      for (var i = 0; i < heads.length; i++) {
        var head = heads[i];
        if (head.contains(el)) continue;
        if (head.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) {
          var ht = plausibleText(textOf(head));
          if (ht) return ht;
        }
      }
      node = parent;
    }
    return "";
  }

  function groupLabelFor(el) {
    var group = el.closest("fieldset");
    if (group) {
      var legend = group.querySelector("legend");
      var lt = legend ? plausibleText(textOf(legend)) : "";
      if (lt) return lt;
    }
    return questionFromSiblings(el);
  }

  // Best human-readable label for a non-choice field ("" if none found,
  // unlike labelFor which falls back to the raw field name).
  function humanLabelFor(el) {
    var ariaLabel = plausibleText(el.getAttribute("aria-label") || "");
    if (ariaLabel) return ariaLabel;
    var byFor = el.id ? findLabelForId(el, el.id) : null;
    var forText = byFor ? plausibleText(textOf(byFor)) : "";
    if (forText) return forText;
    var aria = el.getAttribute("aria-labelledby");
    if (aria) {
      var parts = aria.split(/\s+/).map(function (id) {
        var n = findByIdInRoot(el, id);
        return n ? plausibleText(textOf(n)) : "";
      }).filter(Boolean);
      if (parts.length) return parts.join(" ");
    }
    if (el.type !== "checkbox" && el.type !== "radio") {
      var wrap = el.closest("label");
      var wrapText = wrap ? plausibleText(textOf(wrap)) : "";
      if (wrapText) return wrapText;
    }
    var siblingQ = groupLabelFor(el);
    if (siblingQ) return siblingQ;
    return plausibleText(el.placeholder || "") || plausibleText(el.getAttribute("title") || "");
  }

  // Surrounding text of the nearest container, sent to the AI as context when
  // no clean question label exists (e.g. an unlabelled cards[fieldN] input).
  function contextFor(el) {
    var node = el.parentElement;
    var best = "";
    for (var depth = 0; depth < 4 && node; depth++) {
      var t = collapseWs(textOf(node));
      if (!t) { node = node.parentElement; continue; }
      if (t.length >= 20) return t.slice(0, 300);
      if (t.length > best.length) best = t;
      node = node.parentElement;
    }
    return best.slice(0, 300);
  }

  function sameNameInputs(el) {
    var root = elRoot(el);
    var all = (root && root.querySelectorAll) ? root.querySelectorAll("input, select, textarea") : document.querySelectorAll("input, select, textarea");
    var out = [];
    for (var i = 0; i < all.length; i++) {
      if (all[i].name && all[i].name === el.name) out.push(all[i]);
    }
    return out;
  }

  // Stable key identifying a field (text/select) or a whole radio/checkbox
  // group, identical between the "collect fields" and "fill" passes on the
  // same page DOM. Saved answers are keyed by this, so matching does not
  // depend on label text at all. Choice groups prefer a shared name; failing
  // that, the shared group question; failing that, DOM position.
  function groupKeyFor(el, idx, groupLabel) {
    var isChoice = isChoiceEl(el);
    if (isChoice) {
      if (el.name && sameNameInputs(el).length > 1) return el.name;
      if (groupLabel) return "group:" + groupLabel;
      if (el.name) return el.name;
      if (el.id) return el.id;
      // Unlabelled ARIA choice groups: key by their shared container's DOM
      // path (stable between the collect and fill passes on the same page),
      // so the group's options still read as one question.
      var shared = choiceGroupFallbackKey(el);
      if (shared) return shared;
      var cPath = domPath(el);
      return cPath ? "group@" + cPath : ("__group_" + idx);
    }
    if (el.name) {
      var same = sameNameInputs(el);
      if (same.length > 1) return el.name + "#" + same.indexOf(el);
      return el.name;
    }
    if (el.id) return el.id;
    var human = humanLabelFor(el);
    if (human) return human;
    var fPath = domPath(el);
    return fPath ? "dom:" + fPath : ("__field_" + idx);
  }

  function visible(el, includeDisabled) {
    if ((el.disabled && !includeDisabled) || el.type === "hidden") return false;
    var style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden" && el.getClientRects().length > 0;
  }

  // ---- Custom-control classification -------------------------------------------
  // Modern ATS forms render many fields as ARIA widgets or editable divs, and
  // some inside open shadow roots. These helpers classify them alongside the
  // native controls so every pass (collect / harvest / fill) sees one list.
  function roleOf(el) {
    return el && el.getAttribute ? (el.getAttribute("role") || "") : "";
  }

  function isChoiceEl(el) {
    return !!el && (el.type === "radio" || el.type === "checkbox" ||
      roleOf(el) === "radio" || roleOf(el) === "checkbox" || roleOf(el) === "switch");
  }

  function isComboboxEl(el) {
    if (!el || el.tagName === "SELECT") return false;
    if (roleOf(el) === "combobox") return true;
    return !!(el.getAttribute && el.getAttribute("aria-haspopup") === "listbox");
  }

  function visibleFillField(el) {
    return visible(el, (el.tagName === "SELECT" || isComboboxEl(el)) &&
      (el.closest('[aria-busy="true"]') || /loading/i.test(el.textContent || el.placeholder || "")));
  }

  function isContentEditableEl(el) {
    return !!el && !!el.isContentEditable && !isComboboxEl(el);
  }

  var CANDIDATE_SELECTOR = "input, select, textarea, [contenteditable='true'], [contenteditable='plaintext-only'], [contenteditable=''], " +
    "[role='combobox'], [aria-haspopup='listbox'], [role='radio'], [role='checkbox'], [role='switch'], [role='textbox']";

  function candidateEls() {
    var out = [];
    var seen = new Set();
    var roots = [document];
    var seenRoots = new Set();
    while (roots.length) {
      var root = roots.shift();
      if (!root || seenRoots.has(root)) continue;
      seenRoots.add(root);
      var found = root.querySelectorAll(CANDIDATE_SELECTOR);
      found.forEach(function (el) {
        if (!seen.has(el)) { seen.add(el); out.push(el); }
      });
      var all = root.querySelectorAll("*");
      all.forEach(function (el) {
        if (el.shadowRoot && !seenRoots.has(el.shadowRoot)) roots.push(el.shadowRoot);
      });
    }
    // Deduplicate wrapper controls (e.g. <div role="combobox"><input ...></div>)
    // so we interact with the inner native input instead of double-filling both.
    return out.filter(function (el) {
      if (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA") return true;
      if (isComboboxEl(el)) {
        var inner = el.querySelector && el.querySelector("input, select");
        if (inner && seen.has(inner)) return false;
      }
      return true;
    });
  }

  function allRoots() {
    var roots = [document];
    var seenRoots = new Set(roots);
    var queue = [document];
    while (queue.length) {
      var root = queue.shift();
      root.querySelectorAll("*").forEach(function (el) {
        if (el.shadowRoot && !seenRoots.has(el.shadowRoot)) {
          seenRoots.add(el.shadowRoot);
          roots.push(el.shadowRoot);
          queue.push(el.shadowRoot);
        }
      });
    }
    return roots;
  }

  function elRoot(el) {
    var node = el;
    while (node) {
      if (node.nodeType === 11) return node; // DocumentFragment (shadow root)
      node = node.parentNode;
    }
    return document;
  }

  function domPath(el) {
    var parts = [];
    var node = el;
    while (node && node.parentElement && node.parentElement !== document.body && node.parentElement !== document.documentElement) {
      var parent = node.parentElement;
      parts.unshift(Array.prototype.indexOf.call(parent.children, node));
      node = parent;
    }
    return parts.join(".");
  }

  function choiceGroupFallbackKey(el) {
    var anc = el;
    for (var d = 0; d < 4; d++) {
      anc = anc.parentElement;
      if (!anc) return "";
      var mates = anc.querySelectorAll("input[type='radio'], input[type='checkbox'], [role='radio'], [role='checkbox'], [role='switch']");
      if (mates.length > 1) return "group@" + domPath(anc);
    }
    return "";
  }

  // Open collapsed sections that hide fields (details/summary, aria-expanded
  // toggles inside the form body), and "add another" repeaters whose current
  // entries are all empty. Conservative: never touches nav/header chrome,
  // caps clicks, and is a no-op once everything is expanded.
  var revealClicksDone = new Set();
  function clickableInFormBody(el) {
    if (el.closest("header, nav, aside, [role='navigation'], [role='banner']")) return false;
    if (el.closest("form, main, article, [role='form'], [role='main']")) return true;
    var anc = el;
    for (var d = 0; d < 5 && anc; d++) {
      anc = anc.parentElement;
      if (anc && anc.querySelector && anc.querySelector(CANDIDATE_SELECTOR)) return true;
    }
    return false;
  }

  function safeClick(el) {
    try { el.click(); return true; } catch (e) { return false; }
  }

  function revealCollapsed() {
    var clicks = 0;
    allRoots().forEach(function (root) {
      if (clicks >= 20) return;
      root.querySelectorAll("details:not([open]) > summary").forEach(function (sum) {
        if (clicks >= 20) return;
        var det = sum.parentElement;
        if (!det || revealClicksDone.has(det) || !clickableInFormBody(sum)) return;
        revealClicksDone.add(det);
        if (safeClick(sum)) clicks++;
      });
      root.querySelectorAll("[aria-expanded='false']").forEach(function (el) {
        if (clicks >= 20) return;
        if (el.tagName === "SELECT" || el.tagName === "INPUT") return;
        if (revealClicksDone.has(el) || !clickableInFormBody(el)) return;
        var t = collapseWs(textOf(el));
        var sectionish = /(more|detail|additional|optional|history|experience|education|employment|background|document|show|expand)/i.test(t);
        var anc = el;
        var hasField = false;
        for (var d = 0; d < 4 && anc && !hasField; d++) {
          anc = anc.parentElement;
          if (anc && anc.querySelector && anc.querySelector(CANDIDATE_SELECTOR)) hasField = true;
        }
        if (!sectionish && !hasField) return;
        revealClicksDone.add(el);
        if (safeClick(el)) clicks++;
      });
    });
    return clicks;
  }

  function repeaterIsEmpty(container) {
    var fields = container.querySelectorAll("input, select, textarea, [contenteditable]");
    var any = false;
    for (var i = 0; i < fields.length; i++) {
      any = true;
      var el = fields[i];
      if (el.type === "file" || el.type === "hidden") continue;
      if (isContentEditableEl(el)) { if (collapseWs(textOf(el))) return false; continue; }
      if ((el.type === "checkbox" || el.type === "radio")) { if (el.checked) return false; continue; }
      if (String(el.value || "").trim()) return false;
    }
    return any;
  }

  function revealRepeaters() {
    var clicks = 0;
    allRoots().forEach(function (root) {
      if (clicks >= 5) return;
      root.querySelectorAll("button, [role='button'], input[type='button']").forEach(function (btn) {
        if (clicks >= 5) return;
        if (btn.disabled || revealClicksDone.has(btn) || !clickableInFormBody(btn)) return;
        var t = collapseWs(textOf(btn) || btn.value || "");
        if (!/^add (another|row|entry|member|job|position|education|experience|reference)$/i.test(t)) return;
        var anc = btn;
        var empty = false;
        for (var d = 0; d < 4 && anc && !empty; d++) {
          anc = anc.parentElement;
          if (anc && repeaterIsEmpty(anc)) empty = true;
        }
        if (!empty) return;
        revealClicksDone.add(btn);
        if (safeClick(btn)) clicks++;
      });
    });
    return clicks;
  }

  function revealAll() {
    try { revealCollapsed(); revealRepeaters(); } catch (e) { /* reveal is best-effort */ }
  }

  function comboboxOptions(el) {
    // Options already in the DOM (an open or pre-rendered listbox) without
    // opening the widget during a read-only scrape.
    var listbox = null;
    var controlsId = el.getAttribute && el.getAttribute("aria-controls");
    if (controlsId) listbox = findByIdInRoot(el, controlsId);
    if (!listbox) {
      var anc = el.closest ? el.closest("[role='combobox'], [aria-haspopup='listbox'], div, span, li") : null;
      if (anc) listbox = anc.querySelector ? anc.querySelector("[role='listbox']") : null;
    }
    if (!listbox) return undefined;
    var opts = Array.prototype.map.call(
      listbox.querySelectorAll("[role='option']"),
      function (o) { return collapseWs(textOf(o)); }
    ).filter(Boolean).slice(0, 60);
    return opts.length ? opts : undefined;
  }

  function fieldTypeOf(el) {
    if (el.tagName === "SELECT") return "select";
    if (isContentEditableEl(el)) return "textarea";
    if (isComboboxEl(el)) return "combobox";
    if (isChoiceEl(el)) return roleOf(el) || (el.type || "").toLowerCase();
    return (el.type || "").toLowerCase();
  }

  function collectFields() {
    revealAll();
    var fields = [];
    var els = candidateEls();
    els.forEach(function (el, idx) {
      if (!visibleFillField(el)) return;
      if (el.getAttribute && el.getAttribute("contenteditable") === "false") return;
      var isChoice = isChoiceEl(el);
      var groupLabel = groupLabelFor(el);
      var type = fieldTypeOf(el);
      fields.push({
        tag: el.tagName.toLowerCase(),
        type: type,
        // For radios/checkboxes `label` is the OPTION ("Yes", "UPS",
        // "Construction"); the governing question is in `groupLabel`.
        label: isChoice ? labelFor(el) : (humanLabelFor(el) || prettyName(el)),
        groupLabel: groupLabel,
        section: nameFieldHints(el).section,
        groupKey: groupKeyFor(el, idx, groupLabel),
        context: contextFor(el),
        name: el.name || "",
        id: el.id || "",
        autocomplete: (el.getAttribute && el.getAttribute("autocomplete")) || "",
        placeholder: (el.getAttribute && el.getAttribute("placeholder")) || "",
        pattern: (el.getAttribute && el.getAttribute("pattern")) || "",
        maxLength: (el.maxLength && el.maxLength > 0 && el.maxLength < 500) ? el.maxLength : undefined,
        options: el.tagName === "SELECT"
          ? Array.prototype.map.call(el.options, function (o) { return o.text.trim(); }).filter(Boolean).slice(0, 60)
          : (type === "combobox" ? comboboxOptions(el) : undefined)
      });
    });
    return fields;
  }

  // Current on-page values, keyed by the same stable groupKey used for saved
  // answers. This is how answers the user typed/picked on the page itself are
  // remembered and reused later. Sensitive, password, and file fields are
  // never harvested. A select is only harvested when a non-first option is
  // selected (a first-option default is not evidence the user chose it), and
  // a choice group only when something in it is actually checked.
  function isCheckedEl(el) {
    if (el.type === "radio" || el.type === "checkbox") return !!el.checked;
    var role = roleOf(el);
    if (role === "radio" || role === "checkbox" || role === "switch") {
      return el.getAttribute("aria-checked") === "true";
    }
    return false;
  }

  function collectFieldValues() {
    var values = {};
    var els = candidateEls();
    var choiceDone = {};
    els.forEach(function (el, idx) {
      if (!visible(el)) return;
      if (pageAnswers.has(el) || el.type === "password" || el.type === "file" || el.type === "hidden") return;
      var isChoice = isChoiceEl(el);
      var groupLabel = groupLabelFor(el);
      var display = isChoice ? labelFor(el) : (humanLabelFor(el) || labelFor(el));
      if (Core.isSensitiveLabel && (Core.isSensitiveLabel(display) || Core.isSensitiveLabel(groupLabel))) return;
      var key = groupKeyFor(el, idx, groupLabel);
      if (isChoice) {
        if (choiceDone[key]) return;
        choiceDone[key] = true;
        var picked = [];
        els.forEach(function (mate, midx) {
          if (!isChoiceEl(mate) || !isCheckedEl(mate)) return;
          if (groupKeyFor(mate, midx, groupLabelFor(mate)) !== key) return;
          var t = collapseWs(labelFor(mate));
          if (t && picked.indexOf(t) < 0) picked.push(t);
        });
        if (picked.length) values[key] = picked.join(", ");
        return;
      }
      if (el.tagName === "SELECT") {
        if (el.selectedIndex > 0 && el.options[el.selectedIndex]) {
          var selText = collapseWs(el.options[el.selectedIndex].text || "");
          if (selText) values[key] = selText;
        }
        return;
      }
      var v = "";
      if (isContentEditableEl(el)) v = collapseWs(textOf(el));
      else if (isComboboxEl(el)) v = String(el.value || el.getAttribute("aria-valuetext") || "").trim();
      else v = String(el.value || "").trim();
      if (v) values[key] = v;
    });
    return values;
  }

  function normFocusText(s) {
    s = collapseWs(s);
    if (!s) return "";
    return Core.norm ? Core.norm(s) : s.toLowerCase();
  }

  function scoreFocusCandidate(el, query) {
    var qName = query.name || "";
    var qId = query.elId || "";
    var qQuestion = normFocusText(query.question || "");
    var qGroup = normFocusText(query.groupLabel || "");
    var qLabel = normFocusText(query.label || "");
    var qType = String(query.fieldType || "").toLowerCase();
    var elType = fieldTypeOf(el);
    var sameType = !qType || elType === qType ||
      (qType === "text" && (elType === "text" || elType === "email" || elType === "tel" || elType === "url" || elType === "number" || elType === "search"));

    var score = 0;
    if (qId && el.id && el.id === qId) score += 50;
    if (qName && el.name && el.name === qName) score += 40;

    var eHuman = normFocusText(humanLabelFor(el));
    var eGroup = normFocusText(groupLabelFor(el));
    var eLabel = normFocusText(labelFor(el));
    var ePretty = normFocusText(prettyName(el));

    if (qGroup && eGroup && eGroup === qGroup) score += 35;
    else if (qQuestion && (eHuman === qQuestion || eGroup === qQuestion || eLabel === qQuestion)) score += 30;
    else if (qLabel && (eLabel === qLabel || eHuman === qLabel || ePretty === qLabel)) score += 25;
    else if (qQuestion && ((eHuman && eHuman.indexOf(qQuestion) >= 0) || (eGroup && eGroup.indexOf(qQuestion) >= 0) ||
        (eHuman && eHuman.length >= 4 && qQuestion.indexOf(eHuman) >= 0))) score += 15;

    if (score > 0 && sameType) score += 10;
    return score;
  }

  function highlightAndFocus(el, focusEl) {
    var target = el;
    var fTarget = focusEl || el;
    var saved = {
      el: target,
      outline: (target.style && target.style.outline) || "",
      outlineOffset: (target.style && target.style.outlineOffset) || ""
    };
    try { target.scrollIntoView({ block: "center" }); } catch (e) { /* noop */ }
    if (target.style) {
      target.style.outline = "3px solid #1f4fd6";
      target.style.outlineOffset = "2px";
    }
    window.__reziRebuiltHighlighted = saved;
    try {
      if (fTarget && typeof fTarget.focus === "function") fTarget.focus({ preventScroll: true });
    } catch (e) {
      try { if (fTarget && typeof fTarget.focus === "function") fTarget.focus(); } catch (e2) { /* unfocusable */ }
    }
    return true;
  }

  // Scroll to and highlight the (first) field of the group with this key, so
  // the user can fill that one field on the page themselves. Falls back to
  // label/name/id matching if the page re-rendered and shifted the key.
  function focusField(query) {
    var q = typeof query === "string" ? { groupKey: query } : (query || {});
    var groupKey = String(q.groupKey || "");
    var prev = window.__reziRebuiltHighlighted;
    if (prev && prev.el && prev.el.style) {
      try {
        prev.el.style.outline = prev.outline;
        prev.el.style.outlineOffset = prev.outlineOffset;
      } catch (e) { /* detached */ }
    }
    var els = candidateEls();
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!visible(el)) continue;
      if (groupKeyFor(el, i, groupLabelFor(el)) === groupKey) {
        return highlightAndFocus(el, el);
      }
    }
    var bestEl = null;
    var bestScore = 0;
    for (var j = 0; j < els.length; j++) {
      var cand = els[j];
      if (!visible(cand)) continue;
      var sc = scoreFocusCandidate(cand, q);
      if (sc > bestScore) { bestScore = sc; bestEl = cand; }
    }
    if (bestEl && bestScore >= 25) return highlightAndFocus(bestEl, bestEl);

    // Fallback for custom-styled controls whose native input is hidden behind
    // a visible <label>.
    for (var k = 0; k < els.length; k++) {
      var hid = els[k];
      if (hid.disabled || hid.type === "hidden") continue;
      var visTarget = visible(hid) ? hid : ((hid.id && findLabelForId(hid, hid.id)) || hid.closest("label"));
      if (!visTarget || !visible(visTarget)) continue;
      if (groupKeyFor(hid, k, groupLabelFor(hid)) === groupKey || scoreFocusCandidate(hid, q) >= 25) {
        return highlightAndFocus(visTarget, hid);
      }
    }
    return false;
  }

  function setValue(el, value) {
    if (el.tagName === "TEXTAREA") {
      var taSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      taSetter.call(el, value);
    } else {
      var inSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      inSetter.call(el, value);
    }
    el.dispatchEvent(new InputEvent("input", { bubbles: true, data: value }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  }

  function findComboboxOptions(el) {
    var out = [];
    var seen = new Set();
    function addFrom(listbox) {
      if (!listbox) return;
      var items = listbox.querySelectorAll("[role='option']");
      if (!items.length) items = listbox.querySelectorAll("[role='menuitem'], li[data-value], .select__option");
      items.forEach(function (o) {
        if (!seen.has(o)) { seen.add(o); out.push(o); }
      });
    }
    var root = elRoot(el);
    var controlsId = el.getAttribute ? el.getAttribute("aria-controls") : null;
    if (controlsId) {
      controlsId.split(/\s+/).forEach(function (id) { addFrom(findByIdInRoot(el, id)); });
    } else {
      var lists = Array.from(root.querySelectorAll("[role='listbox']")).filter(function (lb) { return visible(lb); });
      if (lists.length === 1) addFrom(lists[0]);
    }
    return out.filter(function (opt) { return visible(opt) && opt.getAttribute("aria-disabled") !== "true"; });
  }

  function openCombobox(el) {
    try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) { /* noop */ } }
    try {
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
      el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    } catch (e0) { /* noop */ }
    safeClick(el);
    try {
      el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown", code: "ArrowDown" }));
      el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "ArrowDown", code: "ArrowDown" }));
    } catch (e3) { /* synthetic keys are best-effort */ }
  }

  function nameFieldHints(el) {
    var section = el.closest("fieldset");
    var legend = section && section.querySelector("legend");
    return { name: el.name, elId: el.id, autocomplete: el.getAttribute("autocomplete") || "",
      section: legend ? textOf(legend) : "" };
  }

  function resolveComboboxAnswer(el, profile, answers, idx) {
    var groupLabel = groupLabelFor(el);
    var groupKey = groupKeyFor(el, idx, groupLabel);
    var humanLabel = humanLabelFor(el);
    var personalName = Core.resolveNameField(humanLabel || labelFor(el), profile, answers, nameFieldHints(el));
    if (personalName !== undefined) return personalName;
    function clean(v) {
      if (v == null) return null;
      var s = String(v).trim();
      return (!s || /^\[add[:\]]/i.test(s)) ? null : s;
    }
    function byKey(cand) {
      if (!cand) return null;
      if (Object.prototype.hasOwnProperty.call(answers, cand)) return clean(answers[cand]);
      return Core.matchField ? clean(Core.matchField(cand, {}, answers)) : null;
    }
    return byKey(groupKey) || byKey(humanLabel) || byKey(groupLabel) ||
      (Core.matchField ? clean(Core.matchField(humanLabel || groupLabel || "", profile, {})) : null) ||
      (Core.matchField ? clean(Core.matchField(humanLabel || groupLabel || "", profile, answers)) : null);
  }

  async function fillComboboxAsync(el, profile, answers, idx, isCancelled, prefetchedAnswer) {
    var displayLabel = humanLabelFor(el) || labelFor(el) || prettyName(el);
    var answer = prefetchedAnswer != null ? prefetchedAnswer : resolveComboboxAnswer(el, profile, answers, idx);
    if (!answer) return { label: displayLabel, skipped: "no-answer" };
    var deadline = Date.now() + 6000;
    var search = null;
    var original = "";
    var labels = [];
    var seenLabels = new Set();
    var clicked = null;
    var selectedText = "";
    var opened = false;
    while (Date.now() < deadline && el.isConnected && !(isCancelled && isCancelled())) {
      if (el.disabled || el.getAttribute("aria-disabled") === "true" || el.closest('[aria-busy="true"]')) {
        await delay(150);
        continue;
      }
      if (!opened) {
        if (el.getAttribute("aria-expanded") !== "true") openCombobox(el);
        opened = true;
      }
      var opts = findComboboxOptions(el);
      labels = opts.map(function (opt) { return collapseWs(textOf(opt)); });
      labels.forEach(function (label) { if (label && seenLabels.size < 60) seenLabels.add(label); });
      if (clicked) {
        var committed = clicked.getAttribute("aria-selected") === "true" ||
          (el.getAttribute("aria-expanded") === "false" &&
            ((el.value === selectedText && !opts.length) ||
              collapseWs(textOf(el)) === selectedText));
        if (committed) return { label: displayLabel, filled: true, value: selectedText };
      } else {
        var match = Core.dropdownMatch(answer, labels, displayLabel);
        if (match >= 0 && el.getAttribute("aria-busy") !== "true") {
          clicked = opts[match];
          selectedText = labels[match];
          safeClick(clicked);
        } else if (!search) {
          var popup = findByIdInRoot(el, el.getAttribute("aria-controls") || "");
          search = el.tagName === "INPUT" ? el : el.querySelector("input") || (popup && popup.querySelector("input"));
          if (search && !search.readOnly) {
            original = search.value;
            // Search input only. Blur/change may close an asynchronous menu.
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(search, answer);
            search.dispatchEvent(new Event("input", { bubbles: true }));
          } else search = null;
        }
      }
      await delay(150);
    }
    if (!clicked && search && search.value === answer && original !== answer) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(search, original);
      search.dispatchEvent(new Event("input", { bubbles: true }));
    }
    return { label: displayLabel, skipped: clicked ? "verify-failed" : "no-matching-option", options: Array.from(seenLabels) };

  }

  function fillOne(el, profile, answers, idx) {
    profile = profile || {};
    answers = answers || {};
    var isChoice = isChoiceEl(el);
    var optionLabel = labelFor(el);
    var humanLabel = isChoice ? "" : humanLabelFor(el);
    var groupLabel = groupLabelFor(el);
    var groupKey = groupKeyFor(el, idx, groupLabel);
    var displayLabel = isChoice
      ? (groupLabel && plausibleText(groupLabel) && groupLabel !== optionLabel
          ? groupLabel + " — " + optionLabel
          : (optionLabel || prettyName(el)))
      : (humanLabel || optionLabel || prettyName(el));

    if (el.tagName === "INPUT" && el.type === "password") return { label: displayLabel, skipped: "password-never-filled" };
    if (el.tagName === "INPUT" && el.type === "file") return { label: displayLabel, skipped: "file-attach-yourself" };
    if (Core.isSensitiveLabel && (Core.isSensitiveLabel(displayLabel) || Core.isSensitiveLabel(groupLabel))) {
      return { label: displayLabel, skipped: "sensitive-never-filled" };
    }
    if (el.readOnly) return { label: displayLabel, skipped: "read-only" };
    var supportedCustom = isChoiceEl(el) || isComboboxEl(el) || isContentEditableEl(el);
    if (!supportedCustom && el.tagName !== "INPUT" && el.tagName !== "SELECT" && el.tagName !== "TEXTAREA") {
      return { label: displayLabel, skipped: "unsupported-control" };
    }

    function cleanAnswer(v) {
      if (v == null) return null;
      var s = String(v).trim();
      if (!s || /^\[add[:\]]/i.test(s)) return null;
      return s;
    }

    // Saved-answer lookup only (no profile fallback): exact stable-key hit,
    // else Core.matchField's fuzzy key match against the answers map.
    function answerByKey(candidate) {
      if (!candidate) return null;
      if (Object.prototype.hasOwnProperty.call(answers, candidate)) return cleanAnswer(answers[candidate]);
      return Core.matchField ? cleanAnswer(Core.matchField(candidate, {}, answers)) : null;
    }

    var fieldHints = {
      autocomplete: (el.getAttribute && el.getAttribute("autocomplete")) || "",
      inputType: fieldTypeOf(el),
      maxLength: el.maxLength
    };

    // Profile-only lookup: profile regex rules applied to a question/label
    // (e.g. a "sponsorship?" groupLabel -> profile.sponsorship).
    function profileByLabel(candidate) {
      if (!candidate || !Core.matchField) return null;
      return cleanAnswer(Core.matchField(candidate, profile, {}, fieldHints));
    }

    var personalName = isChoice ? undefined :
      Core.resolveNameField(displayLabel, profile, answers, nameFieldHints(el));
    if (isChoice) {
      // Order matters: an answer stored for the whole group beats profile
      // inference from the group question, which beats legacy per-option
      // answers. The OPTION text alone is never matched against the profile
      // (that is how "Mobile Hotspot" used to be filled with a phone number).
      var answer = answerByKey(groupKey);
      var fromOption = false;
      if (!answer) answer = answerByKey(groupLabel);
      if (!answer) answer = profileByLabel(groupLabel);
      if (!answer) answer = answerByKey(humanLabel);
      if (!answer) { answer = answerByKey(optionLabel); fromOption = !!answer; }
      if (!answer) return { label: displayLabel, skipped: "no-answer" };

      var ansNorm = Core.norm ? Core.norm(answer) : String(answer).toLowerCase();
      var isYesAns = /^(yes|y|true)$/.test(ansNorm);
      var isNoAns = /^(no|n|false)$/.test(ansNorm);
      function contains(hay, needle) {
        return Core.containsPhrase ? Core.containsPhrase(hay, needle) : (hay && needle && hay.indexOf(needle) >= 0);
      }
      function optionMatches(mate, mateLabel) {
        var mNorm = Core.norm ? Core.norm(mateLabel) : String(mateLabel).toLowerCase();
        var mVal = mate.value && /[a-z]/i.test(mate.value)
          ? (Core.norm ? Core.norm(mate.value) : String(mate.value).toLowerCase())
          : "";
        return (
          (isYesAns && /^(yes|y|true)$/.test(mNorm)) ||
          (isNoAns && /^(no|n|false)$/.test(mNorm)) ||
          (mNorm && contains(ansNorm, mNorm)) ||
          (mVal && mVal !== mNorm && contains(ansNorm, mVal))
        );
      }
      var matches =
        optionMatches(el, optionLabel) ||
        // Legacy per-option answers stored as "Yes" for this very option.
        (el.type === "checkbox" && fromOption && isYesAns);
      if (matches) {
        if (el.tagName === "INPUT") {
          if (!el.checked) {
            // A real click fires the click/input/change sequence frameworks
            // listen for; setting .checked alone is ignored by some of them.
            try { el.click(); } catch (e) { el.checked = true; }
            if (!el.checked) el.checked = true;
          }
        } else if (el.getAttribute("aria-checked") !== "true") {
          safeClick(el);
          el.dispatchEvent(new InputEvent("input", { bubbles: true }));
        }
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return { label: displayLabel, filled: true, value: answer };
      }
      // The group answer matched a sibling option, so this option was
      // deliberately not selected -- not a field the user must do by hand.
      // Only if NO option in the group matches is the answer unusable.
      var all = candidateEls();
      var anyMateMatches = false;
      for (var m = 0; m < all.length && !anyMateMatches; m++) {
        var mate = all[m];
        if (mate === el || !isChoiceEl(mate)) continue;
        if (groupKeyFor(mate, m, groupLabelFor(mate)) !== groupKey) continue;
        if (optionMatches(mate, labelFor(mate))) anyMateMatches = true;
      }
      return { label: displayLabel, skipped: anyMateMatches ? "not-selected" : "no-matching-option" };
    }

    if (el.tagName === "SELECT") {
      var selAnswer = personalName !== undefined ? personalName :
        answerByKey(groupKey) ||
        answerByKey(humanLabel) ||
        answerByKey(groupLabel) ||
        profileByLabel(humanLabel || groupLabel) ||
        (Core.matchField ? cleanAnswer(Core.matchField(displayLabel, profile, answers)) : null);
      if (!selAnswer) return { label: displayLabel, skipped: "no-answer" };
      var available = Array.from(el.options).filter(function (opt) {
        return opt.value && !opt.matches(":disabled") && !opt.hidden;
      });
      var labels = available.map(function (opt) { return opt.text; });
      var index = Core.dropdownMatch(selAnswer, labels, displayLabel);
      if (index >= 0 && !el.disabled && !el.closest('[aria-busy="true"]')) {
        el.selectedIndex = available[index].index;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return { label: displayLabel, filled: true, value: labels[index] };
      }
      return { label: displayLabel, skipped: "no-matching-option", options: labels };

    }

    var value = personalName !== undefined ? personalName :
      answerByKey(groupKey) ||
      answerByKey(el.id) ||
      answerByKey(humanLabel) ||
      answerByKey(groupLabel) ||
      profileByLabel(humanLabel || groupLabel) ||
      (Core.matchField ? cleanAnswer(Core.matchField(displayLabel, profile, answers, fieldHints)) : null);
    if (!value) return { label: displayLabel, skipped: "no-answer" };
    if (Core.formatValueForInput) value = Core.formatValueForInput(value, fieldHints);
    if (!value) return { label: displayLabel, skipped: "no-answer" };
    if (isContentEditableEl(el)) {
      try { el.focus(); } catch (e) { /* noop */ }
      var sel = null;
      try { sel = window.getSelection(); if (sel) { sel.selectAllChildren(el); } } catch (e2) { sel = null; }
      var inserted = false;
      try { inserted = !!document.execCommand && document.execCommand("insertText", false, value); } catch (e3) { inserted = false; }
      if (!inserted) {
        el.textContent = value;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, data: value }));
      }
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { label: displayLabel, filled: true, value: value };
    }
    setValue(el, value);
    return { label: displayLabel, filled: true, value: value };
  }

  var pageAnswers = new WeakMap();
  document.addEventListener("input", function (event) {
    if (event.isTrusted) pageAnswers.delete(event.target);
  }, true);

  async function fillForm(profile, answers, onceAnswers) {
    var filled = [];
    var verified = [];
    var skipped = [];
    var els = candidateEls();
    for (var idx = 0; idx < els.length; idx++) {
      var el = els[idx];
      if (!visibleFillField(el)) continue;
      var key = groupKeyFor(el, idx, groupLabelFor(el));
      if (Object.prototype.hasOwnProperty.call(onceAnswers || {}, key)) pageAnswers.set(el, onceAnswers[key]);
      else if (Object.prototype.hasOwnProperty.call(answers || {}, key)) pageAnswers.delete(el);
      var r = await fillFieldAsync(el, profile || {}, answers || {}, idx, key);
      if (r.filled) { filled.push(r.label || key); verified.push(key); }
      else skipped.push({ id: key, label: r.label || key, reason: r.skipped, options: r.options });
    }
    // Deliberately no button clicks: the user reviews and presses Next/Submit.
    return { filled: filled, verified: verified, skipped: skipped };
  }

  // ---- Fill session -----------------------------------------------------------
  // A long-lived, per-frame fill session (the panel orchestrates): fields are
  // filled one at a time with scroll/focus, read-back verification and one
  // retry; new fields appearing mid-session are reported to the panel and
  // filled as answers stream in (FILL_MORE) until the panel ends the session.
  // The one-shot FILL_FORM above stays for the manual panel flows.
  function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  var lastKeyAt = 0;
  document.addEventListener("keydown", function (e) { if (e.isTrusted) lastKeyAt = Date.now(); }, true);
  document.addEventListener("pointerdown", function (e) { if (e.isTrusted) lastKeyAt = Date.now(); }, true);

  function sendPanelMsg(obj) {
    try { chrome.runtime.sendMessage(obj, function () { void chrome.runtime.lastError; }); } catch (e) { /* panel closed */ }
  }

  function snapshotOf(el) {
    var snap = { value: "", checked: false, ariaChecked: null, text: "", selectedText: "" };
    try { snap.value = el.value != null ? String(el.value) : ""; } catch (e) { snap.value = ""; }
    try {
      var role0 = el.getAttribute ? (el.getAttribute("role") || "") : "";
      var choice0 = el.type === "checkbox" || el.type === "radio" || role0 === "checkbox" || role0 === "radio" || role0 === "switch";
      snap.checked = choice0 ? el.checked === true : undefined;
    } catch (e) { snap.checked = undefined; }
    try { snap.ariaChecked = el.getAttribute ? el.getAttribute("aria-checked") : null; } catch (e) { snap.ariaChecked = null; }
    try {
      if (el.tagName === "SELECT") {
        var opt = el.options && el.selectedIndex >= 0 ? el.options[el.selectedIndex] : null;
        snap.selectedText = opt ? collapseWs(opt.text || "") : "";
        snap.text = snap.selectedText;
      } else if (isChoiceEl(el)) {
        snap.text = collapseWs(labelFor(el));
      } else if (isContentEditableEl(el)) {
        snap.value = collapseWs(textOf(el));
        snap.text = snap.value;
      } else if (isComboboxEl(el)) {
        var vt = el.getAttribute ? el.getAttribute("aria-valuetext") : null;
        if (vt && !snap.value) snap.value = vt;
        snap.text = snap.value;
        var ad = el.getAttribute ? el.getAttribute("aria-activedescendant") : null;
        if (ad) {
          var adEl = null;
          try { adEl = elRoot(el).querySelector("#" + CSS.escape(ad)); } catch (e) { adEl = null; }
          if (!adEl) adEl = document.getElementById(ad);
          if (adEl) snap.text = collapseWs(textOf(adEl));
        }
      } else {
        snap.text = snap.value;
      }
    } catch (e) { /* leaving defaults */ }
    return snap;
  }

  function prepareField(el) {
    try { el.scrollIntoView({ block: "center", behavior: "auto" }); } catch (e) { /* already in view */ }
    if (!isChoiceEl(el)) {
      try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) { /* unfocusable */ } }
    }
  }

  async function fillFieldAsync(el, profile, answers, idx, key, isCancelled) {
    if (isCancelled && isCancelled()) return { label: key, skipped: "cancelled" };
    if (pageAnswers.has(el)) answers = Object.assign({}, answers, { [key]: pageAnswers.get(el) });
    if (Core.isSensitiveLabel([humanLabelFor(el), groupLabelFor(el), el.name, el.id].join(" "))) {
      return { label: key, skipped: "sensitive-never-filled" };
    }
    if (isComboboxEl(el)) {
      var cbAns = resolveComboboxAnswer(el, profile, answers, idx);
      if (!cbAns) {
        return { label: humanLabelFor(el) || labelFor(el) || prettyName(el), skipped: "no-answer" };
      }
      prepareField(el);
      await delay(60);
      if (isCancelled && isCancelled()) return { label: key, skipped: "cancelled" };
      return fillComboboxAsync(el, profile, answers, idx, isCancelled, cbAns);
    }
    prepareField(el);
    await delay(60);
    if (isCancelled && isCancelled()) return { label: key, skipped: "cancelled" };
    var r = fillOne(el, profile, answers, idx);
    var deadline = Date.now() + 6000;
    while (el.tagName === "SELECT" && r.skipped === "no-matching-option" && Date.now() < deadline && el.isConnected) {
      await delay(150);
      if (isCancelled && isCancelled()) return { label: key, skipped: "cancelled" };
      r = fillOne(el, profile, answers, idx);
    }
    if (!r.filled) return r;
    if (el.tagName === "SELECT") {
      await delay(150);
      var selected = el.options[el.selectedIndex];
      return el.isConnected && selected && selected.text === r.value ? r : { label: key, skipped: "verify-failed" };
    }
    // Read back: did the value actually stick? Frameworks sometimes revert a
    // set their state never saw. One retry with a different strategy. A
    // node the page has since remounted (detached) never counts as filled,
    // even though its detached value trivially matches.
    for (var attempt = 0; attempt < 4; attempt++) {
      await delay(110);
      if (isCancelled && isCancelled()) return { label: r.label, skipped: "cancelled" };
      if (el.isConnected && Core.snapshotMatchesAnswer && Core.snapshotMatchesAnswer(r.value, snapshotOf(el))) return r;
    }
    try {
      if (el.tagName === "SELECT") {
        r = fillOne(el, profile, answers, idx);
      } else if (el.type === "checkbox" || el.type === "radio") {
        if (!el.checked) { try { el.click(); } catch (e2) { el.checked = true; } }
        if (!el.checked) el.checked = true;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        // If the node we filled was remounted away, fill its replacement.
        var curItem = key ? scanFieldEls().filter(function (s) { return s.key === key; })[0] : null;
        var remounted = curItem && curItem.el !== el;
        if (remounted) el = curItem.el;
        try { el.focus({ preventScroll: true }); } catch (e3) { /* noop */ }
        if (remounted && !isContentEditableEl(el)) {
          setValue(el, r.value);
        } else {
          var inserted = false;
          try {
            if (isContentEditableEl(el)) {
              var selNow = window.getSelection();
              if (selNow) selNow.selectAllChildren(el);
            } else if (el.select) {
              el.select();
            }
            inserted = !!document.execCommand && document.execCommand("insertText", false, r.value == null ? "" : String(r.value));
          } catch (e4) { inserted = false; }
          if (!inserted) setValue(el, r.value);
        }
        el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "a" }));
        el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "a" }));
      }
    } catch (e5) { /* fall through to re-verify */ }
    if (el.isConnected && Core.snapshotMatchesAnswer && Core.snapshotMatchesAnswer(r.value, snapshotOf(el))) return r;
    await delay(150);
    if (el.isConnected && Core.snapshotMatchesAnswer && Core.snapshotMatchesAnswer(r.value, snapshotOf(el))) return r;
    return { label: r.label, skipped: "verify-failed", value: r.value };
  }

  var RETRYABLE = { "no-answer": true, "no-matching-option": true, "verify-failed": true };
  var fillSession = null;
  var hudEl = null;

  function showHud(text) {
    try {
      if (!hudEl || !hudEl.isConnected) {
        hudEl = document.createElement("div");
        hudEl.id = "__reziRebuiltHud";
        hudEl.style.cssText = "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:2147483647;background:#1f4fd6;color:#fff;font:600 13px/1.3 system-ui,sans-serif;padding:9px 14px;border-radius:999px;box-shadow:0 8px 24px rgba(0,0,0,.35);display:flex;gap:10px;align-items:center;max-width:92vw";
        var stop = document.createElement("button");
        stop.type = "button";
        stop.textContent = "Stop";
        stop.style.cssText = "background:#fff;color:#1f4fd6;border:0;border-radius:999px;padding:4px 10px;font:700 12px system-ui,sans-serif;cursor:pointer";
        stop.addEventListener("pointerdown", function (e) { e.stopPropagation(); });
        stop.addEventListener("click", function (e) { e.stopPropagation(); cancelFillSession("stopped"); });
        hudEl.appendChild(stop);
        document.documentElement.appendChild(hudEl);
      }
      var span = hudEl.querySelector("span");
      if (!span) { span = document.createElement("span"); hudEl.insertBefore(span, hudEl.firstChild); }
      span.textContent = text;
    } catch (e) { /* HUD is progressive enhancement only */ }
  }

  function hideHud() {
    try { if (hudEl && hudEl.parentNode) hudEl.parentNode.removeChild(hudEl); } catch (e) { /* noop */ }
    hudEl = null;
  }

  function scanFieldEls() {
    var all = candidateEls();
    var out = [];
    all.forEach(function (el, idx) {
      if (!visibleFillField(el)) return;
      var key = groupKeyFor(el, idx, groupLabelFor(el));
      // Share answers by group, but track each option as its own DOM target.
      var target = JSON.stringify(isChoiceEl(el) ? [key, fieldTypeOf(el), el.value, labelFor(el)] : [key]);
      out.push({ el: el, idx: idx, key: key, target: target });
    });
    return out;
  }

  function sessionProgress(sess) {
    var msg = {
      type: "REZI_FILL_PROGRESS", sessionId: sess.id,
      processed: sess.processed, total: sess.total,
      filled: sess.filled.length, skipped: sess.skipped.length,
      current: sess.currentLabel || ""
    };
    sendPanelMsg(msg);
    showHud("Filling… " + sess.processed + "/" + (sess.total || 0) +
      (sess.currentLabel ? " — " + sess.currentLabel : ""));
  }

  function wakeSession(sess) {
    if (sess && sess.wake) { var w = sess.wake; sess.wake = null; w(); }
  }

  async function waitPersonIdle(sess) {
    // Pause while the user is actively typing/clicking elsewhere on the page,
    // so the session never fights them for a field (bounded, then proceed).
    for (var i = 0; i < 16 && !sess.cancelled; i++) {
      if (Date.now() - lastKeyAt >= 1200) return;
      await delay(150);
    }
  }

  function enqueueEl(sess, item) {
    for (var i = 0; i < sess.queue.length; i++) if (sess.queue[i].el === item.el) return;
    sess.queue.push(item);
    if (sess.queue.length + sess.processed > sess.total) sess.total = sess.queue.length + sess.processed;
  }

  async function processItem(sess, item) {
    // The page may have re-rendered since this item was queued (Ashby/React
    // remounts fields): fill the node that is in the DOM now, not a stale one.
    var fields = scanFieldEls();
    var current = fields.find(function (field) { return field.el === item.el; }) ||
      fields.find(function (field) { return field.target === item.target; });
    if (current) item = current;
    else if (!item.el.isConnected) {
      sess.processed++;
      sess.retryKeys[item.key] = { id: item.key, label: item.key, reason: "no-answer" };
      sessionProgress(sess);
      return;
    }
    if (!isChoiceEl(item.el) && (sess.attempts[item.key] || 0) >= 2) return;
    if (sess.filledKeys[item.key] && !isChoiceEl(item.el) &&
        sess.filledEls && sess.filledEls[item.key] === item.el) return;
    await waitPersonIdle(sess);
    if (sess.cancelled) return;
    if (!isChoiceEl(item.el)) sess.attempts[item.key] = (sess.attempts[item.key] || 0) + 1;
    sess.currentLabel = item.key;
    var r;
    try {
      r = await fillFieldAsync(item.el, sess.profile, sess.answers, item.idx, item.key, function () { return sess.cancelled; });
    } catch (e) {
      r = { label: item.key, skipped: "error" };
    }
    if (sess.cancelled) return;
    sess.processed++;
    if (r.filled) {
      var alreadyFilled = !!sess.filledKeys[item.key];
      sess.filledKeys[item.key] = true;
      if (!sess.filledEls) sess.filledEls = {};
      sess.filledEls[item.key] = item.el;
      if (sess.retryKeys[item.key]) delete sess.retryKeys[item.key];
      if (!alreadyFilled) sess.filled.push(r.label || item.key);
      if (isChoiceEl(item.el) || item.el.tagName === "SELECT" || isComboboxEl(item.el)) {
        scanForNew(sess, false);
      }
    } else if (RETRYABLE[r.skipped]) {
      sess.retryKeys[item.key] = { id: item.key, options: r.options, label: r.label || item.key, reason: r.skipped };
    } else {
      sess.skipped.push({ label: r.label || item.key, reason: r.skipped || "skipped" });
      if (sess.retryKeys[item.key]) delete sess.retryKeys[item.key];
    }
    sess.currentLabel = "";
    sessionProgress(sess);
  }

  function scanForNew(sess, initial) {
    var scanned = scanFieldEls();
    var fresh = [];
    var replaced = [];
    scanned.forEach(function (item) {
      var previous = sess.elByTarget[item.target];
      if (!previous) {
        sess.elByTarget[item.target] = item.el;
        fresh.push(item);
      } else if (previous !== item.el) {
        sess.elByTarget[item.target] = item.el;
        // Same question, new DOM node (framework remounted the field):
        // refill only if we haven't already hit the per-key attempt/remount cap,
        // so a framework that remounts on every failed fill cannot loop forever.
        var remountCount = (sess.remounts[item.target] || 0) + 1;
        var attemptCount = sess.attempts[item.key] || 0;
        if (remountCount <= 2 && attemptCount < 2) {
          sess.remounts[item.target] = remountCount;
          replaced.push(item);
        }
      }
    });
    if (!fresh.length && !replaced.length) return;
    fresh.concat(replaced).forEach(function (item) { enqueueEl(sess, item); });
    if (!initial && fresh.length) {
      var freshKeys = {};
      fresh.forEach(function (item) { freshKeys[item.key] = true; });
      var fields = collectFields().filter(function (f) { return freshKeys[f.groupKey]; });
      sendPanelMsg({ type: "REZI_NEW_FIELDS", sessionId: sess.id, fields: fields });
    }
  }

  async function runFillSession(sess) {
    // Sessions also run in frames that have no fields yet (late-rendered
    // embedded forms); staying HUD-less there until something is queued.
    if (sess.queue.length) showHud("Filling… 0/" + sess.total);
    var idleDeadline = Date.now() + 90000;
    while (!sess.cancelled) {
      if (sess.queue.length) {
        var item = sess.queue.shift();
        await processItem(sess, item);
        continue;
      }
      if (sess.ending) break;
      sendPanelMsg({ type: "REZI_FILL_IDLE", sessionId: sess.id, filled: sess.filled.length, skipped: sess.skipped.length });
      if (Date.now() > idleDeadline) break;
      await new Promise(function (resolve) {
        sess.wake = resolve;
        setTimeout(function () { if (sess.wake === resolve) { sess.wake = null; resolve(); } }, 45000);
      });
    }
    if (sess.observer) { try { sess.observer.disconnect(); } catch (e) { /* noop */ } sess.observer = null; }
    // One last scan on a clean end: catch fields that rendered just before END.
    if (!sess.cancelled && sess.ending) {
      scanForNew(sess, true);
      while (sess.queue.length && !sess.cancelled) {
        await processItem(sess, sess.queue.shift());
      }
    }
    var skipped = sess.skipped.slice();
    Object.keys(sess.retryKeys).forEach(function (k) {
      skipped.push(sess.retryKeys[k]);
    });
    var result = { filled: sess.filled, verified: Object.keys(sess.filledKeys), skipped: skipped };
    sendPanelMsg({ type: "REZI_FILL_RESULT", sessionId: sess.id, result: result, cancelled: !!sess.cancelled });
    hideHud();
    if (fillSession === sess) fillSession = null;
    return result;
  }

  function startFillSession(msg) {
    if (fillSession) cancelFillSession("restarted");
    var sess = {
      id: String(msg.sessionId || ("fill_" + Date.now())),
      profile: msg.profile || {},
      answers: msg.answers || {},
      cancelled: false, ending: false,
      filled: [], skipped: [], queue: [],
      filledKeys: {}, retryKeys: {}, elByTarget: Object.create(null), filledEls: {},
      attempts: {}, remounts: {},
      processed: 0, total: 0, currentLabel: "", wake: null, observer: null
    };
    fillSession = sess;
    revealAll();
    var scanned = scanFieldEls();
    scanned.forEach(function (item) {
      sess.elByTarget[item.target] = item.el;
      sess.queue.push(item);
    });
    sess.total = sess.queue.length;
    try {
      var obsTargets = new Set();
      var obsOpts = {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["hidden", "disabled", "aria-hidden"]
      };
      sess.observer = new MutationObserver(function (mutations) {
        if (sess !== fillSession || sess.cancelled) return;
        // Ignore mutations confined to our own floating HUD.
        var onlyHud = hudEl && mutations.every(function (m) {
          return m.target === hudEl || hudEl.contains(m.target);
        });
        if (onlyHud) return;
        clearTimeout(sess._obsTimer);
        sess._obsTimer = setTimeout(function () {
          if (sess === fillSession && !sess.cancelled) {
            allRoots().forEach(function (r) {
              var target = r === document ? document.body : r;
              if (target && !obsTargets.has(target)) {
                obsTargets.add(target);
                try { sess.observer.observe(target, obsOpts); } catch (e0) { /* noop */ }
              }
            });
            scanForNew(sess, false);
            wakeSession(sess);
          }
        }, 350);
      });
      allRoots().forEach(function (r) {
        var target = r === document ? document.body : r;
        if (target && !obsTargets.has(target)) {
          obsTargets.add(target);
          sess.observer.observe(target, obsOpts);
        }
      });
    } catch (e) { sess.observer = null; }
    sess.done = runFillSession(sess);
    return sess;
  }

  function cancelFillSession(reason) {
    var sess = fillSession;
    if (!sess) return;
    sess.cancelled = true;
    sess.ending = true;
    if (sess.observer) { try { sess.observer.disconnect(); } catch (e) { /* noop */ } sess.observer = null; }
    clearTimeout(sess._obsTimer);
    hideHud();
    if (reason === "stopped") {
      sendPanelMsg({ type: "REZI_FILL_CANCELLED", sessionId: sess.id, reason: reason });
    }
    wakeSession(sess);
  }

  // ---- Step advance (opt-in from the panel; never final submit) -----------------
  function pageSignature() {
    var head = document.querySelector("h1, h2, [role='heading'][aria-level='1'], [role='heading'][aria-level='2']");
    var marker = document.querySelector("fieldset legend, form h1, form h2, form h3");
    var s = location.href + "|" + (head ? collapseWs(textOf(head)) : "") + "|" +
      (marker ? collapseWs(textOf(marker)) : "") + "|" + collapseWs(textOf(document.body)).slice(0, 600);
    var hash = 0;
    for (var i = 0; i < s.length; i++) hash = ((hash * 31) + s.charCodeAt(i)) | 0;
    return String(hash) + ":" + s.length;
  }

  function validationErrors() {
    var errs = [];
    function add(t) {
      t = collapseWs(t || "");
      if (t && t.length <= 200 && errs.indexOf(t) < 0 && errs.length < 3) errs.push(t);
    }
    allRoots().forEach(function (root) {
      root.querySelectorAll("[role='alert']").forEach(function (el) {
        if (el.getClientRects && el.getClientRects().length) add(textOf(el));
      });
      root.querySelectorAll("[aria-invalid='true']").forEach(function (el) {
        add("Invalid field: " + (humanLabelFor(el) || labelFor(el) || prettyName(el)));
      });
    });
    return errs;
  }

  var NEXT_LABEL = /^(save\s*(and\s*)?&?\s*continue|next(\s+step)?|continue|proceed|go\s+(to\s+)?(the\s+)?(next|step)\b.*|review( your)? (application|answers)|continue to\b.*|next:.*)$/i;
  var DENY_LABEL = /\b(submit|send|apply|finish|complete|final)\b/i;

  async function advanceStep() {
    var before = pageSignature();
    var candidates = [];
    allRoots().forEach(function (root) {
      root.querySelectorAll("button, [role='button'], input[type='button'], input[type='submit']").forEach(function (el) {
        candidates.push(el);
      });
    });
    var btn = null;
    var btnLabel = "";
    for (var i = 0; i < candidates.length && !btn; i++) {
      var el = candidates[i];
      if (el.disabled || !visible(el) || !clickableInFormBody(el)) continue;
      var raw = collapseWs(el.innerText || el.textContent || el.value || "");
      var label = raw.replace(/[→›»>]+$/, "").trim();
      if (!label || label.length > 40) continue;
      var isSaveContinue = /^save\s*(and\s*)?&?\s*continue/i.test(label);
      if (!isSaveContinue && DENY_LABEL.test(label)) continue;
      if (NEXT_LABEL.test(label)) { btn = el; btnLabel = label; }
    }
    if (!btn) return { advanced: false, stepChanged: false, errors: validationErrors(), label: "" };
    safeClick(btn);
    await delay(1100);
    return {
      advanced: true,
      label: btnLabel,
      stepChanged: pageSignature() !== before,
      errors: validationErrors()
    };
  }

  var bootTimer = setTimeout(function () {
    try {
      var job = extractJob();
      var looksLikeJob = job.description.length > 400 && (job.title || /job|position|career|hiring/i.test(document.title));
      if (looksLikeJob && (job.title || job.company)) {
        chrome.runtime.sendMessage({ type: "JOB_CAPTURED", job: job }, function () {
          void chrome.runtime.lastError;
        });
      }
    } catch (e) { /* page unreadable; panel paste fallback still works */ }
  }, 1200);

  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || !msg.type) return undefined;
    if (msg.type === "GET_JOB") { sendResponse({ ok: true, job: extractJob() }); return undefined; }
    if (msg.type === "GET_FORM_FIELDS") { sendResponse({ ok: true, fields: collectFields() }); return undefined; }
    if (msg.type === "GET_FIELD_VALUES") {
      try { sendResponse({ ok: true, values: collectFieldValues() }); }
      catch (err) { sendResponse({ ok: false, error: err && err.message ? err.message : String(err) }); }
      return undefined;
    }
    if (msg.type === "FOCUS_FIELD") {
      try { sendResponse({ ok: true, found: focusField(msg) }); }
      catch (err) { sendResponse({ ok: false, error: err && err.message ? err.message : String(err) }); }
      return undefined;
    }
    if (msg.type === "REZI_PING") { sendResponse({ type: "REZI_PONG", url: location.href }); return undefined; }
    if (msg.type === "START_FILL_SESSION") {
      var started = startFillSession(msg);
      sendResponse({ ok: true, started: true, sessionId: started.id, total: started.total });
      return undefined;
    }
    if (msg.type === "FILL_MORE") {
      var sessMore = fillSession;
      if (!sessMore || (msg.sessionId && String(msg.sessionId) !== sessMore.id)) {
        sendResponse({ ok: false, error: "no active session" });
        return undefined;
      }
      if (msg.profile) Object.assign(sessMore.profile, msg.profile);
      if (msg.answers) Object.assign(sessMore.answers, msg.answers);
      var wantKeys = null;
      if (Array.isArray(msg.keys)) { wantKeys = {}; msg.keys.forEach(function (k) { wantKeys[k] = true; }); }
      var enqueued = 0;
      scanFieldEls().forEach(function (item) {
        if (sessMore.filledKeys[item.key]) return;
        if (!isChoiceEl(item.el) && (sessMore.attempts[item.key] || 0) >= 2) return;
        var isNew = !sessMore.elByTarget[item.target];
        if (isNew || sessMore.retryKeys[item.key] || (wantKeys && wantKeys[item.key])) {
          sessMore.elByTarget[item.target] = item.el;
          enqueueEl(sessMore, item);
          enqueued++;
        }
      });
      wakeSession(sessMore);
      sendResponse({ ok: true, enqueued: enqueued });
      return undefined;
    }
    if (msg.type === "FILL_END") {
      if (fillSession && (!msg.sessionId || String(msg.sessionId) === fillSession.id)) {
        fillSession.ending = true;
        wakeSession(fillSession);
      }
      sendResponse({ ok: true });
      return undefined;
    }
    if (msg.type === "CANCEL_FILL_SESSION") {
      if (fillSession && (!msg.sessionId || String(msg.sessionId) === fillSession.id)) cancelFillSession("panel");
      sendResponse({ ok: true });
      return undefined;
    }
    if (msg.type === "ADVANCE_STEP") {
      advanceStep().then(function (r) {
        sendResponse(Object.assign({ ok: true }, r));
      }).catch(function (err) {
        sendResponse({ ok: false, advanced: false, stepChanged: false, errors: [], error: String((err && err.message) || err) });
      });
      return true;
    }
    if (msg.type === "FILL_FORM") {
      fillForm(msg.profile, msg.answers, msg.onceAnswers).then(function (result) { sendResponse({ ok: true, result: result }); })
        .catch(function (err) { sendResponse({ ok: false, error: err.message }); });
      return true;
    }
    return undefined;
  });

  window.__reziRebuiltBootTimer = bootTimer;
})();
