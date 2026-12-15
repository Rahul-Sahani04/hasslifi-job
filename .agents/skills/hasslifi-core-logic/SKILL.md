---
name: hasslifi-core-logic
description: Use when changing shared logic in lib/core.js — provider presets/request shapes, prompt builders, response/SSE parsing, profile field matching, the sensitive-field guard, ATS keyword coverage, Tracker helpers, or live-board (Greenhouse/Lever/Ashby) logic — or adding tests in tests/core.test.js.
---

# Shared core logic (`lib/core.js`)

## Project facts

- `lib/core.js` is one IIFE exposing `window.ReziCore` (browser/service worker) **and** `module.exports` (Node tests). It is loaded before `content.js` and `sidepanel.js`, and via `importScripts` in `background.js`. Keep that dual-environment contract: no top-level `window`/`document`/`chrome` references in `core.js`.
- Style in `core.js`/`content.js`: `"use strict"`, `var`, function declarations, no ES modules, no transpilation. Match it; don't reformat untouched code.
- Tests: `tests/core.test.js` — plain `assert`, top-to-bottom, no test framework. New pure logic gets assertions in the same style. Run: `node tests/core.test.js`.

## Where logic belongs

- **Pure, deterministic logic → `lib/core.js`** (shared by panel, background, content; testable under Node). DOM, `chrome.*` APIs, and `fetch` orchestration stay in `sidepanel.js` / `background.js` / `content.js`.
- Provider presets live in `PROVIDERS` (groq / nvidia / custom). Request shape is built by `buildChatRequest` from settings — never hard-code a model, key, or URL at a call site.
- Provider quirks are load-bearing and tested: Groq uses `max_completion_tokens` (not `max_tokens`), `top_p: 1`, and `reasoning_effort: "medium"` **only** for `openai/gpt-oss-*`; other providers keep `max_tokens`. Don't "simplify" these away.
- Per-provider settings slots (`settingsByProvider`: each provider keeps its own key/model/custom base URL) plus the flat `settings` mirror for the worker. Never let one provider's key be used as another's; preserve the legacy-slot migration in `normalizeSettingsByProvider`.
- Streaming: background reads SSE via `ReziCore.deltaFromSseLine` (`choices[0].delta.content`; reasoning text is not final output) and falls back to plain JSON via `extractChatText`.

## Prompt and generation rules

- Prompts must be grounded in the user's own resume/profile/job text: **never invent** employers, dates, degrees, metrics, skills, or seniority. Tailor output is LaTeX (`.tex`); escape LaTeX specials; strip code fences before download.
- Keep generation temperatures low (0.2–0.5); the connection test uses 0.
- ATS keyword coverage is local/deterministic (no provider call) — keep it that way unless the task says otherwise.
- Live boards: public Greenhouse/Lever/Ashby JSON APIs only, no scraping. Auto order Greenhouse → Lever → Ashby; a recognized board with zero openings counts as found. Filter locally by keyword/location; cap displayed matches (100).

## Verify

- `node tests/core.test.js`
- `node --check lib/core.js background.js content.js sidepanel.js`
