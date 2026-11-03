# Development Guide

## Setup
1. Open `orcanos-extension.code-workspace` in VS Code
2. `./run.sh` (macOS) / `run.bat` (Windows) — starts a test Chrome (profile `~/.orcanos-gmail-test`,
   DevTools port 9222) with `extension/` loaded and Gmail open. Sign in to Gmail on first run.
   If Chrome blocks `--load-extension`: `chrome://extensions` → Developer mode → Load unpacked → `extension/` (once per profile).
3. After any change: `./run.sh` again. When the test Chrome is running it hot-reloads the extension and
   hard-refreshes every Gmail tab (`tools/cdp_reload.py`, ~2 s, stays signed in). `./run.sh --restart` relaunches Chrome.
   Manual alternative: Reload (↺) in `chrome://extensions`, then `Cmd/Ctrl+Shift+R` in Gmail.

## Debugging
- **Content script logs:** DevTools Console on the Gmail tab (prefix `[Orcanos LEVEL][fn]`)
- **Worker logs:** `chrome://extensions` → Orcanos → Service Worker → Inspect
- **Stored log:** `chrome.storage.local.get(["orcanosLog"], d => console.table(JSON.parse(d.orcanosLog)))`
- **VS Code attach:** Chrome started by `run.sh` already listens on port 9222 — use "Attach to Chrome Extension"
- **Scroll issues:** `traceScrollState()` logs fire on navigation / back / edit-open

## Versioning
Format `1.0.0.NNN` — bump `NNN` every build. Update `manifest.json`, the `v1.0.0.NNN` header comment in
`content_script.js` / `background.js` / `popup.js` / `release_notes.js`, the version pill in `help.html`
(older `v1.0.0.xxx` mentions in help.html are historical "since" notes — leave them) and the version line in `CLAUDE.md`.
Add a `docs/CHANGELOG.md` entry (prefixes: FIX / FEATURE / UI / DIAGNOSTIC / SECURITY / PERF / DOCS) **and** prepend a
user-facing entry to `extension/release_notes.json` (icon + **bold label** — one sentence; newest first). The tests check all of this.

## Coding Rules
Each rule below came from a shipped bug (see CHANGELOG).

**1. `.currentPage` is never `display:block`** (v245 — root cause of all intermittent scroll failures)
```js
currentPage.style.display = "flex";   // or "none"
```

**2. Every scroll container, as a flex child:**
```css
flex: 1 1 auto;
min-height: 0;      /* without this overflow-y never scrolls */
overflow-y: auto;
```
`individualMailContainer` and `editPageForm` are shown with `display:block` via JS (they are children, not `.currentPage`).

**3. Re-query elements inside async callbacks** (v270)
```js
chrome.storage.local.get(["x"], () => {
    const sel = document.getElementById("projectSelect"); // live, not a detached clone
    sel.value = "123";
});
```

**4. Clear before inject; rescue the submit button first** (v238, v241)
```js
document.querySelector(".showData").innerHTML = "";
const editBtnEl = editPageForm.querySelector("#editPageBtn") || document.getElementById("editPageBtn");
if (editBtnEl) editPageForm.appendChild(editBtnEl); // park it
editFieldsWrapper.innerHTML = "";
editFieldsWrapper.appendChild(editDataBox);
editDataBox.appendChild(editBtnEl);
```

**5. Shared helpers at module level** (v271 — `formatLabel` inside `wireAaCombo` crashed `renderProjects`)

**6. No listeners inside repeatedly-called render functions** (v253, v266, v268 — duplicate saves/uploads). Wire once at init, or clone+replace the element.

**7. Overlays scoped to the panel**
```js
const hdr = headerContainer.getBoundingClientRect(), pg = currentPage.getBoundingClientRect();
Object.assign(overlay.style, { position: "fixed", top: hdr.bottom + "px", left: pg.left + "px", width: pg.width + "px" });
document.body.appendChild(overlay);
```

**8. Comboboxes** — after repopulating `selectEl.options`:
```js
document.getElementById(triggerId)._syncOptions?.();
```

**9. Trusted Types** — use `getHTMLPolicy().createHTML(html)`; registering `"forceInner"` twice throws. The policy is a pass-through — it does not sanitize (see rule 12).

**10. Anthropic calls only via background messages** (CORS from mail.google.com).

