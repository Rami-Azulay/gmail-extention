// background.js — v1.0.0.271
//
// Message handlers (all via chrome.runtime.onMessage):
//
//   fetchAttachment  — fetches Gmail attachment binaries that require session
//                      cookies unavailable to content scripts.
//
//   suggestTitle     — calls the Anthropic API to generate a work item title
//                      from clipboard text. Content scripts cannot call
//                      api.anthropic.com directly because CORS blocks cross-
//                      origin requests from mail.google.com. The background
//                      service worker runs in the extension origin and is
//                      exempt from CORS, so it makes the call here.
//                      api.anthropic.com is listed in host_permissions.

chrome.action.onClicked.addListener(function () {
    chrome.tabs.query(
        { url: "https://mail.google.com/*", active: true, currentWindow: true },
        function (tabs) {
            if (tabs.length > 0) {
                chrome.tabs.sendMessage(tabs[0].id, "toggle", () => {
                    void chrome.runtime.lastError;
                });
            }
        }
    );
});

chrome.runtime.onInstalled.addListener(function (details) {
    if (details.reason === "install" || details.reason === "update") {
        chrome.tabs.query({ url: "https://mail.google.com/*" }, function (tabs) {
            tabs.forEach(t => chrome.tabs.reload(t.id));
        });
    }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

    // ── fetchAttachment ───────────────────────────────────────────────────
    // Fetches a Gmail attachment binary (requires Gmail session cookies).
    // Message:  { type: "fetchAttachment", url: string, filename: string }
    // Response: { ok: true, base64: string, mimeType: string }
    //        OR { ok: false, error: string }
    if (message?.type === "fetchAttachment") {
        const { url, filename } = message;

        fetch(url, { credentials: "include" })
            .then(async res => {
                if (!res.ok) {
                    sendResponse({ ok: false, error: `HTTP ${res.status}` });
                    return;
                }
                const buffer   = await res.arrayBuffer();
                const bytes    = new Uint8Array(buffer);
                const mimeType = res.headers.get("content-type") || "application/octet-stream";

                let binary = "";
                const CHUNK = 8192;
                for (let i = 0; i < bytes.length; i += CHUNK) {
                    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
                }
                sendResponse({ ok: true, base64: btoa(binary), mimeType, filename });
            })
            .catch(err => sendResponse({ ok: false, error: err.message }));

        return true; // keep channel open for async response
    }

    // ── proposeActions ────────────────────────────────────────────────────
    // Calls Claude to propose follow-up work items based on record + email body.
    // Message:  { type: "proposeActions", recordContext: string, emailBody: string, count: number }
    // Response: { ok: true, actions: [{title, description}] } OR { ok: false, error: string }
    if (message?.type === "proposeActions") {
        (async () => {
            try {
                const stored = await chrome.storage.local.get(["anthropicApiKey"]);
                const apiKey = stored.anthropicApiKey || "";
                if (!apiKey) {
                    sendResponse({ ok: false, error: "No Anthropic API key — save it in Settings." });
                    return;
                }
                const { recordContext, emailBody, count = 4 } = message;
                const prompt = `You are an Orcanos ALM assistant. Based on the following work item record and email context, propose ${count} concrete follow-up actions that should be created as new work items in the system.

Record context:
${recordContext}

Email body:
${emailBody}

Return ONLY a valid JSON array with exactly ${count} items. Each item must have:
- "title": short action title, max 8 words
- "description": what needs to be done, max 25 words

No preamble, no explanation, no markdown fences. Raw JSON array only.
Example: [{"title":"Review test results","description":"Review and approve the latest test execution results from the QA team."}]`;

                const res = await fetch("https://api.anthropic.com/v1/messages", {
                    method:  "POST",
                    headers: {
                        "Content-Type":      "application/json",
                        "anthropic-version": "2023-06-01",
                        "x-api-key":         apiKey,
                        "anthropic-dangerous-direct-browser-access": "true",
                    },
                    body: JSON.stringify({
                        model:      "claude-sonnet-4-6",
                        max_tokens: 600,
                        messages: [{ role: "user", content: prompt }],
                    }),
                });
                const data = await res.json();
                if (!res.ok) {
                    sendResponse({ ok: false, error: data?.error?.message || `HTTP ${res.status}` });
                    return;
                }
                let raw = data?.content?.[0]?.text?.trim() || "[]";
                // Strip markdown fences if Claude adds them despite instructions
                raw = raw.replace(/^```json?\s*/i, "").replace(/```\s*$/i, "").trim();
                const actions = JSON.parse(raw);
                sendResponse({ ok: true, actions });
            } catch (err) {
                sendResponse({ ok: false, error: err.message });
            }
        })();
        return true;
    }

    // ── summarizeRecord ───────────────────────────────────────────────────
    // Calls Claude to generate a rich AI summary of an Orcanos record.
    // Message:  { type: "summarizeRecord", fields: [{title, text}], maxWords: number }
    // Response: { ok: true, summary: string } OR { ok: false, error: string }
    if (message?.type === "summarizeRecord") {
        (async () => {
            try {
                const stored = await chrome.storage.local.get(["anthropicApiKey"]);
                const apiKey = stored.anthropicApiKey || "";
                if (!apiKey) {
                    sendResponse({ ok: false, error: "No Anthropic API key — save it in Settings." });
                    return;
                }
                const { fields, maxWords = 30 } = message;
                const fieldText = fields
                    .filter(f => f.text && f.text.trim() && f.text !== "---")
                    .map(f => `${f.title}: ${f.text}`)
                    .join("\n");

                const prompt = `You are summarizing an Orcanos work item record. Based on the following field data, write a concise, informative summary in rich plain text. Use no more than ${maxWords} words. Focus on what the record is about, its current status, priority, and any key details. Do not use bullet points or headers — write flowing prose only.\n\nRecord data:\n${fieldText}`;

                const res  = await fetch("https://api.anthropic.com/v1/messages", {
                    method:  "POST",
                    headers: {
                        "Content-Type":                              "application/json",
                        "anthropic-version":                         "2023-06-01",
                        "x-api-key":                                 apiKey,
                        "anthropic-dangerous-direct-browser-access": "true",
                    },
                    body: JSON.stringify({
                        model:      "claude-sonnet-4-6",
                        max_tokens: 200,
                        messages: [{ role: "user", content: prompt }],
                    }),
                });
                const data = await res.json();
                if (!res.ok) {
                    sendResponse({ ok: false, error: data?.error?.message || `HTTP ${res.status}` });
                    return;
                }
                const summary = data?.content?.[0]?.text?.trim() || "";
                sendResponse({ ok: true, summary });
            } catch (err) {
                sendResponse({ ok: false, error: err.message });
            }
        })();
        return true;
    }

    // ── suggestTitle ──────────────────────────────────────────────────────
    // Calls the Anthropic Messages API to generate a concise work item title.
    // Must be fully async with no nested callbacks — nested chrome.storage
    // callbacks cause the message channel to close before sendResponse fires.
    if (message?.type === "suggestTitle") {
        // Use an immediately-invoked async function so we can await both
        // storage read and fetch without any nested callback depth.
        (async () => {
            try {
                const stored = await chrome.storage.local.get(["anthropicApiKey"]);
                const apiKey = stored.anthropicApiKey || "";

                if (!apiKey) {
                    sendResponse({ ok: false, error: "x-api-key header is required — save your Anthropic API key in Settings" });
                    return;
                }

                const res  = await fetch("https://api.anthropic.com/v1/messages", {
                    method:  "POST",
                    headers: {
                        "Content-Type":                              "application/json",
                        "anthropic-version":                         "2023-06-01",
                        "x-api-key":                                 apiKey,
                        "anthropic-dangerous-direct-browser-access": "true",
                    },
                    body: JSON.stringify({
                        model:      "claude-sonnet-4-6",
                        max_tokens: 60,
                        messages: [{
                            role:    "user",
                            content: `Generate a concise work item title (5-10 words, no quotes, no punctuation at end) that summarises the following content. Reply with only the title, nothing else:\n\n${message.text}`,
                        }],
                    }),
                });
                const data  = await res.json();
                if (!res.ok) {
                    sendResponse({ ok: false, error: data?.error?.message || `HTTP ${res.status}` });
                    return;
                }
                const title = data?.content?.[0]?.text?.trim() || "";
                sendResponse({ ok: true, title });
            } catch (err) {
                sendResponse({ ok: false, error: err.message });
            }
        })();

        return true; // keep channel open for the async IIFE above
    }

    return false; // unhandled message type
});
