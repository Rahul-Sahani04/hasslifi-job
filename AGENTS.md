# AGENTS.md — Hasslifi Job (BYOK)

Canonical instructions for any AI agent (OpenCode, Claude Code, Antigravity/Gemini, Codex, …)
working in this repo. `CLAUDE.md` and `GEMINI.md` are stubs that point here.

## Project snapshot

- **Hasslifi Job** is a bring-your-own-key (BYOK) Chrome extension (Manifest V3, min Chrome 120):
  find jobs, tailor resumes, track applications, autofill forms — using the user's own
  Groq / NVIDIA NIM / OpenAI-compatible API key. No account, server, sync, or paywall.
- **Vanilla HTML/CSS/JS, no build step, no bundler, no npm, no dependencies.** Files ship as-is
  and are loaded unpacked. Do not add a framework, build tool, or dependency without explicit instruction.
- All user data (key, profile, resume, saved answers, tracker) lives in `chrome.storage.local`
  in this browser only, and is sent only to the provider the user chose.

## Layout

| File | Role |
| --- | --- |
| `manifest.json` | MV3 manifest, permissions, CSP, content-script registration |
| `lib/core.js` | Shared pure logic (`window.ReziCore` + Node `module.exports`): providers, prompts, parsing, sensitive-field guard, ATS coverage, Tracker, live boards |
| `background.js` | Service worker: opens panel, proxies LLM calls (keeps keys off web pages), frame injection (`ENSURE_CONTENT`), stores captured jobs |
| `content.js` | Job extraction (JSON-LD first), form-field listing, autofill (never submits) |
| `sidepanel.html/.js`, `sidepanel.css`, `tokens.css`, `base.css` | Panel UI: Provider/Find/Job/Tracker/Profile/Generate/Fill tabs, OKLCH light/dark tokens |
| `tests/core.test.js` | Plain-`assert` Node tests for `core.js` (no framework) |
| `docs/sample-latex-resume.md` | LaTeX resume skeleton the tailor prompt emits |

## Non-negotiable invariants

1. **API correctness:** Groq uses `max_completion_tokens`, `top_p: 1`, and `reasoning_effort` only for `openai/gpt-oss-*`; other providers keep `max_tokens`. Each provider keeps its own key/model slot (`settingsByProvider`) — never cross-use slots.
2. **Keys stay local:** keys only in `chrome.storage.local`, used only by the background worker; never logged, never sent to pages/content scripts, never committed (test fixtures use `"test-key"`).
3. **Sensitive fields are never filled/harvested/asked:** passwords, PAN/Aadhaar/SSN, passport/gov ID, bank/card, captchas, file uploads — gated by `Core.isSensitiveLabel` in every path.
4. **Never auto-submit** an application. Opt-in auto-advance clicks Next/Continue only (max 10 steps); final Submit/Apply always denied.
5. **No scraping:** board listings come from public Greenhouse/Lever/Ashby JSON APIs only; job-site links open searches, nothing is scraped. No accounts, telemetry, cloud, or backend.
6. **Grounded generation:** prompts never invent employers, dates, degrees, metrics, skills, or seniority beyond the user's resume/profile.
7. Keep the working tree's existing changes intact; keep diffs small and focused; do not commit unless asked.

## Coding conventions

- `"use strict"` everywhere; `core.js`/`content.js` use an IIFE with `var`/function declarations and the `window.ReziCore` global — match the surrounding style, don't reformat untouched code.
- Pure logic goes in `lib/core.js` (must stay loadable under Node for tests: no top-level `window`/`document`/`chrome`). DOM/`chrome.*` work stays in `sidepanel.js`/`background.js`/`content.js`.
- UI: colors/spacing/type/motion via tokens in `tokens.css` (OKLCH, light + `prefers-color-scheme: dark`); preserve roving-tabindex tabs, `:focus-visible`, `aria-live`/`aria-busy`, and `prefers-reduced-motion` handling. Treat all page/provider text as untrusted (render via `textContent`/escaping).

## Project skills

Skills live canonically in `.agents/skills/` and are mirrored by symlink at
`.claude/skills/` (Claude Code) and `.opencode/skills/` (OpenCode). Load the relevant one before starting:

| Skill | Use when |
| --- | --- |
| `chrome-extension-mv3` | Touching `manifest.json`, `background.js`, `content.js`, permissions, messaging, injection |
| `hasslifi-core-logic` | Changing `lib/core.js` (providers, prompts, Tracker, boards…) or its tests |
| `sidepanel-ui-accessibility` | Changing `sidepanel.*`, `tokens.css`, `base.css`, tabs, or visual/a11y work |
| `extension-security-privacy` | Anything touching keys, provider calls, storage, autofill, or the sensitive-field guard |
| `verify-extension` | Finishing any change: exact verify commands + manual browser checklist |

Registry skills installed from [skills.sh](https://www.skills.sh/) into `.agents/skills/`
(tracked in `skills-lock.json`; update with `npx skills update -p`, list with `npx skills list`):

| Skill (`owner/repo`) | Use when |
| --- | --- |
| `chrome-extensions` (`GoogleChrome/modern-web-guidance`, official Chrome team) | MV3 development/debugging and Chrome Web Store publishing prep |
| `accessibility` (`addyosmani/web-quality-skills`) | WCAG 2.2 a11y audit of the side panel |
| `web-design-guidelines` (`vercel-labs/agent-skills`) | UI/UX review of panel files (`file:line` findings) |

Caveats: `chrome-extensions` reference docs contain CSP-sandbox playground examples (`eval`/`postMessage`/raw-HTML patterns for isolated demos — Socket flags this LOW anomaly); never copy those patterns into this extension — the `extension-security-privacy` skill and invariants above govern. Considered and **not** installed: Cloudflare `security-audit` (Snyk Fail), Playwright/`agent-browser` skills (no e2e infra in this repo).

## Verify (before reporting done)

```sh
node --check lib/core.js background.js content.js sidepanel.js
node tests/core.test.js
python3 -m json.tool manifest.json > /dev/null
```

Plus the manual load-unpacked checklist in the `verify-extension` skill when behavior changed.
Report exact commands and actual results; never claim a check passed if it wasn't run.
Full product/UX detail: `README.md`.
