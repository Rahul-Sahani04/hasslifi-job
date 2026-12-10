(function () {
  "use strict";
  if (window.__reziRebuiltLoaded) return;
  window.__reziRebuiltLoaded = true;

  var Core = window.ReziCore || {};

  function textOf(el) {
    return el ? (el.innerText || el.textContent || "").trim() : "";
  }

  function stripHtml(html) {
    var div = document.createElement("div");
    div.innerHTML = html || "";
    return (div.innerText || div.textContent || "").trim();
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
    return {
      title: String(title || "").slice(0, 300),
      company: String(company || "").slice(0, 200),
      location: String(location || "").slice(0, 200),
      url: window.location.href || "",
      description: String(description || "").slice(0, 20000)
    };
  }

  function prettyName(el) {
    var raw = el.getAttribute("aria-label") || el.name || el.id || el.placeholder || "";
    return raw.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  }

  function labelFor(el) {
    var aria = el.getAttribute("aria-labelledby");
    if (aria) {
      var parts = aria.split(/\s+/).map(function (id) {
        var n = document.getElementById(id);
        return n ? textOf(n) : "";
      }).filter(Boolean);
      if (parts.length) return parts.join(" ");
    }
    if (el.id) {
      var lab = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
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
    return prettyName(el);
  }

  function visible(el) {
    if (el.disabled || el.type === "hidden") return false;
    var style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden" && el.getClientRects().length > 0;
  }

  function collectFields() {
    var fields = [];
    var els = document.querySelectorAll("input, select, textarea");
    els.forEach(function (el) {
      if (!visible(el)) return;
      fields.push({
        tag: el.tagName.toLowerCase(),
        type: (el.type || "").toLowerCase(),
        label: labelFor(el),
        name: el.name || "",
        id: el.id || "",
        options: el.tagName === "SELECT"
          ? Array.prototype.map.call(el.options, function (o) { return o.text.trim(); }).filter(Boolean).slice(0, 60)
          : undefined
      });
    });
    return fields;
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

  function fillOne(el, profile, answers) {
    var label = labelFor(el);
    if (el.tagName === "INPUT" && el.type === "password") return { label: label, skipped: "password-never-filled" };
    if (el.tagName === "INPUT" && el.type === "file") return { label: label, skipped: "file-attach-yourself" };
    if (Core.isSensitiveLabel && Core.isSensitiveLabel(label)) return { label: label, skipped: "sensitive-never-filled" };
    if (el.readOnly) return { label: label, skipped: "read-only" };

    if (el.tagName === "INPUT" && (el.type === "radio" || el.type === "checkbox")) {
      var groupText = textOf(el.closest("fieldset") ? el.closest("fieldset").querySelector("legend") : null) || label;
      var answer = Core.matchField ? Core.matchField(groupText, profile, answers) : null;
      if (!answer && answers) {
        answer = Core.matchField ? Core.matchField(label, profile, answers) : null;
      }
      if (!answer) return { label: label, skipped: "no-answer" };
      var optText = Core.norm ? Core.norm(label + " " + (el.value || "")) : label;
      var ansNorm = Core.norm ? Core.norm(answer) : String(answer).toLowerCase();
      var isYes = /^(yes|true|y)$/.test(ansNorm);
      if (el.type === "checkbox") {
        if (isYes || optText.indexOf(ansNorm) >= 0) { el.checked = true; el.dispatchEvent(new Event("change", { bubbles: true })); return { label: label, filled: true }; }
        return { label: label, skipped: "no-matching-option" };
      }
      if (optText && ansNorm && (optText.indexOf(ansNorm) >= 0 || ansNorm.indexOf(optText) >= 0 || (isYes && /yes/.test(optText)))) {
        el.checked = true;
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return { label: label, filled: true };
      }
      return { label: label, skipped: "no-matching-option" };
    }

    if (el.tagName === "SELECT") {
      var selAnswer = Core.matchField ? Core.matchField(label, profile, answers) : null;
      if (!selAnswer) return { label: label, skipped: "no-answer" };
      var wanted = Core.norm ? Core.norm(selAnswer) : String(selAnswer).toLowerCase();
      for (var i = 0; i < el.options.length; i++) {
        var opt = el.options[i];
        var hay = Core.norm ? Core.norm(opt.text + " " + opt.value) : (opt.text + " " + opt.value).toLowerCase();
        if (hay === wanted || hay.indexOf(wanted) >= 0 || wanted.indexOf(hay) >= 0) {
          el.value = opt.value;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          return { label: label, filled: true };
        }
      }
      return { label: label, skipped: "no-matching-option" };
    }

    var value = Core.matchField ? Core.matchField(label, profile, answers) : null;
    if (!value) return { label: label, skipped: "no-answer" };
    setValue(el, value);
    return { label: label, filled: true };
  }

  function fillForm(profile, answers) {
    var filled = [];
    var skipped = [];
    var els = document.querySelectorAll("input, select, textarea");
    els.forEach(function (el) {
      if (!visible(el)) return;
      var r = fillOne(el, profile || {}, answers || {});
      if (r.filled) filled.push(r.label || "(unlabeled field)");
      else skipped.push({ label: r.label || "(unlabeled field)", reason: r.skipped });
    });
    // Deliberately no button clicks: the user reviews and presses Next/Submit.
    return { filled: filled, skipped: skipped };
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
    if (msg.type === "FILL_FORM") {
      try { sendResponse({ ok: true, result: fillForm(msg.profile, msg.answers) }); }
      catch (err) { sendResponse({ ok: false, error: err && err.message ? err.message : String(err) }); }
      return undefined;
    }
    return undefined;
  });

  window.__reziRebuiltBootTimer = bootTimer;
})();
