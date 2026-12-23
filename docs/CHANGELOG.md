# Changelog

## v1.0.0.279 — Current
- FIX: New records took the subject (and possibly the body) of a previously opened email until Gmail was fully refreshed. Causes: (1) the `hashchange` / `pushState` handlers cleared `_lastClickedSubject` right after the row click captured it, since the click itself triggers that navigation; (2) the fallbacks read hidden threads Gmail keeps in the DOM — global `document.querySelector(".hP")`, and the last `.a3s.aiL` in `.AO`; (3) the "selected row" fallback used `.zA.yO`, which marks a *read* row, so it returned the first read email in the list. Now the clicked subject survives its own navigation (same hash, ≤ 5 s — `clearStaleClickedSubject`), the next fallback is the visible `h2.hP`, body/subject fallbacks skip hidden nodes (`isElVisible`), and `.zA.yO` is gone. `initAddAssociatePanel` logs which source the subject came from

## v1.0.0.278
- FIX: Edit form dropped `numeric` fields (e.g. E.E. effort estimation) — `createEditForm` only rendered `date`/`text`/`combobox`/`multiline`/`multiSelect`/`checkBox`, so any other type produced no input. Added an `<input type="number" step="any">` branch for `numeric` (and `number`); it uses `.inputTextFields`, so the existing change listener puts the value into `setObject` on save
- DIAGNOSTIC: `createEditForm` logs a WARN listing fields skipped for an unsupported type (`EDIT_FORM_TYPES`)

## v1.0.0.277
- FIX: Login stored `password: collectApiData.User_pwd` (the plaintext password echoed in the QW_Login response) instead of the password the user typed. When the proxy omits `User_pwd`, `userData.password` was empty and every password-carrying call (`/createItem`, `/getdata`, `/addAttachment`, …) failed with "Missing: password", while `/getProjects` (userId only) still worked. Now stores the typed password. On startup a stored login with no password is cleared, so the user gets the login form instead of failing calls

## v1.0.0.276
- FEATURE: **Update** button next to Edit in the record detail view. It opens a confirm panel listing the latest visible message of the open email and that message's own attachments; **Attach** uploads them to the record via `/addAttachment`. The email goes up as a multipart `.eml` (From / To / Date / Subject, plain + HTML, `8bit`) named `<subject> - <YYYY-MM-DD HHmm>.eml` so replies in one thread don't collide. Disabled when Edit is locked or the item type is unknown. New module-level helpers: `getLatestEmailMessage`, `buildEmailEml`, `uploadEmailToRecord`, `isAttachmentUploadOk` (treats HTTP 200 + `IsSuccess:false` as a failure), `wireUpdateRecordButton`
- FEATURE: `getEmailAttachments(root)` takes an optional root to scan a single message (default `document`, so existing callers are unchanged)
- FIX: Restored `extension/assets/orcanos-logo-purple.png` (header logo; listed in the manifest)

## v1.0.0.275
- FIX (security): Email links are accepted only from the exact Orcanos origin the user logged in to (`isTrustedOrcanosUrl` / `safeOrcanosUrl`). Was `host.includes("orcanos.com")`, so a look-alike host (`orcanos.com.evil.net`) could turn the Sign / View / Download buttons into phishing links. Button handlers re-check the URL before opening
- FIX (security): Login URL host is matched exactly against the allow-list (was a substring match, so `app.orcanos.com.evil.net` received credentials)
- FIX (security): Untrusted data is HTML-escaped (`escapeHtml`) before `innerHTML`: AI summary and proposed actions (prompt injection via email body), Orcanos field values in cards / detail view / edit form, project and record-type labels (`formatLabel`), recent items, error text, Settings account info. `getHTMLPolicy()` is still a pass-through — escaping at the source is now required
- FIX (security): All `window.open` calls go through `openExternal()` with `noopener,noreferrer` (reverse tabnabbing)
- FIX (security): Logger redacts passwords / API keys / tokens and omits raw record payloads, in both the console and `orcanosLog`. Logout now also clears `orcanosLog`, `recentItems` and `lastAASelection`
- FIX (security): background.js — removed the unused `fetchAttachment` handler (fetched any URL with credentials); messages are accepted only from this extension in a `https://mail.google.com/` tab; proposed actions are schema-checked and length-capped; email body is fenced as untrusted data in the prompt; `count` is clamped to 1–10
- FIX (security): manifest — removed unused `activeTab`, `scripting`, `tabs`, `webNavigation`, `webRequest` permissions and `http://mail.google.com`; web-accessible resources limited to `https://mail.google.com/*` (was `https://*/*`), dropped `popup.html` and `orcanos-logo.png` from the list
- FIX: Removed unused npm dependencies (`axios`, `buffer`) and `package-lock.json`
- UI: Header ⋮ menu restyled. It's a white rounded menu with a soft shadow and icons on each item, rows get a lavender hover, and disabled items are greyed text (no grey blocks). There's one thin separator above Refresh, and the item text is sentence case ("Search records")
- UI: Recent Records dropdown header is sentence case and grey, with the same border and shadow as the ⋮ menu
- FEATURE (dev): `./run.sh` hot-reloads the extension and hard-refreshes Gmail tabs when the test Chrome is already running (via `tools/cdp_reload.py` on DevTools port 9222); `--restart` forces a full relaunch
- DOCS: All docs synced with the code. Added release-notes entry for 273, filled 272/275 gaps, refreshed CLAUDE.md, README, ARCHITECTURE, DEVELOPMENT, API, FEATURES

