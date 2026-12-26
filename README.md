# Hasslifi Job (BYOK)

Job applications without the hassle. Hasslifi Job is a bring-your-own-key
(BYOK) Chrome extension for finding jobs, tailoring resumes, tracking
applications, and autofilling forms, using **your own** Groq, NVIDIA NIM, or
OpenAI-compatible API key. It began as an independent recreation of the Rezifi
job-application extension; it is not affiliated with or endorsed by Rezifi.

There is no Hasslifi account, sign-in, paywall, or server here. Your key, profile,
resume, saved answers, tracked jobs, and generated outputs live in
`chrome.storage.local` (this browser only) and are sent only to the provider
you choose. Board listings are fetched directly from each company's public
board API — only the board slug goes in the URL; keyword/location filtering
happens locally in the panel.

> Honest note on "unlimited and free": Groq and NVIDIA free tiers have rate
> limits and quotas. There is no paywall here, and it does not make any
> provider unlimited.

## Panel tour

The side panel has seven tabs, in workflow order:

- **Provider** — your provider, API key, and model (each provider keeps its own).
- **Find** — discover postings: AI role suggestions, job-site search links, and
  live company-board listings.
- **Job** — the posting on the current tab, captured or pasted, plus Save to Tracker.
- **Tracker** — your saved jobs with application status, notes, match scores,
  and the texts generated for each job.
- **Profile** — profile fields, resume text, saved screening answers, and
  workspace backup and restore.
- **Generate** — match analysis, ATS keyword coverage, tailored LaTeX resume,
  cover letter, and screening answers.
- **Fill** — autofill the application form on the current page (with optional
  multi-step auto-advance).

## What it does

### Find jobs

- **Suggest roles & keywords from resume** — text-only: one provider call over
  the resume text in the Profile tab (plus profile) returns up to 5 grounded
  job titles, 8–12 search keywords copied from the resume (no invented skills,
  no inflated seniority), and the stated location if any. Roles and keywords
  render as small pickable chips: clicking toggles the phrase in/out of the
  search box, so several roles can be selected together (selecting a role also
  fills Location if blank), and the site search links rebuild on every pick.
  The recency filter includes **Last 3 days** (Indeed `fromage=3`,
  LinkedIn `f_TPR=r259200`, Glassdoor `fromAge=3`, Google custom date range).
  Suggestions are saved locally and restored on reopen. No job-description
  capture is needed for this step.
- **Job-site search links** — builds ready-to-open searches on Indeed,
  LinkedIn, Glassdoor, and Wellfound (direct), plus Lever, Greenhouse, and
  Ashby via Google `site:` queries, with keyword/location/recency applied.
  Pick several suggestions or type alternatives separated by commas.
  For example, `Software Engineer, Full Stack Engineer, Web Developer` gives
  `site:jobs.lever.co ("Software Engineer" OR "Full Stack Engineer" OR "Web Developer")`
  on Lever. Google links and **Copy query** use the same alternatives.
  Expand **Search each phrase separately on Google** to check a single title
  across the selected sites with the same filters.
  Put quotes around a title containing a comma to keep it together.
  Open a posting, then capture it in the Job tab. Nothing is scraped.
- **Live company boards** — fetches real openings from a company's public
  Greenhouse, Lever, or Ashby board API (no scraping, no key):
  - Enter board slugs or board URLs (e.g. `stripe, figma` or
    `https://boards.greenhouse.io/stripe`), or pick a board type.
    **Auto** tries Greenhouse → Lever → Ashby per slug until one returns that
    provider's JSON shape (a recognized board with zero openings counts).
  - Adjust keywords, location and experience after fetching to refine the list
    locally. **Remote only** uses the board's work type or location. **Hide
    tracked jobs** removes postings already in Tracker. Results are deduplicated
    by URL and ranked with more weight on title matches. The panel shows the
    first 100 matches. The recency filter applies to search links only.
  - Each listing shows title/company/location/work type/salary/posted date and
    the source board, with **Load in Job tab** (fills every field, including
    the description when the board API provides one) and **Save to Tracker**
    (disabled as "Saved ✓" once tracked).
  - Requests time out after 15s; boards that fail are listed by name without
    blocking the others. Board names/type are saved locally with the rest of
    the Find settings.

### Capture and track a job

- **Job capture** — the content script extracts title/company/location/
  description (JSON-LD `JobPosting` first, then page text) from the current
  tab. Anything Chrome blocks can be pasted into the panel manually.
- **Richer fields** — when the posting's JSON-LD carries them, the Job tab also
  shows salary (formatted from `baseSalary`, e.g. `USD 80,000–120,000/year`),
  posted date, employment type, and work type (`jobLocationType`, or Remote
  when the posting declares remote locations). All fields are editable.
