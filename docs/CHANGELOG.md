# Changelog

## v1.0.0.271 — Current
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
