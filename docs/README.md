# Orcanos Gmail Chrome Extension

**Version:** 1.0.0.271 · **Team:** Orcanos AI Lab · **Contact:** product@orcanos.com

Chrome Extension (Manifest V3) that embeds the Orcanos work-item platform inside Gmail. Users view, create,
edit, and attach emails to Orcanos Work Items (WIs) without leaving the inbox.

## Quick Start
1. `chrome://extensions` → enable **Developer Mode**
2. **Load Unpacked** → select the `extension/` folder
3. Open Gmail, click the Orcanos toolbar icon to toggle the panel, log in with Orcanos URL + username + password

## Project Structure
```
CLAUDE.md                  AI-assistant context (rules + index) — keep in sync with docs/
orcanos-extension.code-workspace   VS Code workspace (+ Chrome attach debug config)
extension/
  manifest.json            MV3 manifest
  content_script.js        All UI + logic, injected into mail.google.com
  background.js            Service worker: toggle, attachment fetch, Anthropic calls
  css/style.css            All panel styles
  help.html                In-extension help page
  assets/                  Icons, logo, ajaxloader.gif, fonts
  — unused / legacy (safe to ignore, candidates for deletion) —
  popup.html, popup.js     No default_popup in manifest; popup.js is an empty stub
  font.js, style.css       Old FontAwesome CDN loader / Becky font; not referenced by manifest
  css/fontawesome*, css/regular*, assets/iconsFile/   Not injected (UI uses Material Symbols)
  package.json             axios/buffer deps — not imported anywhere
docs/
  ARCHITECTURE.md  System design and data flow
  DEVELOPMENT.md   Setup, debugging, coding rules, tech debt
  API.md           Backend endpoints + background message contract
  FEATURES.md      Feature catalogue
  CHANGELOG.md     Version history
```

## Stack
- Chrome MV3, vanilla JS + CSS, no build step
- Backend proxy: Node.js/Express on Render.com — `https://orcanoschromeextension-v2.onrender.com` (v2.10.0, free tier → ~10s cold start)
- Orcanos REST API (via proxy)
- Anthropic Claude API (optional AI features, user-supplied key)
