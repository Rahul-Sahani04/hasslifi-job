---
name: sidepanel-ui-accessibility
description: Use when building or changing the side-panel UI — sidepanel.html, sidepanel.js, sidepanel.css, tokens.css, base.css — including the 7-tab rail (Provider/Find/Job/Tracker/Profile/Generate/Fill), forms, status/loading states, or any visual or accessibility work.
---

# Side-panel UI & accessibility

## Project facts

- Vanilla HTML/CSS/JS only: no framework, no build, no webfonts fetched at runtime (font stacks are tokenized fallbacks in `tokens.css`). The panel is a narrow Chrome side panel — design for ~320–420px width, not a desktop page.
- Design system: warm-paper & forest-green **OKLCH tokens** in `tokens.css` (`--color-*`, `--space-*`, `--text-*`, `--radius-*`, `--ease-*`, `--dur-*`), base rules in `base.css`, component styles in `sidepanel.css`. Light mode via `:root`, dark via `@media (prefers-color-scheme: dark)` overrides. `color-scheme: light dark` is set.

## Rules

- **Tokens first:** new colors, spacing, type sizes, radii, shadows, and motion durations go in `tokens.css` as tokens and are referenced by `var(...)`. Don't scatter literal hex/`rgba()`/px one-offs through `sidepanel.css`. Dark-mode values belong in the dark `@media` block, paired with each light token change.
- **Tabs are already accessible — keep them that way:** single-row scrollable 7-tab rail with ARIA roving-tabindex (`ArrowLeft`/`ArrowRight`/`Home`/`End` move, activation follows the existing pattern). Don't replace with buttons-that-look-like-tabs or drop `role="tablist/tab/tabpanel"` wiring.
- Preserve the established a11y patterns: instant `:focus-visible` outlines (never remove without replacement), `aria-busy` while loading, `aria-live` status announcements (`setStatus` in `sidepanel.js`), 3-channel disabled states (not color alone), and `prefers-reduced-motion: reduce` fallbacks for every animation. Animate transforms/opacity only — never `width`/`height`/`top`/`left`, never `transition: all`.
- **XSS:** job descriptions, board text, and provider output are untrusted. Prefer `textContent` (see `setStatus`); if you must build HTML, escape first. Never inject provider/page HTML into the panel raw.
- Keep ids and the panel↔script contract stable: `sidepanel.js` looks elements up by id (`$()` helper) and `Core = window.ReziCore`. Renaming an id means updating every reference.
- Don't put per-frame or streaming updates into DOM rebuilds: streamed deltas append to the output box; re-render lists (Tracker cards, board results) only on state change.

## Verify

- `node --check sidepanel.js`
- Manual in Chrome (load unpacked): keyboard-only pass through all 7 tabs, dark mode (OS appearance), narrowest panel width, and reduced-motion on. Confirm focus is visible on every interactive element.
