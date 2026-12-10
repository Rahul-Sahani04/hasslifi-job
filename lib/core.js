(function (global) {
  "use strict";

  var PROVIDERS = {
    groq: {
      label: "Groq",
      baseUrl: "https://api.groq.com/openai/v1",
      defaultModel: "openai/gpt-oss-120b",
      models: [
        "openai/gpt-oss-120b",
        "openai/gpt-oss-20b",
        "llama-3.3-70b-versatile",
        "llama-3.1-8b-instant",
        "qwen/qwen3-32b"
      ]
    },
    nvidia: {
      label: "NVIDIA NIM",
      baseUrl: "https://integrate.api.nvidia.com/v1",
      defaultModel: "meta/llama-3.3-70b-instruct",
      models: [
        "meta/llama-3.3-70b-instruct",
        "meta/llama-3.1-70b-instruct",
        "meta/llama-3.1-8b-instruct",
        "mistralai/mixtral-8x7b-instruct-v0.1",
        "google/gemma-2-27b-it"
      ]
    },
    custom: {
      label: "Custom (OpenAI-compatible)",
      baseUrl: "",
      defaultModel: "",
      models: []
    }
  };

  function providerFor(settings) {
    var key = settings && settings.provider;
    return PROVIDERS[key] || PROVIDERS.groq;
  }

  function chatUrl(settings) {
    var p = providerFor(settings);
    var base = (
      settings && settings.provider === "custom" && settings.customBaseUrl
        ? settings.customBaseUrl
        : p.baseUrl
    ).trim().replace(/\/+$/, "");
    if (!base) {
      throw new Error("Set a base URL for the custom provider (e.g. https://api.example.com/v1).");
    }
    return base.endsWith("/chat/completions") ? base : base + "/chat/completions";
  }

  function buildChatRequest(settings, messages, options) {
    options = options || {};
    if (!settings || !String(settings.apiKey || "").trim()) {
      throw new Error("Add your API key first. It is stored only in this browser.");
    }
    var p = providerFor(settings);
    var model = String(settings.model || "").trim() || p.defaultModel;
    if (!model) throw new Error("Set a model name for this provider.");
    var body = {
      model: model,
      messages: messages,
      temperature: typeof options.temperature === "number" ? options.temperature : 0.4,
      stream: !!options.stream
    };
    if (options.maxTokens) {
      // Groq's current models (e.g. gpt-oss) use max_completion_tokens; other
      // OpenAI-compatible APIs here still expect max_tokens.
      if (settings.provider === "groq") body.max_completion_tokens = options.maxTokens;
      else body.max_tokens = options.maxTokens;
    }
    if (settings.provider === "groq") {
      body.top_p = typeof options.topP === "number" ? options.topP : 1;
      if (model.indexOf("openai/gpt-oss") === 0) {
        body.reasoning_effort = options.reasoningEffort || "medium";
      }
    }
    return {
      url: chatUrl(settings),
      init: {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + String(settings.apiKey).trim()
        },
        body: JSON.stringify(body)
      }
    };
  }

  function contentToText(c) {
    if (Array.isArray(c)) {
      return c.map(function (x) { return typeof x === "string" ? x : (x && x.text) || ""; }).join("");
    }
    return typeof c === "string" ? c : "";
  }

  function extractChatText(json) {
    var msg = json && json.choices && json.choices[0] && json.choices[0].message;
    // Final answer only: reasoning fields from reasoning models are not output text.
    return msg ? contentToText(msg.content) : "";
  }

  // One SSE line from a streamed chat completion, e.g.
  // data: {"choices":[{"delta":{"content":"Hel"}}]}   (same chunks groq-sdk yields)
  // Returns {content, done}, or null for lines that are not data payloads.
  function deltaFromSseLine(line) {
    if (typeof line !== "string") return null;
    var t = line.trim();
    if (t.indexOf("data:") !== 0) return null;
    var payload = t.slice(5).trim();
    if (payload === "[DONE]") return { content: "", done: true };
    var json;
    try { json = JSON.parse(payload); } catch (e) { return null; }
    if (json && json.error) {
      var msg = json.error && (json.error.message || json.error);
      throw new Error("Provider stream error: " + msg);
    }
    var delta = json && json.choices && json.choices[0] && json.choices[0].delta;
    return { content: delta ? contentToText(delta.content) : "", done: false };
  }

  function trimText(t, n) {
    t = String(t || "");
    return t.length > n ? t.slice(0, n) + "\n[truncated]" : t;
  }

  var RULES =
    "Rules: Use ONLY facts in the profile/resume. Never invent employers, dates, degrees, metrics, or skills the applicant does not have. " +
    "If a fact is missing, omit it or mark it [ADD: ...]. Write in first person. Plain text, no HTML.";

  function contextBlock(ctx) {
    ctx = ctx || {};
    var profile = ctx.profile || {};
    var prof = Object.keys(profile)
      .filter(function (k) { return String(profile[k] || "").trim(); })
      .map(function (k) { return "- " + k + ": " + profile[k]; })
      .join("\n") || "(none given)";
    var job = ctx.job || {};
    return [
      "APPLICANT PROFILE:\n" + prof,
      "RESUME:\n" + (trimText(ctx.resumeText, 14000) || "(no resume text given)"),
      "JOB:\nTitle: " + (job.title || "") + "\nCompany: " + (job.company || "") +
        "\nLocation: " + (job.location || "") + "\nURL: " + (job.url || "") +
        "\nDescription:\n" + (trimText(job.description, 14000) || "(no description captured)")
    ].join("\n\n");
  }

  function tailorMessages(ctx) {
    return [
      { role: "system", content: "You tailor resumes for a specific job. " + RULES },
      { role: "user", content: "Tailor the resume below to this job. Reorder and reword bullets to mirror the job's keywords honestly, keep every claim supported by the original, and keep a clean ATS-friendly plain-text layout with section headings. Do not add a summary claiming years or skills not in the source.\n\n" + contextBlock(ctx) }
    ];
  }

  function coverMessages(ctx) {
    return [
      { role: "system", content: "You write cover letters. " + RULES },
      { role: "user", content: "Write a cover letter for this job, at most 350 words, specific to the company and role, grounded only in the facts below. End with a clear call to action.\n\n" + contextBlock(ctx) }
    ];
  }

  function analyzeMessages(ctx) {
    return [
      { role: "system", content: "You assess resume-to-job fit honestly. " + RULES },
      { role: "user", content: "Assess the fit using only the facts below. Reply with exactly these sections:\nMatch score: <0-100>/100\nStrong matches:\n- ...\nGaps (do not invent experience to fill them):\n- ...\nMissing ATS keywords you genuinely have evidence for:\n- ...\nRecommendation: apply / apply after tailoring / skip, and why in one sentence.\n\n" + contextBlock(ctx) }
    ];
  }

  function answersMessages(ctx, questions) {
    return [
      { role: "system", content: "You answer job-application screening questions truthfully from the applicant's facts. " + RULES + " Keep each answer short (1-3 sentences unless a number/date is asked)." },
      { role: "user", content: "Answer each question below. Return ONLY a JSON array, no prose, in this shape: [{\"question\": \"<exact question>\", \"answer\": \"<answer>\"}]. One entry per question, same order.\n\nQUESTIONS:\n" + questions.map(function (q, i) { return (i + 1) + ". " + q; }).join("\n") + "\n\n" + contextBlock(ctx) }
    ];
  }

  var PROFILE_KEYS = [
    "fullName", "email", "phone", "location", "country", "currentCompany",
    "linkedin", "github", "portfolio", "yearsExperience", "expectedSalary",
    "noticePeriod", "workAuthorization", "sponsorship"
  ];

  function profileExtractMessages(resumeText) {
    return [
      {
        role: "system",
        content: "You extract structured profile fields from resume text. Return ONLY a JSON object. " +
          "Copy values exactly as stated in the resume; never invent or infer values that are not stated (do not calculate years of experience from dates). " +
          "Use an empty string for any field the resume does not state. If a URL is shown without a scheme, prefix it with https://"
      },
      {
        role: "user",
        content: "Extract these fields from the resume: " + PROFILE_KEYS.join(", ") + ".\n" +
          "Return ONLY a JSON object with exactly those keys and string values, no prose.\n\n" +
          "RESUME:\n" + (trimText(resumeText, 14000) || "(no resume text given)")
      }
    ];
  }

  function normalizeProfile(parsed) {
    var src = parsed && typeof parsed === "object" ? (parsed.profile || parsed) : {};
    var out = {};
    PROFILE_KEYS.forEach(function (k) {
      var v = src[k];
      out[k] = v == null ? "" : String(v).trim().slice(0, 300);
    });
    return out;
  }

  function parseJsonLoose(text) {
    var t = String(text || "").trim();
    try { return JSON.parse(t); } catch (e) { /* fall through */ }
    var fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      try { return JSON.parse(fenced[1].trim()); } catch (e) { /* fall through */ }
    }
    var start = t.indexOf("[");
    var end = t.lastIndexOf("]");
    if (start >= 0 && end > start) return JSON.parse(t.slice(start, end + 1));
    var oStart = t.indexOf("{");
    var oEnd = t.lastIndexOf("}");
    if (oStart >= 0 && oEnd > oStart) return JSON.parse(t.slice(oStart, oEnd + 1));
    throw new Error("Model did not return readable JSON. Try again or pick a stronger model.");
  }

  function answersToMap(parsed) {
    var map = {};
    var list = Array.isArray(parsed) ? parsed : (parsed && (parsed.answers || parsed.items)) || [];
    list.forEach(function (item) {
      if (item && item.question && item.answer != null) map[String(item.question)] = String(item.answer);
    });
    return map;
  }

  var SENSITIVE =
    /(password|passcode|\bpin\b|otp|one[- ]time code|captcha|security code|cvv|cvc|card number|credit card|debit card|bank account|routing number|iban|pan card|aadhaar|aadhar|social security|\bssn\b|government id|national id|passport number|tax id|sin number)/i;

  function isSensitiveLabel(label) {
    return SENSITIVE.test(label || "");
  }

  function norm(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  }

  function matchField(label, profile, answers) {
    profile = profile || {};
    answers = answers || {};
    if (isSensitiveLabel(label)) return null;
    var n = norm(label);

    var keys = Object.keys(answers);
    for (var i = 0; i < keys.length; i++) {
      var nq = norm(keys[i]);
      var val = answers[keys[i]];
      if (nq && val != null && String(val).trim() && (nq === n || (n && n.indexOf(nq) >= 0) || (n && nq.indexOf(n) >= 0))) {
        return String(val);
      }
    }

    function has() {
      for (var j = 0; j < arguments.length; j++) {
        var v = profile[arguments[j]];
        if (v && String(v).trim()) return String(v).trim();
      }
      return null;
    }

    if (/e mail|email/.test(n)) return has("email");
    if (/linkedin/.test(n)) return has("linkedin");
    if (/github/.test(n)) return has("github");
    if (/portfolio|personal website|your website|website url/.test(n)) return has("portfolio");
    if (/phone|mobile|telephone|whatsapp/.test(n)) return has("phone");
    if (/first name|given name/.test(n)) {
      var first = has("firstName");
      if (first) return first;
      return profile.fullName ? String(profile.fullName).trim().split(/\s+/)[0] : null;
    }
    if (/last name|surname|family name/.test(n)) {
      var last = has("lastName");
      if (last) return last;
      return profile.fullName ? String(profile.fullName).trim().split(/\s+/).slice(1).join(" ") || null : null;
    }
    if (/full name|your name|applicant name|(^| )name( |$)/.test(n) && !/company|employer|business/.test(n)) {
      return has("fullName");
    }
    if (/current company|current employer|present employer/.test(n)) return has("currentCompany");
    if (/salary|compensation|pay expectation/.test(n)) return has("expectedSalary");
    if (/notice period|availability|available to start|start date/.test(n)) return has("noticePeriod");
    if (/years? of (work )?experience|overall experience/.test(n)) return has("yearsExperience");
    if (/sponsorship|require sponsorship/.test(n)) return has("sponsorship");
    if (/work authorization|authorised|authorized to work|legally authorized/.test(n)) return has("workAuthorization");
    if (/country/.test(n)) return has("country");
    if (/location|city|address|where are you based|current location/.test(n)) return has("location");
    return null;
  }

  var api = {
    PROVIDERS: PROVIDERS,
    providerFor: providerFor,
    chatUrl: chatUrl,
    buildChatRequest: buildChatRequest,
    extractChatText: extractChatText,
    deltaFromSseLine: deltaFromSseLine,
    trimText: trimText,
    tailorMessages: tailorMessages,
    coverMessages: coverMessages,
    analyzeMessages: analyzeMessages,
    answersMessages: answersMessages,
    PROFILE_KEYS: PROFILE_KEYS,
    profileExtractMessages: profileExtractMessages,
    normalizeProfile: normalizeProfile,
    parseJsonLoose: parseJsonLoose,
    answersToMap: answersToMap,
    isSensitiveLabel: isSensitiveLabel,
    matchField: matchField,
    norm: norm
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.ReziCore = api;
})(typeof self !== "undefined" ? self : globalThis);
