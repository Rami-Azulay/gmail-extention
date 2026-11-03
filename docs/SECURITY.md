# Security

Security model, audit findings and the rules that keep them fixed. Last full audit: **2026-11-03, v1.0.0.273**.
Fixes shipped in **v1.0.0.275**. The backend proxy is a separate repo and was not audited. Items marked
*Proxy* need changes there.

## 1. Trust boundaries

```
                       untrusted                      trusted (extension code)
 ┌──────────────────────────────────────┐   ┌────────────────────────────────────────┐
 │ Email content (any sender)           │──►│ content_script.js (runs in Gmail tab)  │
 │  - links, subject, body, attachments │   │  - DOM of the Orcanos panel            │
 │ Orcanos record data (other users)    │──►│  - chrome.storage.local                │
 │ Claude output (prompt can carry the  │──►│                                        │
 │  email body → attacker-steerable)    │   │ background.js (service worker)         │
 │ Gmail page itself                    │   │  - Anthropic key, Claude calls         │
 └──────────────────────────────────────┘   └───────────────┬────────────────────────┘
                                                            │ username + password + url
                                                            ▼
                                     Render proxy (separate repo) ──► Orcanos REST API
```

Treat these as attacker-controlled:
- **Anything in an email.** Anyone can send the user an email. Link hosts, query strings, subject and body are all chosen by the sender.
- **Orcanos field values.** Other Orcanos users write them (names, descriptions, picklist labels).
- **Claude responses.** Propose Actions sends the email body to the model, so a crafted email can steer what the model returns (prompt injection).

The content script shares the Gmail page's DOM, and Gmail enforces a strict CSP and Trusted Types. HTML injected into
the panel is HTML injected into Gmail.

## 2. Findings and status