## v1.0.0.274
- FIX: Panel header no longer overlaps Gmail's compose window (e.g. after Settings → Give feedback). Removed `z-index:100` from `.headerContainer` — as a flex item of `.currentPage` it took effect and lifted the header above the compose dialog

## v1.0.0.273
- UI: Settings screen restyled to match the light design. It has a plain "Settings" title, and an Account card where Logged in as and Organization have lavender icon tiles
- UI: Anthropic API key field is sentence case with the hint on its own line, the show/hide eye sits inside the input, and the Save key button is full height
- UI: Get help, Give feedback and Log out are now real `<button>` list rows in a Support card (Log out in red). Removed the unused `.settingContainer` and `.settingsDivider` styles

## v1.0.0.272
- FEATURE: Release notes page (`release_notes.html` + `release_notes.js`, data in `release_notes.json`) opened from Settings → What's new. Settings shows the installed version as one pill instead of the Extension/Backend pair
- UI: Lighter panel design ("Option A — Airy"). Header is now white with a purple logo (`assets/orcanos-logo-purple.png`) and grey icon buttons
- UI: No-items panel gets an empty state (icon, title, hint). Field labels are sentence case and dropdown borders are light grey
- UI: Add & Associate is now the single solid purple primary button. Clip & Add, Propose Actions and Update existing record are quiet list rows with chevrons, under an "or" divider

## v1.0.0.271
- FIX: `formatLabel` moved to module level — was scoped inside `wireAaCombo` causing silent crash in `renderProjects` (project/item restore never completed)

## v1.0.0.270
- FIX: `renderProjects` and `loadItemTypesForProject` now use `document.getElementById()` in async callbacks instead of closed-over clone references (detached element bug)

## v1.0.0.268–269
- FIX: `renderWorkItems` listener moved out — was added on every call causing duplicate saves overwriting lastAASelection
- DIAGNOSTIC: Added [RESTORE] console traces to isolate project/type restore failures

## v1.0.0.267
- FIX: `_restoringSelection` flag + `_pendingRestoreTypeCode` to prevent project change handler wiping itemTypeCode during restore

## v1.0.0.266
- FIX: `itemTypeSelectClean.addEventListener("change")` moved outside `renderWorkItems` — duplicate listeners were firing with stale projectSelectClean references

## v1.0.0.263–265
- FIX (attempt): `_restoringSelection` flag to suppress storage save during programmatic project restore
- DIAGNOSTIC builds to trace restore flow

## v1.0.0.261
- UI: Old S3 circle icon on login URL field replaced with purple `language` Material Symbol

## v1.0.0.260
- UI: "Test Run" excluded from Record Type dropdown

## v1.0.0.259
- UI: `(Solution)` suffix in project dropdown coloured orange (`#FF9425`) — exact match only

## v1.0.0.257
- UI: Left padding (16px) added to GET HELP / GIVE FEEDBACK / LOG OUT links in Settings

## v1.0.0.256
- UI: Login field height increased (min-height:42px, padding:10px) for visible cursor
- UI: Label "Login" renamed to "Username"

## v1.0.0.255
- FIX: Gmail sidebar container margin/padding reset — purple header now starts flush at top (matches Zoho)
- FIX: `bodyContainer.style.margin = "0"` set inline at injection time

## v1.0.0.254
- FIX: Update Existing Record — after upload, panel resets cleanly (was opening blank card view)
- FIX: Recent Items saved with direct Orcanos URL after update

## v1.0.0.253
- FIX: Update Existing Record — duplicate uploads (stale listener in broken `if (updateExistingConfirmBtn)` check)

## v1.0.0.252
- FIX: `initUpdateExistingPanel` extracted as standalone function called at init time (was wired inside `initAddAssociatePanel` storage callback)
- FIX: Toggle logic used `display:flex` not `display:block`

## v1.0.0.250
- FIX: WI type lookup for Update Existing Record — probes 7 types instead of sending empty string

## v1.0.0.248–249
- FEATURE: Update Existing Record — attach .eml + email files to any WI by ID

## v1.0.0.247
- FIX: `console.error` → `console.warn` in logger (removes red errors from chrome://extensions)
- FIX: `.catch(() => {})` on all promise-form `sendMessage` calls

## v1.0.0.246
- FEATURE: Scheduled folder support (`.AD` pane, `#scheduled` hash, `.bqX span` row selector)

## v1.0.0.245 — Scroll root cause fix milestone
- FIX: Panel toggle was `display:block` instead of `display:flex` — root cause of all intermittent scroll failures

## v1.0.0.244
- DIAGNOSTIC: `traceScrollState()` injected at all navigation events to detect broken scroll

## v1.0.0.241
- FIX: `editPageForm__fields.innerHTML = ""` before each edit open
- FIX: Rescue `#editPageBtn` before innerHTML clear to prevent destruction

## v1.0.0.238
- FIX: `.showData.innerHTML = ""` before card inject (was appending, causing scroll accumulation)
- FIX: Sent box subject selectors added

## v1.0.0.237
- FIX: `_lastClickedSubject` and `_snapSubject` cleared on list navigation
- FIX: Body ancestor walk for subject fallback

## v1.0.0.100 — Initial beta
- Login, email scan, card view, Add & Associate
