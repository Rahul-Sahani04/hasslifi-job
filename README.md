# Rezifi Rebuilt (BYOK)

Unofficial, clean-room recreation of the Rezifi job-application Chrome extension
(original unpacked source inspected at `../rezifi-source/1.2.21_0`), rebuilt to
call **your own** Groq or NVIDIA NIM API key instead of Rezifi's backend.

There is no Rezifi account, sign-in, paywall, or server here. Your key, profile,
and resume live in `chrome.storage.local` (this browser only) and are sent only
to the provider you choose.

> Honest note on "unlimited and free": Groq and NVIDIA free tiers have rate
> limits and quotas. This removes Rezifi's paywall, it does not make any
> provider unlimited.

## What it does

- **Job capture** — content script extracts title/company/location/description
  (JSON-LD `JobPosting` first, then page text) from the current tab. Anything
  Chrome blocks can be pasted into the panel manually.
- **Richer capture** — besides title/company/location, the Job tab shows salary,
  posted date, employment type, and remote/hybrid/on-site when the posting's
  JSON-LD carries them (all editable).
- **Tracker** — "Save job to Tracker" keeps postings locally with an application
  status (saved/applied/interviewing/offer/rejected/skipped), notes, match
  score, and every text you generate for that job (cover letter, tailored
  `.tex`, analysis) to reload later. Jobs dedupe by URL (or title+company).
  Export to CSV for backup. Re-saving never resets status/score/outputs.
- **Match analysis** — score, strong matches, gaps, and ATS keywords, grounded
  in your resume only. The numeric score is also stored on the Tracker card.
