# Architecture

## System Overview
```
Gmail tab (mail.google.com)
  └─ content_script.js              injected at document_end
       │  scans email DOM, injects sidebar, handles all UI
       │
       ├─ fetch(credentials:"include") ─► Gmail attachment URLs (tab's own session cookies)
       │
       ├─ chrome.runtime.sendMessage({type,…}) ─► background.js (service worker)
       │        proposeActions    ┐
       │        summarizeRecord   ├─► api.anthropic.com/v1/messages (CORS-exempt here)
       │        suggestTitle      ┘
       │
       └─ fetch() ─► orcanoschromeextension-v2.onrender.com (proxy)
                        └─► Orcanos REST API (app.orcanos.com/<org>/api/…)

Toolbar icon click ─► background.js sends "toggle" ─► content_script shows/hides panel
Install/update     ─► background.js reloads open Gmail tabs
Settings → What's new ─► release_notes.html (renders release_notes.json)
```
background.js ignores messages that don't come from this extension in a `https://mail.google.com/` tab.
Contracts for both arrows: see `API.md`.

## Panel Layout
```
.currentPage  (display:flex; flex-direction:column; height:100vh; overflow:hidden)
  ├─ .headerContainer          flex:0 0 56px — white header (Back, purple logo, ⋮ menu, Recent, Refresh, Close); no z-index (v274)
  ├─ .loginFormContainer       login form
  ├─ .blankSuccessPage         no linked WIs → Add & Associate / Update Existing / Propose panel
  ├─ .individualMailContainer  single-card view
  ├─ .successPageContainer     card list
  ├─ .editPageForm             edit mode
  └─ .settingsPageContainer    settings (Account, API key, Support, version pill + What's new)
```
All children except the header are `flex:1 1 auto; min-height:0; overflow-y:auto`.
Injected into Gmail's `.aqk` sidebar container (or as a fixed overlay in full reading-pane mode).
`backBtn` is toggled with `visibility`, not `display`, to keep the header balanced.

## Email Detection Flow
```
Gmail navigation (hashchange / pushState / MutationObserver on .zA rows)
  → row click captures subject → _lastClickedSubject, ++_scanToken
  → checkMailId()            mailId from URL hash
  → waitForEmailContent()    waits for async reading-pane render (.AO / .adn / .AD)
  → linksCollector()         finds Orcanos WI URLs in the email body
  → callgetObjectApiFun()    /getObject → renders cards, or blankSuccessPage if none
```
`_scanToken` is incremented per navigation; an in-flight scan whose token is stale aborts.

## Module-Level State (top of content_script.js)
```js
let _projectsCache  = null;   // { userId, data } — invalidated on user change / Refresh
let _workItemsCache = {};     // { [projectId]: [...] }
let _savedSelection = null;   // email text selection, survives panel focus loss
let _lastClickedSubject = ""; // subject from row click (most reliable source)
let _snapSubject    = "";     // subject snapshotted when AA panel opens
let _snapBodyEl     = null;   // email body element snapshotted when AA panel opens
let _scanToken      = 0;      // cancels stale scans
let _trustedOrcanosOrigin = ""; // exact origin of the login URL — only links here are opened
```

## Persistent Storage (`chrome.storage.local`)
| Key | Content |
|---|---|
| `userData` | Login credentials + userId |
| `lastLoginUrl` | Pre-fills login URL |
| `hidePage` | Panel visibility (`"show"` / `"hide"`) |
| `lastAASelection` | Last project + WI type in Add & Associate |
| `recentItems` | Last 10 WIs opened/created |
| `anthropicApiKey` | User's Anthropic key (AI features) |
| `orcanosLog` | Rolling debug log, max 300 entries (passwords / keys / tokens redacted) |

Logout removes `userData`, `orcanosLog`, `recentItems` and `lastAASelection`. `anthropicApiKey` and `lastLoginUrl` are kept (device settings).

## Key Subsystems (search by function name)
| Function | Purpose |
|---|---|
| `getHTMLPolicy()` | Singleton Trusted Types policy `"forceInner"` for all `innerHTML` — pass-through, does **not** sanitize |
| `escapeHtml(s)` | Escape every API / AI / email-derived value before it goes into an HTML template |
| `safeOrcanosUrl(href)` / `isTrustedOrcanosUrl(u)` | Accept a URL only if it's on the exact origin the user logged in to |
| `openExternal(url)` | `window.open` with `noopener,noreferrer` — use for every new tab |
| `redactLogData(data)` | Strips secrets from log entries |
| `uploadAttachmentFile(fileName, content, isBase64, ud, itemId, typeCode)` | Shared multipart upload to `/addAttachment` |
| `getEmailAttachments()` → `fetchAttachmentViaBackground()` | Scan Gmail DOM for attachments, fetch bytes — despite the name, fetched directly in the content script |
| `wireAaCombo(triggerId, dropdownId, searchId, listId, displayId, selectEl, onSelect)` | Searchable combobox over a hidden `<select>`; exposes `trigger._syncOptions()`; clone+replace removes stale listeners |
| `formatLabel(text)` | Colours `(Solution)` suffix orange — module level |
| `initAddAssociatePanel()` | Add & Associate + Clip & Add |
| `initUpdateExistingPanel()` | Attach email to WI by ID (probes 7 WI types) |
| `initEmailProposePanel()` | AI Propose Actions from email |
| `showgetDataFu()` / `createEditForm()` | Card detail / edit form |
| `reLoginAndRetry(ud, retryFn)` | Silent re-auth on 401 |
| `loginPopup()` / `FirstTimePageLoad()` | Injects panel HTML on page load |
| `olog()` + `LOGI/LOGW/LOGE` | Logger |
| `traceScrollState(trigger)` | Diagnostic: logs scroll-container state on navigation |

## Edit Mode (single scroll container)
```
.editPageForm               overflow-y:auto — the only scroller
  └─ .editPageForm__fields  overflow:visible
       └─ editDataBox       all inputs
            └─ #editPageBtn Submit — always last child, scrolls with fields
.editPageForm__footer       display:none (unused)
```
Before each open: rescue `#editPageBtn`, then clear the fields wrapper (see DEVELOPMENT.md rule 4).
Submit overlays are positioned `fixed` from `getBoundingClientRect()` of header/page and appended to `document.body`.
