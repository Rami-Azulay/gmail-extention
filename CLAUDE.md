# Orcanos Gmail Extension — Claude Context

Chrome MV3 extension that injects a 290px Orcanos sidebar into Gmail so users can view / edit / create
Orcanos Work Items (WIs) from an email. Vanilla JS, no build step, no framework, no tests.
**Current version: 1.0.0.271.** Not a git repo — be careful with destructive edits.

## Where things are
| File | Role |
|---|---|
| `extension/content_script.js` (~6,400 lines) | Everything UI: panel injection, email scanning, cards, edit form, Add & Associate, AI panels, settings |
| `extension/background.js` (~230 lines) | Service worker: toolbar toggle, attachment fetch, Anthropic API calls |
| `extension/css/style.css` (~2,850 lines) | All panel styles (only CSS injected by manifest) |
| `extension/help.html` | In-extension help page (opened from Settings → GET HELP) |
| `docs/` | Human docs — see index below |

Backend proxy (separate repo, not here): `https://orcanoschromeextension-v2.onrender.com` → Orcanos REST API.

## Docs index (read the one you need, not all)
- `docs/ARCHITECTURE.md` — data flow, layout tree, module state, key subsystems
- `docs/DEVELOPMENT.md` — setup, debugging, versioning, **coding rules**, Gmail selectors, tech debt
- `docs/API.md` — backend endpoints + background-worker message contract
- `docs/FEATURES.md` — feature catalogue (what the user sees)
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

## Release workflow
1. Bump `NNN` in `extension/manifest.json` and the `// … — v1.0.0.NNN` header in `content_script.js`, `background.js`, `popup.js`, and the version strings in `help.html`.
2. Add a `docs/CHANGELOG.md` entry (FIX / FEATURE / UI / DIAGNOSTIC prefix).
3. Reload in `chrome://extensions`, hard-refresh Gmail, test.