- **Tracker** — **Save to Tracker** in Job keeps the posting locally. Search by
  title, company, location or notes and filter by application status. Sort by
  latest update, match score, follow-up date or company. Each job keeps
  - an application status you change on the card
    (saved → applied → interviewing → offer / rejected / skipped),
  - notes and an optional follow-up date. **Due** shows reminders for today and
    earlier in your local timezone. Clear or move the date after following up,
  - the match score, once you run **Analyze match** for that job,
  - every Analyze/Tailor/Cover-letter text you generate for it — generating
    against the current job saves it if it isn't tracked yet and attaches the
    output; click an output on the card to reload it into the Generate tab
    (tailored resumes download as `.tex` as before).
  Jobs dedupe by normalized URL, ignoring known tracking parameters, and
  fall back to title and company when one record has no URL. Pasted jobs
  with incomplete titles or companies and no URL also use the saved description. Generated
  outputs attach to the job selected when generation starts. Automatic
  captures leave a saved Job draft in place. **Export CSV** downloads
  a spreadsheet summary. Use the workspace JSON backup to restore jobs and
  their generated outputs.

### Generate

- **Prepare application** — open Generate from the Job tab to tailor a resume
  or resume a draft. Generate shows what’s needed before making a provider call.
  Expand **Compare with profile resume** to check the proposed text against
  your current resume. **Saved materials** opens earlier versions for the current
  job. The editor keeps your current unsaved job-material edits in this browser
  so you can reopen the panel and continue. **Save version** keeps edits to
  resumes, cover letters, and match analyses with the job. Tracker keeps the
  latest 20 outputs per job. **Cancel generation** stops an in-progress request
  and restores the previous output. Download the edited `.tex` file for compilation.
  **Save & continue to Fill** saves pending edits before opening Fill.
  With a saved draft, choose **Continue to Fill**. Start autofill from the form
  with **Fill this page**.
- **Match analysis** — score, strong matches, gaps, and ATS keywords, grounded
  in your resume only. The numeric score is parsed out and stored on the
  Tracker card.
- **ATS keyword coverage (no AI)** — a local, deterministic check: up to 30
  terms (including multi-word phrases and one-off capitalized tools like
  Kubernetes) ranked by frequency in the job description, reported as present
  in or missing from your resume text, with a frequency-weighted coverage %.
  With a supported tailored resume open for this job, the check compares
  your profile resume and draft using the text from the print preview. The
  comparison updates as you edit the draft and shows keyword matches gained or lost.
  No provider call and no quota used. "Missing" terms are worth adding only
  where you genuinely have that experience.
- **Tailor resume** — rewrites your resume text toward the job's keywords as
  **LaTeX code** (complete `.tex`, using the sample template skeleton in
  `docs/sample-latex-resume.md`: `\employer`, `\project`, `\techstack`,
  `\education` commands), downloaded via **Download .tex**. Prompts forbid inventing employers,
  dates, degrees, or metrics, require escaping LaTeX specials, and the output
  is fence-stripped so it downloads as clean `.tex` source.
- **Cover letter** — generated from the same facts, max ~350 words.
- **Preview for PDF** — preview the edited resume or cover letter and choose
  **Print / Save PDF**, then Save as PDF in the browser print dialog. The local preview formats text from
  the Hasslifi template. **Download plain text** exports the resume text from
  that preview. For full TeX formatting or other macros, download
  the source and compile it separately. Attach the resulting file manually.
- **Import a resume** — Profile accepts plain text, Markdown and unencrypted
  Word `.docx` files up to 10 MB. Word import reads the main document text
  locally. Check contacts and formatting, especially if the file used headers,
  text boxes or images. The editor imports up to 60,000 characters.
- **Extract profile from resume** — one provider call over your resume
  text returns JSON (name, email, phone, links, location, etc.) and fills the
  profile fields for review. Values are copied only if stated in the resume;
  fields it doesn't state are left unchanged.
- **Workspace backup and restore** — the Profile tab exports your profile,
  resume, saved answers, Job draft, and Tracker records with their generated
  outputs to a local JSON file. API credentials stay in provider settings.
  The restore dialog lists the data it will replace. Older profile JSON files
  still import. Expand **Saved screening answers** to manage answers separately.

### Fill the application

- **Mark as applied** updates a saved job in Tracker after you submit on the site.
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
  answer just those fields** when an API key is set. New AI suggestions about
  names, education, work authorization, sponsorship, or pay appear under **Needs your answer**
  for review. Choose how to apply the answer from there.
  Auto-advance pauses while review is pending. Profile values and previously
  saved answers remain available to Fill.
- **Dropdowns** — Fill waits up to six seconds per attempt for native
  selects and supported searchable dropdowns to load their options. For
  recognized education fields, it can match equivalent labels such as
  `Master of Science` and `MS`, or select `Master’s` for `MCA` when the
  field asks for an education level. A related option such as
  `Computer Science` for `Computer Applications` stays a manual choice.
  A selection must be verified before Fill counts it as completed.
- **Ask-you fallback** — anything still unanswered after profile, saved
  answers, and the AI (or an AI answer matching no option) is presented in
  the panel under **Needs your answer**: text questions as text boxes,
  choice questions with their real options to pick from. You can answer
  there, or press **Fill this on the page** to have that field highlighted
  on the application page and fill it yourself. Choose **Use answers on
  this page only** for a one-off choice, or **Save answers & fill page**
  to reuse your answers later. Use **Remember page fills** to save values
  you entered on the application page yourself.
  Sensitive/password/file fields are never harvested or asked. It **never**:
  fills passwords, PAN/Aadhaar/SSN, passport/government ID, bank/card details,
  or captchas; uploads files; or presses final Submit/Apply.
