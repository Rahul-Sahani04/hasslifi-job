"use strict";
const assert = require("assert");
const Core = require("../lib/core.js");
const fs = require("node:fs");
const path = require("node:path");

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

// Group units: the AI gets the group question, its exact options, a stable id,
// and a strict exact-option answer format (one "Yes" per Yes/No group is
// meaningless; a group question with options is answerable).
const groupMsgs = Core.answersMessages({ profile: {}, resumeText: "", job: {} }, [
  {
    id: "cards[abc][field3]",
    type: "checkbox",
    question: "Which industries do you have experience in?",
    context: "Which industries do you have experience in? Construction IT/Tech",
    options: ["Construction", "IT/Tech", "Legal"]
  },
  {
    id: "work_auth",
    type: "radio",
    question: "Are you authorized to work in this country?",
    options: ["Yes", "No"]
  }
]);
assert.match(groupMsgs[1].content, /\[id: cards\[abc\]\[field3\]\]/);
assert.match(groupMsgs[1].content, /options: Construction \| IT\/Tech \| Legal/);
assert.match(groupMsgs[0].content, /exact option text/);
assert.match(groupMsgs[0].content, /Never return an '\[ADD:/);
assert.match(groupMsgs[1].content, /"id": "<exact id>"/);

// answersToMap: id-keyed replies are stored by stable id, question-keyed
// (legacy) replies still work, and empty/[ADD:] placeholders are dropped so
// they can never be typed into the form.
assert.deepStrictEqual(
  Core.answersToMap([
    { id: "work_auth", question: "Are you authorized...?", answer: "Yes" },
    { id: "cards[abc][field3]", question: "Which industries...?", answer: "IT/Tech" },
    { question: "Legacy?", answer: "old shape" },
    { id: "empty1", question: "Q?", answer: "  " },
    { id: "placeholder", question: "Q2?", answer: "[ADD: your notice period]" }
  ]),
  { work_auth: "Yes", "cards[abc][field3]": "IT/Tech", "Legacy?": "old shape" }
);

// "Mobile Hotspot" must not be treated as a phone field (profile phone number
// filled into a product-interest checkbox), while a real phone label still is.
assert.strictEqual(Core.matchField("Mobile Hotspot", { phone: "+91-9000000000" }, {}), null);
assert.strictEqual(Core.matchField("Mobile phone number", { phone: "+91-9000000000" }, {}), "+91-9000000000");

// A Yes/No group's profile value comes from its GROUP question label.
assert.strictEqual(
  Core.matchField("Do you require visa sponsorship?", { sponsorship: "No" }, {}),
  "No"
);
assert.strictEqual(
  Core.matchField("Are you authorized to work in the US?", { workAuthorization: "Yes - US citizen" }, {}),
  "Yes - US citizen"
);

// Phrase containment for option matching: multi-select answers list options.
assert.strictEqual(Core.containsPhrase("IT/Tech, Sales/Lead Generation", "IT/Tech"), true);
assert.strictEqual(Core.containsPhrase("IT/Tech, Sales/Lead Generation", "Construction"), false);
assert.strictEqual(Core.containsPhrase("groups", "ups"), false);
assert.strictEqual(Core.containsPhrase("UPS, Powerbank", "UPS"), true);

// Stored answers are only "usable" for a choice field if they pick an option:
// exact option text, a Yes/No answer for a Yes/No option, or a multi-select
// list containing an option. A prose AI sentence matches nothing, which is
// how the panel knows to ask the user instead of silently leaving it blank.
assert.strictEqual(Core.answerMatchesOptions(["Yes", "No"], "Yes"), true);
assert.strictEqual(Core.answerMatchesOptions(["Yes", "No"], "No"), true);
assert.strictEqual(Core.answerMatchesOptions(["Yes", "No"], "I am authorized to work"), false);
assert.strictEqual(Core.answerMatchesOptions(["Construction", "IT/Tech"], "IT/Tech"), true);
assert.strictEqual(Core.answerMatchesOptions(["Construction", "IT/Tech"], "IT/Tech, Legal"), true);
assert.strictEqual(Core.answerMatchesOptions(["Construction", "IT/Tech"], "I have IT experience"), false);
assert.strictEqual(Core.answerMatchesOptions(["UPS", "Mobile Hotspot"], "UPS"), true);
assert.strictEqual(Core.answerMatchesOptions(["United States", "India"], "India"), true);
assert.strictEqual(Core.answerMatchesOptions([], "Yes"), false);
assert.strictEqual(Core.answerMatchesOptions(["Yes"], ""), false);
assert.strictEqual(Core.answerMatchesOptions(["Yes"], null), false);

// Role/keyword suggestions: text-only from the resume, grounded, no invented skills.
const roleMsgs = Core.roleSearchMessages({
  profile: { fullName: "Ada Lovelace", location: "London" },
  resumeText: "Support Engineer at Acme. Zendesk, Salesforce, phone support, Hindi."
});
assert.match(roleMsgs[0].content, /Never invent a skill/);
assert.match(roleMsgs[0].content, /do not inflate seniority/);
assert.match(roleMsgs[1].content, /ONLY a JSON object/);
assert.match(roleMsgs[1].content, /Zendesk, Salesforce/);
assert.match(roleMsgs[1].content, /"roles": \["<job title>"\]/);

// Normalizer: trims, dedupes case-insensitively, caps counts, accepts aliases.
assert.deepStrictEqual(
  Core.normalizeRoleSearch({
    roles: [" Support Engineer ", "support engineer", "", "Customer Success Associate"],
    keywords: ["Zendesk", " zendesk ", "Salesforce"],
    location: "  Bengaluru,   India "
  }),
  { roles: ["Support Engineer", "Customer Success Associate"], keywords: ["Zendesk", "Salesforce"], location: "Bengaluru, India" }
);
assert.deepStrictEqual(
  Core.normalizeRoleSearch({ titles: ["Analyst"], skills: ["SQL"], extra: "drop" }),
  { roles: ["Analyst"], keywords: ["SQL"], location: "" }
);
const manyRoles = { roles: [], keywords: [] };
for (let i = 0; i < 9; i++) manyRoles.roles.push("Role " + i);
for (let i = 0; i < 20; i++) manyRoles.keywords.push("kw" + i);
const capped = Core.normalizeRoleSearch(manyRoles);
assert.strictEqual(capped.roles.length, 5);
assert.strictEqual(capped.keywords.length, 15);
assert.deepStrictEqual(Core.normalizeRoleSearch(null), { roles: [], keywords: [], location: "" });
assert.deepStrictEqual(Core.normalizeRoleSearch("nope"), { roles: [], keywords: [], location: "" });

// Find: each selection is an alternative, even when two titles share a word.
const leverSites = [{ domain: "site:jobs.lever.co" }];
const titles = ["Software Engineer", "Full Stack Engineer", "Web Developer"];
const titleGroup = '("Software Engineer" OR "Full Stack Engineer" OR "Web Developer")';
assert.strictEqual(Core.googleJobQuery(leverSites, [titles[0]]), 'site:jobs.lever.co "Software Engineer"');
assert.deepStrictEqual(Core.searchPhrases(' Software Engineer, Full Stack Engineer; Web Developer, "software engineer", '), titles);
assert.deepStrictEqual(Core.searchPhrases(' , ; "" '), []);
assert.strictEqual(Core.googleJobQuery(leverSites, titles), "site:jobs.lever.co " + titleGroup);
assert.strictEqual(Core.googleJobQuery(leverSites.concat({ domain: "site:jobs.ashbyhq.com" }), titles, "Remote", ["internship"]),
  "(site:jobs.lever.co OR site:jobs.ashbyhq.com) " + titleGroup + " Remote (internship OR intern)");
assert.strictEqual(Core.googleJobQuery(leverSites, Core.searchPhrases('"Engineer, Platform", C++, C#, .NET')),
  'site:jobs.lever.co ("Engineer, Platform" OR "C++" OR "C#" OR ".NET")');
assert.strictEqual(Core.googleJobQuery(leverSites, Core.searchPhrases('"Software Engineer" OR "Web Developer"'), "London"),
  'site:jobs.lever.co ("Software Engineer" OR "Web Developer") London');
assert.strictEqual(Core.googleJobQuery(leverSites, ['"Software Engineer" -senior']), 'site:jobs.lever.co "Software Engineer" -senior');
assert.deepStrictEqual(Core.searchPhrases("JavaScript, java, JAVA").map(Core.searchPhraseKey), ["javascript", "java"]);
const previousSuggestions = { roles: titles, keywords: ["Software", "Engineer", "C++"] };
assert.strictEqual(Core.restoreSearchPhrases(titles.join(" "), previousSuggestions), titles.join(", "));
assert.strictEqual(Core.restoreSearchPhrases("Software Engineer C++", previousSuggestions), "Software Engineer, C++");
assert.strictEqual(Core.restoreSearchPhrases("Software Engineer", previousSuggestions), "Software Engineer");
assert.strictEqual(Core.restoreSearchPhrases("Software Engineer II", previousSuggestions), "Software Engineer II");
assert.strictEqual(Core.restoreSearchPhrases('"Software Engineer C++"', previousSuggestions), '"Software Engineer C++"');
assert.strictEqual(Core.restoreSearchPhrases("Full Stack Engineer", null), "Full Stack Engineer");

// Locations are alternatives independent of the role, site and level groups.
const places = "Delhi, Mumbai, Pune, Bangalore, Remote, Remote (Global)";
assert.deepStrictEqual(Core.searchLocations(' , Delhi; delhi, "New York, NY", Pune, Bengaluru, Bangalore, '),
  ["Delhi", '"New York, NY"', "Pune", "Bengaluru"]);
assert.strictEqual(Core.googleJobQuery(leverSites, titles, places, ["internship"]),
  "site:jobs.lever.co " + titleGroup +
  ' (Delhi OR Mumbai OR Pune OR Bangalore OR Bengaluru OR Remote OR "work from anywhere") (internship OR intern)');
assert.strictEqual(Core.googleJobQuery(leverSites, ["Developer"], "New Delhi, Mumbai, Pune"),
  'site:jobs.lever.co "Developer" ("New Delhi" OR Mumbai OR Pune)');
assert.strictEqual(Core.googleJobQuery(leverSites, ["Developer"], "Bengaluru"),
  'site:jobs.lever.co "Developer" (Bangalore OR Bengaluru)');
assert.strictEqual(Core.googleJobQuery(leverSites, ["Developer"], Core.locationFromSuggestion("Pune, India")),
  'site:jobs.lever.co "Developer" "Pune, India"');
assert.strictEqual(Core.googleJobQuery(leverSites, ["Developer"], " , ; "), 'site:jobs.lever.co "Developer"');
const worldwide = Core.googleJobQuery(leverSites, ["Developer"], "Remote (Global)");
assert.match(worldwide, /"remote worldwide"/);
assert.match(worldwide, /"work from anywhere"/);
assert.doesNotMatch(worldwide, /\bOR Remote OR\b|Remote \(Global\)/);

// Per-provider settings: each provider keeps its own key/model/base URL, and
// the legacy flat settings migrate into their provider's slot only.
assert.deepStrictEqual(
  Core.normalizeSettingsByProvider(null, { provider: "groq", apiKey: "g-key", model: "g-model", customBaseUrl: "" }),
  {
    groq: { apiKey: "g-key", model: "g-model", customBaseUrl: "" },
    nvidia: { apiKey: "", model: "", customBaseUrl: "" },
    custom: { apiKey: "", model: "", customBaseUrl: "" }
  }
);
const slots = Core.normalizeSettingsByProvider(
  {
    groq: { apiKey: "g-key", model: "g-model" },
    nvidia: { apiKey: "n-key", model: "n-model" },
    custom: { apiKey: "c-key", model: "c-model", customBaseUrl: "https://x.example/v1" }
  },
  { provider: "nvidia", apiKey: "stale-flat-key", model: "stale", customBaseUrl: "" }
);
assert.strictEqual(slots.nvidia.apiKey, "n-key", "stored slot wins over stale flat settings");
assert.deepStrictEqual(
  Core.settingsForProvider(slots, "nvidia"),
  { provider: "nvidia", apiKey: "n-key", model: "n-model", customBaseUrl: "" }
);
assert.deepStrictEqual(
  Core.settingsForProvider(slots, "custom"),
  { provider: "custom", apiKey: "c-key", model: "c-model", customBaseUrl: "https://x.example/v1" }
);
assert.deepStrictEqual(
  Core.settingsForProvider(slots, "bogus"),
  { provider: "groq", apiKey: "g-key", model: "g-model", customBaseUrl: "" }
);
assert.deepStrictEqual(
  Core.normalizeSettingsByProvider(undefined, undefined),
  {
    groq: { apiKey: "", model: "", customBaseUrl: "" },
    nvidia: { apiKey: "", model: "", customBaseUrl: "" },
    custom: { apiKey: "", model: "", customBaseUrl: "" }
  }
);

// Tailor output is LaTeX (not markdown/plain text): prompt embeds the sample
// template skeleton, demands only compilable LaTeX, and keeps the no-invention rule.
const tailorMsgs2 = Core.tailorMessages({
  profile: { fullName: "Ada Lovelace" },
  resumeText: "Built things with Zendesk.",
  job: { title: "Engineer", company: "Acme", description: "Job text" }
});
assert.match(tailorMsgs2[0].content, /Never invent/);
assert.match(tailorMsgs2[0].content, /Escape LaTeX special characters/);
assert.match(tailorMsgs2[1].content, /Return ONLY LaTeX code/);
assert.match(tailorMsgs2[1].content, /\\documentclass\[a4paper,10pt\]\{article\}/);
assert.match(tailorMsgs2[1].content, /\\newcommand\{\\employer\}/);
assert.match(tailorMsgs2[1].content, /\\employer\{Company\}\{Title\}\{Start\}\{End\}/);
assert.doesNotMatch(tailorMsgs2[1].content, /plain-text layout/);
assert.match(Core.LATEX_RESUME_TEMPLATE, /\\begin\{document\}/);
assert.match(Core.LATEX_RESUME_TEMPLATE, /\\end\{document\}/);

// Material prompts only receive the application details each output needs.
const materialContext = {
  job: { title: "Engineer", company: "Acme", description: "Build release tooling", url: "https://example.com/job?token=test" },
  profile: { fullName: "Example Applicant", phone: "555-0100", expectedSalary: "private-salary", noticePeriod: "private-notice" },
  resumeText: "Built a release pipeline."
};
const materialPrompts = [Core.tailorMessages, Core.coverMessages, Core.analyzeMessages].map(build => build(materialContext)[1].content);
materialPrompts.forEach(prompt => {
  assert.match(prompt, /Build release tooling/);
  assert.match(prompt, /Built a release pipeline/);
  assert.doesNotMatch(prompt, /private-salary|private-notice|token=test/);
});
assert.match(materialPrompts[0], /555-0100/);
assert.doesNotMatch(materialPrompts[1], /555-0100/);
assert.doesNotMatch(materialPrompts[2], /Example Applicant/);

// stripCodeFence: clean .tex from fenced or prose-prefixed model output.
assert.strictEqual(
  Core.stripCodeFence("```latex\n\\documentclass{article}\n\\begin{document}x\\end{document}\n```"),
  "\\documentclass{article}\n\\begin{document}x\\end{document}"
);
assert.strictEqual(
  Core.stripCodeFence("Here is your resume:\n\\documentclass{article}\n\\end{document}"),
  "\\documentclass{article}\n\\end{document}"
);
assert.strictEqual(Core.stripCodeFence("  plain text  "), "plain text");
assert.strictEqual(Core.stripCodeFence("```latex\n\n```"), "");
assert.strictEqual(Core.stripCodeFence("```tex\r\n```"), "");

// Preview is a restricted text renderer for the supplied resume template.
const template = fs.readFileSync(path.join(__dirname, "../docs/sample-latex-resume.md"), "utf8");
const preview = Core.resumePrintBlocks(template);
assert.deepStrictEqual(preview[0], { kind: "name", text: "Full Name" });
assert.strictEqual(preview.filter(block => block.kind === "item").length, 9);
assert.ok(preview.some(block => block.text === "Certifications & Achievements"));
assert.ok(preview.some(block => block.text === "Start Month Year – End Month Year"));
assert.ok(preview.every(block => !block.text.includes("\\newcommand")));
const previewBody = body => Core.resumePrintBlocks("\\begin{document}" + body + "\\end{document}");
assert.strictEqual(previewBody("\\header{Work}\\employer{A}{B}{}{}{\\item \\textbf{Cut} costs by 5\\%}").at(-1).text,
  "Cut costs by 5%");
assert.throws(() => previewBody("\\input{another-file}"), /template/);
assert.throws(() => previewBody("\\header{Unfinished"), /template/);
assert.throws(() => Core.resumePrintBlocks("incomplete"), /complete resume/);

// A minimal stored ZIP entry exercises the DOCX directory offsets and limits.
const wordName = Buffer.from("word/document.xml");
const wordXml = Buffer.from("<document/>");
const directory = 30 + wordName.length + wordXml.length;
const directoryEnd = directory + 46 + wordName.length;
const archive = Buffer.alloc(directoryEnd + 22);
archive.writeUInt32LE(0x04034b50, 0);
archive.writeUInt16LE(wordName.length, 26);
wordName.copy(archive, 30);
wordXml.copy(archive, 30 + wordName.length);
archive.writeUInt32LE(0x02014b50, directory);
archive.writeUInt32LE(wordXml.length, directory + 20);
archive.writeUInt32LE(wordXml.length, directory + 24);
archive.writeUInt16LE(wordName.length, directory + 28);
wordName.copy(archive, directory + 46);
archive.writeUInt32LE(0x06054b50, directoryEnd);
archive.writeUInt16LE(1, directoryEnd + 10);
archive.writeUInt32LE(directory, directoryEnd + 16);
assert.deepStrictEqual(Buffer.from(Core.wordDocumentPart(archive.buffer).bytes), wordXml);
archive.writeUInt32LE(5 * 1024 * 1024, directory + 24);
assert.throws(() => Core.wordDocumentPart(archive.buffer), /docx/);
assert.throws(() => Core.wordDocumentPart(new ArrayBuffer(4)), /docx/);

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
assert.strictEqual(Core.PROFILE_KEYS.length, 17);

const nameProfile = { fullName: "Ada Mary Lovelace", firstName: "Ada", middleName: "Mary", lastName: "Lovelace" };
for (const [label, expected] of [["First name", "Ada"], ["Middle name", "Mary"], ["Middle initial", "M"],
  ["Surname", "Lovelace"], ["School name", null], ["Reference first name", null], ["Username", null]]) {
  assert.strictEqual(Core.matchField(label, nameProfile, { Name: nameProfile.fullName }), expected);
}
assert.strictEqual(Core.matchField("Name", nameProfile, {}, { autocomplete: "additional-name" }), "Mary");
assert.strictEqual(Core.matchField("First name", nameProfile, {}, { section: "Emergency contact" }), null);
assert.strictEqual(Core.matchField("Middle name", {fullName: "Ada Lovelace"}, {"Middle name": "Ada Lovelace"}), null);
assert.strictEqual(Core.matchField("Family name", {fullName: "María de la Cruz"}, {}), null);
assert.strictEqual(Core.matchField("Street address", {location: "London"}, {}), null);

// formatSalary: JSON-LD MonetaryAmount shapes
assert.strictEqual(
  Core.formatSalary({ currency: "USD", value: { minValue: 80000, maxValue: 120000, unitText: "YEAR" } }),
  "USD 80,000–120,000/year"
);
assert.strictEqual(Core.formatSalary({ value: { value: 5000, unitText: "MONTH" } }), "5,000/month");
assert.strictEqual(Core.formatSalary("£40,000"), "£40,000");
assert.strictEqual(Core.formatSalary(null), "");
assert.strictEqual(Core.formatSalary({ value: {} }), "");

// parseMatchScore: analyze output wording, clamped
assert.strictEqual(Core.parseMatchScore("Match score: 85/100\nStrong matches:"), 85);
assert.strictEqual(Core.parseMatchScore("Match score: 120/100"), 100);
assert.strictEqual(Core.parseMatchScore("no score here"), null);
assert.strictEqual(Core.parseMatchScore(""), null);

// keywordCoverage: deterministic, frequency-weighted, phrases included
const jdText = "We need react react node.js postgresql Kubernetes. Machine learning experience with machine learning pipelines. Python python python.";
const cov = Core.keywordCoverage("Built react and node.js apps with postgresql. Machine learning pipelines.", jdText);
assert.ok(cov.present.indexOf("react") >= 0, "react present");
assert.ok(cov.present.indexOf("machine learning") >= 0, "phrase present");
assert.ok(cov.missing.indexOf("python") >= 0, "python missing");
assert.ok(cov.missing.indexOf("kubernetes") >= 0, "freq-1 proper term checked and missing");
assert.ok(cov.coverage > 0 && cov.coverage < 100, "coverage between");
assert.strictEqual(Core.keywordCoverage("", "").coverage, 0);
assert.deepStrictEqual(Core.keywordCoverage("react react", "").checked, []);
assert.ok(Core.extractKeywords(jdText, 3).length <= 3);
assert.deepStrictEqual(Core.keywordCoverage("", "Use constructor, constructor.").missing, ["constructor"]);
assert.deepStrictEqual(Core.keywordCoverage("constructor", "Use constructor, constructor.").present, ["constructor"]);

// upsertSavedJob: insert, then update by URL preserving status/outputs/score
const up1 = Core.upsertSavedJob([], { title: "Engineer", company: "Acme", url: "https://x.com/j/1#apply" }, 1000);
assert.strictEqual(up1.inserted, true);
assert.strictEqual(up1.jobs.length, 1);
assert.strictEqual(up1.jobs[0].status, "saved");
const up2 = Core.upsertSavedJob(up1.jobs, { title: "Engineer", company: "Acme", url: "https://x.com/j/1", salary: "USD 100,000/year" }, 2000);
assert.strictEqual(up2.inserted, false);
assert.strictEqual(up2.jobs.length, 1);
assert.strictEqual(up2.jobs[0].salary, "USD 100,000/year");
assert.strictEqual(up2.jobs[0].createdAt, 1000);
assert.strictEqual(up2.jobs[0].updatedAt, 2000);
// title+company identity when no URL; empty fields never erase
const up3 = Core.upsertSavedJob(up2.jobs, { title: "Engineer", company: "Acme", url: "", salary: "" }, 3000);
assert.strictEqual(up3.jobs.length, 1);
assert.strictEqual(up3.jobs[0].salary, "USD 100,000/year");
const taggedJob = Core.upsertSavedJob(up3.jobs, { url: "https://x.com/j/1?utm_source=share&gh_src=123#apply" }, 3500);
assert.strictEqual(taggedJob.job.id, up3.job.id);
assert.strictEqual(taggedJob.inserted, false);
assert.strictEqual(Core.normalizeJobUrl("https://x.com/jobs?location=X&jobId=AbC&utm_medium=email"),
  "https://x.com/jobs?jobId=AbC&location=X");
assert.strictEqual(Core.sameSavedJob(
  { url: "https://x.com/jobs?jobId=AbC" }, { url: "https://x.com/jobs?jobId=abc" }), false);
assert.strictEqual(Core.sameSavedJob({ url: "https://www.linkedin.com/jobs/view/123?trackingId=abc&trk=share" },
  { url: "https://www.linkedin.com/jobs/view/123" }), true);
// Reopening and revising a pasted posting should keep its original Tracker record.
const pasted = Core.upsertSavedJob([], { description: "Build dashboards." }, 3600);
const generated = Core.appendSavedOutput(pasted.jobs, pasted.job.id,
  { kind: "tailored-resume", text: "First draft" }, 3700);
const reopened = Core.upsertSavedJob(generated.jobs, { description: " Build dashboards.\n" }, 3800);
assert.strictEqual(reopened.job.id, pasted.job.id);
assert.strictEqual(Core.sameSavedJob(pasted.job, { description: "Build APIs." }), false);
assert.strictEqual(Core.sameSavedJob(pasted.job, { url: "https://x.com/2", description: "Build dashboards." }), false);
assert.strictEqual(Core.sameSavedJob({}, {}), false);
const revised = Core.appendSavedOutput(reopened.jobs, reopened.job.id,
  { kind: "tailored-resume", text: "Reviewed draft" }, 3900);
const restored = Core.normalizeWorkspaceBackup({ version: 1, savedJobs: revised.jobs });
assert.deepStrictEqual(restored.savedJobs[0].outputs.map(output => output.text), ["First draft", "Reviewed draft"]);
// outputs append + cap bookkeeping
const ap1 = Core.appendSavedOutput(up3.jobs, up3.job.id, { kind: "cover-letter", text: "Dear Acme…" }, 4000);
assert.strictEqual(ap1.changed, true);
assert.strictEqual(ap1.jobs[0].outputs.length, 1);
assert.strictEqual(ap1.jobs[0].outputs[0].kind, "cover-letter");
assert.strictEqual(Core.appendSavedOutput(ap1.jobs, "nope", { kind: "x", text: "y" }, 5000).changed, false);
assert.strictEqual(Core.appendSavedOutput(ap1.jobs, up3.job.id, { kind: "x", text: "  " }, 5000).changed, false);

const workspace = Core.normalizeWorkspaceBackup(JSON.parse(JSON.stringify({
  version: 1,
  profile: { fullName: "Ada Lovelace" },
  resumeText: "Resume text",
  answers: { location: "London", Password: "ignored" },
  settings: { apiKey: "test-key" },
  jobDraft: { title: "Editor" },
  savedJobs: [Object.assign({}, ap1.jobs[0], { status: "interviewing", notes: "Call Monday", score: 73 })],
  activeJobId: up3.job.id
})));
assert.strictEqual(workspace.profile.fullName, "Ada Lovelace");
assert.strictEqual(workspace.resumeText, "Resume text");
assert.deepStrictEqual({ ...workspace.answers }, { location: "London" });
assert.strictEqual(workspace.settings, undefined);
assert.strictEqual(workspace.jobDraft.title, "Editor");
assert.strictEqual(workspace.savedJobs[0].outputs[0].text, "Dear Acme…");
assert.strictEqual(workspace.savedJobs[0].status, "interviewing");
assert.strictEqual(workspace.savedJobs[0].notes, "Call Monday");
assert.strictEqual(workspace.savedJobs[0].score, 73);
assert.strictEqual(workspace.activeJobId, up3.job.id);
assert.strictEqual(workspace.savedJobs[0].followUp, "");
assert.strictEqual(Core.followUpDate("2024-02-29"), "2024-02-29");
assert.strictEqual(Core.followUpDate("2026-02-29"), "");
const pipeline = [
  { id: "one", company: "C", status: "saved", notes: "Call manager", followUp: "2026-01-01" },
  { id: "two", company: "A", status: "applied", location: "Delhi", score: 0, followUp: "2026-01-02" },
  { id: "three", company: "B", status: "interviewing", score: 95 }
];
const followUps = Core.normalizeWorkspaceBackup({ version: 1, savedJobs: pipeline }).savedJobs;
const dueJobs = Core.trackerView(followUps, "", "due", "followUp", "2026-01-01");
assert.deepStrictEqual(dueJobs.counts, { saved: 1, applied: 1, due: 1 });
assert.deepStrictEqual(dueJobs.jobs.map(job => job.id), ["one"]);
assert.strictEqual(Core.trackerView(followUps, "call", "", "company", "2026-01-02").jobs.length, 1);
assert.strictEqual(Core.trackerView(followUps, "delhi", "applied", "recent", "2026-01-02").jobs[0].id, "two");
assert.deepStrictEqual(Core.trackerView(followUps, "", "", "score", "2026-01-02").jobs.map(job => job.id),
  ["three", "two", "one"]);
assert.strictEqual(followUps[0].id, "one");
assert.deepStrictEqual(Core.normalizeWorkspaceBackup({ resumeText: "Legacy" }), { resumeText: "Legacy" });
assert.throws(() => Core.normalizeWorkspaceBackup({ version: 2, savedJobs: [] }), /Invalid/);
assert.throws(() => Core.normalizeWorkspaceBackup({ version: 1, savedJobs: [{ id: "duplicate" }, { id: "duplicate" }] }), /Invalid/);

const generatedAnswers = Core.partitionGeneratedAnswers({
  question1: "Yes",
  sponsorshipRequired: "Yes",
  "What are your pay expectations?": "100000",
  start: "June",
  sensitive: "ignored",
  unsolicited: "ignored"
}, [
  { id: "question1", question: "Are you legally authorised to work here?" },
  { id: "sponsorshipRequired", question: "Choose an answer" },
  { id: "pay", question: "What are your pay expectations?" },
  { id: "start", question: "When can you start?" },
  { id: "sensitive", question: "Passport number" }
]);
assert.deepStrictEqual({ ...generatedAnswers.accepted }, { start: "June" });
assert.deepStrictEqual({ ...generatedAnswers.review }, {
  question1: "Yes", sponsorshipRequired: "Yes", pay: "100000"
});

// Live boards: token parsing (names, URLs), API URLs, shape detection
assert.deepStrictEqual(Core.parseBoardTokens("stripe, Figma\nhttps://boards.greenhouse.io/notion?x=1; stripe"), ["stripe", "figma", "notion"]);
assert.deepStrictEqual(Core.parseBoardTokens(""), []);
assert.strictEqual(Core.boardApiUrl("lever", "Acme Inc"), "https://api.lever.co/v0/postings/acme%20inc?mode=json");
assert.strictEqual(Core.boardApiUrl("bogus", "x"), "");

// Greenhouse fixture (content HTML stripped to text)
const gh = Core.normalizeBoardJobs("greenhouse", { jobs: [{
  title: "Backend Engineer", absolute_url: "https://boards.greenhouse.io/acme/jobs/1",
  location: { name: "Remote - US" }, updated_at: "2026-01-02",
  content: "<p>Build <b>React</b> APIs &amp; services</p>"
}] }, "acme");
assert.strictEqual(gh.length, 1);
assert.strictEqual(gh[0].title, "Backend Engineer");
assert.strictEqual(gh[0].company, "acme");
assert.strictEqual(gh[0].description, "Build React APIs & services");
assert.strictEqual(Core.normalizeBoardJobs("greenhouse", { nope: 1 }, "acme"), null);
assert.deepStrictEqual(Core.normalizeBoardJobs("greenhouse", { jobs: [] }, "acme"), []);

// Lever fixture (categories, createdAt ms, salaryRange)
const lv = Core.normalizeBoardJobs("lever", [{
  text: "Frontend Developer", hostedUrl: "https://jobs.lever.co/acme/abc",
  categories: { location: "Bengaluru, India", commitment: "Full-time" },
  descriptionPlain: "React role", createdAt: Date.UTC(2026, 0, 3),
  workplaceType: "remote", salaryRange: { min: 100, max: 200, currency: "USD", unit: "year" }
}], "acme");
assert.strictEqual(lv[0].location, "Bengaluru, India");
assert.strictEqual(lv[0].datePosted, "2026-01-03");
assert.strictEqual(lv[0].salary, "USD 100–200/year");
assert.strictEqual(Core.normalizeBoardJobs("lever", { jobs: [] }, "acme"), null);

// Ashby fixture (descriptionHtml, publishedAt, isRemote)
const ab = Core.normalizeBoardJobs("ashby", { jobs: [{
  title: "ML Engineer", jobUrl: "https://jobs.ashbyhq.com/acme/xyz",
  locationName: "Remote", employmentType: "Full-Time",
  descriptionHtml: "<p>ML &amp; data</p>", publishedAt: "2026-01-04", isRemote: true
}] }, "acme");
assert.strictEqual(ab[0].workType, "Remote");
assert.strictEqual(ab[0].description, "ML & data");
assert.strictEqual(Core.normalizeBoardJobs("ashby", [], "acme"), null);

// Filtering: keyword score (title beats body), location tokens, URL dedupe
const mixed = [
  { title: "React Developer", company: "Acme", location: "Remote", description: "", url: "https://x/1" },
  { title: "Backend Developer", company: "Acme", location: "Bengaluru, India", description: "react mentioned", url: "https://x/2" },
  { title: "React Developer", company: "Acme", location: "Remote", description: "", url: "https://x/1#dup" },
  { title: "Designer", company: "Acme", location: "Remote", description: "figma", url: "https://x/3" }
];
assert.strictEqual(Core.filterBoardJobs(mixed, "", "").length, 3);
assert.strictEqual(Core.filterBoardJobs(mixed, "react", "").length, 2);
assert.strictEqual(Core.filterBoardJobs(mixed, "react", "india").length, 1);
assert.strictEqual(Core.filterBoardJobs(mixed, "react", "remote").length, 1);
const byPlace = [
  { location: "Bengaluru, Karnataka" }, { location: "Mumbai" },
  { location: "US only", workType: "Remote" }, { location: "Worldwide", workType: "Remote" },
  { location: "New York" }, { location: "New Delhi" }
];
assert.deepStrictEqual(Core.filterBoardJobs(byPlace, "", "Pune, Bangalore, Mumbai"), byPlace.slice(0, 2));
assert.deepStrictEqual(Core.filterBoardJobs(byPlace, "", "Remote (Global)"), [byPlace[3]]);
assert.deepStrictEqual(Core.filterBoardJobs(byPlace, "", "New Delhi, Remote"), [byPlace[2], byPlace[3], byPlace[5]]);
const rankedPosts = [{ title: "Engineer", description: "C++" }, { title: "C++ developer" }, { title: "Accountant" }];
assert.deepStrictEqual(Core.filterBoardJobs(rankedPosts, '"C++"', ""), [rankedPosts[1], rankedPosts[0]]);
assert.deepStrictEqual(Core.filterBoardJobs(rankedPosts, "C++", "", [], true), [rankedPosts[1]]);
assert.deepStrictEqual(Core.filterBoardJobs(mixed, "React Developer, Designer", "", [], true), [mixed[0], mixed[3]]);
assert.deepStrictEqual(Core.filterBoardJobs(mixed, "React Developer", "India", [], true), []);
assert.deepStrictEqual(Core.filterBoardJobs([{ title: "JavaScript Developer" }], "Java", "", [], true), []);

// Directory lookup stays local, and each button maps to a usable board token.
const companies = Core.searchBoardDirectory("", "auto");
assert.strictEqual(new Set(companies.map(c => c.token)).size, companies.length);
companies.forEach(c => assert.ok(Core.boardApiUrl(c.type, c.token)));
assert.deepStrictEqual(Core.searchBoardDirectory("  MEES ", "auto"), [{ name: "Meesho", type: "lever", token: "meesho" }]);
assert.deepStrictEqual(Core.searchBoardDirectory("mees", "ashby"), []);
assert.ok(Core.searchBoardDirectory("ashby").some(c => c.token === "notion"));
assert.strictEqual(Core.earlyCareerGroup(null), "");
assert.strictEqual(Core.earlyCareerGroup(4), "");
assert.match(Core.earlyCareerGroup(0), /"no experience"/);
assert.match(Core.earlyCareerGroup(2), /"0-2 years"/);
assert.doesNotMatch(Core.earlyCareerGroup(2), /0-3/);

// The threshold is a ceiling on the required minimum, including its endpoint.
function yearsFor(description) { return Core.experienceRequirements({ description }); }
function fitFor(description, limit = 2) { return Core.experienceFit(yearsFor(description), limit); }
assert.strictEqual(fitFor("2–4 years of relevant experience"), "within");
assert.strictEqual(fitFor("2–4 years of relevant experience", 1), "above");
assert.strictEqual(fitFor("Experience: 0 to 2 yrs", 0), "within");
assert.strictEqual(fitFor("Fresh graduates are welcome", 0), "within");
assert.strictEqual(fitFor("No prior experience required", 0), "within");
assert.strictEqual(fitFor("1+ years working with Java", 0), "above");
assert.strictEqual(fitFor("3+ years of professional experience", 3), "within");
assert.strictEqual(fitFor("3+ years of professional experience"), "above");
assert.strictEqual(fitFor("You have 5+ years of hands-on experience"), "above");
assert.strictEqual(fitFor("Looking for 5 years of experience with Python"), "above");
assert.strictEqual(fitFor("5 years of experience required, React preferred"), "above");
assert.strictEqual(fitFor("3-6 years of relevant experience, preferably in finance"), "above");
assert.strictEqual(fitFor("Preferably 3 years of experience in finance"), "stretch");
assert.strictEqual(fitFor("At least three years' experience"), "above");
assert.strictEqual(fitFor("5+ years shipping production software"), "above");
assert.strictEqual(fitFor("5 YOE"), "above");
assert.strictEqual(fitFor("1.5 years of experience", 1), "above");
assert.strictEqual(fitFor("3 years required", null), "listed");
assert.strictEqual(fitFor("2 years required, 5 years preferred"), "stretch");
assert.strictEqual(fitFor("3 years of experience is a plus"), "stretch");
assert.strictEqual(fitFor("Preferred qualifications:\n5 years of experience\nRequired:\n1 year of experience"), "stretch");
assert.strictEqual(fitFor("5 years required and 2 years preferred"), "above");
assert.strictEqual(fitFor("5+ years of experience, including 1 year leading or managing engineers"), "above");
assert.strictEqual(fitFor("1 year of experience; 3 years with SQL"), "above");
assert.strictEqual(fitFor("Bachelor's and 5 years of experience or a Master's and 3 years of experience"), "unknown");
assert.strictEqual(Core.experienceRequirements({ title: "Engineer (3+ years)" }).required.minimum, 3);
assert.match(yearsFor("Build software. 5 years required.").required.evidence, /5 years required/);
for (const text of ["", "Senior engineer", "Entry level engineer", "Graduated in 2025", "18 years of age",
  "4 year degree", "We have 20 years of experience.", "For over 10 years we have been building apps.",
  "Sabbatical after 5 years of service", "We launched 3 years ago."]) {
  assert.strictEqual(fitFor(text), "unknown", text);
}
const filters = { hideAbove: true, includeUnknown: true, includeStretch: true };
assert.ok(!Core.includeExperience("above", filters));
assert.ok(Core.includeExperience("within", filters));
assert.ok(Core.includeExperience("unknown", filters));
assert.ok(Core.includeExperience("stretch", filters));
assert.ok(Core.includeExperience("above", { ...filters, hideAbove: false }));
assert.ok(!Core.includeExperience("unknown", { ...filters, includeUnknown: false }));
assert.ok(!Core.includeExperience("stretch", { ...filters, includeStretch: false }));

// Qualifications are often outside Lever's description or in encoded HTML.
const leverLists = Core.normalizeBoardJobs("lever", [{
  text: "Engineer", descriptionPlain: "Join the team.", additionalPlain: "Remote.",
  lists: [{ text: "Requirements", content: "<li>2 years of experience</li>" },
    { text: "Preferred qualifications", content: "<li>5+ years in fintech</li>" }]
}], "acme")[0];
assert.strictEqual(fitFor(leverLists.description), "stretch");
assert.match(leverLists.description, /Remote\./);
const encoded = Core.normalizeBoardJobs("greenhouse", { jobs: [{
  title: "Engineer", content: "&lt;h3&gt;Minimum qualifications&lt;/h3&gt;&lt;li&gt;3&amp;ndash;5 years of experience&lt;/li&gt;"
}] }, "acme")[0];
assert.strictEqual(Core.experienceRequirements(encoded).required.minimum, 3);
assert.strictEqual(fitFor(Core.normalizeBoardJobs("ashby", { jobs: [{
  title: "Engineer", descriptionHtml: "<h3>Nice to have</h3><p>4 years of experience</p>"
}] }, "acme")[0].description), "stretch");

// Board pagination preserves ranking and makes matches beyond 100 reachable.
const openings = Array.from({ length: 103 }, (_, i) => i);
assert.deepStrictEqual(Core.boardPage([], 4), { page: 1, pages: 0, start: 0, jobs: [] });
assert.deepStrictEqual(Core.boardPage(openings, 0).jobs, [0, 1, 2, 3, 4, 5]);
assert.deepStrictEqual(Core.boardPage(openings, 2).jobs, [6, 7, 8, 9, 10, 11]);
assert.deepStrictEqual(Core.boardPage(openings, 99), { page: 18, pages: 18, start: 102, jobs: [102] });
assert.strictEqual(Core.boardPage(openings.slice(0, 6), 2).page, 1);

// Experience levels: each level ORs its wordings; several levels union.
const levelJobs = [
  { title: "Software Engineer Intern", company: "Acme", location: "Remote", description: "", employmentType: "", url: "https://x/i1" },
  { title: "Backend Developer", company: "Acme", location: "Remote", description: "Entry level role, 0-2 years", employmentType: "", url: "https://x/i2" },
  { title: "Senior Backend Developer", company: "Acme", location: "Remote", description: "5+ years of experience", employmentType: "Full-time", url: "https://x/i3" },
  { title: "Support Engineer", company: "Acme", location: "Remote", description: "Freshers with no experience may apply", employmentType: "", url: "https://x/i4" }
];
assert.strictEqual(Core.experienceGoogleGroup([]), "");
assert.strictEqual(Core.experienceGoogleGroup(["bogus"]), "");
assert.strictEqual(Core.experienceGoogleGroup(["internship"]), "(internship OR intern)");
assert.strictEqual(Core.experienceGoogleGroup(["internship", "fresher"]),
  '(internship OR intern OR fresher OR freshers OR "fresh graduate" OR "no experience" OR "0 years experience")');
assert.deepStrictEqual(Core.experienceTerms(["entry", "entry"]),
  ["entry level", "new grad", "recent graduate", "0-2 years", "0-1 year"]);
assert.strictEqual(Core.filterBoardJobs(levelJobs, "", "", []).length, 4);
assert.strictEqual(Core.filterBoardJobs(levelJobs, "", "").length, 4);
assert.strictEqual(Core.filterBoardJobs(levelJobs, "", "", ["internship"]).length, 1);
assert.strictEqual(Core.filterBoardJobs(levelJobs, "", "", ["entry"]).length, 1);
assert.strictEqual(Core.filterBoardJobs(levelJobs, "", "", ["fresher"]).length, 1);
assert.strictEqual(Core.filterBoardJobs(levelJobs, "", "", ["entry", "fresher"]).length, 2);
assert.strictEqual(Core.filterBoardJobs(levelJobs, "backend", "", ["entry"]).length, 1);

// Read-back snapshots: a fill only counts as landed when the field's own
// value/checked state matches the wanted answer after setting it.
assert.strictEqual(Core.snapshotMatchesAnswer("ada@example.com", { value: "ada@example.com" }), true);
assert.strictEqual(Core.snapshotMatchesAnswer("ada@example.com", { value: "" }), false);
assert.strictEqual(Core.snapshotMatchesAnswer("United States", { value: "US", selectedText: "United States" }), true);
assert.strictEqual(Core.snapshotMatchesAnswer("Yes", { checked: true, text: "Yes" }), true);
assert.strictEqual(Core.snapshotMatchesAnswer("No", { checked: true, text: "Yes" }), false);
assert.strictEqual(Core.snapshotMatchesAnswer("Construction", { checked: true, text: "Construction" }), true);
assert.strictEqual(Core.snapshotMatchesAnswer("IT/Tech", { ariaChecked: "true", text: "IT/Tech" }), true);
assert.strictEqual(Core.snapshotMatchesAnswer("IT/Tech", { ariaChecked: "false", text: "IT/Tech" }), false);
assert.strictEqual(Core.snapshotMatchesAnswer("", { value: "x" }), false);
assert.strictEqual(Core.snapshotMatchesAnswer("x", null), false);

// Phrase-safe saved-answer matching: short saved keys like "no" or "work"
// must not hijack unrelated questions on new sites, while autocomplete hints
// match standard fields regardless of label text.
assert.strictEqual(
  Core.matchField("Do you have a portfolio?", {}, { no: "No", work: "5 years" }),
  null
);
assert.strictEqual(
  Core.matchField("Unlabeled field", profile, {}, { autocomplete: "given-name" }),
  "Ada"
);
assert.strictEqual(
  Core.matchField("Unlabeled field", profile, {}, { autocomplete: "section-main email" }),
  "ada@example.com"
);
assert.strictEqual(
  Core.matchField("Aadhaar number", profile, {}, { autocomplete: "email" }),
  null
);

// Input constraint formatting (date, month, number, maxLength) and prompt hints.
assert.strictEqual(Core.formatValueForInput("05/15/2026", { inputType: "date" }), "2026-05-15");
assert.strictEqual(Core.formatValueForInput("2026-05-15", { inputType: "month" }), "2026-05");
assert.strictEqual(Core.formatValueForInput("05/2026", { inputType: "month" }), "2026-05");
assert.strictEqual(Core.formatValueForInput("$120,000/yr", { inputType: "number" }), "120000");
assert.strictEqual(Core.formatValueForInput("abcdef", { inputType: "text", maxLength: 3 }), "abc");

const hintMsgs = Core.answersMessages(
  { profile: {}, resumeText: "", job: {} },
  [{ id: "start", type: "date", question: "Start date", placeholder: "YYYY-MM-DD", autocomplete: "bday" }]
);
assert.ok(hintMsgs[1].content.indexOf("placeholder: YYYY-MM-DD") >= 0);
assert.ok(hintMsgs[1].content.indexOf("autocomplete: bday") >= 0);

assert.strictEqual(Core.dropdownMatch("Master of Science", ["MBA", "MS"], "Degree"), 1);
assert.strictEqual(Core.dropdownMatch("MCA", ["Bachelor’s", "Master’s"], "Education level"), 1);
assert.strictEqual(Core.dropdownMatch("MCA", ["MS"], "Degree title"), -1);
assert.strictEqual(Core.dropdownMatch("Computer Applications", ["Computer Science"], "Course"), -1);
assert.strictEqual(Core.dropdownMatch("Master of Science", ["MS", "M.Sc."], "Degree"), -1);
assert.strictEqual(Core.dropdownMatch("C++", ["C", "C#"], "Language"), -1);
console.log("core.test.js: all passed");
