# API Reference

> **Orcanos REST API source of truth:** the `orcanos-api` skill in `~/.claude/skills/orcanos-api/`
> (`SKILL.md` + one file per endpoint). This file only documents what *this extension* calls through its proxy.

## 1. Backend Proxy
**Base URL:** `https://orcanoschromeextension-v2.onrender.com` · **Version:** 2.10.0
(URLs are hard-coded in `content_script.js` — constants near the top plus inline `fetch` calls; search `onrender.com`.)

All endpoints except `/version` take `username`, `password`, `url` in the JSON body.

| Endpoint | Method | Orcanos API | Purpose |
|---|---|---|---|
| `/apiCall` | POST | `QW_Login` | Authenticate, get userId |
| `/getObject` | POST | `QW_Get_Object` | WI summary cards |
| `/getdata` | POST | `QW_Get_Item_Add_Edit` | Full WI detail / edit fields |
| `/updatedata` | POST | `QW_Update_Object` | Save edits (non-Defect) |
| `/updateDefect` | POST | `QW_Update_Defect` | Save edits (Defect only) |
| `/getProjects` | POST | `QW_Get_Projects` | User's projects |
| `/getWorkItems` | POST | `QW_Get_Work_Item_Types` | WI types for a project |
| `/createItem` | POST | `QW_Create_Object` | Create WI |
| `/addAttachment` | POST | `QW_Add_Attachment` | Upload file to WI (multipart) |
| `/logout` | POST | `QW_Logout` | Invalidate session |
| `/version` | GET | — | Backend version string |

**`/addAttachment`** — credentials go in the query string (body is multipart):
```
POST /addAttachment?username=…&password=…&url=…&Object_ID=123&Object_Type=ACTION_ITEM&Attachment_Type=FILE
Body: multipart/form-data { File: <blob> }
```

**`/getdata` type probing** — when the WI type is unknown (Update Existing Record), try in order and take the first `HttpCode: 200`:
`ACTION_ITEM → DEFECT → RISK → REQUIREMENT → TEST_CASE → TASK → CHANGE_REQUEST`

**Errors**
| Condition | Behaviour |
|---|---|
| `HttpCode: 200` | Success |
| other `HttpCode` | Show error message |
| HTTP 401 | `reLoginAndRetry()` silent re-auth, then retry |
| Network error | `LOGW` + error in panel |

Orcanos API docs: [Swagger](https://app.orcanos.com/orcanosdemotest/api/swagger/ui/index#/) · [Help](https://help.orcanos.com/knowledgebase/orcanos-rest-api/)

## 2. Background Worker Messages
Sent with `chrome.runtime.sendMessage(msg, cb)` from the content script; always add `.catch(() => {})` on promise form.

The worker drops messages unless `sender.id` is this extension and `sender.url` starts with `https://mail.google.com/`.
Every handler answers `{ ok:false, error }` on failure (including "No Anthropic API key").

| `type` | Request | Response (`ok:true`) |
|---|---|---|
| `proposeActions` | `{ recordContext, emailBody, count }` (`count` clamped 1–10, default 4) | `{ actions: [{ title, description }] }` — schema-checked, title ≤200 / description ≤1000 chars |
| `summarizeRecord` | `{ fields: [{ title, text }], maxWords: 30 }` | `{ summary }` |
| `suggestTitle` | `{ text }` | `{ title }` |

Attachments are **not** fetched by the worker (the old `fetchAttachment` message was removed in v1.0.0.275);
the content script fetches them itself with the Gmail tab's cookies.

The plain string message `"toggle"` (background → content) shows/hides the panel.

## 3. Anthropic API (from background.js only)
- Endpoint `https://api.anthropic.com/v1/messages`, model `claude-sonnet-4-6`, `anthropic-version: 2023-06-01`, header `anthropic-dangerous-direct-browser-access: true`
- `max_tokens`: proposeActions 600 · summarizeRecord 200 · suggestTitle 60
- Key comes from `chrome.storage.local.anthropicApiKey` (set in Settings); never sent anywhere else
- `proposeActions` fences the email body as untrusted data in the prompt (prompt-injection guard); the content script still escapes all output before display