- **Opt-in auto-advance** — tick **Auto-advance to the next step after
  filling** in the Fill tab (off by default) to automatically click
  Next/Continue buttons and refill subsequent steps (up to 10 steps), stopping
  if unanswered fields, unverified dropdown selections, or validation errors
  appear. Final Submit/Apply buttons
  are always denied.

### UI, UX & Accessibility

- **Warm-paper & forest-green design system** (`tokens.css`, `base.css`,
  `sidepanel.css`) — built with OKLCH color tokens supporting both light mode
  and automatic dark mode (`prefers-color-scheme: dark`).
- **Accessible navigation & states** — sticky single-row scrollable 7-tab rail
  with ARIA roving-tabindex keyboard navigation (`ArrowLeft`/`ArrowRight`/
  `Home`/`End`), instant `:focus-visible` outlines, `aria-busy` loading states,
  `aria-live` status announcements, 3-channel disabled states, and
  `prefers-reduced-motion: reduce` support.

## What is intentionally out of scope (v0.1.0)

- Accounts/sign-in, entitlements/paywall, goals, web app, and any
  cross-device sync. The Tracker is local to this browser, with backup and
  restore available from Profile.
- Automatic attachment of documents, PDF import, and legacy Word `.doc` import.
- LinkedIn Easy Apply multi-step automation and learned-answer syncing.
- Auto-submit of any application.
- Universal support for custom widgets. Fill handles native controls and
  supported ARIA widgets in accessible frames and open shadow roots.
  Job auto-capture runs when a page loads. On single-page apps, press
  **Capture job from this tab** after navigating.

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

Chrome loads the source files directly. After updating an unpacked copy,
click **Reload** for the extension and refresh the application tab.

1. Open `chrome://extensions` in Chrome (or Edge/Brave).
2. Turn on **Developer mode**.
3. **Load unpacked** → select this folder (`hasslifi-job`).
4. Pin the icon, open a job posting, and press `Ctrl+Shift+Y` / `Command+Shift+Y`
   (or the toolbar icon) to open the side panel.
5. In the panel: choose a provider, paste your API key, Test connection, fill
   your profile + resume — then either capture the posting on the current tab,
   search the Find tab, or fetch live listings from a company board. Save jobs
   to the Tracker, generate against them, and Fill applications page by page.

Because the content script matches all sites (like the original's any-site
autofill), Chrome will warn about broad site access at install time.

## Verify

```sh
node --check lib/core.js background.js content.js sidepanel.js
node tests/core.test.js
python3 -m json.tool manifest.json > /dev/null
```

Then manually in the browser: load unpacked, Test connection with a real key,
capture a posting (check salary/type/work-type fields when the posting lists
them), save it to the Tracker and reopen it, run **Check ATS keyword coverage**
(no provider call), tailor a resume, and try **Fetch live listings** for a
known board (e.g. `stripe`) with a keyword filter — Load one listing into the
Job tab and Save another to the Tracker. Open any application form → **Fill
application on this page** (it asks the provider about fields your profile/
saved answers do not cover, including radio/checkbox groups), and confirm
sensitive fields stayed empty, unpicked options show as "Not selected", and
nothing auto-submitted. **Answer on-page questions** remains available to
preview/edit answers before filling.

## Layout

- `lib/core.js` — provider presets/endpoints, prompt builders, JSON parsing,
  sensitive-field guard, profile field matching, ATS keyword coverage, Tracker
  helpers (job upsert/outputs/score parsing, salary formatting), and live-board
  clients' pure logic (token parsing, API URLs, Greenhouse/Lever/Ashby
  normalization and filtering). Shared by background, panel, and content
  scripts; also runnable under Node for tests.
- `background.js` — service worker: opens the side panel, proxies LLM calls so
  keys/endpoints stay off web pages, stores auto-captured jobs.
- `content.js` — job extraction (including salary/type/work-type from JSON-LD),
  form-field listing, autofill (no clicks).
- `sidepanel.html/.css/.js` + `tokens.css` + `base.css` — the panel UI:
  OKLCH light/dark design tokens, accessible base styles, Provider/Find/Job/
  Tracker/Profile/Generate/Fill tabs, live-board fetching, Tracker rendering
  and CSV export, saved-answers manager, JSON backup, and generation/autofill
  actions.
- `tests/core.test.js` — unit tests for the shared logic above (providers,
  prompts, matching, keyword coverage, Tracker, live boards).
- `docs/sample-latex-resume.md` — anonymised sample LaTeX resume template with
  the same skeleton the tailor prompt emits.

## License

MIT — see [LICENSE](LICENSE). Rezifi is a trademark of its respective owner;
this project is not affiliated with or endorsed by Rezifi.
