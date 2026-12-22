# Orcanos Gmail Extension — Claude Context

Chrome MV3 extension that injects a 290px Orcanos sidebar into Gmail so users can view / edit / create
Orcanos Work Items (WIs) from an email. Vanilla JS, no build step, no framework. Static test suite in `tests/`.
**Current version: 1.0.0.276.** Git repo (branch `main`) — commit only when asked.

## Where things are
| File | Role |
|---|---|
| `extension/content_script.js` (~6,400 lines) | Everything UI: panel injection, email scanning, cards, edit form, Add & Associate, AI panels, settings |
| `extension/background.js` (~220 lines) | Service worker: toolbar toggle, reload Gmail tabs on install/update, Anthropic API calls |
| `extension/css/style.css` (~3,000 lines) | All panel styles (only CSS injected by manifest) |
| `extension/help.html` | In-extension help page (opened from Settings → Get help) |
| `extension/release_notes.{json,html,js}` | What's new page (Settings → What's new); `release_notes.json` is the data |
| `docs/` | Human docs — see index below |
| `tests/` | Static test suite (pytest) — manifest, version sync, release notes, syntax, hard rules |
| `run.sh` / `run.bat` | Launch the test Chrome (profile `~/.orcanos-gmail-test`, DevTools port 9222). `run.sh` hot-reloads if it's already running |
| `deploy.sh` | Production deploy: tests → secret scan → `dist/orcanos-gmail-<ver>.zip` → commit, tag `v<ver>`, push (`--help` for flags) |
| `install.sh` | Install / update the build into your everyday Chrome (`~/Library/Application Support/Orcanos/GmailExtension`, Load unpacked once) |
| `tools/cdp_reload.py` | Used by `run.sh`: reloads the extension + hard-refreshes Gmail tabs over DevTools (stdlib Python) |

Backend proxy (separate repo, not here): `https://orcanoschromeextension-v2.onrender.com` → Orcanos REST API.

## Docs index (read the one you need, not all)
- `docs/ARCHITECTURE.md` — data flow, layout tree, module state, key subsystems
- `docs/DEVELOPMENT.md` — setup, debugging, versioning, **coding rules**, **UI design system** (colours, buttons, rows, menus — follow it for any UI change), Gmail selectors, tech debt
- `docs/API.md` — backend endpoints + background-worker message contract
- `docs/FEATURES.md` — feature catalogue (what the user sees)
- `docs/SECURITY.md` — trust boundaries, audit findings, security rules
- `docs/CHANGELOG.md` — version history; add an entry for every build

## Orcanos API — use the skills, not memory
Skills live in `~/.claude/skills/` (`/Users/rami.azulay/.claude/skills/`). For **any** Orcanos API work
(endpoints, payloads, auth, item types, attachments, deep links) load the skill first and treat it as the
source of truth over `docs/API.md` and over general knowledge:
| Skill | Use for |
|---|---|
| `orcanos-api` | **Start here.** Endpoints, auth, 401/errors, XML→JSON quirks, deep-link URLs; per-endpoint docs in `~/.claude/skills/orcanos-api/*.md` |
| `Orcanos-infra` | What work items / item types / modules are |
| `orcanos-login` | `QW_Login` flow and login screens |
| `orcanos-form-builder` | Add/Edit forms from `QW_Get_Item_Add_Edit` (our edit mode) |
| `orcanos-processes`, `orcanos-workflow-chart` | Process lifecycles, states, e-signature gates |

If the skill and this extension's code disagree, flag it to the user rather than silently copying either.
Note: the extension talks to Orcanos only through the Render proxy (`docs/API.md`); the proxy source is not in this folder.

## Hard rules (each one caused a real regression — details in DEVELOPMENT.md)
1. `.currentPage` is `display:flex` or `none` — **never `block`** (kills all scrolling).
2. Scroll containers need `flex:1 1 auto; min-height:0; overflow-y:auto`.
3. In async callbacks use `document.getElementById(...)`, never closed-over element refs (combos are clone-replaced → refs go detached).
4. Helpers used from more than one place live at **module level**, not inside closures.
5. Clear containers (`.showData`, edit fields wrapper) before injecting; rescue `#editPageBtn` before clearing.
6. HTML injection goes through `getHTMLPolicy()` — never call `trustedTypes.createPolicy` again.
7. Don't add event listeners inside render functions that run repeatedly (duplicate listeners = duplicate saves/uploads).
8. Anthropic calls go through `background.js` messages (CORS) — never `fetch` api.anthropic.com from the content script.
9. Log with `LOGI/LOGW/LOGE(fn, msg, data)`; never `console.error`.
10. `getHTMLPolicy()` does not sanitize — wrap every API / AI / email-derived value in `escapeHtml()` before it goes into an HTML template.
11. Open URLs with `openExternal()`; URLs taken from an email must also pass `safeOrcanosUrl()` (exact origin of the user's login URL).

## Release workflow
1. Bump `NNN` in `extension/manifest.json`, the `// … — v1.0.0.NNN` header in `content_script.js`, `background.js`, `popup.js`, `release_notes.js`, the version pill in `help.html`, and the version line here.
2. Add a `docs/CHANGELOG.md` entry (FIX / FEATURE / UI / DIAGNOSTIC prefix) **and** prepend the user-facing
   entry to `extension/release_notes.json` (shown in Settings → What's new; format per the `release-management` skill).
3. Run `./tests/run_tests.sh` — must be all green (report: `tests/reports/latest.html`).
4. `./run.sh` (hot-reloads the extension and hard-refreshes Gmail), then test in Gmail.

## Tests — run after every change
`./tests/run_tests.sh` (first run creates `tests/.venv` with pytest; ~10 s; args pass to pytest, e.g. `-k HardRules`).
Static only — no Gmail login, no proxy calls. Checks: manifest files exist, version identical in all release-workflow
places, `release_notes.json` + CHANGELOG entry for the current version, JSON/CSS/JS syntax (JS compiled in headless
Chrome when `node` is absent), and the hard rules above. New regex rule → add an entry to `tests/test_definitions.json`;
new test class → register it in `TC_MAP` in `tests/run_tests.py`.
Runs automatically: a Stop hook (`.claude/settings.json` → `tests/hooks/run_tests_on_change.sh`) runs the suite at the
end of each Claude turn when `extension/` or `tests/` changed, and sends Claude back to fix failures. Don't weaken a test to make it pass — fix the code
or ask.