**11. Logging** — `LOGI/LOGW/LOGE("fn", "msg", data)`. All levels print with `console.warn` (red errors alarm users in chrome://extensions). Add `.catch(() => {})` to promise-form `sendMessage`. Never log raw record payloads; secrets are redacted by `redactLogData`, but only for known key names.

**12. Escape untrusted data** (v275) — Orcanos field values, AI output, email text and error messages go through `escapeHtml()` before they're put into an HTML template.
```js
card.innerHTML = getHTMLPolicy().createHTML(`<h4>${escapeHtml(item.name)}</h4>`);
```

**13. Opening URLs** (v275) — always `openExternal(url)` (`noopener,noreferrer`). A URL found in an email must also pass `safeOrcanosUrl(href)`, which accepts only the exact origin the user logged in to; re-check it in the click handler.

**14. No z-index on flex children of `.currentPage`** (v274) — a flex item's `z-index` applies without `position` and lifts it above Gmail's compose dialog. Give dropdowns / overlays their own z-index instead.

## UI Design System
Light design introduced in v1.0.0.272–275 (see the CHANGELOG). Match it for any new screen. All styles live in `css/style.css`.

| Token | Value | Use |
|---|---|---|
| Brand purple | `#652AA5` (hover `#561F93`, active `#4A1A80`) | Primary buttons, logo, focus accents |
| Lavender tint | `#F3EFF9` | Icon tiles, hover on rows and menu items |
| Row hover | `#F7F5FB` | Hover on secondary list rows |
| Text | `#1F1A2E` | Values, button text |
| Label | `#5F596B` | Field labels, header icons, row icons |
| Muted | `#6B6577` | Hints, secondary copy (passes 4.5:1 on white) |
| Disabled / chevron | `#A7A1B2` | Disabled menu items, trailing chevrons |
| Divider | `#ECE9F1` | Card borders, row separators, header bottom border |
| Input border | `#DDD8E6` (focus `#B9A6D9` + `0 0 0 3px rgba(101,42,165,0.10)`) | Comboboxes, text inputs |
| Danger | `#B42318` | Log out |

**Patterns**
- **Header**: white with `border-bottom: 1px solid #ECE9F1` and the purple logo `assets/orcanos-logo-purple.png`. The original `orcanos-logo.png` is white and would disappear on white. Icon buttons are 32px, radius 8, grey, with a lavender hover.
- **One primary per screen**: a solid purple button, 40–42px tall, radius 8, 14px/600, sentence case. Don't use wireframe or gradient buttons.
- **Secondary actions**: bordered list rows, 46–48px tall, with an icon, a label and a trailing chevron. Draw the chevron with `::after { content: "chevron_right"; font-family: 'Material Symbols Outlined' }`. Examples: `.clipAddBtn`, `.updateExistingBtn`, `.emailProposeBtn`, `.otherOptions > button`.
- **Cards**: `.settingsCard` has `1px solid #ECE9F1`, radius 10 and `overflow:hidden`, with rows separated by 1px dividers.
- **Labels**: 12px/500 `#5F596B`, sentence case. Don't use uppercase or letter-spacing. Hints go on their own line at 11.5–12.5px `#6B6577`.
- **Icon tiles**: a 32–44px `#F3EFF9` square with a purple Material Symbol (Settings account rows, empty state).
- **Menus/dropdowns**: white, `1px solid #ECE9F1`, radius 10, `box-shadow: 0 8px 24px rgba(31,26,46,0.12)`. Items are 36px, radius 6, and get a lavender hover. Disabled items are greyed text with no grey fill.
- **Clickable things are `<button type="button">`**, not `<div>` (keyboard + screen readers). Icon-only buttons need `aria-label`.
- Design mockup (all three directions explored; A was chosen): https://claude.ai/artifact/YMBioLBE8LnyTCTwu8uca8

## Tests
`./tests/run_tests.sh` — static checks only (no Gmail login, no proxy calls), ~10 s; first run creates `tests/.venv`.
Args go to pytest (`./tests/run_tests.sh -k HardRules`). Report: `tests/reports/latest.html` (`tests/run_ui.sh` opens it).
Checks: manifest + referenced files, version identical everywhere, `release_notes.json` / CHANGELOG entry for the current
version, JSON / CSS / JS syntax (JS compiled in headless Chrome when `node` is absent), hard rules and security rules.
- New regex rule → add it to `tests/test_definitions.json`. New test class → register it in `TC_MAP` in `tests/run_tests.py`.
- A Claude Code Stop hook (`.claude/settings.json` → `tests/hooks/run_tests_on_change.sh`) runs the suite at the end of a
  turn when `extension/` or `tests/` changed.

## Gmail DOM Selectors
| What | Selector |
|---|---|
| Reading pane | `.AO`, `.adn`, `.AD` (Scheduled) |
| Email body | `.a3s.aiL` |
| List rows / selected | `.zA` / `.zA.yO` |
| Scheduled row subject | `.bqX span` |
| Thread subject | `.hP`, `h2.hP` |
| Sidebar container | `.aqk` |

Gmail changes these without notice — when detection breaks, check here first.

## Known Tech Debt

### Conflicts with the `orcanos-api` skill (verify against the proxy before fixing)
- **Deep links use `/web/<ver>/items/view`** (content_script.js ~L2396, ~L2867, ~L3114, ~L4700). The skill says `/items/view` can open the wrong page on current tenants and recommends `/QPackItems/view`. Also, ~L3114 (Update Existing Record) hard-codes version `1` (`/web/1/…`) where it should use the item's own `Ver_id`.
- **`uploadAttachmentFile` sends `Object_Type: <item type code>`** (e.g. `ACTION_ITEM`). The skill says `Add_Attachment` takes only `DEFECT` or `OBJECT` and reports a refusal as `200` with `IsSuccess:false`. It's unknown whether the proxy translates the code.
- **Update Existing Record hard-codes 7 type codes for probing.** The skill says item-type codes are per tenant and should come from `QW_Login`'s `Item_type[]`.
- **`/createItem` is documented as `QW_Create_Object`.** The skill names `QW_Add_Object` for items and `QW_Add_Defect` for defects. Confirm against the proxy source.

### General
- **Duplicate functions:** `reLoginAndRetry`, `fetchAndPopulateProjects`, `handleProjectSelection` are each defined twice in `content_script.js` (identical blocks ~L3139 and ~L3262). The later one wins; delete one block.
- **Hard-coded backend URL** in ~13 places; should be one `BACKEND_BASE` constant.
- **`_showLinkData_legacy_unused`** — dead function.
- **Dead files:** `popup.*`, `font.js`, `extension/style.css`, `css/fontawesome*`, `css/regular*`, `assets/iconsFile/`, `package.json` (now an empty stub).
- **Misnamed function:** `fetchAttachmentViaBackground()` fetches in the content script, not via the worker.
- **External image** in `loginPopup` HTML (cdn.dribbble.com) — should be bundled or removed.
- **Credentials** stored in plain `chrome.storage.local` and sent in every request body/query string.
- `content_script.js` is a single ~6,400-line file; splitting needs a bundler or multiple `content_scripts` entries.
