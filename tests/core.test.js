"use strict";
const assert = require("assert");
const Core = require("../lib/core.js");

// Provider endpoints
assert.strictEqual(
  Core.chatUrl({ provider: "groq" }),
  "https://api.groq.com/openai/v1/chat/completions"
);
assert.strictEqual(
  Core.chatUrl({ provider: "nvidia" }),
  "https://integrate.api.nvidia.com/v1/chat/completions"
);
assert.strictEqual(
  Core.chatUrl({ provider: "custom", customBaseUrl: "https://example.com/v1/chat/completions/" }),
  "https://example.com/v1/chat/completions"
);
assert.throws(() => Core.chatUrl({ provider: "custom", customBaseUrl: "" }), /base URL/);

// Request shape comes from settings, never hard-coded
const req = Core.buildChatRequest(
  { provider: "groq", apiKey: "test-key", model: "" },
  [{ role: "user", content: "hi" }],
  { temperature: 0.2 }
);
assert.strictEqual(req.init.headers.Authorization, "Bearer test-key");
assert.strictEqual(JSON.parse(req.init.body).model, "openai/gpt-oss-120b");
assert.throws(() => Core.buildChatRequest({ provider: "groq", apiKey: "" }, []), /API key/);

// Groq gpt-oss shape (per Groq docs): streamed, max_completion_tokens,
// reasoning_effort medium, top_p 1 — and no max_tokens.
const groqBody = JSON.parse(Core.buildChatRequest(
  { provider: "groq", apiKey: "k", model: "" },
  [{ role: "user", content: "hi" }],
  { temperature: 1, maxTokens: 2048, stream: true }
).init.body);
assert.strictEqual(groqBody.stream, true);
assert.strictEqual(groqBody.max_completion_tokens, 2048);
assert.strictEqual("max_tokens" in groqBody, false);
assert.strictEqual(groqBody.reasoning_effort, "medium");
assert.strictEqual(groqBody.top_p, 1);

// Non-reasoning Groq models must not get reasoning_effort.
const llamaBody = JSON.parse(Core.buildChatRequest(
  { provider: "groq", apiKey: "k", model: "llama-3.3-70b-versatile" },
  [], { maxTokens: 100, stream: true }
).init.body);
assert.strictEqual("reasoning_effort" in llamaBody, false);
assert.strictEqual(llamaBody.max_completion_tokens, 100);

// NVIDIA/other providers keep max_tokens and get no Groq-only params.
const nvidiaBody = JSON.parse(Core.buildChatRequest(
  { provider: "nvidia", apiKey: "k", model: "" },
  [], { maxTokens: 100, stream: true }
).init.body);
assert.strictEqual(nvidiaBody.max_tokens, 100);
assert.strictEqual("max_completion_tokens" in nvidiaBody, false);
assert.strictEqual("reasoning_effort" in nvidiaBody, false);

// Response extraction (string and array content)
assert.strictEqual(Core.extractChatText({ choices: [{ message: { content: "done" } }] }), "done");
assert.strictEqual(
  Core.extractChatText({ choices: [{ message: { content: [{ type: "text", text: "a" }, "b"] } }] }),
  "ab"
);
// Reasoning text is not final output.
assert.strictEqual(
  Core.extractChatText({ choices: [{ message: { content: "", reasoning_content: "thinking" } }] }),
  ""
);

// Streamed chunk parsing: same delta.content chunks the Groq SDK yields.
assert.deepStrictEqual(
  Core.deltaFromSseLine('data: {"choices":[{"delta":{"content":"Hel"}}]}'),
  { content: "Hel", done: false }
);
assert.deepStrictEqual(Core.deltaFromSseLine("data: [DONE]"), { content: "", done: true });
assert.strictEqual(Core.deltaFromSseLine(": keep-alive"), null);
assert.strictEqual(Core.deltaFromSseLine("event: ping"), null);
assert.throws(
  () => Core.deltaFromSseLine('data: {"error":{"message":"rate limited"}}'),
  /rate limited/
);

// Sensitive labels are never filled
assert.strictEqual(Core.isSensitiveLabel("Your PAN card number"), true);
assert.strictEqual(Core.isSensitiveLabel("Password"), true);
assert.strictEqual(Core.matchField("Aadhaar number", { email: "a@b.c" }, {}), null);
assert.strictEqual(Core.matchField("Email address", { email: "a@b.c" }, {}), "a@b.c");

// Profile matching + generated answers take precedence via fuzzy label match
const profile = { fullName: "Ada Lovelace", email: "ada@example.com", linkedin: "https://linkedin.com/in/ada" };
assert.strictEqual(Core.matchField("First name", profile, {}), "Ada");
assert.strictEqual(Core.matchField("Last name", profile, {}), "Lovelace");
assert.strictEqual(Core.matchField("Full name", profile, {}), "Ada Lovelace");
assert.strictEqual(Core.matchField("LinkedIn profile URL", profile, {}), "https://linkedin.com/in/ada");
assert.strictEqual(
  Core.matchField("Why do you want to join us?", profile, { "Why do you want to join us?": "Because of the product." }),
  "Because of the product."
);
assert.strictEqual(Core.matchField("Company name", profile, {}), null);

// Loose JSON parsing for screening answers
const parsed = Core.parseJsonLoose('```json\n[{"question":"Q1","answer":"A1"}]\n```');
assert.deepStrictEqual(Core.answersToMap(parsed), { Q1: "A1" });
assert.deepStrictEqual(
  Core.answersToMap(Core.parseJsonLoose('Here:\n[{"question":"Q","answer":"A"}] done')),
  { Q: "A" }
);

// Prompts carry the no-invention rule and the job/resume context
const msgs = Core.tailorMessages({
  profile: { fullName: "Ada Lovelace" },
  resumeText: "Built things.",
  job: { title: "Engineer", company: "Acme", description: "Job text" }
});
assert.match(msgs[0].content, /Never invent/);
assert.match(msgs[1].content, /Built things\./);
assert.match(msgs[1].content, /Job text/);

const answerMsgs = Core.answersMessages({ profile: {}, resumeText: "", job: {} }, ["Q1?", "Q2?"]);
assert.match(answerMsgs[1].content, /ONLY a JSON array/);
assert.match(answerMsgs[1].content, /1\. Q1\?/);

// Resume -> profile extraction: prompt forbids invented/inferred values.
const extractMsgs = Core.profileExtractMessages("Ada Lovelace\nada@example.com\n5 years experience");
assert.match(extractMsgs[0].content, /never invent or infer/);
assert.match(extractMsgs[0].content, /empty string/);
assert.match(extractMsgs[1].content, /fullName, email, phone/);
assert.match(extractMsgs[1].content, /ada@example\.com/);

// Normalizer: fixed keys only, numbers coerced, whitespace trimmed, unknowns dropped.
const normalized = Core.normalizeProfile({
  fullName: "  Ada Lovelace ",
  email: "ada@example.com",
  yearsExperience: 5,
  linkedin: "linkedin.com/in/ada",
  unknownKey: "drop me",
  phone: null
});
assert.strictEqual(normalized.fullName, "Ada Lovelace");
assert.strictEqual(normalized.yearsExperience, "5");
assert.strictEqual(normalized.phone, "");
assert.strictEqual("unknownKey" in normalized, false);
assert.deepStrictEqual(
  Core.normalizeProfile({ profile: { email: "a@b.c" } }).email,
  "a@b.c"
);
assert.strictEqual(Core.normalizeProfile(null).email, "");
assert.strictEqual(Core.PROFILE_KEYS.length, 14);

console.log("core.test.js: all passed");
