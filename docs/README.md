# Orcanos Gmail Chrome Extension

**Version:** 1.0.0.275 · **Team:** Orcanos AI Lab · **Contact:** product@orcanos.com

Chrome Extension (Manifest V3) that embeds the Orcanos work-item platform inside Gmail. Users view, create,
edit, and attach emails to Orcanos Work Items (WIs) without leaving the inbox.

## Quick Start
**Test Chrome (recommended):** `./run.sh` (macOS) or `run.bat` (Windows) starts Chrome with a separate test
profile, the unpacked `extension/` and Gmail open. On macOS, running `./run.sh` again hot-reloads the extension
and hard-refreshes Gmail without restarting Chrome (`./run.sh --restart` relaunches it).

**Manual:**
1. `chrome://extensions` → enable **Developer Mode**
2. **Load Unpacked** → select the `extension/` folder
3. Open Gmail, click the Orcanos toolbar icon to toggle the panel, log in with Orcanos URL + username + password

## Project Structure
```
CLAUDE.md                  AI-assistant context (rules + index) — keep in sync with docs/
orcanos-extension.code-workspace   VS Code workspace (+ Chrome attach debug config)
run.sh / run.bat           Launch the test Chrome (macOS / Windows); run.sh hot-reloads if already running
tools/cdp_reload.py        Hot reload over the DevTools port (used by run.sh)
.claude/settings.json      Claude Code Stop hook → runs the test suite after changes
extension/
  manifest.json            MV3 manifest
  content_script.js        All UI + logic, injected into mail.google.com
  background.js            Service worker: toggle, reload Gmail on install/update, Anthropic calls
  css/style.css            All panel styles
  help.html                In-extension help page (Settings → Get help)
  release_notes.json       What's new data, newest first (Settings → What's new)
  release_notes.html/.js   Renders release_notes.json
  assets/                  Icons, logos, ajaxloader.gif, fonts
  — unused / legacy (safe to ignore, candidates for deletion) —
  popup.html, popup.js     No default_popup in manifest; popup.js is an empty stub
  font.js, style.css       Old FontAwesome CDN loader / Becky font; not referenced by manifest
  css/fontawesome*, css/regular*, assets/iconsFile/   Not injected (UI uses Material Symbols)
  package.json             Empty stub ({"private": true}); no npm dependencies
tests/
  run_tests.sh             Run the static test suite (creates tests/.venv on first run)
  run_tests.py, app/       pytest runner + tests; test_definitions.json holds regex rules
  hooks/                   Stop-hook script used by .claude/settings.json
  reports/latest.html      Latest report (open with tests/run_ui.sh)
docs/
  ARCHITECTURE.md  System design and data flow
  DEVELOPMENT.md   Setup, debugging, coding rules, tests, tech debt
  API.md           Backend endpoints + background message contract
  FEATURES.md      Feature catalogue
  SECURITY.md      Trust boundaries, audit findings, security rules
  CHANGELOG.md     Version history
```

## Stack
- Chrome MV3, vanilla JS + CSS, no build step
- Backend proxy: Node.js/Express on Render.com — `https://orcanoschromeextension-v2.onrender.com` (v2.10.0, free tier → ~10s cold start)
- Orcanos REST API (via proxy)
- Anthropic Claude API (optional AI features, user-supplied key)
- Tests: Python 3 + pytest (static checks only)
