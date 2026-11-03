# Development Guide

## Setup
1. Open `orcanos-extension.code-workspace` in VS Code
2. `chrome://extensions` → Load Unpacked → `extension/`
3. After any change: Reload (↺) the extension, then hard-refresh Gmail (`Cmd/Ctrl+Shift+R`)
   (on install/update the worker auto-reloads open Gmail tabs)

## Debugging
- **Content script logs:** DevTools Console on the Gmail tab (prefix `[Orcanos LEVEL][fn]`)
- **Worker logs:** `chrome://extensions` → Orcanos → Service Worker → Inspect
- **Stored log:** `chrome.storage.local.get(["orcanosLog"], d => console.table(JSON.parse(d.orcanosLog)))`
- **VS Code attach:** start Chrome with `--remote-debugging-port=9222`, use "Attach to Chrome Extension"
- **Scroll issues:** `traceScrollState()` logs fire on navigation / back / edit-open

## Versioning
Format `1.0.0.NNN` — bump `NNN` every build. Update `manifest.json`, the `v1.0.0.NNN` header comment in
`content_script.js` / `background.js` / `popup.js`, and the current-version strings in `help.html`
(older `v1.0.0.xxx` mentions in help.html are historical "since" notes — leave them). Add a CHANGELOG entry.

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

**9. Trusted Types** — use `getHTMLPolicy().createHTML(html)`; registering `"forceInner"` twice throws.

**10. Anthropic calls only via background messages** (CORS from mail.google.com).

**11. Logging** — `LOGI/LOGW/LOGE("fn", "msg", data)`. All levels print with `console.warn` (red errors alarm users in chrome://extensions). Add `.catch(() => {})` to promise-form `sendMessage`.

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
- **Deep links use `/web/<ver>/items/view`** (content_script.js ~L2331, ~L2802, ~L3049, ~L4632). The skill says `/items/view` can open the wrong page on current tenants and recommends `/QPackItems/view`. Also, ~L3049 (Update Existing Record) hard-codes version `1` (`/web/1/…`) where it should use the item's own `Ver_id`.
- **`uploadAttachmentFile` sends `Object_Type: <item type code>`** (e.g. `ACTION_ITEM`). The skill says `Add_Attachment` takes only `DEFECT` or `OBJECT` and reports a refusal as `200` with `IsSuccess:false`. It's unknown whether the proxy translates the code.
- **Update Existing Record hard-codes 7 type codes for probing.** The skill says item-type codes are per tenant and should come from `QW_Login`'s `Item_type[]`.
- **`/createItem` is documented as `QW_Create_Object`.** The skill names `QW_Add_Object` for items and `QW_Add_Defect` for defects. Confirm against the proxy source.

### General
- **Duplicate functions:** `reLoginAndRetry`, `fetchAndPopulateProjects`, `handleProjectSelection` are each defined twice in `content_script.js` (identical blocks ~L3074 and ~L3197). The later one wins; delete one block.
- **Hard-coded backend URL** in ~11 places; should be one `BACKEND_BASE` constant.
- **`_showLinkData_legacy_unused`** — dead function.
- **Dead files:** `popup.*`, `font.js`, `extension/style.css`, `css/fontawesome*`, `css/regular*`, `assets/iconsFile/`, `package.json` deps.
- **External image** in `loginPopup` HTML (cdn.dribbble.com) — should be bundled or removed.
- **Credentials** stored in plain `chrome.storage.local` and sent in every request body/query string.
- **No version control** in this folder — initialise git before larger refactors.
- `content_script.js` is a single ~6,400-line file; splitting needs a bundler or multiple `content_scripts` entries.