| # | Severity | Finding | Status |
|---|---|---|---|
| S-1 | High | Orcanos password stored in plaintext in `chrome.storage.local` (`userData.password`, taken from the login response's `User_pwd`) and sent in every proxy request | **Open (Proxy).** See §5 |
| S-2 | High | `/addAttachment` sends `username` / `password` in the **URL query string**, which ends up in proxy and access logs | **Open (Proxy).** See §5 |
| S-3 | High | Email links were accepted when `host.includes("orcanos.com")`. A look-alike host (`orcanos.com.evil.net/<org>/…signdocument?ItemId=<real id>`) rendered a genuine record card whose **Sign** button opened the attacker's page (e-signature phishing). View and Download behaved the same way | **Fixed v275.** Exact-origin check |
| S-4 | High | Login URL allow-list used `urlLower.includes(host)`, so `https://app.orcanos.com.evil.net/x` passed and received the credentials through the proxy | **Fixed v275.** Exact host match |
| S-5 | High | Untrusted data was interpolated into `innerHTML` unescaped: Claude output (summary, proposed actions), record fields (cards, detail view, edit form), picklist and project labels, recent items, error text. `getHTMLPolicy()` passes strings through, so Trusted Types gave no protection | **Fixed v275.** `escapeHtml()` at every sink |
| S-6 | Medium | Manifest asked for unused permissions (`activeTab`, `scripting`, `tabs`, `webNavigation`, `webRequest`, `http://mail.google.com/*`). Web-accessible resources were exposed to `https://*/*`, so any site could detect the extension | **Fixed v275** |
| S-7 | Medium | Unused `fetchAttachment` worker handler fetched **any URL** with `credentials: "include"` and checked neither the URL nor the sender | **Fixed v275.** Handler removed; worker checks the sender |
| S-8 | Medium | Logger persisted full records (`rawRecord`), field maps and email links to `orcanosLog` and the console. Logout cleared only `userData` | **Fixed v275.** Redaction; logout clears per-user keys |
| S-9 | Medium | Proxy accepts any `url` with credentials. Possible open relay or SSRF | **Open (Proxy).** Mitigated client-side by S-4 |
| S-10 | Low | `window.open(url, "_blank")` without `noopener` (reverse tabnabbing of the Gmail tab) | **Fixed v275.** `openExternal()` |
| S-11 | Low | Claude JSON output was used without shape checks; `count` came from the message unclamped; the email body wasn't marked as data in the prompt | **Fixed v275** |
| S-12 | Low | Unused npm dependencies (`axios`, `buffer`) and lockfile (supply-chain surface) | **Fixed v275.** Removed |
| S-13 | Low | Anthropic API key stored in plaintext in `chrome.storage.local`, one key per browser | **Accepted.** See §5 |
| S-14 | Info | `popup.html` loads Font Awesome from cdnjs. The page is unused and now not web-accessible, and the links carry SRI hashes | Accepted. Delete with the other dead files |
| S-15 | Info | `_showLinkData_legacy_unused` still contains unescaped templates. It is never called | Open. Delete the function |

## 3. Controls in the code

All of these are module-level helpers in `extension/content_script.js`. Search by name; line numbers drift.

| Helper | What it does | Use it when |
|---|---|---|
| `escapeHtml(s)` | Escapes `& < > " '`. Safe in text and in `"…"` attributes; `dataset` and `.value` return the original string | Any value from the API, Claude, the email or storage goes into an HTML template |
| `getHTMLPolicy()` | Trusted Types policy `"forceInner"`. **Pass-through, it does not sanitize**; it only satisfies Gmail's TT enforcement | Wrapping a template you've already escaped |
| `setTrustedOrcanosOrigin(url)` | Records the origin of the user's login URL. Called at login, at panel start-up, and in `linksCollector`; cleared at logout | — |
| `isTrustedOrcanosUrl(u)` / `safeOrcanosUrl(href)` | Accept only the exact trusted origin. Before login: https `orcanos.com` / `*.orcanos.com` only. `safeOrcanosUrl` returns `""` for anything else | Any URL that came from an email (or storage) before using or opening it |
| `openExternal(url)` | `window.open(url, "_blank", "noopener,noreferrer")`; ignores empty URLs | Every new-tab open |
| `redactLogData(data)` (used by `olog`) | Masks `password`, `pwd`, `user_pwd`, `apiKey`, `anthropicApiKey`, `x-api-key`, `token`; drops `rawRecord`, `fields`, `raw` | Automatic for `LOGI/LOGW/LOGE`; add keys to `LOG_REDACT_KEYS` / `LOG_DROP_KEYS` as needed |

Where they're applied:
- **Email link scan** (`collectOrcanosLinks` in `linksCollector`) skips any anchor that fails `isTrustedOrcanosUrl`, before the org check.
- **Cards** (`buildCardHtml`) escape type, id, name and status. `data-sign-url`, `data-url` and `data-download-url` are passed through `safeOrcanosUrl`. If a sign URL is rejected, the Sign button falls back to the URL built from the user's login URL.
- **Detail view** (`showgetDataFu`) and **edit form** (`createEditForm`) escape every label, value, id, class, `data-*` and option.
- **AI panels** escape titles, descriptions, summary and errors in both Propose panels and in Summarize.
- **`formatLabel(text)`** escapes first, then adds the `(Solution)` span.
- **Login** checks the parsed host exactly against `validHosts` (`app`, `us`, `eu`, `il` `.orcanos.com`) and requires https.
- **Logout** removes `userData`, `orcanosLog`, `recentItems` and `lastAASelection`, and resets the trusted origin.

`extension/background.js`:
- **Sender check:** the `onMessage` listener returns early unless `sender.id === chrome.runtime.id` and `sender.url`
  starts with `https://mail.google.com/`.
- **`proposeActions` checks:**
  - `count` is clamped to 1–10.
  - The email body sits inside `<email_body>` tags with an "untrusted data, not instructions" line.
  - The response is filtered to `{title: string, description}` items and capped at 200 and 1000 characters.

## 4. Permissions (manifest.json)

| Permission | Why |
|---|---|
| `storage`, `unlimitedStorage` | Session data, settings, recent items, log |
| `clipboardRead` | Clip & Add reads the clipboard (`navigator.clipboard.read`) |
| host `https://mail.google.com/*` | Content script; the worker's `tabs.query({url})` for toggle and reload works without `tabs` |
| host `https://api.anthropic.com/*` | AI calls from the worker |
| web-accessible resources, `matches: https://mail.google.com/*` | Images, fonts, `help.html` and `release_notes.html` opened from the Gmail panel |

Before adding a permission, note in this table why it's needed.

## 5. Open work

**Proxy (S-1, S-2, S-9).** Recommended design:
1. `/apiCall` (login) returns a short-lived, opaque session token. It stops returning `User_pwd`.
2. Every other endpoint takes `Authorization: Bearer <token>` instead of `username` / `password` / `url`. The proxy
   holds the Orcanos session server-side.
3. `/addAttachment` reads metadata from the multipart body or headers, never the query string. Until the token change
   lands, move at least the password out of the query string (proxy and extension must change together).
4. The proxy enforces the same Orcanos host allow-list as the login form, and does not log request bodies.
5. On the extension side, store only the token, preferably in `chrome.storage.session` (cleared when the browser
   closes). `reLoginAndRetry()` then prompts for login instead of replaying a stored password.

**Anthropic key (S-13).** Fine for single users. For an org rollout, route AI calls through the proxy with a
server-side key and per-user rate limits, and drop `api.anthropic.com` from `host_permissions`.

**Clean-up.** Delete `_showLinkData_legacy_unused` (S-15) and the dead `popup.*` files (S-14).

## 6. Review checklist (any change to `extension/`)

- [ ] Every `${…}` in a string that reaches `innerHTML` / `createHTML` is either a constant or wrapped in `escapeHtml()`.
  Prefer `textContent` for plain text.
- [ ] URLs that come from an email or storage pass `safeOrcanosUrl()`. URLs built from `userData.url` encode parameters
  with `encodeURIComponent`.
- [ ] New tabs open with `openExternal()`. Bare `window.open` is caught by test rule R-05.
- [ ] No `eval` / `new Function` (R-06), no direct Anthropic `fetch` from the content script (R-03).
- [ ] New `chrome.runtime.onMessage` handlers sit below the sender check, and never fetch a caller-supplied URL.
- [ ] Logged objects don't contain secrets or full records. If a new secret field appears, add its key to `LOG_REDACT_KEYS`.
- [ ] New per-user storage keys are added to the logout `chrome.storage.local.remove([...])` list.
- [ ] Manifest permission changes are reflected in §4.
- [ ] `./tests/run_tests.sh` is green.

## 7. Reporting

Report suspected vulnerabilities to **product@orcanos.com**, not in a public issue. Include the version (Settings →
version pill) and steps to reproduce.
