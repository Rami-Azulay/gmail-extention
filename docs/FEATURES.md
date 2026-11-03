# Feature Catalogue

User-visible behaviour. For implementation see ARCHITECTURE.md; AI calls are all `background.js` messages (API.md §2).

## Panel Infrastructure
- Sidebar injection into Gmail `.aqk` container (or fixed overlay in full reading-pane mode)
- Panel toggle via Chrome toolbar icon — state persisted in `chrome.storage.local`
- 56px purple header with logo, Recent Records, Refresh, Back, Close buttons
- Back navigation with `visibility` (not display) so header stays balanced
- Orcanos animated loader (ajaxloader.gif) during all loading states

## Authentication
- Login form with Orcanos URL, Username, Password
- Credentials stored in `chrome.storage.local` — persisted across sessions
- Silent re-auth (`reLoginAndRetry`) on session expiry
- Login spinner scoped to extension panel

## Email Detection
- Scans Inbox, Sent, Starred, Scheduled, all labels
- Subject captured from row click event (before Gmail updates DOM)
- Body captured via `MutationObserver` on `.AO`, `.adn`, `.AD`
- Multi-page inbox support (page 2+) via `_lastClickedSubject` + `_snapSubject`

## Card View (Read Mode)
- Card list with WI type, ID, name, status — streamed as each arrives
- Skeleton placeholders during load
- Show More / Show Less (first 5 fields visible by default)
- View in Orcanos — direct link in new tab
- AI Summarize — ≤30-word summary of the record (Claude via background worker, requires Anthropic key in Settings)

## Edit Mode
- Full field set — text, date, select, multi-select
- Submit button always scrolls into view (appended into editDataBox)
- Submit overlay scoped to panel (getBoundingClientRect + position:fixed)
- Purple 5px scrollbar

## Add & Associate
- Project dropdown (searchable combobox, cached, restored across navigations)
- Record Type dropdown (excludes "Test Run")
- Creates WI with email subject as title, body as description
- Attaches .eml + all email file attachments
- Streaming upload progress (N/total filename…)
- Last project + WI type restored on every panel open

## Clip & Add
- AI-generated title suggestion from clipboard/selected text (Claude via background worker)
- Editable title input before creation
- Same .eml + attachment pipeline

## Propose Actions (AI)
- Email-only context: orange button, email subject+body
- Record context: purple button, WI fields + email body
- Generates up to 4 draft WI cards
- Per-card record type selector — Create disabled until type chosen

## Update Existing Record
- Always-visible purple button (no project/type selection needed)
- Expands ID input panel inline
- Probes 7 WI types to resolve type from ID
- Attaches .eml + email files to target WI
- Saves to Recent Records on completion
- Panel auto-resets after 2 seconds

## Recent Records
- Last 10 WIs — persisted in `chrome.storage.local`
- 12px red badge dot flashes on history icon for 2s on new save
- Click to open card view directly

## Settings
- Anthropic API key storage (local only, never sent to any server except api.anthropic.com)
- GET HELP, GIVE FEEDBACK, LOG OUT
- Extension + backend version display

## UI / UX
- Orcanos 2025 brand: purple #652AA5, orange #FF9425
- `(Solution)` suffix in project names coloured orange
- Material Symbol icons throughout (language, person, lock, etc.)
- All dropdowns stay open on mouse-away, close on outside click
- Auto-focus search input when dropdown opens
- Purple 5px scrollbar on all scroll containers
- Responsive to Gmail split-pane and full reading-pane layouts
