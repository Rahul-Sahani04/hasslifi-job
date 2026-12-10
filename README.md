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
- **Match analysis** — score, strong matches, gaps, and ATS keywords, grounded
  in your resume only.
- **Tailor resume** — rewrites your resume text toward the job's keywords.
  Prompts forbid inventing employers, dates, degrees, or metrics.
- **Cover letter** — generated from the same facts, max ~350 words.
- **Extract profile from resume** — one provider call over your pasted resume
  text returns JSON (name, email, phone, links, location, etc.) and fills the
  profile fields for review. Values are copied only if stated in the resume;
  fields it doesn't state are left unchanged.
- **Screening answers** — reads the visible form fields on the application page,
  asks your provider to answer each one, saves answers locally.
- **Autofill** — fills matching inputs/selects/radios/checkboxes from your
  profile + saved answers, with React-friendly input events. It **never**:
  fills passwords, PAN/Aadhaar/SSN, passport/government ID, bank/card details,
  or captchas; uploads files; or presses Next/Submit/Apply. You review each
  page and advance it yourself, then press Fill again.

## What is intentionally not replicated (v0.1.0)

- Rezifi account/sign-in, entitlements/paywall, saved-jobs sync, goals, web app.
- Tailored `.docx` attachment — output downloads as `.txt`; attach it yourself.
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
capture a posting, tailor a resume, open any application form → **Answer
on-page questions** → **Fill application on this page**, and confirm sensitive
fields stayed empty and nothing auto-submitted.

## Layout

- `lib/core.js` — provider presets/endpoints, prompt builders, JSON parsing,
  sensitive-field guard, profile field matching. Shared by background, panel,
  and content scripts; also runnable under Node for tests.
- `background.js` — service worker: opens the side panel, proxies LLM calls so
  keys/endpoints stay off web pages, stores auto-captured jobs.
- `content.js` — job extraction, form-field listing, autofill (no clicks).
- `sidepanel.html/.css/.js` — the panel UI and generation actions.
- `tests/core.test.js` — unit tests for the shared logic above.
