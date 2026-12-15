---
name: verify-extension
description: Use when finishing any code change in this repo, before reporting done — or when asked to verify, check, test, or sanity-check the extension. Runs the repo's exact verify commands and the manual browser checklist; never claim a check passed if it wasn't executed.
---

# Verify this extension

## Automated checks (run from repo root)

```sh
node --check lib/core.js background.js content.js sidepanel.js
node tests/core.test.js
python3 -m json.tool manifest.json > /dev/null
```

- All three must pass. `tests/core.test.js` is plain-`assert`, top-to-bottom — a failure throws and exits non-zero; report the first failing assertion, don't suppress it.
- There is deliberately **no** `npm install`, build, bundler, or linter config. Don't invent one to "run tests"; if a check can't run (e.g. `node` missing), say so exactly.

## Manual browser check (when behavior changed)

1. `chrome://extensions` → Developer mode → **Load unpacked** this folder (reload the extension after code changes; reload the page/panel too).
2. Open the panel (`Ctrl+Shift+Y` / `Cmd+Shift+Y` or toolbar icon). Provider tab: paste a key → **Test connection**.
3. Capture a posting (Job tab) — check salary/type/work-type when the posting lists them; save to Tracker and reopen it.
4. **Check ATS keyword coverage** (no provider call), tailor a resume, download the `.tex`.
5. **Fetch live listings** for a known board (e.g. `stripe`) with a keyword filter; load one into the Job tab, save another to Tracker.
6. On any application form → **Fill**: sensitive fields stay empty, unpicked options show "Not selected", unanswered fields appear under "Needs your answer", and nothing auto-submits.

## Reporting

- State the exact commands run and their actual results (pass/fail counts, first failure if any).
- Distinguish checks **run** from checks **not run** and why (no browser access, no API key, etc.). Never report a manual/browser check as done if only the command-line checks ran.
- `git status` before finishing: confirm the diff only contains files relevant to the task.
