---
name: extension-security-privacy
description: Use for any change touching API keys, provider calls, chrome.storage, autofill/screening answers, the sensitive-field guard, permissions/CSP, or untrusted page/job/provider content. This is a BYOK extension — keys and personal data must never leave the user's browser except to the provider they chose.
---

# Security & privacy (BYOK invariants)

## Non-negotiables

- **Keys stay local.** Provider API keys live only in `chrome.storage.local` (`settingsByProvider` slots) and are read by the background worker to make calls. Never log a key, never put one in a URL, prompt, error message, test fixture (use `"test-key"`), commit, or screenshot. Never send a key to a web page or content script.
- **Direct-to-provider only.** Calls go from the background worker to the user's chosen provider endpoint (Groq / NVIDIA NIM / their custom OpenAI-compatible base URL) via raw `fetch`. No other server, analytics, telemetry, or third-party endpoint may receive user data. Board listings go to public board APIs with only the board slug in the URL; keyword/location filtering is local.
- **Send minimum metadata.** Provider calls carry only what the approved flow needs (resume/job text the user is generating from). Don't add fields because they're available.

## Sensitive-field guard (core safety feature)

- `Core.isSensitiveLabel` (`lib/core.js`, `SENSITIVE` regex) gates every harvest/fill path in `content.js` and `sidepanel.js`. **Never fill, ask the provider about, or harvest:** passwords, PAN/Aadhaar/SSN, passport/government IDs, bank/card details, captchas, or file-upload fields.
- If you change field listing, grouping (radio/checkbox units), or the "Needs your answer" fallback, sensitive fields must still be skipped (`skipped: "sensitive-never-filled"`), and choice answers must match exact option text.
- **Never auto-submit.** Fill may click Next/Continue only when the user explicitly opted into auto-advance (max 10 steps, stops on unanswered fields/validation errors). Final Submit/Apply buttons are always denied. Don't weaken either rule.

## Boundaries

- Extension CSP in `manifest.json` stays `'self'`-based; widening `connect-src`/`script-src` requires explicit justification. New permissions/host permissions need a stated reason (see `chrome-extension-mv3` skill).
- Treat all page-derived text (JSON-LD jobs, board descriptions, form labels) and provider output as untrusted: cap lengths at storage/boundary crossings (pattern in `background.js` `JOB_CAPTURED`), render with `textContent`/escaping in the panel, and never `eval`/`innerHTML` raw strings.
- Don't scrape provider or job-board websites, bypass access controls, or add accounts/sync/cloud storage — out of scope by design (see README "intentionally out of scope").

## Verify

- `node tests/core.test.js` (covers `isSensitiveLabel`, request shapes, provider slots)
- Manual: on a real application form, confirm sensitive fields stay empty, unanswered choice fields show as "Not selected"/"Needs your answer", and nothing auto-submits.
