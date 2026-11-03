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

| `type` | Request | Response |
|---|---|---|
| `fetchAttachment` | `{ url, filename }` | `{ ok, base64, mimeType }` or `{ ok:false, error }` |
| `proposeActions` | `{ recordContext, emailBody, count: 4 }` | Up to 4 draft WIs |
| `summarizeRecord` | `{ fields, maxWords: 30 }` | Short summary |
| `suggestTitle` | `{ text }` | One-line WI title |

The plain string message `"toggle"` (background → content) shows/hides the panel.

## 3. Anthropic API (from background.js only)
- Endpoint `https://api.anthropic.com/v1/messages`, model `claude-sonnet-4-6`, `anthropic-version: 2023-06-01`, header `anthropic-dangerous-direct-browser-access: true`
- `max_tokens`: proposeActions 600 · summarizeRecord 200 · suggestTitle 60
- Key comes from `chrome.storage.local.anthropicApiKey` (set in Settings); never sent anywhere else