- **ATS keyword coverage (no AI)** — a local, deterministic check in the
  Generate tab: terms and phrases from the job description that do (or don't)
  appear in your resume text, frequency-weighted, with a coverage %. No
  provider call and no quota used.
- **Tailor resume** — rewrites your resume text toward the job's keywords as
  **LaTeX code** (complete `.tex`, using the sample template skeleton in
  `docs/My-sample-latex-resume.md`: `\employer`, `\project`, `\techstack`,
  `\education` commands), downloaded via **Download .tex** — compile it
  yourself (Overleaf/TeX Live) for a PDF. Prompts forbid inventing employers,
  dates, degrees, or metrics, require escaping LaTeX specials, and the output
  is fence-stripped so it downloads as clean `.tex` source.
- **Cover letter** — generated from the same facts, max ~350 words.
- **Extract profile from resume** — one provider call over your pasted resume
  text returns JSON (name, email, phone, links, location, etc.) and fills the
  profile fields for review. Values are copied only if stated in the resume;
  fields it doesn't state are left unchanged.
- **Suggest roles & keywords from resume (Find tab)** — text-only: one provider
  call over the resume text in the Profile tab (plus profile) returns up to 5
  grounded job titles, 8–12 search keywords copied from the resume (no invented
  skills, no inflated seniority), and the stated location if any. Roles and
  keywords render as small pickable chips: clicking toggles the phrase in/out
  of the search box, so several roles can be selected together (selecting a
  role also fills Location if blank), and the site search links rebuild on
  every pick. The recency filter includes **Last 3 days** (Indeed `fromage=3`,
  LinkedIn `f_TPR=r259200`, Glassdoor `fromAge=3`, Google custom date range).
  Suggestions are saved locally and restored on reopen. No job-description
  capture is needed for this step.
- **Live company boards (Find tab)** — fetches real listings from a company's
  public Greenhouse/Lever/Ashby board API (no scraping, no key): enter board
  slugs or URLs, auto-detect the board type, filter with the Find keyword/
  location fields, then Load a listing into the Job tab or Save it straight
  to the Tracker.
- **Screening answers** — reads the visible form fields on the application page
  and asks your provider to answer them, saved locally keyed by field/group
  (radio and checkbox groups are asked once, with the group question and its
  exact options — not once per option like "Yes"/"Construction"; fields with
  no usable label, e.g. a bare `cards[...][field0]` input, are asked with the
  surrounding question text/context instead). Answers for choice questions
  must be the exact option text(s), so they can be matched back reliably.
- **Autofill** — fills matching inputs/selects/radios/checkboxes from your
  profile + saved answers, with React-friendly input events. If a field on
  the current page is covered by neither, **Fill first asks your provider to
  answer just those fields** (when an API key is set), saves the answers, and
  then fills — so a new page of a multi-step form does not need a separate
  manual step first. Options the answer did not pick are reported as "Not
  selected", not as fields to do yourself.
- **Ask-you fallback** — anything still unanswered after profile, saved
  answers, and the AI (or an AI answer matching no option) is presented in
  the panel under **Needs your answer**: text questions as text boxes,
  choice questions with their real options to pick from. You can answer
  there, or press **Fill this on the page** to have that field highlighted
  on the application page and fill it yourself. Either way the answer is
  saved locally — keyed by the field/group id *and* by the question text —
  and reused next time. Values you type/pick on the page itself are also
  remembered on the next Fill (or via **Remember what I filled on the
  page**) before Next, so manual corrections become the saved answer.
  Sensitive/password/file fields are never harvested or asked. It **never**:
  fills passwords, PAN/Aadhaar/SSN, passport/government ID, bank/card details,
  or captchas; uploads files; or presses Next/Submit/Apply. You review each
  page and advance it yourself, then press Fill again.

## What is intentionally not replicated (v0.1.0)

- Rezifi account/sign-in, entitlements/paywall, saved-jobs sync, goals, web app.
- Tailored `.docx`/`.pdf` attachment — tailor output is LaTeX source (`.tex`);
  compile it yourself for a PDF and attach that file yourself.
- `.docx`/`.pdf` resume file parsing — paste the resume text, or upload
  `.txt`/`.md`; text resumes can then use **Extract profile from resume**.
- LinkedIn Easy Apply multi-step automation and learned-answer syncing.
- Auto-submit of any application.

These are listed as follow-ups, not silently stubbed.

## Providers

| Choice | Endpoint | Default model |
| --- | --- | --- |
| Groq | `https://api.groq.com/openai/v1/chat/completions` | `openai/gpt-oss-120b` |
| NVIDIA NIM | `https://integrate.api.nvidia.com/v1/chat/completions` | `meta/llama-3.3-70b-instruct` |
| Custom | your OpenAI-compatible `…/v1` base URL | whatever you type |

Each provider keeps **its own** API key, model, and (for Custom) base URL:
switching provider saves the outgoing provider's values under its slot and
loads the incoming provider's saved values, so a Groq key is never used as an
NVIDIA key or overwritten by one. Slots live in `settingsByProvider` in
`chrome.storage.local` (this browser only); the flat `settings` object mirrors
the active provider for the background worker, and legacy single-slot settings
migrate into their provider's slot on first load after upgrading.

Calls are made with raw `fetch` (no `groq-sdk` dependency in the extension —
the SDK wraps this same endpoint) with `stream: true`. The background worker
reads the SSE chunks (`choices[0].delta.content`, the same chunks the SDK's
`for await` loop yields) and streams them live into the panel's output box;
if a provider answers with plain JSON instead, that is handled too. For Groq
the request uses `max_completion_tokens` (not `max_tokens`), `top_p: 1`, and
— for `openai/gpt-oss-*` models only — `reasoning_effort: "medium"`, matching
Groq's documented shape. Temperatures stay low (0.2–0.5) for generation so
tailored text doesn't drift; only the connection test at 0. Other providers
keep `max_tokens`.

Models are a free-text field with suggestions; type any model your key can use.
Get a key from the Groq console or NVIDIA build portal, paste it into the panel,
and press **Test connection**.

## Install (developer mode)

1. Open `chrome://extensions` in Chrome (or Edge/Brave).
2. Turn on **Developer mode**.
3. **Load unpacked** → select this folder (`rezifi-recreated`).
4. Pin the icon, open a job posting, and press `Ctrl+Shift+Y` / `Command+Shift+Y`
   (or the toolbar icon) to open the side panel.
5. In the panel: choose Groq or NVIDIA NIM, paste your API key, Test connection,
   fill your profile + resume, capture the job, then generate/fill.

Because the content script matches all sites (like the original's any-site
autofill), Chrome will warn about broad site access at install time.

## Verify

```sh
node --check lib/core.js background.js content.js sidepanel.js
node tests/core.test.js
python3 -m json.tool manifest.json > /dev/null
```

Then manually in the browser: load unpacked, Test connection with a real key,
capture a posting, tailor a resume, open any application form → **Fill
application on this page** (it asks the provider about fields your profile/
saved answers do not cover, including radio/checkbox groups), and confirm
sensitive fields stayed empty, unpicked options show as "Not selected", and
nothing auto-submitted. **Answer on-page questions** remains available to
preview/edit answers before filling.

## Layout

- `lib/core.js` — provider presets/endpoints, prompt builders, JSON parsing,
  sensitive-field guard, profile field matching. Shared by background, panel,
  and content scripts; also runnable under Node for tests.
- `background.js` — service worker: opens the side panel, proxies LLM calls so
  keys/endpoints stay off web pages, stores auto-captured jobs.
- `content.js` — job extraction, form-field listing, autofill (no clicks).
- `sidepanel.html/.css/.js` — the panel UI and generation actions.
- `tests/core.test.js` — unit tests for the shared logic above.
