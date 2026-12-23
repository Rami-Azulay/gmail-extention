// content_script.js — v1.0.0.279
//
// Fixes carried forward from v31→v32:
//   • missing `let` on activeBtn (implicit global / strict-mode crash)
//   • newItemArray reset per email
//   • Theme 2 item[index]?.href → item.href
//   • boolenVal toggle removed (storeData now always written)
//   • trailing-space class selectors fixed throughout
//   • malformed HTML in showLinkData item card
//   • storeData cache corruption on save
//   • backHistory.filter(...) result now assigned back
//   • chrome.runtime.getURL leading-dot path fixed
//
// NEW fixes in v32→v33 (root causes of "email selected → nothing shown"):
//
//   RC-1  FirstTimePageLoad() now calls loginPopup() so the sidebar HTML is
//         re-injected on every Gmail page-load when hidePage=show.
//         Previously only checkMailId()+EmailItemFunction() were called, leaving
//         every DOM lookup (loaderContainer, etc.) returning null → silent crash.
//
//   RC-2  linksCollector() Theme 1 — added null guard on .AO[0].
//         Gmail renders the reading pane asynchronously; without the guard
//         `.getElementsByTagName` threw TypeError and aborted the whole function.
//         Now falls back to Theme 2 scan when .AO is not yet in the DOM.
//
//   RC-3  idArray type mismatch in cache lookup fixed.
//         IDs were pushed as strings ("33592") but el.Data.Id from the API is a
//         number (33592). Array.includes() uses strict equality so the cache
//         was always bypassed. All IDs are now normalised to strings via String()
//         both when building idArray and when comparing in the cache filter.
//
//   RC-4  EmailItemFunction() replaced with a MutationObserver on the Gmail
//         email-list container. The old approach used addEventListener on every
//         .zA row found at one moment in time. Gmail re-renders the list on
//         navigation without a page reload, so new rows never got listeners.
//         The observer fires whenever new .zA rows appear and attaches listeners
//         to them, solving both the "stale listener" and the 1000ms timeout race.
//
//   RC-5  hashchange handler de-duplicated: the redundant EmailItemFunction()
//         call inside hashchange has been removed. The MutationObserver (RC-4)
//         handles listener attachment continuously; calling EmailItemFunction()
//         from hashchange was causing a duplicate, racing linksCollector() call.
//
//   RC-6  linksCollector() inner variable `individualMailContainer` was querying
//         ".editPageForm" instead of ".individualMailContainer" — wrong selector.
//         Fixed to query the correct class name.
//
//   RC-7  trustedTypes.createPolicy("forceInner") was called inside every function
//         that needed HTML injection. Chrome throws if the same policy name is
//         registered twice: "Policy with name 'forceInner' already exists".
//         Moved to a single module-level singleton created once via getOrCreate
//         helper, so all functions share the same policy object safely.
//
//   RC-8  callgetObjectApiFun() now early-exits when idArray is empty, showing
//         blankSuccessPage immediately and hiding the loader without making a
//         pointless API call.
//
//   RC-9  `viewCrm` undeclared-variable reference fixed.
//         Was relying on implicit global from id="viewCrm". Now explicitly
//         queried with document.getElementById("viewCrm") before use.

// ─── Module-level state ────────────────────────────────────────────────────
let collectApiData = "";
let collectData    = "";
let linksData      = "";
let mailInfo       = "";
let itemsArray     = [];
let newItemArray   = [];
let loadData       = true;
let mailId         = "";
let itemDetails    = "";
let controller     = null;
let backHistory    = [];
let urlsArray      = [];
let apiCalled      = false;
let abortRequest   = "";
let editData       = [];
let selectedData   = [];
let singleLinkData = [];
let activeBtn      = "";   // FIX v31→v32: was missing `let` — implicit global crashes ES module strict mode
let signLink       = "";
let disabledBtn    = false;
let setObject      = {};
let storeData      = [];

// ── Add & Associate panel caches ─────────────────────────────────────────
// Projects and work-item types are fetched once and cached in memory.
// The cache is keyed by userId so it auto-invalidates on user change.
// Both caches are cleared when the user presses the Refresh button.
let _projectsCache  = null;  // { userId, data: [...] }
let _workItemsCache = {};    // { [projectId]: [...] }

// ── Text selection buffer ─────────────────────────────────────────────────
// Clicking the extension panel removes focus from Gmail, clearing
// window.getSelection() before the Add & Associate handler can read it.
// We listen for selectionchange on the document and snapshot any selection
// that falls inside the active email body (.a3s.aiL) into this buffer.
// The buffer is cleared on every new email navigation so stale selections
// from a previous email never carry over.
let _savedSelection = null;  // { text, range: { startContainer, startOffset, endContainer, endOffset } } | null
let _lastClickedSubject = ""; // Subject captured from the .zA row at click time — always correct
let _lastClickedAt      = 0;  // when _lastClickedSubject was captured (ms)
let _clickNavHash       = null; // the URL hash the click navigated to (set on first navigation after it)
// The row click itself triggers hashchange/pushState a moment later; those
// handlers must not wipe the subject the click just captured. The subject is
// kept only while the URL is still the one that click opened, and only for
// CLICK_SUBJECT_TTL_MS — any other navigation (j/k keys, back, folder) clears it.
const CLICK_SUBJECT_TTL_MS = 5000;
function clearStaleClickedSubject() {
    const fresh = Date.now() - _lastClickedAt <= CLICK_SUBJECT_TTL_MS;
    if (fresh && _clickNavHash === null) _clickNavHash = window.location.hash; // the click's own navigation
    if (!fresh || window.location.hash !== _clickNavHash) _lastClickedSubject = "";
}
// Gmail keeps previously opened threads in the DOM (hidden) — only trust visible nodes.
function isElVisible(el) {
    return !!el && el.getClientRects().length > 0;
}
let _snapSubject = "";        // Email subject snapshotted synchronously in initAddAssociatePanel
let _snapBodyEl  = null;      // Email body element snapshotted synchronously in initAddAssociatePanel



const session_url        = "https://orcanoschromeextension-v2.onrender.com/apiCall";
const getObject          = "https://orcanoschromeextension-v2.onrender.com/getObject";
const getDataApi         = "https://orcanoschromeextension-v2.onrender.com/getdata";
const updateDataApi      = "https://orcanoschromeextension-v2.onrender.com/updatedata";
const updateDefectDataApi= "https://orcanoschromeextension-v2.onrender.com/updateDefect";
// Add & Associate feature proxy endpoints
const getProjectsApi     = "https://orcanoschromeextension-v2.onrender.com/getProjects";
const createItemApi      = "https://orcanoschromeextension-v2.onrender.com/createItem";
const addAttachmentApi   = "https://orcanoschromeextension-v2.onrender.com/addAttachment";

// FIX v31→v32: leading dot removed from asset paths
let hamburgerdots = chrome.runtime.getURL("assets/image/hamburgerdots.svg");
let userBoxImg    = chrome.runtime.getURL("assets/image/NCR.png");

// ─── Logger ──────────────────────────────────────────────────────────────────
// Every addon action writes a timestamped entry to chrome.storage.local key
// "orcanosLog" (capped at 300 entries so storage never fills up).
// To read the log open DevTools → Application → Local Storage → mail.google.com
// and inspect the "orcanosLog" key, OR paste in the console:
//   chrome.storage.local.get(["orcanosLog"], d => console.table(JSON.parse(d.orcanosLog)))
const LOG_MAX = 300;
// SECURITY v1.0.0.275: keys whose values are never written to the log
// (console or storage). Secrets are masked; bulky record payloads are dropped.
const LOG_REDACT_KEYS = new Set(["password", "pwd", "user_pwd", "apikey", "anthropicapikey", "x-api-key", "token"]);
const LOG_DROP_KEYS   = new Set(["rawrecord", "fields", "raw"]);
function redactLogData(data) {
    return JSON.stringify(data, (k, v) => {
        const key = k.toLowerCase();
        if (LOG_REDACT_KEYS.has(key)) return v ? "[redacted]" : v;
        if (LOG_DROP_KEYS.has(key))   return "[omitted]";
        return v;
    });
}
function olog(level, fn, msg, data) {
    let safeData;
    try { safeData = data !== undefined ? redactLogData(data) : undefined; }
    catch (_) { safeData = "[unserializable]"; }
    const entry = {
        t:    new Date().toISOString(),
        lvl:  level,          // "INFO" | "WARN" | "ERROR"
        fn,                   // calling function name
        msg,                  // human-readable description
        data: safeData,
    };
    // Always mirror to DevTools console for live debugging
    const prefix = `[Orcanos ${level}][${fn}]`;
    // Use console.warn for all levels — console.error shows as red in the
    // extension manager (chrome://extensions) which alarms users unnecessarily.
    // True unrecoverable errors are rare; all our LOGE calls are operational.
    if (level === "ERROR") console.warn(prefix, msg, safeData ?? "");
    else if (level === "WARN")  console.warn(prefix,  msg, safeData ?? "");
    else                         console.log(prefix,   msg, safeData ?? "");

    // Persist to storage (non-blocking)
    chrome.storage.local.get(["orcanosLog"], res => {
        let log = [];
        try { log = JSON.parse(res.orcanosLog || "[]"); } catch (_) {}
        log.push(entry);
        if (log.length > LOG_MAX) log = log.slice(-LOG_MAX);
        chrome.storage.local.set({ orcanosLog: JSON.stringify(log) });
    });
}
// Convenience shortcuts
const LOGI  = (fn, msg, d) => olog("INFO",  fn, msg, d);
const LOGW  = (fn, msg, d) => olog("WARN",  fn, msg, d);
const LOGE  = (fn, msg, d) => olog("ERROR", fn, msg, d);

// ─── RC-7: Single trusted-types policy instance ───────────────────────────
// FIX v32→v33: trustedTypes.createPolicy() was called inside showLinkData(),
// showgetDataFu(), createEditForm() and loginFormFun() — all with the same
// ─── toTitleCase ──────────────────────────────────────────────────────────
// Converts a string to Title Case — capital first letter of each word.
// Used for field labels throughout the detail view and edit form.
// e.g. "ASSIGNED TO" → "Assigned To"  |  "due_date" → "Due Date"
function toTitleCase(str) {
    if (!str) return "";
    return str
        .replace(/_/g, " ")                       // underscore → space
        .toLowerCase()
        .replace(/\b\w/g, ch => ch.toUpperCase()); // capitalize each word
}

// name "forceInner". Chrome throws "Policy … already exists" on the second
// call, returning null and crashing every HTML-injection that follows.
// Solution: create the policy once at module scope and reuse it everywhere.
let _htmlPolicy = null;
function getHTMLPolicy() {
    if (!_htmlPolicy) {
        _htmlPolicy = trustedTypes.createPolicy("forceInner", {
            createHTML: (s) => s,
        });
    }
    return _htmlPolicy;
}

// ─── escapeHtml ──────────────────────────────────────────────────────────
// SECURITY v1.0.0.275: getHTMLPolicy() passes strings through unchanged, so
// every untrusted value (Orcanos field data, AI output, error text, email
// links) MUST go through escapeHtml() before being interpolated into a
// template that reaches innerHTML. Safe in both text and "…" attribute
// context; dataset / .value read the original string back unchanged.
function escapeHtml(s) {
    if (s === null || s === undefined) return "";
    return String(s)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

// ─── Trusted Orcanos host ────────────────────────────────────────────────
// SECURITY v1.0.0.275: links found in an email are attacker-controlled.
// Previously any host containing "orcanos.com" was accepted, so
// "orcanos.com.evil.net" passed and its sign URL was opened as-is.
// _trustedOrcanosOrigin is the exact origin the user logged in to (set from
// userData.url); until it is known only https *.orcanos.com matches.
let _trustedOrcanosOrigin = "";
function setTrustedOrcanosOrigin(baseUrl) {
    try { _trustedOrcanosOrigin = new URL(baseUrl).origin.toLowerCase(); }
    catch (_) { _trustedOrcanosOrigin = ""; }
}
function isTrustedOrcanosUrl(u) {
    if (_trustedOrcanosOrigin) return u.origin.toLowerCase() === _trustedOrcanosOrigin;
    const host = u.host.toLowerCase();
    return u.protocol === "https:" && (host === "orcanos.com" || host.endsWith(".orcanos.com"));
}
// Returns the URL string if it points at the trusted Orcanos origin, else "".
function safeOrcanosUrl(href) {
    try {
        const u = new URL(href);
        return isTrustedOrcanosUrl(u) ? u.href : "";
    } catch (_) {
        return "";
    }
}

// ─── openExternal ────────────────────────────────────────────────────────
// SECURITY v1.0.0.275: window.open without noopener lets the opened page
// reach back into the Gmail tab via window.opener (reverse tabnabbing).
function openExternal(url) {
    if (!url) return;
    window.open(url, "_blank", "noopener,noreferrer");
}

// ─── Fix Helvetica CORS error ─────────────────────────────────────────────
// FIX v38→v39: style.css declares @font-face for Helvetica using a relative
// path that resolves to mail.google.com/assets/fonts/Helvetica.woff, which
// Gmail redirects to www.google.com — a cross-origin URL with no CORS header.
// The font fails to load and the browser logs a CORS error every page load.
// Fix: inject a <style> block that re-declares @font-face using the font file
// bundled inside the extension (assets/fonts/Helvetica.woff), served via
// chrome.runtime.getURL() which is always same-origin from the extension.
(function fixHelveticaFont() {
    const helveticaUrl = chrome.runtime.getURL("assets/fonts/Helvetica.woff");
    const style = document.createElement("style");
    style.textContent = `
        @font-face {
            font-family: 'Helvetica';
            src: url('${helveticaUrl}') format('woff');
            font-weight: normal;
            font-style: normal;
        }
    `;
    document.head?.appendChild(style);
    LOGI("fixHelveticaFont", "Injected local @font-face for Helvetica", { url: helveticaUrl });
})();

// ─── Wait for email body content to load inside .AO ──────────────────────
// ─── Selection buffer — captures text selection before panel click clears it ──
// When the user clicks inside the extension panel, the browser removes focus
// from Gmail which immediately clears window.getSelection(). The Add &
// Associate handler cannot read the selection at button-click time.
//
// Fix: listen for 'selectionchange' on the document (fires on every mouse-up
// after a drag-select or keyboard selection). If the selection is non-empty
// and falls inside the active email body (.a3s.aiL), snapshot the Range's
// boundary points into _savedSelection. Boundary points (node + offset) are
// stable references that survive focus changes — we reconstruct the Range
// from them when needed.
//
// The buffer is cleared by linksCollector() on every email navigation so a
// selection from a previous email is never accidentally applied to the next.
document.addEventListener("selectionchange", () => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
        // Collapsed or empty — do NOT clear _savedSelection here.
        // The selectionchange fires when focus moves to the panel (making
        // the selection appear collapsed), but we want to keep the last
        // real selection in the buffer.
        return;
    }

    const range     = sel.getRangeAt(0);
    const text      = sel.toString().trim();
    const activeAOL = document.querySelector(".AO .a3s.aiL:last-of-type")
                   || document.querySelector(".AO .a3s.aiL");

    if (!text || !activeAOL || !activeAOL.contains(range.commonAncestorContainer)) {
        // Selection is outside the email body — ignore
        return;
    }

    // Snapshot boundary points — these survive focus loss
    _savedSelection = {
        text,
        startContainer: range.startContainer,
        startOffset:    range.startOffset,
        endContainer:   range.endContainer,
        endOffset:      range.endOffset,
    };
    LOGI("selectionchange", "Selection buffered", { text: text.substring(0, 60) });
});

// ─── uploadAttachmentFile ─────────────────────────────────────────────────
// Shared helper used by both "Add & Associate" and "Update Existing Record".
// Converts fileContent to a Blob and POSTs it to /addAttachment.
// isBase64: true for binary attachments, false for plain-text EML.
async function uploadAttachmentFile(fileName, fileContent, isBase64, ud, itemId, itemTypeCode) {
    let blob;
    if (isBase64) {
        const binaryString = atob(fileContent);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
        blob = new Blob([bytes], { type: "application/octet-stream" });
    } else {
        blob = new Blob([fileContent], { type: "text/plain" });
    }
    const formData = new FormData();
    formData.append("File", blob, fileName);
    const queryParams = new URLSearchParams({
        username:        ud.username,
        password:        ud.password,
        url:             ud.url,
        Object_ID:       itemId,
        Object_Type:     itemTypeCode,
        Attachment_Type: "FILE",
    });
    return fetch(`${addAttachmentApi}?${queryParams.toString()}`, {
        method: "POST",
        body:   formData,
    });
}


// Resolves once Gmail has finished loading the new email body into .AO.
//
// History of fixes:
//   v33→v35: Was polling for .AO presence — always resolves instantly (wrong).
//   v55→v56: Was polling for .AO having any <a> — resolved on stale prior-email
//            links still in the DOM during Gmail's async swap (wrong).
//   v57→v58: Was snapshot-diffing innerHTML length — better, but unreliable
//            when two navigation events fire concurrently (race condition).
//
// Current approach (v58→v59):
//   1. Attach a MutationObserver to .AO that fires on ANY subtree change.
//   2. When a mutation fires, wait 150ms of quiet (no further mutations)
//      before resolving — this debounces Gmail's incremental DOM updates.
//   3. Hard timeout of 5s so we always proceed even if Gmail is slow.
//   4. If .AO has no existing content (first open), resolve immediately.
let _scanToken = 0; // incremented on every navigation; stale scans self-cancel

function waitForEmailContent(token, timeoutMs = 5000) {
    LOGI("waitForEmailContent", "Waiting for email content to settle", { token, mailId });
    return new Promise(resolve => {
        const candidates = [
            document.querySelector(".AO"),
            document.querySelector(".adn"),
            document.querySelector(".AD"),   // Scheduled / compose-style reading pane
        ].filter(Boolean);

        if (candidates.length === 0) {
            LOGI("waitForEmailContent", "No reading pane found — resolving immediately", { token });
            resolve();
            return;
        }

        let quietTimer  = null;
        let hardTimer   = null;
        let resolved    = false;
        const observers = [];

        function done(reason) {
            if (resolved) return;
            resolved = true;
            clearTimeout(quietTimer);
            clearTimeout(hardTimer);
            observers.forEach(o => o.disconnect());
            LOGI("waitForEmailContent", `Resolved: ${reason}`, { token, mailId });
            resolve();
        }

        function checkMailIdPresent() {
            if (!mailId) return false;
            return !!(
                document.querySelector(`[data-legacy-message-id="${mailId}"]`) ||
                document.querySelector(`[data-message-id="${mailId}"]`)        ||
                document.querySelector(`[id="m_${mailId}"]`)                  ||
                (() => {
                    const ao = document.querySelector(".AO");
                    if (!ao) return false;
                    for (const gs of ao.querySelectorAll(".gs")) {
                        if (gs.querySelector(`a[href*="${mailId}"]`)) return true;
                    }
                    return false;
                })()
            );
        }

        function onMutation() {
            clearTimeout(quietTimer);
            // If we can confirm the current mailId is now in the DOM, resolve
            // immediately rather than waiting for the full quiet period.
            if (mailId && checkMailIdPresent()) {
                done("mailId found in DOM");
                return;
            }
            quietTimer = setTimeout(() => done("mutation settled"), 150);
        }

        candidates.forEach(el => {
            const obs = new MutationObserver(onMutation);
            obs.observe(el, { childList: true, subtree: true, characterData: true });
            observers.push(obs);
        });

        hardTimer = setTimeout(() => done("hard timeout"), timeoutMs);

        // If mailId is already present, resolve after a short settle
        if (mailId && checkMailIdPresent()) {
            quietTimer = setTimeout(() => done("mailId already in DOM"), 150);
        } else if (candidates.some(el => el.innerHTML.trim().length > 0)) {
            quietTimer = setTimeout(() => done("content already present"), 250);
        }
    });
}

// ─── MutationObserver: keep email-row listeners current ───────────────────
let _listObserver = null;
function startEmailListObserver() {
    if (_listObserver) {
        LOGI("startEmailListObserver", "Observer already running — skipping");
        return;
    }
    LOGI("startEmailListObserver", "Starting MutationObserver for .zA email rows");

    function stampListener(row) {
        if (row.getAttribute("orcanos-listener") === "true") return;
        row.setAttribute("orcanos-listener", "true");
        row.addEventListener("click", () => {
            LOGI("emailRowClick", "Email row clicked — waiting for Gmail to update URL");

            // Capture subject from the row NOW — synchronously, before Gmail
            // updates .hP. Gmail stores the subject differently in Inbox vs Sent:
            // Inbox: .y6 span  |  Sent: .a4W .y6, .bA4/.bA5 span  |  Scheduled: .bog, .bqe, .bqX span
            const subjectSpan = row.querySelector(".y6 span[data-thread-id]")
                             || row.querySelector(".y6 span")
                             || row.querySelector(".bog")
                             || row.querySelector(".bqe")
                             || row.querySelector(".a4W .y6")     // Sent box
                             || row.querySelector(".bA4 span")    // Sent box alt
                             || row.querySelector(".bA5 span")    // Sent box alt
                             || row.querySelector(".bqX span")    // Scheduled folder
                             || row.querySelector(".bqe span")    // Scheduled alt
                             || row.querySelector("span[data-thread-id]"); // generic
            const rowSubject = subjectSpan?.textContent?.trim()
                             || row.querySelector(".hP")?.textContent?.trim()
                             || "";
            if (rowSubject) {
                _lastClickedSubject = rowSubject;
                _lastClickedAt      = Date.now();
                _clickNavHash       = null;
                LOGI("emailRowClick", "Captured subject from row", { rowSubject });
            }

            const hashAtClick = window.location.hash;
            const pollStart   = Date.now();
            const myToken     = ++_scanToken; // cancel any previous in-flight scan

            const pollInterval = setInterval(() => {
                const currentHash = window.location.hash;
                const elapsed     = Date.now() - pollStart;

                if (currentHash !== hashAtClick) {
                    clearInterval(pollInterval);
                    checkMailId();
                    LOGI("emailRowClick", "Hash changed — starting scan", {
                        from: hashAtClick, to: currentHash, mailId, elapsedMs: elapsed, token: myToken,
                    });
                    waitForEmailContent(myToken).then(() => {
                        if (myToken !== _scanToken) {
                            LOGW("emailRowClick", "Stale token — scan cancelled", { myToken, current: _scanToken });
                            return;
                        }
                        linksCollector();
                    });
                } else if (elapsed >= 2000) {
                    clearInterval(pollInterval);
                    checkMailId();
                    LOGW("emailRowClick", "Hash did not change — scanning current state", { mailId, token: myToken });
                    waitForEmailContent(myToken).then(() => {
                        if (myToken !== _scanToken) return;
                        linksCollector();
                    });
                }
            }, 50);
        });
    }

    // ── Re-stamp helper: clears listener flags and re-stamps all visible rows.
    // Called on page navigation so Gmail's paging (which replaces DOM rows)
    // doesn't leave un-stamped rows on subsequent pages.
    function restampAllRows() {
        const rows = document.querySelectorAll(".zA");
        rows.forEach(row => {
            // Clear the flag so stampListener will re-attach
            row.removeAttribute("orcanos-listener");
        });
        rows.forEach(stampListener);
        LOGI("startEmailListObserver", "Re-stamped all rows", { count: rows.length });
    }

    const existing = document.querySelectorAll(".zA");
    LOGI("startEmailListObserver", "Stamping listeners on existing rows", { count: existing.length });
    existing.forEach(stampListener);

    _listObserver = new MutationObserver(mutations => {
        let hasNewRows = false;
        mutations.forEach(m => {
            m.addedNodes.forEach(node => {
                if (node.nodeType !== 1) return;
                if (node.classList?.contains("zA")) {
                    stampListener(node);
                    hasNewRows = true;
                }
                const nested = node.querySelectorAll?.(".zA");
                if (nested?.length) {
                    hasNewRows = true;
                    nested.forEach(stampListener);
                }
            });
        });

        // If a batch of rows was added (paging renders the full list at once),
        // do a full re-stamp pass immediately and again after Gmail settles.
        if (hasNewRows) {
            restampAllRows(); // immediate pass
            setTimeout(() => restampAllRows(), 100); // follow-up after Gmail settles
        }
    });
    _listObserver.observe(document.body, { childList: true, subtree: true });
    LOGI("startEmailListObserver", "Observer attached to document.body");
}

// ─── Toggle (icon click) ──────────────────────────────────────────────────
chrome.runtime.onMessage.addListener(function (msg) {
    LOGI("onMessage", "Message received", { msg });
    if (msg !== "toggle") return;

    const currentPages = document.getElementsByClassName("currentPage");
    const gmailHeaders = document.getElementsByClassName("gmailHeader");

    for (let i = 1; i < currentPages.length; i++) currentPages[i].remove();
    for (let i = 1; i < gmailHeaders.length;  i++) gmailHeaders[i]?.remove();

    // If the panel hasn't been injected yet (hidePage was "hide" so loginPopup
    // was skipped on load), inject it now and mark as shown.
    if (!currentPages[0]) {
        LOGI("onMessage", "Panel not in DOM — injecting via loginPopup");
        chrome.storage.local.set({ hidePage: "show" });
        checkMailId();
        loginPopup();
        return;
    }

    // Panel exists — toggle its visibility
    // CRITICAL: use "flex" not "block" — currentPage is display:flex in CSS.
    // Setting "block" overrides the flex layout, breaking min-height:0 on flex
    // children and causing individualMailContainer to not scroll.
    const isHidden   = currentPages[0].style.display === "none";
    const newDisplay = isHidden ? "flex" : "none";
    LOGI("onMessage", "Toggling existing sidebar", { newDisplay });
    currentPages[0].style.display = newDisplay;

    if (gmailHeaders[0]) {
        gmailHeaders[0].style.display =
            gmailHeaders[0].style.display === "none" ? "block" : "none";
    }

    // Persist the user's choice so page refreshes respect it.
    const pageState = newDisplay === "block" ? "show" : "hide";
    chrome.storage.local.set({ hidePage: pageState });
    LOGI("onMessage", "Saved panel visibility preference", { pageState });

    if (newDisplay === "block") {
        checkMailId();
        loginPopup();
    }
});

// ─── Intercept history.pushState (Gmail SPA navigation without hashchange) ─
(function interceptPushState() {
    const _orig = history.pushState.bind(history);
    history.pushState = function (...args) {
        _orig(...args);
        LOGI("pushState", "history.pushState intercepted", { newUrl: args[2] });
        linksData = "";
        // Clear stale subject/body on every SPA navigation — except a subject
        // the row click captured just now (this navigation is that click's)
        clearStaleClickedSubject();
        _snapSubject        = "";
        _snapBodyEl         = null;
        checkMailId();
        const settingContainer = document.querySelector(".settingsPageContainer");
        if (settingContainer?.style?.display === "block") return;
        if (!mailId) return;
        const myToken = ++_scanToken;
        clearTimeout(_scanDebounce);
        _scanDebounce = setTimeout(() => {
            LOGI("pushState", "Debounce complete — waiting for email content", { token: myToken });
            waitForEmailContent(myToken).then(() => {
                if (myToken !== _scanToken) {
                    LOGW("pushState", "Stale token — scan cancelled", { myToken, current: _scanToken });
                    return;
                }
                linksCollector();
            });
        }, 200);
    };
})();

// ─── Hash-change (Gmail SPA navigation) ──────────────────────────────────
let _scanDebounce = null;
window.addEventListener("hashchange", function () {
    const newHash = window.location.hash;
    LOGI("hashchange", "Hash changed", { newHash });

    linksData = "";

    // Always clear captured subjects on every hash navigation.
    // Subject must be re-captured from the NEW email's DOM — never carried
    // over from a previous email in a different folder.
    // The stale subject from an inbox email was bleeding into Drafts/Scheduled/
    // Search because the clear only ran when !mailId, but those folders always
    // produce a valid mailId, so the clear was skipped.
    // v1.0.0.279: a subject captured by a row click < CLICK_SUBJECT_TTL_MS ago
    // is kept — this hashchange IS that click's navigation. Clearing it here
    // made every new record fall back to a stale (hidden) thread's subject.
    clearStaleClickedSubject();
    _snapSubject        = "";
    _snapBodyEl         = null;

    checkMailId();

    const settingContainer = document.querySelector(".settingsPageContainer");
    if (settingContainer?.style?.display === "block") {
        LOGI("hashchange", "Settings page open — ignoring navigation");
        return;
    }

    if (!mailId) {
        LOGI("hashchange", "No mailId — user returned to list view, resetting to blank state");
        const blankSuccessPage        = document.querySelector(".blankSuccessPage");
        const successPageContainer    = document.querySelector(".successPageContainer");
        const individualMailContainer = document.querySelector(".individualMailContainer");
        const scrollHide              = document.querySelector(".scrollHide");
        if (successPageContainer)    successPageContainer.style.display    = "none";
        if (blankSuccessPage)        blankSuccessPage.style.display        = "block";
        if (individualMailContainer) individualMailContainer.style.display = "none";
        scrollHide?.remove();
        // Clear listener flags so rows get re-stamped on paging
        // (subjects already cleared unconditionally above)

        // Re-stamp email rows
        // when paging. Also restamp synchronously now to cover fast clicks.
        document.querySelectorAll(".zA").forEach(row => {
            row.removeAttribute("orcanos-listener");
        });
        LOGI("hashchange", "Cleared listener flags — MutationObserver will re-stamp on next render");
        // Delay restamp to also catch rows added by Gmail after this event
        setTimeout(() => {
            document.querySelectorAll(".zA").forEach(row => {
                row.removeAttribute("orcanos-listener");
            });
            LOGI("hashchange", "Second restamp pass complete");
        }, 300);
        return;
    }

    const myToken = ++_scanToken;
    const isScheduled = newHash.includes("#scheduled");
    LOGI("hashchange", "Email selected — debouncing 200ms then scanning", { mailId, token: myToken, folder: isScheduled ? "scheduled" : "other" });
    setTimeout(() => traceScrollState("hashchange-email-select"), 800);
    clearTimeout(_scanDebounce);
    _scanDebounce = setTimeout(() => {
        LOGI("hashchange", "Debounce complete — waiting for email content", { token: myToken });
        waitForEmailContent(myToken).then(() => {
            if (myToken !== _scanToken) {
                LOGW("hashchange", "Stale token — scan cancelled", { myToken, current: _scanToken });
                return;
            }
            linksCollector();
        });
    }, 200);
});

// ─── callgetObjectApiFun ─────────────────────────────────────────────────
function callgetObjectApiFun(idArray, callToken) {
    LOGI("callgetObjectApiFun", "Called", { idArray, callToken });

    // Guard: if a newer email scan has started since this call was made,
    // discard immediately — we would render stale data for the wrong email.
    if (callToken !== undefined && callToken !== _scanToken) {
        LOGW("callgetObjectApiFun", "Stale token on entry — discarding", { callToken, current: _scanToken });
        return;
    }

    urlsArray = [];
    linksData = "";

    const loaderContainer         = document.querySelector(".loaderContainer");
    const loginFormContainer      = document.querySelector(".loginFormContainer");
    const menuNav                 = document.querySelector(".menu-nav");
    const individualMailContainer = document.querySelector(".individualMailContainer");
    const blankSuccessPage        = document.querySelector(".blankSuccessPage");
    const successPageContainer    = document.querySelector(".successPageContainer");
    const settingsPageContainer   = document.querySelector(".settingsPageContainer");
    const backBtn                 = document.getElementById("backBtn");

    LOGI("callgetObjectApiFun", "DOM elements found", {
        loaderContainer:         !!loaderContainer,
        loginFormContainer:      !!loginFormContainer,
        blankSuccessPage:        !!blankSuccessPage,
        successPageContainer:    !!successPageContainer,
    });

    if (settingsPageContainer)  settingsPageContainer.style.display = "none";
    if (loginFormContainer) {
        loginFormContainer.style.display     = "none";
        loginFormContainer.style.opacity     = "0";
        loginFormContainer.style.pointerEvents = "none";
    }

    if (!idArray || idArray.length === 0) {
        if (callToken !== undefined && callToken !== _scanToken) {
            LOGW("callgetObjectApiFun", "Stale token before empty-path render — discarding", { callToken, current: _scanToken });
            return;
        }
        LOGW("callgetObjectApiFun", "No Orcanos item IDs found in this email — showing Add & Associate panel");
        loaderContainer     ? loaderContainer.style.display     = "none"  : null;
        blankSuccessPage    ? blankSuccessPage.style.display    = "block" : null;
        successPageContainer? successPageContainer.style.display= "none"  : null;
        individualMailContainer ? individualMailContainer.style.display = "none" : null;
        backBtn             ? backBtn.style.visibility             = "hidden"  : null;
        menuNav             ? menuNav.style.display             = "block" : null;

        // Switch blank state to "no items" mode and show Add & Associate panel
        const gmailImgContainer = document.querySelector(".gmailImgContainer");
        const addAssociatePanel = document.querySelector(".addAssociatePanel");
        const blankMess         = document.querySelector(".blankMess");

        if (gmailImgContainer) gmailImgContainer.style.display = "none";
        if (blankMess)         blankMess.style.display         = "none";
        if (addAssociatePanel) {
            addAssociatePanel.style.display = "block";

            // ── Full panel reset on every email navigation ────────────────
            // Every email selection that has no Orcanos items must start the
            // user from the top of the flow with a clean panel state:
            //   1. Project dropdown — visible, reset to placeholder
            //   2. Item type field  — hidden
            //   3. Add & Associate  — hidden
            //   4. Clip & Add       — hidden
            //   5. Clip & Add subpanel — hidden, inputs cleared
            //   6. Status message   — cleared

            const projectSelectEl  = document.getElementById("projectSelect");
            const itemTypeFieldEl  = document.getElementById("itemTypeField");
            const itemTypeSelectEl = document.getElementById("itemTypeSelect");
            const addAssociateBtnEl= document.getElementById("addAssociateBtn");
            const clipAddBtnEl     = document.getElementById("clipAddBtn");
            const clipAddPanelEl   = document.getElementById("clipAddPanel");
            const clipTitleInputEl = document.getElementById("clipTitleInput");
            const clipTitleSpinner = document.getElementById("clipTitleSpinner");
            const aaStatusEl       = document.getElementById("addAssociateStatus");

            // Hide controls that require prior selections
            // Note: addAssociateBtn is NOT hidden here — initAddAssociatePanel
            // clones it immediately, so any reference obtained here would be
            // stale after the clone. initAddAssociatePanel hides it itself.
            if (itemTypeFieldEl)   itemTypeFieldEl.style.display   = "none";
            if (clipAddBtnEl)      clipAddBtnEl.style.display      = "none";
            const emailProposeBtnEl = document.getElementById("emailProposeBtn");
            const emailProposePanelEl = document.getElementById("emailProposePanel");
            if (emailProposeBtnEl)  emailProposeBtnEl.style.display  = "none";
            if (emailProposePanelEl) emailProposePanelEl.style.display = "none";
            // updateExistingBtn stays visible across navigation — only close the panel
            const updateExistingPanelReset = document.getElementById("updateExistingPanel");
            if (updateExistingPanelReset) updateExistingPanelReset.style.display = "none";

            // Reset Clip & Add subpanel fully
            if (clipAddPanelEl)   clipAddPanelEl.style.display     = "none";
            if (clipTitleInputEl) { clipTitleInputEl.value = ""; clipTitleInputEl.disabled = false; }
            if (clipTitleSpinner)  clipTitleSpinner.style.display   = "none";

            // Clear status message
            if (aaStatusEl) {
                aaStatusEl.textContent   = "";
                aaStatusEl.style.display = "none";
                aaStatusEl.className     = "addAssociateStatus";
            }

            // Reset item type select to empty
            if (itemTypeSelectEl) {
                itemTypeSelectEl.innerHTML = `<option value="">Select item type...</option>`;
            }

            // Note: projectSelect is intentionally NOT reset here.
            // initAddAssociatePanel will restore it from cache (instant, no API call)
            // so the user sees their last project immediately without re-selecting it.

            initAddAssociatePanel();
            initEmailProposePanel();
            initUpdateExistingPanel();
        }
        return;
    }

    // ── Cache lookup ──────────────────────────────────────────────────────
    const storeDataFlat = storeData.flat();
    LOGI("callgetObjectApiFun", "Cache check", { cacheSize: storeDataFlat.length, lookingFor: idArray });
    const filterData = storeDataFlat.filter(el =>
        idArray.map(String).includes(String(el.Data.Id))
    );

    if (filterData.length > 0) {
        if (callToken !== undefined && callToken !== _scanToken) {
            LOGW("callgetObjectApiFun", "Stale token before cache-hit render — discarding", { callToken, current: _scanToken });
            return;
        }
        LOGI("callgetObjectApiFun", "Cache HIT — rendering from cache", { count: filterData.length });
        showLinkData(filterData);
        blankSuccessPage     ? blankSuccessPage.style.display     = "none"  : null;
        loaderContainer      ? loaderContainer.style.display      = "none"  : null;
        individualMailContainer ? individualMailContainer.style.display = "none" : null;
        successPageContainer ? successPageContainer.style.display = "block" : null;
        backBtn              ? backBtn.style.visibility              = "hidden"  : null;
        menuNav              ? menuNav.style.display              = "block" : null;
        settingsPageContainer? settingsPageContainer.style.display= "none"  : null;
        backHistory = backHistory.filter(i => i !== "successPageContainer");
        backHistory.push("successPageContainer");
        return;
    }

    LOGI("callgetObjectApiFun", "Cache MISS — streaming items one-by-one");

    // ── Streaming per-item fetch ──────────────────────────────────────────
    // Each item ID is fetched in parallel. As each response arrives it is
    // rendered immediately into the DOM so the user sees cards appear
    // progressively rather than waiting for the full batch to complete.
    chrome.storage.local.get(["userData"], (items) => {
        if (!items.userData) {
            LOGE("callgetObjectApiFun", "No userData in storage — user not logged in");
            return;
        }

        if (controller) {
            LOGW("callgetObjectApiFun", "Aborting previous in-flight request");
            controller.abort();
        }
        abortRequest = "";
        controller = new AbortController();

        const userData = JSON.parse(items.userData);
        if (!(userData.username && userData.password && userData.url)) {
            LOGE("callgetObjectApiFun", "userData missing credentials");
            return;
        }

        // ── Prepare the scroll container immediately ──────────────────────
        // Show successPageContainer right away with an empty scrollHide div.
        // Cards will be appended into it as each fetch resolves.
        const policy = getHTMLPolicy();
        document.querySelectorAll(".scrollHide").forEach(el => el.remove());
        const scrollDiv = document.createElement("div");
        scrollDiv.className = "scrollHide";
        scrollDiv.style.backgroundColor = "#FFFFFF";
        successPageContainer?.appendChild(scrollDiv);

        blankSuccessPage     ? blankSuccessPage.style.display     = "none"  : null;
        loaderContainer      ? loaderContainer.style.display      = "none"  : null;
        successPageContainer ? successPageContainer.style.display = "block" : null;
        individualMailContainer ? individualMailContainer.style.display = "none" : null;
        settingsPageContainer? settingsPageContainer.style.display= "none"  : null;
        menuNav              ? menuNav.style.display              = "block" : null;
        backHistory = backHistory.filter(i => i !== "successPageContainer");
        backHistory.push("successPageContainer");

        // ── Insert skeleton placeholders to show items are loading ────────
        idArray.forEach(id => {
            const skeleton = document.createElement("div");
            skeleton.className = "mailBoxContainer cardSkeleton";
            skeleton.dataset.skeletonId = id;
            skeleton.innerHTML = policy.createHTML(`
                <div class="mailBox_inner">
                    <div class="cardBody">
                        <div class="skeletonLine skeletonLine--id"></div>
                        <div class="skeletonLine skeletonLine--name"></div>
                        <div class="skeletonLine skeletonLine--status"></div>
                    </div>
                </div>`);
            scrollDiv.appendChild(skeleton);
        });

        // ── Fire one fetch per item ID in parallel ────────────────────────
        let completed = 0;
        const allRecords = [];

        idArray.forEach((id, idx) => {
            const credentials = {
                id:       [id],   // single-item array
                username: userData.username,
                password: userData.password,
                url:      userData.url,
            };

            fetch(getObject, {
                method:  "POST",
                signal:  controller.signal,
                headers: { "Content-Type": "application/json" },
                body:    JSON.stringify(credentials),
            })
            .then(async res => {
                const response = await res.json();

                // Stale-token guard: discard if user navigated away
                if (callToken !== undefined && callToken !== _scanToken) {
                    LOGW("callgetObjectApiFun", "Stale token — discarding streamed result", { id, callToken });
                    return;
                }

                const rec = Array.isArray(response?.data) ? response.data[0] : null;

                // Log this individual record
                if (rec) {
                    const level = rec.IsSuccess ? "INFO" : "WARN";
                    const fieldArray = Array.isArray(rec.Data?.Field) ? rec.Data.Field : [];
                    const routingStateVal = fieldArray.find(f => f.Name === "Routing State")?.Text ?? "(field not found)";
                    const fieldMap = Object.fromEntries(fieldArray.map(f => [f.Name, f.Text ?? f.Value ?? null]));
                    olog(level, "callgetObjectApiFun", `Record[${idx}] streamed`, {
                        id: rec.Data?.Id, IsSuccess: rec.IsSuccess,
                        "Routing State": routingStateVal,
                        fieldCount: fieldArray.length, fields: fieldMap,
                        rawRecord: rec,
                    });
                    allRecords.push(rec);
                    linksData = allRecords;

                    // Build and inject this card, replacing its skeleton
                    const cardHtml = buildCardHtml(rec);
                    if (cardHtml) {
                        const skeleton = scrollDiv.querySelector(`[data-skeleton-id="${id}"]`);
                        const cardEl   = document.createElement("div");
                        cardEl.innerHTML = policy.createHTML(cardHtml);
                        const realCard = cardEl.firstElementChild;
                        if (skeleton && realCard) {
                            scrollDiv.replaceChild(realCard, skeleton);
                        } else if (realCard) {
                            scrollDiv.appendChild(realCard);
                        }
                        // Wire events on the newly inserted card immediately
                        wireCardEvents(realCard, allRecords, loaderContainer, individualMailContainer, menuNav);
                    } else {
                        // Failed/skipped record — remove its skeleton
                        const skeleton = scrollDiv.querySelector(`[data-skeleton-id="${id}"]`);
                        if (skeleton) skeleton.remove();
                    }
                } else {
                    // No record in response — remove skeleton
                    const skeleton = scrollDiv.querySelector(`[data-skeleton-id="${id}"]`);
                    if (skeleton) skeleton.remove();
                }
            })
            .catch(err => {
                if (err.name === "AbortError") return;
                LOGE("callgetObjectApiFun", "Fetch failed for item", { id, error: err.message });
                const skeleton = scrollDiv.querySelector(`[data-skeleton-id="${id}"]`);
                if (skeleton) skeleton.remove();
            })
            .finally(() => {
                completed++;
                if (completed === idArray.length) {
                    // All fetches done
                    storeData.push(allRecords);
                    apiCalled = false;
                    loadData  = true;
                    LOGI("callgetObjectApiFun", "All items streamed", { total: allRecords.length });
                    if (allRecords.length === 0) {
                        successPageContainer ? successPageContainer.style.display = "none" : null;
                        blankSuccessPage     ? blankSuccessPage.style.display     = "block" : null;
                    }
                }
            });
        });
    });
}

// ─── wireCardEvents ──────────────────────────────────────────────────────
// Attaches click handlers to a single freshly-rendered card element.
// Called immediately after each card is injected into the DOM during streaming,
// so the user can interact with a card while others are still loading.
function wireCardEvents(cardEl, allRecordsRef, loaderContainer, individualMailContainer, menuNav) {
    // Download button
    const dlBtn = cardEl.querySelector(".cardDownloadBtn");
    if (dlBtn) {
        dlBtn.addEventListener("click", e => {
            e.stopPropagation();
            const url = dlBtn.dataset.downloadUrl;
            LOGI("cardDownloadBtn", "Download File clicked", { url });
            openExternal(safeOrcanosUrl(url));
        });
    }

    // e-Sign button (locked cards)
    const signBtn = cardEl.querySelector(".itemActionBtn--sign");
    if (signBtn) {
        signBtn.addEventListener("click", e => {
            e.stopPropagation();
            const itemId  = signBtn.dataset.itemId;
            const itemType = signBtn.dataset.itemType;
            const signUrl  = signBtn.dataset.signUrl;
            if (signUrl) {
                LOGI("eSignBtn", "Opening SignDocument URL from email", { itemId, signUrl });
                openExternal(safeOrcanosUrl(signUrl));
            } else {
                chrome.storage.local.get(["userData"], items => {
                    if (!items.userData) return;
                    const ud = JSON.parse(items.userData);
                    const builtUrl = `${ud.url.replace(/\/+$/, "")}/web/async/signdocument?ItemId=${encodeURIComponent(itemId)}`;
                    LOGI("eSignBtn", "Opening constructed sign URL", { itemId, builtUrl });
                    openExternal(builtUrl);
                });
            }
        });
    }

    // View-in-Orcanos button (locked cards)
    const viewBtn = cardEl.querySelector(".itemActionBtn--view");
    if (viewBtn) {
        viewBtn.addEventListener("click", e => {
            e.stopPropagation();
            const url = viewBtn.dataset.url;
            LOGI("viewInOrcanosBtn", "View in Orcanos clicked", { url });
            openExternal(safeOrcanosUrl(url));
        });
    }

    // Card drill-down click (normal unlocked cards)
    if (cardEl.dataset.locked === "true") return;

    cardEl.addEventListener("click", () => {
        const itemId = cardEl.querySelector(".cardTypeId")?.textContent?.split(" - ")[1]?.trim();
        LOGI("itemClick", "Work item selected from list", { itemId });
        if (menuNav) menuNav.style.display = "none";
        const sc = cardEl.closest(".successPageContainer");
        if (sc) sc.style.display = "none";
        if (loaderContainer) { loaderContainer.style.display = "block"; const cw = loaderContainer.closest(".container"); if (cw) cw.style.display = "block"; }

        chrome.storage.local.get(["userData"], async storageItems => {
            const userloginData = JSON.parse(storageItems.userData);
            // Find the record in the live allRecordsRef array
            const rec = allRecordsRef.find(r => String(r.Data?.Id) === String(itemId));
            if (!rec) {
                LOGE("itemClick", "Record not found in allRecordsRef", { itemId });
                if (loaderContainer) loaderContainer.style.display = "none";
                return;
            }
            singleLinkData = rec.Data;
            const item_id     = singleLinkData.Id;
            const checkIdType = newItemArray.find(d => String(d.ItemId) === String(item_id))?.Item ?? "";

            LOGI("itemClick", "Fetching item detail", { item_id, checkIdType });

            if (checkIdType === "DEFECT") { setObject.Defect_ID = item_id; }
            else                          { setObject.Object_ID = item_id; }

            if (!(userloginData.username && userloginData.password && userloginData.url)) {
                LOGE("itemClick", "Missing credentials — cannot fetch item detail");
                if (loaderContainer) loaderContainer.style.display = "none";
                return;
            }

            const credentials = {
                username:  userloginData.username,
                password:  userloginData.password,
                url:       userloginData.url,
                Item_id:   item_id,
                Item_Type: checkIdType,
            };

            LOGI("itemClick", "Calling getdata API", { url: getDataApi, Item_id: item_id, Item_Type: checkIdType });

            try {
                const res  = await fetch(getDataApi, {
                    method:  "POST",
                    headers: { "Content-Type": "application/json" },
                    body:    JSON.stringify(credentials),
                });
                const json = await res.json();
                LOGI("itemClick", "getdata API response", {
                    httpStatus: res.status,
                    httpCode:   json?.data?.HttpCode,
                    fieldCount: json?.data?.Data?.field?.length,
                });

                if (json?.data?.HttpCode === 200) {
                    editData = json.data.Data;
                    const backBtn = document.getElementById("backBtn");
                    if (loaderContainer)         loaderContainer.style.display         = "none";
                    if (individualMailContainer) individualMailContainer.style.display = "block";
                    if (backBtn)                 backBtn.style.visibility                 = "visible";
                    if (menuNav)                 menuNav.style.display                 = "block";
                    backHistory = backHistory.filter(i => i !== "individualMailContainer");
                    backHistory.push("individualMailContainer");
                    const captured = JSON.parse(storageItems.userData);
                    LOGI("itemClick", "Rendering item detail view", { item_id });
                    showgetDataFu(editData.field, captured, item_id);

                    // ── Save to recent items ──────────────────────────────
                    const itemKeyField  = editData.field.find(f => f.title === "Key" || f.name === "User_Prefix");
                    const itemNameField = editData.field.find(f => f.title === "Name" || f.name === "Obj_name");
                    const itemMetaEntry = newItemArray.find(d => String(d.ItemId) === String(item_id));
                    saveRecentItem(
                        item_id,
                        checkIdType,
                        itemKeyField?.Text || `${checkIdType}-${item_id}`,
                        itemNameField?.Text || "",
                        itemMetaEntry?.Url || ""
                    );
                } else {
                    LOGE("itemClick", "getdata returned non-200 HttpCode", { HttpCode: json?.data?.HttpCode });
                    if (loaderContainer) loaderContainer.style.display = "none";
                }
            } catch (err) {
                LOGE("itemClick", "getdata fetch failed", { error: err.message });
                if (loaderContainer) loaderContainer.style.display = "none";
            }
        });
    });
}


// ─── Recent Items ─────────────────────────────────────────────────────────
// Saves an item to the recentItems list in chrome.storage.local.
// Keeps max 10 entries, most recent first. Deduplicates by itemId.
function saveRecentItem(itemId, itemType, itemKey, itemName, itemUrl) {
    const entry = {
        itemId:   String(itemId),
        itemType: String(itemType),
        itemKey:  String(itemKey  || itemId),
        itemName: String(itemName || "").substring(0, 80),
        itemUrl:  String(itemUrl  || ""),
    };
    chrome.storage.local.get(["recentItems"], storage => {
        let list = Array.isArray(storage.recentItems) ? storage.recentItems : [];
        // Remove existing entry for same itemId (move to top)
        list = list.filter(r => r.itemId !== entry.itemId);
        list.unshift(entry);
        if (list.length > 10) list = list.slice(0, 10);
        chrome.storage.local.set({ recentItems: list });
        LOGI("saveRecentItem", "Saved recent item", { itemId, itemKey, itemName: entry.itemName, itemUrl: entry.itemUrl });
        flashRecentBadge();
    });
}

function flashRecentBadge() {
    const badge = document.getElementById("recentBadge");
    if (!badge) return;
    badge.classList.add("recentBadge--visible");
    clearTimeout(badge._fadeTimer);
    badge._fadeTimer = setTimeout(() => badge.classList.remove("recentBadge--visible"), 2000);
}


// Scans the Gmail reading pane for file attachments on the current email.
// Gmail marks each attachment with a span[download_url] attribute whose value
// is formatted as "mimeType:filename:downloadUrl".
// Returns an array of { filename, mimeType, url } objects.
// root (optional): limit the scan to one message container (e.g. the latest
// message of a thread) instead of the whole reading pane.
function getEmailAttachments(root = document) {
    const attachments = [];
    const seen        = new Set();

    // Decode and sanitize a raw filename from a Gmail download_url value.
    // Gmail URL-encodes filenames and may embed invisible Unicode control
    // characters (e.g. U+200F RIGHT-TO-LEFT MARK, zero-width spaces, BOM).
    // We decode first, then strip control characters, preserving the original
    // display name exactly as the user sees it in Gmail.
    function sanitizeFilename(raw) {
        let name = raw;
        try { name = decodeURIComponent(raw); } catch (_) { /* keep raw if decode fails */ }
        // Strip Unicode control characters (Cc + Cf categories):
        // - U+0000–U+001F : C0 controls
        // - U+007F         : DEL
        // - U+200B–U+200F : zero-width space, RTL/LTR marks
        // - U+202A–U+202E : directional formatting
        // - U+2060–U+2064 : word joiner etc.
        // - U+FEFF         : BOM / zero-width no-break space
        name = name.replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, "").trim();
        return name || raw; // fall back to raw if sanitization produces empty string
    }

    // Primary selector: Gmail renders download_url on attachment spans
    // Format: "mimeType:filename:https://mail.google.com/..."
    // NOTE: filename may contain colons (e.g. "Report: Q1.pdf"), so we split
    // on the first colon for mimeType and the LAST occurrence of ":https://"
    // (or ":http://") to isolate the URL, treating everything in between as filename.
    root.querySelectorAll("span[download_url]").forEach(span => {
        const raw        = span.getAttribute("download_url") || "";
        const firstColon = raw.indexOf(":");
        if (firstColon === -1) return;
        const mimeType   = raw.substring(0, firstColon);

        // Find the start of the URL — look for ":https://" or ":http://"
        const httpIdx  = raw.indexOf(":https://", firstColon + 1);
        const httpIdx2 = raw.indexOf(":http://",  firstColon + 1);
        const urlStart = httpIdx !== -1 ? httpIdx : httpIdx2;
        if (urlStart === -1) return;

        const filename = sanitizeFilename(raw.substring(firstColon + 1, urlStart));
        const url      = raw.substring(urlStart + 1); // skip the leading ":"
        const key      = filename + url;
        if (!seen.has(key)) {
            seen.add(key);
            attachments.push({ filename, mimeType, url });
        }
    });

    // Fallback: .aQy spans for filename + sibling download link
    if (attachments.length === 0) {
        root.querySelectorAll(".aV3").forEach(container => {
            const nameEl    = container.querySelector(".aQy");
            const downloadA = container.querySelector("a[href*='mail.google.com']");
            if (nameEl && downloadA) {
                const filename = sanitizeFilename(nameEl.innerText?.trim() || "");
                const url      = downloadA.href;
                const key      = filename + url;
                if (filename && url && !seen.has(key)) {
                    seen.add(key);
                    attachments.push({ filename, mimeType: "application/octet-stream", url });
                }
            }
        });
    }

    LOGI("getEmailAttachments", "Found attachments", { count: attachments.length, attachments });
    return attachments;
}

// ─── fetchAttachmentViaBackground ─────────────────────────────────────────
// Fetches a Gmail attachment binary directly from the content script context.
// Content scripts run inside the Gmail tab and inherit its session cookies,
// so they can fetch Gmail URLs directly — no background worker needed.
// Returns { base64, mimeType, filename } or throws on failure.
async function fetchAttachmentViaBackground(url, filename) {
    const res = await fetch(url, { credentials: "include" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const buffer   = await res.arrayBuffer();
    const bytes    = new Uint8Array(buffer);
    const mimeType = res.headers.get("content-type") || "application/octet-stream";

    // Convert binary to base64 in chunks to avoid call-stack overflow on large files
    let binary = "";
    const CHUNK = 8192;
    for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return { base64: btoa(binary), mimeType, filename };
}

// ─── Update record from email (detail view "Update" button) ──────────────
// Attaches the most recent message of the open email (as .eml) plus that
// message's own file attachments to the record shown in the detail view.
let _updateRecordSnapshot = null;  // { itemId, itemTypeCode, msg, attachments } — captured when Update is clicked
let _updateRecordBusy     = false; // an upload is running (blocks a second confirm)
let _updateRecordViewId   = "";    // item id of the detail view currently rendered

// Finds the most recent (last visible) message of the email open in Gmail.
// Hidden bodies are skipped — Gmail keeps previously opened threads in the DOM.
// Returns { bodyEl, msgEl, subject } or null when no email is open.
function getLatestEmailMessage() {
    let bodyEl = null;
    for (const sel of [".AO", ".adn", ".AD"]) {
        const pane = document.querySelector(sel);
        if (!pane) continue;
        const bodies = Array.from(pane.querySelectorAll(".a3s.aiL")).filter(isElVisible);
        if (bodies.length) { bodyEl = bodies[bodies.length - 1]; break; }
    }
    if (!bodyEl) return null;

    // Message container — holds the sender, date and the attachment strip
    const msgEl = bodyEl.closest(".adn") || bodyEl.closest(".gs") || bodyEl.parentElement;

    // Subject: nearest thread header above this body (scoped, not the global .hP)
    let subject = "";
    for (let el = bodyEl.parentElement; el && !subject; el = el.parentElement) {
        subject = el.querySelector("h2.hP")?.textContent?.trim() || "";
    }
    subject = subject || _snapSubject || "Email";
    return { bodyEl, msgEl, subject };
}

// Builds an RFC 822 .eml (plain + HTML parts) for one Gmail message.
// Returns { emlFileName, emlContent }.
function buildEmailEml(msg) {
    const { bodyEl, msgEl, subject } = msg;
    const oneLine = v => String(v || "").replace(/[\r\n]+/g, " ").trim(); // no header injection

    const senderEl    = msgEl?.querySelector(".gD[email]");
    const senderName  = oneLine(senderEl?.getAttribute("name"));
    const senderEmail = oneLine(senderEl?.getAttribute("email"));
    const toList      = Array.from(msgEl?.querySelectorAll(".g2[email]") || [])
        .map(el => oneLine(el.getAttribute("email"))).filter(Boolean);
    const dateEl      = msgEl?.querySelector(".g3");
    const emailDate   = oneLine(dateEl?.getAttribute("title") || dateEl?.textContent) || new Date().toUTCString();

    const plainText = bodyEl?.innerText?.trim() || subject;
    const htmlBody  = bodyEl?.innerHTML?.trim() || "";
    const boundary  = `----=_Part_${Date.now()}_Orcanos`;

    const emlContent = [
        "MIME-Version: 1.0",
        `Date: ${emailDate}`,
        `From: ${senderName ? `${senderName} <${senderEmail}>` : senderEmail}`,
        ...(toList.length ? [`To: ${toList.join(", ")}`] : []),
        `Subject: ${oneLine(subject)}`,
        `Content-Type: multipart/alternative; boundary="${boundary}"`,
        "",
        `--${boundary}`,
        "Content-Type: text/plain; charset=UTF-8",
        "Content-Transfer-Encoding: 8bit",
        "",
        plainText,
        "",
        `--${boundary}`,
        "Content-Type: text/html; charset=UTF-8",
        "Content-Transfer-Encoding: 8bit",
        "",
        htmlBody,
        "",
        `--${boundary}--`,
    ].join("\r\n");

    // Date-stamp the file name so several replies of one thread don't collide
    const parsed  = new Date(emailDate);
    const stamp   = (isNaN(parsed) ? new Date() : parsed);
    const pad     = n => String(n).padStart(2, "0");
    const dateTag = `${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())} ${pad(stamp.getHours())}${pad(stamp.getMinutes())}`;
    const safe    = subject.replace(/[^a-zA-Z0-9 _\-]/g, "").trim().substring(0, 80) || "email";
    return { emlFileName: `${safe} - ${dateTag}.eml`, emlContent };
}

// /addAttachment answers HTTP 200 with IsSuccess:false on refusal — check both.
async function isAttachmentUploadOk(res) {
    const text = await res.text().catch(() => "");
    if (!res.ok) return false;
    try {
        const j = JSON.parse(text);
        if (j?.IsSuccess === false || j?.data?.IsSuccess === false) return false;
    } catch (_) { /* non-JSON body — rely on HTTP status */ }
    return true;
}

// Uploads the snapshotted email (.eml) + its attachments to snap.itemId.
// onProgress(msg) gets human-readable progress. Returns { uploaded, failed[], total }.
async function uploadEmailToRecord(ud, snap, onProgress) {
    const { itemId, itemTypeCode, msg, attachments } = snap;
    const { emlFileName, emlContent } = buildEmailEml(msg);

    // Fetch attachment binaries first — Gmail download tokens are short-lived
    if (attachments.length) onProgress(`Fetching ${attachments.length} attachment(s) from email…`);
    const prefetched = await Promise.all(attachments.map(async att => {
        try {
            const fetched = await fetchAttachmentViaBackground(att.url, att.filename);
            return { name: att.filename, content: fetched.base64, isBase64: true };
        } catch (e) {
            LOGW("updateRecord", "Attachment fetch failed", { filename: att.filename, error: e.message });
            return { name: att.filename, content: null, isBase64: true };
        }
    }));

    const files  = [{ name: emlFileName, content: emlContent, isBase64: false }, ...prefetched];
    const failed = [];
    let uploaded = 0;
    for (const [i, f] of files.entries()) {
        onProgress(`Uploading ${i + 1}/${files.length}: ${f.name}`);
        if (f.content == null) { failed.push(f.name); continue; }
        try {
            const res = await uploadAttachmentFile(f.name, f.content, f.isBase64, ud, itemId, itemTypeCode);
            if (await isAttachmentUploadOk(res)) {
                uploaded++;
                LOGI("updateRecord", "File attached", { itemId, file: f.name });
            } else {
                failed.push(f.name);
                LOGW("updateRecord", "File upload refused", { itemId, file: f.name, status: res.status });
            }
        } catch (e) {
            failed.push(f.name);
            LOGE("updateRecord", "File upload error", { itemId, file: f.name, error: e.message });
        }
    }
    return { uploaded, failed, total: files.length };
}

function setUpdateRecordStatus(itemId, msg, kind = "") {
    if (String(itemId) !== String(_updateRecordViewId)) return; // user moved to another record
    const el = document.getElementById("updateRecordStatus");
    if (!el) return;
    el.style.display = msg ? "block" : "none";
    el.className     = "addAssociateStatus" + (kind ? ` addAssociateStatus--${kind}` : "");
    el.textContent   = msg;
}

function closeUpdateRecordPanel() {
    const panel = document.getElementById("updateRecordPanel");
    if (panel) panel.style.display = "none";
    if (!_updateRecordBusy) _updateRecordSnapshot = null;
}

// Update clicked → snapshot the latest message and show what will be attached.
function openUpdateRecordPanel(itemId, itemTypeCode) {
    const panel   = document.getElementById("updateRecordPanel");
    const list    = document.getElementById("updateRecordList");
    const confirm = document.getElementById("updateRecordConfirmBtn");
    if (!panel || !list || !confirm) return;
    if (panel.style.display === "flex" && !_updateRecordBusy) { closeUpdateRecordPanel(); return; }
    panel.style.display = "flex";
    list.replaceChildren();
    setUpdateRecordStatus(itemId, "");

    if (_updateRecordBusy) {
        confirm.disabled = true;
        setUpdateRecordStatus(itemId, "An upload is already in progress — please wait.");
        return;
    }

    const msg = getLatestEmailMessage();
    if (!msg) {
        confirm.disabled = true;
        setUpdateRecordStatus(itemId, "Open an email in Gmail first, then click Update.", "error");
        return;
    }
    const attachments = getEmailAttachments(msg.msgEl);
    _updateRecordSnapshot = { itemId, itemTypeCode, msg, attachments };
    LOGI("updateRecord", "Panel opened", { itemId, itemTypeCode, subject: msg.subject, attachments: attachments.length });

    // Built with textContent — email-derived values never touch innerHTML
    const addRow = (icon, text) => {
        const li = document.createElement("li");
        const ic = document.createElement("span");
        ic.className   = "material-symbols-outlined";
        ic.textContent = icon;
        const tx = document.createElement("span");
        tx.className   = "updateRecordPanel__name";
        tx.textContent = text;
        tx.title       = text;
        li.append(ic, tx);
        list.appendChild(li);
    };
    addRow("mail", msg.subject);
    attachments.forEach(a => addRow("attach_file", a.filename));

    confirm.disabled    = false;
    confirm.textContent = attachments.length
        ? `Attach email + ${attachments.length} file${attachments.length > 1 ? "s" : ""}`
        : "Attach email";
}

// Attach clicked → upload the snapshot captured when the panel opened.
function confirmUpdateRecord() {
    const snap = _updateRecordSnapshot;
    if (!snap || _updateRecordBusy) return;
    if (!snap.msg.bodyEl.isConnected) {
        setUpdateRecordStatus(snap.itemId, "That email is no longer open — click Update again.", "error");
        return;
    }
    _updateRecordBusy = true;
    const setBusyUi = busy => {
        ["updateRecordConfirmBtn", "updateRecordCancelBtn", "updateRecordBtn"].forEach(id => {
            const b = document.getElementById(id);
            if (b && b.dataset.locked !== "1") b.disabled = busy;
        });
    };
    setBusyUi(true);

    let succeeded = false;
    chrome.storage.local.get(["userData"], async items => {
        try {
            if (!items.userData) {
                setUpdateRecordStatus(snap.itemId, "Session lost — please log in again.", "error");
                return;
            }
            const ud = JSON.parse(items.userData);
            LOGI("updateRecord", "Uploading email to record", { itemId: snap.itemId, itemTypeCode: snap.itemTypeCode });
            const r = await uploadEmailToRecord(ud, snap, m => setUpdateRecordStatus(snap.itemId, m));
            LOGI("updateRecord", "Done", { itemId: snap.itemId, ...r });

            if (!r.failed.length) {
                succeeded = true;
                setUpdateRecordStatus(snap.itemId, `✓ Record #${snap.itemId} updated — ${r.uploaded} file(s) attached.`, "ok");
                setTimeout(() => {
                    if (_updateRecordSnapshot === snap) closeUpdateRecordPanel();
                }, 4000);
            } else {
                setUpdateRecordStatus(snap.itemId,
                    `${r.uploaded}/${r.total} attached. Failed: ${r.failed.join(", ")}`, "error");
            }
        } catch (e) {
            LOGE("updateRecord", "Update failed", { itemId: snap.itemId, error: e.message });
            setUpdateRecordStatus(snap.itemId, "Update failed: " + e.message, "error");
        } finally {
            _updateRecordBusy = false;
            setBusyUi(false);
            // Done — don't let a second click re-upload the same files
            const c = document.getElementById("updateRecordConfirmBtn");
            if (succeeded && c && _updateRecordSnapshot === snap) c.disabled = true;
        }
    });
}

// Called from showgetDataFu on every render — elements are fresh each time,
// so listeners never stack.
function wireUpdateRecordButton(itemId, itemTypeCode, locked) {
    _updateRecordViewId = String(itemId);
    const btn = document.getElementById("updateRecordBtn");
    if (!btn) return;
    if (locked || !itemTypeCode) {
        btn.disabled       = true;
        btn.dataset.locked = "1";
        btn.title    = locked ? "This record is locked" : "Record type unknown — cannot attach";
        LOGW("updateRecord", "Update disabled", { itemId, itemTypeCode, locked });
        return;
    }
    btn.addEventListener("click", () => openUpdateRecordPanel(itemId, itemTypeCode));
    document.getElementById("updateRecordCancelBtn")?.addEventListener("click", closeUpdateRecordPanel);
    document.getElementById("updateRecordConfirmBtn")?.addEventListener("click", confirmUpdateRecord);
}

// ─── wireAaCombo ─────────────────────────────────────────────────────────
// Wires a searchable visual combobox over a hidden <select> element.
// Used by both initAddAssociatePanel and showgetDataFu.
// ── formatLabel — colourise "(Solution)" suffix orange (module-level) ────────
function formatLabel(text) {
    // SECURITY v1.0.0.275: labels come from the API — escape before adding markup
    return escapeHtml(text).replace(/(\s*\(Solution\))$/, '<span style="color:#FF9425;font-weight:500;">$1</span>');
}

function wireAaCombo(triggerId, dropdownId, searchId, listId, displayId, selectEl, onSelect) {
    const trigger  = document.getElementById(triggerId);
    const dropdown = document.getElementById(dropdownId);
    const search   = document.getElementById(searchId);
    const list     = document.getElementById(listId);
    const display  = document.getElementById(displayId);
    if (!trigger || !dropdown || !list) return;

    // Rebuild list from the hidden <select> options on every open,
    // so async-populated selects (like the propose panel projects) always show.

    function syncOptions() {
        list.innerHTML = "";
        [...selectEl.options].forEach(opt => {
            if (!opt.value) return;
            const item = document.createElement("div");
            item.className = "aaComboOption cbOption";
            item.dataset.value = opt.value;
            item.dataset.label = opt.textContent;
            item.innerHTML     = formatLabel(opt.textContent);
            if (opt.selected && opt.value) item.classList.add("cbOptionSelected");
            item.addEventListener("click", () => {
                selectEl.value = opt.value;
                selectEl.dispatchEvent(new Event("change", { bubbles: true }));
                if (display) display.innerHTML = formatLabel(opt.textContent);
                list.querySelectorAll(".aaComboOption").forEach(o => o.classList.remove("cbOptionSelected"));
                item.classList.add("cbOptionSelected");
                closeDropdown();
                if (search) { search.value = ""; list.querySelectorAll(".aaComboOption").forEach(o => o.style.display = ""); }
                if (onSelect) onSelect(opt.value, opt.textContent);
            });
            list.appendChild(item);
        });
    }
    trigger._syncOptions = syncOptions;

    function positionDropdown() {
        // Use fixed positioning so the dropdown escapes any overflow:auto parent
        const rect = trigger.getBoundingClientRect();
        dropdown.style.position = "fixed";
        dropdown.style.top      = (rect.bottom + 4) + "px";
        dropdown.style.left     = rect.left + "px";
        dropdown.style.width    = rect.width + "px";
        dropdown.style.right    = "auto";
        dropdown.style.zIndex   = "9999";
    }

    function closeDropdown() {
        dropdown.classList.remove("aaComboOpen");
    }

    trigger.addEventListener("click", e => {
        e.stopPropagation();
        const isOpen = dropdown.classList.contains("aaComboOpen");
        document.querySelectorAll(".aaComboDropdown.aaComboOpen")
            .forEach(d => d.classList.remove("aaComboOpen"));
        if (!isOpen) {
            syncOptions();
            positionDropdown();
            dropdown.classList.add("aaComboOpen");
            // Delay focus by one frame — dropdown must be visible before focus works
            requestAnimationFrame(() => search?.focus());
        }
    });
    trigger.addEventListener("keydown", e => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); trigger.click(); }
        if (e.key === "Escape") { closeDropdown(); trigger.focus(); }
    });
    search?.addEventListener("input", () => {
        const q = search.value.toLowerCase();
        list.querySelectorAll(".aaComboOption").forEach(opt => {
            opt.style.display = opt.dataset.label.toLowerCase().includes(q) ? "" : "none";
        });
    });
    search?.addEventListener("click", e => e.stopPropagation());
}

// ─── initEmailProposePanel ────────────────────────────────────────────────────
// Wires the "Propose Actions" button on the no-items (Add & Associate) panel.
// Shows the button only when an Anthropic API key is saved.
// On click: shows project selector + Generate button → calls Claude with email
// subject and body → renders draft cards with per-card type selectors.

// ── Scroll state tracer — call after any navigation to detect broken scroll ──
function traceScrollState(trigger) {
    const containers = [
        { name: "editPageForm",          el: document.querySelector(".editPageForm") },
        { name: "individualMailContainer", el: document.querySelector(".individualMailContainer") },
        { name: "blankSuccessPage",       el: document.querySelector(".blankSuccessPage") },
        { name: "successPageContainer",   el: document.querySelector(".successPageContainer") },
    ];
    const state = containers
        .filter(c => c.el)
        .map(c => {
            const cs = getComputedStyle(c.el);
            return {
                name:        c.name,
                display:     c.el.style.display || cs.display,
                overflowY:   cs.overflowY,
                flex:        cs.flex,
                minHeight:   cs.minHeight,
                scrollH:     c.el.scrollHeight,
                clientH:     c.el.clientHeight,
                canScroll:   c.el.scrollHeight > c.el.clientHeight,
            };
        });
    const broken = state.filter(s => s.display !== "none" && s.canScroll && s.overflowY === "visible");
    if (broken.length > 0) {
        LOGE("SCROLL_TRACE", `⚠️ BROKEN SCROLL detected after [${trigger}]`, { broken });
    } else {
        LOGI("SCROLL_TRACE", `✓ Scroll OK after [${trigger}]`, { active: state.filter(s => s.display !== "none") });
    }
}

function initEmailProposePanel() {
    const emailProposeBtn      = document.getElementById("emailProposeBtn");
    const emailProposePanel    = document.getElementById("emailProposePanel");
    const emailProposeDraftCards = document.getElementById("emailProposeDraftCards");
    const emailProposeGenerateBtn = document.getElementById("emailProposeGenerateBtn");
    if (!emailProposeBtn) return;

    chrome.storage.local.get(["anthropicApiKey", "userData", "lastAASelection"], async storage => {
        const hasKey = !!(storage.anthropicApiKey?.trim());

        // Show/hide button based on API key
        if (hasKey) {
            emailProposeBtn.style.display = "flex";
        } else {
            emailProposeBtn.style.display = "none";
            return;
        }

        emailProposeBtn.addEventListener("click", async () => {
            const isOpen = emailProposePanel.style.display !== "none";
            emailProposePanel.style.display = isOpen ? "none" : "block";
            if (isOpen) return;

            const emailProposeProjSel = document.getElementById("emailProposeProjectSelect");
            if (emailProposeProjSel && !emailProposeProjSel._wired) {
                emailProposeProjSel._wired = true;
                const ud = storage.userData ? JSON.parse(storage.userData) : null;
                if (!ud) return;

                const projects = _projectsCache?.data
                    || await fetchAndPopulateProjects(ud.Id).catch(() => []);
                const sortedProjects = [...(Array.isArray(projects) ? projects : (_projectsCache?.data || []))]
                    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

                emailProposeProjSel.innerHTML = `<option value="">— Select a project —</option>`;
                sortedProjects.forEach(p => {
                    const opt = document.createElement("option");
                    opt.value = p.id;
                    opt.textContent = p.name;
                    emailProposeProjSel.appendChild(opt);
                });
                const projDisplay = document.getElementById("emailProposeProjectDisplay");
                if (projDisplay) projDisplay.textContent = "— Select a project —";

                wireAaCombo("emailProposeProjectTrigger", "emailProposeProjectDropdown",
                    "emailProposeProjectSearch", "emailProposeProjectList",
                    "emailProposeProjectDisplay", emailProposeProjSel,
                    async (projectId) => {
                        if (!_workItemsCache[projectId]) {
                            const types = await handleProjectSelection(projectId, ud.Id).catch(() => []);
                            _workItemsCache[projectId] = types || [];
                        }
                    }
                );

                // Restore last saved project
                const last = storage.lastAASelection;
                if (last?.projectId) {
                    const exists = [...emailProposeProjSel.options].some(o => o.value === last.projectId);
                    if (exists) {
                        emailProposeProjSel.value = last.projectId;
                        const selOpt = [...emailProposeProjSel.options].find(o => o.value === last.projectId);
                        if (projDisplay && selOpt) projDisplay.innerHTML = formatLabel(selOpt.textContent);
                        const trig = document.getElementById("emailProposeProjectTrigger");
                        if (trig?._syncOptions) trig._syncOptions();
                        if (!_workItemsCache[last.projectId]) {
                            const types = await handleProjectSelection(last.projectId, ud.Id).catch(() => []);
                            _workItemsCache[last.projectId] = types || [];
                        }
                    }
                }
            }
        });

        // Generate button — cloned on each panel open so listener is always fresh
        const freshGenBtn = emailProposeGenerateBtn?.cloneNode(true);
        if (freshGenBtn && emailProposeGenerateBtn) {
            emailProposeGenerateBtn.parentNode.replaceChild(freshGenBtn, emailProposeGenerateBtn);
            freshGenBtn.addEventListener("click", async () => {
                const pProjSel    = document.getElementById("emailProposeProjectSelect");
                const pDraftCards = document.getElementById("emailProposeDraftCards");
                const projectId   = pProjSel?.value;

                if (!projectId) {
                    pDraftCards.style.display = "block";
                    pDraftCards.innerHTML = `<div class="proposePanel__error">⚠ Please select a project first.</div>`;
                    return;
                }

                pDraftCards.style.display = "block";
                pDraftCards.innerHTML = `
                    <div class="proposePanel__generating">
                        <div class="aiSummaryBox__spinner"></div>
                        <span>Analysing email…</span>
                    </div>`;

                // Build context from email subject + body only (no record fields, no attachments)
                const emailSubject = _snapSubject || _lastClickedSubject || "";
                const emailBodyText = (_snapBodyEl?.innerText || "").trim().substring(0, 1500);
                const recordContext = emailSubject ? `Email subject: ${emailSubject}` : "(no subject)";

                LOGI("emailProposeActions", "Sending request", { projectId, subjectLen: emailSubject.length, bodyLen: emailBodyText.length });

                chrome.runtime.sendMessage(
                    { type: "proposeActions", recordContext, emailBody: emailBodyText, count: 4 },
                    response => {
                        if (chrome.runtime.lastError || !response?.ok) {
                            const err = chrome.runtime.lastError?.message || response?.error || "Unknown error";
                            pDraftCards.innerHTML = `<div class="proposePanel__error">⚠ ${escapeHtml(err)}</div>`;
                            return;
                        }

                        const actions = response.actions || [];
                        if (!actions.length) {
                            pDraftCards.innerHTML = `<div class="proposePanel__error">No proposals returned. Try again.</div>`;
                            return;
                        }

                        const availableTypes = [...(_workItemsCache[projectId] || [])]
                            .sort((a, b) => a.label.localeCompare(b.label));
                        const projName = pProjSel.options[pProjSel.selectedIndex]?.textContent || "";

                        pDraftCards.innerHTML = [
                            `<div class="proposePanel__cardHeader">`,
                            `<span class="material-symbols-outlined" style="font-size:14px;color:#652AA5;">auto_awesome</span>`,
                            `Proposed Actions in <em>${escapeHtml(projName)}</em>`,
                            `</div>`,
                            ...actions.map((a, i) => [
                                `<div class="proposeDraftCard" id="epDraftCard_${i}">`,
                                `<div class="proposeDraftCard__tag">Proposed</div>`,
                                `<div class="proposeDraftCard__title">${escapeHtml(a.title)}</div>`,
                                `<div class="proposeDraftCard__desc">${escapeHtml(a.description)}</div>`,
                                `<div class="proposeDraftCard__typeRow">`,
                                `<span class="proposeDraftCard__typeLabel">Record Type</span>`,
                                `<div class="aaSearchCombo" id="epCardTypeWrap_${i}">`,
                                `<div class="aaComboTrigger proposeDraftCard__typeTrigger" id="epCardTypeTrigger_${i}" tabindex="0">`,
                                `<span class="aaComboDisplay" id="epCardTypeDisplay_${i}">-- Select a type --</span>`,
                                `<span class="material-symbols-outlined aaComboChevron" style="font-size:16px;">expand_more</span>`,
                                `</div>`,
                                `<div class="aaComboDropdown" id="epCardTypeDropdown_${i}">`,
                                `<div class="msSearchWrap"><input type="text" class="msSearchInput aaComboSearch" id="epCardTypeSearch_${i}" placeholder="Filter..." autocomplete="off"></div>`,
                                `<div class="msCheckList aaComboList" id="epCardTypeList_${i}"></div>`,
                                `</div>`,
                                `<select id="epCardTypeSelect_${i}" style="display:none;">`,
                                `<option value="">-- Select a type --</option>`,
                                ...availableTypes.map(t => `<option value="${escapeHtml(t.code)}">${escapeHtml(t.label)}</option>`),
                                `</select>`,
                                `</div></div>`,
                                `<button class="proposeDraftCard__createBtn" id="epDraftCreate_${i}"`,
                                `data-title="${escapeHtml(a.title)}"`,
                                `data-desc="${escapeHtml(a.description)}"`,
                                `data-project="${escapeHtml(projectId)}" disabled>`,
                                `<span class="material-symbols-outlined" style="font-size:14px;">add_circle</span> Create`,
                                `</button>`,
                                `</div>`,
                            ].join("")),
                        ].join("");

                        // Wire per-card type comboboxes and Create buttons
                        actions.forEach((_, i) => {
                            const cardTypeSelect = document.getElementById(`epCardTypeSelect_${i}`);
                            const btn = document.getElementById(`epDraftCreate_${i}`);
                            if (cardTypeSelect) {
                                wireAaCombo(
                                    `epCardTypeTrigger_${i}`, `epCardTypeDropdown_${i}`,
                                    `epCardTypeSearch_${i}`, `epCardTypeList_${i}`,
                                    `epCardTypeDisplay_${i}`, cardTypeSelect,
                                    (val) => { if (btn) btn.disabled = !val; }
                                );
                            }
                            if (!btn) return;
                            btn.addEventListener("click", async () => {
                                const cardSel = document.getElementById(`epCardTypeSelect_${i}`);
                                const cardTypeCode  = cardSel?.value;
                                const cardTypeLabel = cardSel?.options[cardSel?.selectedIndex]?.textContent?.trim() || "";
                                if (!cardTypeCode) return;
                                btn.disabled = true;
                                btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:14px;">hourglass_empty</span> Creating…`;
                                chrome.storage.local.get(["userData"], async si => {
                                    if (!si.userData) { btn.disabled = false; btn.textContent = "Error"; return; }
                                    const ud = JSON.parse(si.userData);
                                    try {
                                        const res = await fetch(createItemApi, {
                                            method: "POST",
                                            headers: { "Content-Type": "application/json" },
                                            body: JSON.stringify({
                                                username: ud.username, password: ud.password, url: ud.url,
                                                projectId, itemType: cardTypeLabel,
                                                itemName: btn.dataset.title, description: btn.dataset.desc,
                                            }),
                                        });
                                        const json = await res.json();
                                        if (res.ok && json.itemId) {
                                            const card = document.getElementById(`epDraftCard_${i}`);
                                            if (card) {
                                                card.classList.add("proposeDraftCard--created");
                                                card.querySelector(".proposeDraftCard__tag").textContent = `#${json.itemId}`;
                                                btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:14px;color:#3d723d;">check_circle</span> Created`;
                                                btn.style.background = "#e8f5e8"; btn.style.color = "#3d723d"; btn.style.borderColor = "#3d723d";
                                            }
                                            saveRecentItem(json.itemId, cardTypeCode, `${cardTypeCode}-${json.itemId}`, btn.dataset.title, "");
                                        } else {
                                            btn.disabled = false;
                                            btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:14px;">add_circle</span> Retry`;
                                        }
                                    } catch (err) {
                                        btn.disabled = false;
                                        btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:14px;">add_circle</span> Retry`;
                                    }
                                });
                            });
                        });
                    }
                );
            });
        }
    });
}

// ─── initAddAssociatePanel ───────────────────────────────────────────────────
// Shown when an email has no Orcanos URLs. Walks the user through three steps:
//   1. Choose a project  (getProjects API — endpoint TBD)
//   2. Choose an item type for that project  (getItemTypes API — endpoint TBD)
//   3. Click "Add & Associate" to create the work item with the email HTML body
//      as its description and link it to this email  (addItem API — endpoint TBD)
//
// All three APIs follow the same credential shape already used by the rest of
// the addon. Each is marked TODO below — replace the stub responses with real
// fetch() calls once the backend endpoints are ready.
function initAddAssociatePanel() {
    LOGI("initAddAssociatePanel", "Panel initialising");

    // ── Snapshot email content SYNCHRONOUSLY ─────────────────────────────
    // Must be read before any async call — Chrome storage callbacks fire
    // after yielding to the event loop, by which point Gmail may have
    // updated .hP to a different email.
    //
    // Subject strategy: read from the thread header SCOPED TO the current
    // message container — NOT the global .hP which Gmail updates on a
    // separate render cycle. The thread subject lives in .ha h2 or .hP
    // inside the same .nH ancestor as the message body.
    _snapBodyEl = null;  // reset module-level variable

    // First resolve the body element so we can scope the subject lookup
    if (mailId) {
        const mc =
            document.querySelector(`[data-legacy-message-id="${mailId}"]`) ||
            document.querySelector(`[data-message-id="${mailId}"]`)        ||
            document.querySelector(`[id="m_${mailId}"]`);
        if (mc) _snapBodyEl = mc.querySelector(".a3s.aiL") || mc;
        if (!_snapBodyEl) {
            const ao = document.querySelector(".AO");
            if (ao) {
                for (const gs of ao.querySelectorAll(".gs")) {
                    if (gs.querySelector(`a[href*="${mailId}"]`)) {
                        _snapBodyEl = gs.querySelector(".a3s.aiL") || gs;
                        break;
                    }
                }
            }
        }
    }
    if (!_snapBodyEl) {
        for (const sel of [".AO", ".adn", ".AD"]) {  // .AD = scheduled/compose pane
            const pane = document.querySelector(sel);
            if (!pane) continue;
            const bodies = Array.from(pane.querySelectorAll(".a3s.aiL")).filter(isElVisible);
            if (bodies.length) { _snapBodyEl = bodies[bodies.length - 1]; break; }
        }
        if (!_snapBodyEl) _snapBodyEl = document.querySelector(".AO")
                                     || document.querySelector(".adn")
                                     || document.querySelector(".AD");
    }

    // Subject: use the value captured from the clicked .zA row at click time.
    // That's the only source guaranteed to be correct for the specific email
    // regardless of page, view, or Gmail's async .hP update timing.
    // Fall back to thread-scoped .hP, then global .hP.
    _snapSubject = _lastClickedSubject || "";  // reset module-level variable
    if (_snapSubject) LOGI("initAddAssociatePanel", "Subject from clicked row", { _snapSubject });

    if (!_snapSubject) {
        // Header of the thread that is actually on screen. Hidden threads
        // Gmail keeps from earlier opens are skipped (they caused stale subjects).
        const visibleHeader = Array.from(document.querySelectorAll("h2.hP")).find(isElVisible);
        _snapSubject = visibleHeader?.textContent?.trim() || "";
        if (_snapSubject) LOGI("initAddAssociatePanel", "Subject from visible thread header", { _snapSubject });
    }

    if (!_snapSubject) {
        // Try to read subject from the currently focused .zA row.
        // (.zA.yO was removed — yO marks a READ row, not the selected one,
        // so it returned the first read email in the list.)
        const selectedRow = document.querySelector(".zA.btb");
        if (selectedRow) {
            const sp = selectedRow.querySelector(".y6 span[data-thread-id]")
                    || selectedRow.querySelector(".y6 span")
                    || selectedRow.querySelector(".bog")
                    || selectedRow.querySelector(".bqe")
                    || selectedRow.querySelector(".a4W .y6")
                    || selectedRow.querySelector("span[data-thread-id]");
            _snapSubject = sp?.textContent?.trim() || "";
            if (_snapSubject) LOGI("initAddAssociatePanel", "Subject from selected row", { _snapSubject });
        }
    }

    if (!_snapSubject && _snapBodyEl) {
        const threadAncestor =
            _snapBodyEl.closest(".nH") ||
            _snapBodyEl.closest(".ha") ||
            _snapBodyEl.closest(".adn") ||
            _snapBodyEl.closest(".AO");
        if (threadAncestor) {
            _snapSubject = threadAncestor.querySelector("h2.hP")?.textContent?.trim()
                        || threadAncestor.querySelector(".hP")?.textContent?.trim()
                        || "";
            if (_snapSubject) LOGI("initAddAssociatePanel", "Subject from thread ancestor", { _snapSubject });
        }
    }

    if (!_snapSubject && _snapBodyEl) {
        // Read subject from the loaded email body's own thread header —
        // more reliable than global .hP on P2 where .hP may still show P1.
        // Walk up from the body element to find the closest h2 subject heading.
        let el = _snapBodyEl.parentElement;
        while (el && el !== document.body) {
            const h2 = el.querySelector("h2.hP, .hP");
            if (h2?.textContent?.trim()) {
                _snapSubject = h2.textContent.trim();
                LOGI("initAddAssociatePanel", "Subject from body ancestor hP walk", { _snapSubject });
                break;
            }
            el = el.parentElement;
        }
    }

    if (!_snapSubject) {
        // Last resort: any visible .hP, then global .hP
        const anyHp = Array.from(document.querySelectorAll(".hP")).find(isElVisible)
                   || document.querySelector(".hP");
        _snapSubject = anyHp?.textContent?.trim() || "";
        if (_snapSubject) LOGW("initAddAssociatePanel", "Subject from last-resort .hP", { _snapSubject });
    }

    LOGI("initAddAssociatePanel", "Synchronous email snapshot", {
        mailId, subject: _snapSubject, hasBody: !!_snapBodyEl,
    });

    chrome.storage.local.get(["userData"], items => {
        if (!items.userData) {
            LOGW("initAddAssociatePanel", "No userData — user not logged in");
            return;
        }
        const userData    = JSON.parse(items.userData);
        const userId      = userData.Id;   // stored at login from collectApiData.Id

        const projectSelect      = document.getElementById("projectSelect");
        const itemTypeField      = document.getElementById("itemTypeField");
        const itemTypeSelect     = document.getElementById("itemTypeSelect");
        const addAssociateBtnRaw = document.getElementById("addAssociateBtn");
        const addAssociateStatus = document.getElementById("addAssociateStatus");

        if (!projectSelect || !addAssociateBtnRaw) {
            LOGE("initAddAssociatePanel", "Required elements not found — panel not in DOM yet", {
                projectSelect: !!projectSelect, addAssociateBtn: !!addAssociateBtnRaw,
            });
            return;
        }

        // Clone to remove any stale listeners from previous panel inits
        const addAssociateBtn = addAssociateBtnRaw.cloneNode(true);
        addAssociateBtnRaw.parentNode.replaceChild(addAssociateBtn, addAssociateBtnRaw);

        // Always reset label and state in case the previous run got stuck on "Working…"
        addAssociateBtn.disabled    = false;
        addAssociateBtn.textContent = "Add & Associate";

        // ── Reset panel to clean state on every email navigation ──────────
        itemTypeField.style.display    = "none";
        addAssociateBtn.style.display  = "none";
        if (addAssociateStatus) {
            addAssociateStatus.textContent   = "";
            addAssociateStatus.style.display = "none";
        }
        // Remove previously attached change listeners by cloning the selects
        const freshProject  = projectSelect.cloneNode(true);
        const freshItemType = itemTypeSelect.cloneNode(true);
        projectSelect.parentNode.replaceChild(freshProject, projectSelect);
        itemTypeSelect.parentNode.replaceChild(freshItemType, itemTypeSelect);
        // Always use getElementById so we always have the live DOM element,
        // not a stale reference from a previous panel init closure.
        const getProjectSelect  = () => document.getElementById("projectSelect");
        const getItemTypeSelect = () => document.getElementById("itemTypeSelect");

        // Shorthand aliases — these are just functions now, not cached refs
        // All usages below call getProjectSelect() / getItemTypeSelect()
        const projectSelectClean  = getProjectSelect();
        const itemTypeSelectClean = getItemTypeSelect();

        // Wire the searchable comboboxes over the hidden selects
        wireAaCombo("projectComboTrigger",  "projectComboDropdown",  "projectComboSearch",
                    "projectComboList",  "projectComboDisplay",  projectSelectClean,  null);
        wireAaCombo("itemTypeComboTrigger", "itemTypeComboDropdown", "itemTypeComboSearch",
                    "itemTypeComboList", "itemTypeComboDisplay", itemTypeSelectClean, null);

        // Close combos when clicking outside
        document.addEventListener("click", e => {
            if (!e.target.closest(".aaSearchCombo")) {
                document.querySelectorAll(".aaComboDropdown.aaComboOpen")
                    .forEach(d => d.classList.remove("aaComboOpen"));
            }
        });

        // ── Utility: show a status message below the button ───────────────
        function setStatus(msg, isError = false) {
            if (!addAssociateStatus) return;
            addAssociateStatus.textContent   = msg;
            addAssociateStatus.className     = "addAssociateStatus" +
                (isError ? " addAssociateStatus--error" : " addAssociateStatus--ok");
            addAssociateStatus.style.display = msg ? "block" : "none";
        }

        function clearStatus() { setStatus(""); }

        // ── Utility: populate Project <select> from API {id, name} items ──
        // ── Shared: wire a searchable combobox over a hidden <select> ─────


        function populateProjectSelect(selectEl, projects, placeholder) {
            selectEl.innerHTML = `<option value="">${placeholder}</option>`;
            if (Array.isArray(projects) && projects.length > 0) {
                // Sort A→Z
                [...projects].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
                    .forEach(p => {
                        const opt = document.createElement("option");
                        opt.value = p.id;
                        opt.textContent = p.name + (p.isSolution ? " (Solution)" : "");
                        selectEl.appendChild(opt);
                    });
            }
            selectEl.disabled = false;
            // Sync visual combobox
            const trigger = document.getElementById("projectComboTrigger");
            const display = document.getElementById("projectComboDisplay");
            if (trigger?._syncOptions) trigger._syncOptions();
            if (display) display.textContent = placeholder;
        }

        function populateWorkitemSelect(selectEl, workitems, placeholder) {
            selectEl.innerHTML = `<option value="">${placeholder}</option>`;
            if (Array.isArray(workitems) && workitems.length > 0) {
                // Sort A→Z, exclude "Test Run" (not a valid creation type)
                [...workitems]
                    .filter(w => w.label !== "Test Run")
                    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }))
                    .forEach(w => {
                        const opt = document.createElement("option");
                        opt.value = w.code;
                        opt.textContent = w.label;
                        selectEl.appendChild(opt);
                    });
            }
            selectEl.disabled = false;
            // Sync visual combobox
            const trigger = document.getElementById("itemTypeComboTrigger");
            const display = document.getElementById("itemTypeComboDisplay");
            if (trigger?._syncOptions) trigger._syncOptions();
            if (display) display.textContent = placeholder;
        }

        // ── Step 1: Load projects — cache-first ──────────────────────────
        // Projects are fetched once per session and stored in _projectsCache.
        // The cache is keyed by userId so a different user always re-fetches.
        // Pressing the Refresh button clears _projectsCache (see refresh handlers).
        if (!userId) {
            LOGW("initAddAssociatePanel", "No userId in userData — cannot fetch projects");
            setStatus("Login again to load projects.", true);
            return;
        }

        function renderProjects(projects) {
            // Always get live element — the clone may have been replaced by a newer init
            const sel = document.getElementById("projectSelect");
            if (!projects || projects.length === 0) {
                if (sel) sel.innerHTML = `<option value="">No projects available</option>`;
                return;
            }
            if (sel) populateProjectSelect(sel, projects, "— Select a project —");

            // ── Restore last selection directly from storage ──────────────
            chrome.storage.local.get(["lastAASelection"], storage => {
                const last = storage.lastAASelection;
                const liveSel = document.getElementById("projectSelect");
                LOGI("restoreSelection", "Restoring last selection", { last, liveSelOptions: liveSel?.options.length, sameAsSel: liveSel === sel });
                if (!last?.projectId || !liveSel) return;

                const projectExists = [...liveSel.options].some(o => o.value === last.projectId);
                LOGI("restoreSelection", "Project exists check", { projectExists });
                if (!projectExists) return;

                liveSel.value = last.projectId;
                const selProj = [...liveSel.options].find(o => o.value === last.projectId);
                const projDisplay = document.getElementById("projectComboDisplay");
                if (projDisplay && selProj) projDisplay.innerHTML = formatLabel(selProj.textContent);
                const projTrigger = document.getElementById("projectComboTrigger");
                if (projTrigger?._syncOptions) projTrigger._syncOptions();
                const itemTypeField = document.getElementById("itemTypeField");
                if (itemTypeField) itemTypeField.style.display = "block";
                LOGI("restoreSelection", "Project restored", { project: selProj?.textContent, typeCode: last.itemTypeCode });

                // Load item types for the restored project
                loadItemTypesForProject(last.projectId, last.itemTypeCode || null);
            });

            // ── Step 2: On project selected → load record types ───────────
            projectSelectClean.addEventListener("change", () => {
                const projectId = projectSelectClean.value;
                clearStatus();
                addAssociateBtn.style.display = "none";

                if (!projectId) {
                    itemTypeField.style.display = "none";
                    chrome.storage.local.remove(["lastAASelection"]);
                    return;
                }

                itemTypeField.style.display = "block";
                chrome.storage.local.set({ lastAASelection: { projectId, itemTypeCode: "", itemTypeLabel: "" } });
                loadItemTypesForProject(projectId, null);
            });
        }

        // ── Shared: load item types for a project, optionally restore a saved type
        function loadItemTypesForProject(projectId, restoreTypeCode) {
            itemTypeField.style.display = "block";

            if (_workItemsCache[projectId]) {
                LOGI("initAddAssociatePanel", "Work items cache HIT", { projectId });
                renderWorkItems(_workItemsCache[projectId], projectId, restoreTypeCode);
                return;
            }

            document.getElementById("itemTypeSelect").disabled  = true;
            document.getElementById("itemTypeSelect").innerHTML = `<option value="">Loading record types…</option>`;

            handleProjectSelection(projectId, userId)
                .then(workitems => {
                    _workItemsCache[projectId] = workitems || [];
                    renderWorkItems(_workItemsCache[projectId], projectId, restoreTypeCode);
                })
                .catch(err => {
                    LOGE("initAddAssociatePanel", "Failed to load record types", { error: err.message });
                    document.getElementById("itemTypeSelect").innerHTML = `<option value="">Failed to load</option>`;
                    setStatus("Could not load record types. Please try again.", true);
                });
        }

        function renderWorkItems(workitems, projectId, restoreTypeCode) {
            if (!workitems || workitems.length === 0) {
                document.getElementById("itemTypeSelect").innerHTML = `<option value="">No record types available</option>`;
                document.getElementById("itemTypeSelect").disabled = false;
                return;
            }
            populateWorkitemSelect(document.getElementById("itemTypeSelect"), workitems, "— Select a record type —");

            if (restoreTypeCode) {
                const typeExists = [...document.getElementById("itemTypeSelect").options].some(o => o.value === restoreTypeCode);
                if (typeExists) {
                    // Set value directly — do NOT dispatch change event
                    document.getElementById("itemTypeSelect").value = restoreTypeCode;
                    const selOpt = [...document.getElementById("itemTypeSelect").options].find(o => o.value === restoreTypeCode);
                    const display = document.getElementById("itemTypeComboDisplay");
                    if (display && selOpt) display.innerHTML = formatLabel(selOpt.textContent);
                    const trigger = document.getElementById("itemTypeComboTrigger");
                    if (trigger?._syncOptions) trigger._syncOptions();
                    // Show action buttons
                    addAssociateBtn.style.display = "flex";
                    const clipAddBtn = document.getElementById("clipAddBtn");
                    if (clipAddBtn) clipAddBtn.style.display = "flex";
                    LOGI("initAddAssociatePanel", "Item type restored", { restoreTypeCode });
                }
            }
        }

        // ── Step 3: Reveal buttons and save when type selected ────────────
        // Wired ONCE here — not inside renderWorkItems to avoid duplicate listeners
        document.getElementById("itemTypeSelect").addEventListener("change", () => {
            clearStatus();
            const hasType = !!document.getElementById("itemTypeSelect").value;
            addAssociateBtn.style.display = hasType ? "flex" : "none";
            const clipAddBtn = document.getElementById("clipAddBtn");
            if (clipAddBtn) clipAddBtn.style.display = hasType ? "flex" : "none";
            // Hide clip subpanel when type changes
            const clipAddPanel = document.getElementById("clipAddPanel");
            if (clipAddPanel) clipAddPanel.style.display = "none";

            // Save the full selection to storage
            if (hasType) {
                const selectedOpt  = document.getElementById("itemTypeSelect").options[document.getElementById("itemTypeSelect").selectedIndex];
                const itemTypeCode  = document.getElementById("itemTypeSelect").value;
                const itemTypeLabel = selectedOpt?.textContent?.trim() || "";
                const projectId     = document.getElementById("projectSelect").value;
                chrome.storage.local.set({
                    lastAASelection: { projectId, itemTypeCode, itemTypeLabel },
                });
                LOGI("initAddAssociatePanel", "SAVED lastAASelection", { projectId, itemTypeCode, itemTypeLabel });
            } else {
                chrome.storage.local.remove(["lastAASelection"]);
            }
        });

        // Use cache if available for this user, otherwise fetch
        if (_projectsCache && _projectsCache.userId === userId) {
            LOGI("initAddAssociatePanel", "Projects cache HIT — skipping API call", { userId, count: _projectsCache.data.length });
            renderProjects(_projectsCache.data);
        } else {
            LOGI("initAddAssociatePanel", "Projects cache MISS — fetching from API", { userId });
            document.getElementById("projectSelect").disabled = true;
            document.getElementById("projectSelect").innerHTML = `<option value="">Loading projects…</option>`;

            fetchAndPopulateProjects(userId)
                .then(projects => {
                    _projectsCache = { userId, data: projects || [] };
                    renderProjects(_projectsCache.data);
                })
                .catch(err => {
                    LOGE("initAddAssociatePanel", "Failed to load projects", { error: err.message });
                    document.getElementById("projectSelect").innerHTML = `<option value="">Failed to load</option>`;
                    setStatus("Could not load projects. Please try again.", true);
                });
        }

        // Snapshot the mailId at panel-init time. If the user navigates to
        // a different email before pressing the button, the click handler
        // detects the mismatch and aborts — preventing stale email data
        // from being submitted to the wrong (or a new) record.
        const panelMailId = mailId;

        // Use the synchronously captured values from the top of initAddAssociatePanel
        const panelSubject = _snapSubject || "New Item from Email";
        const panelBodyEl  = _snapBodyEl;

        LOGI("initAddAssociatePanel", "Panel context confirmed", {
            panelMailId, panelSubject, hasBody: !!panelBodyEl,
        });

        // ── Step 4: Add & Associate click ─────────────────────────────────
        // Flow:
        //   a) Call /createItem — inserts the new item directly into the
        //      project pool (Insert_to_Pool = "Y"). No version selection needed.
        //      Email subject → Object_Name. Email HTML body → Description.
        //   b) Call /addAttachment — attaches the full email HTML as a file
        //      to the newly created item for permanent email record keeping.
        addAssociateBtn.addEventListener("click", async () => {
            LOGI("addAssociate", "Button clicked", { panelMailId, currentMailId: mailId,
                projectId: document.getElementById("projectSelect")?.value, itemType: document.getElementById("itemTypeSelect")?.value });
            // the captured email context is stale — abort silently.
            // Only enforce the guard when panelMailId is non-empty; if it was
            // empty at snapshot time (URL format not recognised), allow the click.
            if (panelMailId && mailId && mailId !== panelMailId) {
                LOGW("addAssociate", "Stale panel — mailId changed since init, aborting", {
                    panelMailId, currentMailId: mailId,
                });
                return;
            }

            const projectId      = document.getElementById("projectSelect").value;
            const itemTypeCode   = document.getElementById("itemTypeSelect").value;  // e.g. "RISK" — used only for guard check
            const itemTypeName   = document.getElementById("itemTypeSelect").options[document.getElementById("itemTypeSelect").selectedIndex]?.text ?? itemTypeCode;  // e.g. "Risk" — sent to backend

            if (!projectId || !itemTypeCode) {
                setStatus("Please select a project and record type first.", true);
                return;
            }

            chrome.storage.local.get(["userData"], async storageItems => {
                if (!storageItems.userData) {
                    setStatus("Session lost — please log in again.", true);
                    return;
                }
                const ud = JSON.parse(storageItems.userData);

                // Use values snapshotted at panel-init time.
                // NEVER re-read .hP or .a3s.aiL here — by click time Gmail
                // may have loaded a different email in the reading pane.
                const emailSubject = panelSubject;
                const activeBodyEl = panelBodyEl;

                LOGI("addAssociate", "Using snapshotted context", {
                    emailSubject, hasBody: !!activeBodyEl,
                });


                // ── Apply yellow highlight to any user-selected text ──────
                // _savedSelection was captured by the 'selectionchange' listener
                // before the panel click cleared window.getSelection().
                // Reconstruct the Range from the saved boundary points and apply
                // the yellow <mark> before reading innerHTML.
                let appliedMark = null;
                if (_savedSelection && activeBodyEl) {
                    try {
                        const range = document.createRange();
                        range.setStart(_savedSelection.startContainer, _savedSelection.startOffset);
                        range.setEnd(  _savedSelection.endContainer,   _savedSelection.endOffset);

                        // Verify the reconstructed range is still inside the
                        // active email body (DOM may have changed since capture)
                        if (
                            activeBodyEl.contains(_savedSelection.startContainer) &&
                            activeBodyEl.contains(_savedSelection.endContainer)
                        ) {
                            const mark = document.createElement("mark");
                            mark.style.cssText = "background:#FFD700;color:inherit;";

                            try {
                                // Fast path — pure text or single-element range
                                range.surroundContents(mark);
                            } catch (_) {
                                // Slow path — multi-element selection
                                const extracted = range.extractContents();
                                mark.appendChild(extracted);
                                range.insertNode(mark);
                            }

                            appliedMark = mark;
                            LOGI("addAssociate", "Yellow highlight applied from buffer", {
                                text: _savedSelection.text.substring(0, 80),
                            });
                        } else {
                            LOGW("addAssociate", "Saved selection nodes no longer in active body — skipping highlight");
                        }
                    } catch (highlightErr) {
                        LOGW("addAssociate", "Could not apply highlight from buffer", {
                            error: highlightErr.message,
                        });
                    }
                }

                // ── Capture body HTML (highlight is now embedded) ─────────
                let emailBody = "";
                if (activeBodyEl) {
																					 
                    emailBody = activeBodyEl.innerHTML?.trim() || "";
                    LOGI("addAssociate", "Email body captured", {
                        bodyLength:   emailBody.length,
                        hasHighlight: !!appliedMark,
                    });
                } else {
                    LOGW("addAssociate", "No email body element found");
                }

                // ── Remove highlight from Gmail DOM immediately ────────────
                // Restore Gmail's DOM to its original state so the user sees
                // no visible change in the email after pressing the button.
                if (appliedMark) {
                    appliedMark.replaceWith(...Array.from(appliedMark.childNodes));
                    LOGI("addAssociate", "Yellow highlight removed from Gmail DOM");
                }

                LOGI("addAssociate", "Starting Add & Associate", {
                    projectId, itemTypeName, emailSubject, hasBody: !!emailBody,
                });


                addAssociateBtn.disabled    = true;
                addAssociateBtn.textContent = "Working…";
                clearStatus();

                try {
                    // ── Step A: Create item in project pool ───────────────
                    // itemTypeName (label) is sent — e.g. "Risk" not "RISK".
                    // Insert_to_Pool = "Y" is set server-side; no version needed.
                    setStatus(`Creating ${itemTypeName}…`);
                    const createRes = await fetch(createItemApi, {
                        method:  "POST",
                        headers: { "Content-Type": "application/json" },
                        body:    JSON.stringify({
                            username:    ud.username,
                            password:    ud.password,
                            url:         ud.url,
                            projectId,
                            itemType:    itemTypeName,   // label e.g. "Risk", not code "RISK"
                            itemName:    emailSubject,
                            description: emailBody,
                        }),
                    });
                    const createJson = await createRes.json();
                    LOGI("addAssociate", "createItem response", {
                        status: createRes.status, itemId: createJson.itemId, itemTypeName,
                    });

                    if (!createRes.ok || !createJson.itemId) {
                        const errMsg = createJson?.data?.message || createJson?.message || "Unknown error";
                        LOGE("addAssociate", "createItem failed or returned null itemId", {
                            status:      createRes.status,
                            errMsg,
                            itemId:      createJson?.itemId,
                            rawResponse: createJson,   // full response visible in extension log
                        });
                        setStatus(`Failed to create item: ${errMsg}`, true);
                        return;
                    }

                    const newItemId = createJson.itemId;
                    setStatus(`${itemTypeName} #${newItemId} created. Attaching email…`);

                    // ── Step B: Build a proper .eml file and attach it ────
                    const senderEl    = document.querySelector(".gD[email]");
                    const senderName  = senderEl?.getAttribute("name")  || "";
                    const senderEmail = senderEl?.getAttribute("email")  || "";
                    const dateEl      = document.querySelector(".g3");
                    const emailDate   = dateEl?.getAttribute("title")
                                     || dateEl?.textContent?.trim()
                                     || new Date().toUTCString();

                    const plainText  = activeBodyEl?.innerText?.trim() || emailSubject;

                    const boundary   = `----=_Part_${Date.now()}_Orcanos`;
                    const emlContent = [
                        `MIME-Version: 1.0`,
                        `Date: ${emailDate}`,
                        `From: ${senderName ? `${senderName} <${senderEmail}>` : senderEmail}`,
                        `Subject: ${emailSubject}`,
                        `Content-Type: multipart/alternative; boundary="${boundary}"`,
                        ``,
                        `--${boundary}`,
                        `Content-Type: text/plain; charset=UTF-8`,
                        `Content-Transfer-Encoding: quoted-printable`,
                        ``,
                        plainText,
                        ``,
                        `--${boundary}`,
                        `Content-Type: text/html; charset=UTF-8`,
                        `Content-Transfer-Encoding: quoted-printable`,
                        ``,
                        emailBody,
                        ``,
                        `--${boundary}--`,
                    ].join("\r\n");

                    const safeFileName = emailSubject
                        .replace(/[^a-zA-Z0-9 _\-]/g, "")
                        .trim()
                        .substring(0, 80) || "email";
                    const emlFileName = `${safeFileName}.eml`;

                    // ── Pre-fetch all Gmail attachment binaries NOW ────────────
                    // Gmail download_url tokens are short-lived. If we wait until
                    // after the EML uploads to fetch them, the URLs may have expired.
                    // Fetch all binaries in parallel immediately while the tokens
                    // are guaranteed fresh, then upload sequentially afterwards.
                    const emailAttachments = getEmailAttachments();
                    setStatus(`Fetching ${emailAttachments.length} attachment(s) from email…`);

                    const prefetchedAttachments = await Promise.all(
                        emailAttachments.map(async att => {
                            try {
                                const fetched = await fetchAttachmentViaBackground(att.url, att.filename);
                                LOGI("addAssociate", "Pre-fetched attachment", { filename: att.filename });
                                return { filename: att.filename, base64: fetched.base64, ok: true };
                            } catch (prefetchErr) {
                                LOGE("addAssociate", "Pre-fetch failed", { filename: att.filename, error: prefetchErr.message });
                                return { filename: att.filename, base64: null, ok: false, error: prefetchErr.message };
                            }
                        })
                    );

                    // ── Show progress bar area in the panel ───────────────────
                    // Total uploads = 1 (EML) + N (email file attachments)
                    const totalAttachments = 1 + prefetchedAttachments.length;
                    let   uploadedCount    = 0;

                    // Inject progress bar into the panel status area
                    const addAssociateStatus = document.getElementById("addAssociateStatus");
                    if (addAssociateStatus) {
                        addAssociateStatus.style.display = "block";
                        addAssociateStatus.innerHTML = `
                            <div class="attachProgress">
                                Uploading attachments: <span id="attachProgressLabel">0 / ${totalAttachments}</span>
                            </div>
                            <div class="attachProgressBar">
                                <div class="attachProgressBar__fill" id="attachProgressFill"></div>
                            </div>`;
                    }

                    function updateProgress(current, total, label) {
                        const labelEl = document.getElementById("attachProgressLabel");
                        const fillEl  = document.getElementById("attachProgressFill");
                        if (labelEl) labelEl.textContent = `${current} / ${total}`;
                        if (fillEl)  fillEl.style.width  = `${Math.round((current / total) * 100)}%`;
                        setStatus(label);
                        LOGI("addAssociate", "Upload progress", { current, total, label });
                    }

                    // Helper: upload one file — delegates to shared uploadAttachmentFile
                    async function uploadFile(fileName, fileContent, isBase64 = false) {
                        return uploadAttachmentFile(fileName, fileContent, isBase64, ud, newItemId, itemTypeCode);
                    }


                    // ── Upload 1: EML file ────────────────────────────────
                    updateProgress(0, totalAttachments, `Uploading email (${emlFileName})…`);
                    try {
                        const emlRes = await uploadFile(emlFileName, emlContent, false);
                        // Drain response body safely — backend may return plain text or JSON
                        await emlRes.text().catch(() => {});
                        uploadedCount++;
                        if (emlRes.ok) {
                            LOGI("addAssociate", "EML attachment uploaded", { emlFileName });
                            updateProgress(uploadedCount, totalAttachments, `Uploaded: ${emlFileName}`);
                        } else {
                            LOGW("addAssociate", "EML attachment failed", { status: emlRes.status });
                            updateProgress(uploadedCount, totalAttachments, `Warning: EML upload failed — continuing`);
                        }
                    } catch (emlErr) {
                        uploadedCount++;
                        LOGE("addAssociate", "EML upload error", { error: emlErr.message });
                        updateProgress(uploadedCount, totalAttachments, `Warning: EML upload failed — continuing`);
                    }

                    // ── Upload 2…N: email file attachments ────────────────
                    // Use pre-fetched binaries — no more URL fetching at this stage.
                    if (prefetchedAttachments.length > 0) {
                        LOGI("addAssociate", "Uploading pre-fetched email file attachments", {
                            count: prefetchedAttachments.length,
                        });

                        for (const att of prefetchedAttachments) {
                            updateProgress(
                                uploadedCount, totalAttachments,
                                `Uploading attachment: ${att.filename} (${uploadedCount + 1}/${totalAttachments})…`
                            );

                            if (!att.ok || !att.base64) {
                                uploadedCount++;
                                LOGW("addAssociate", "Skipping attachment — pre-fetch failed", {
                                    filename: att.filename, error: att.error,
                                });
                                updateProgress(uploadedCount, totalAttachments,
                                    `Warning: ${att.filename} — could not fetch from Gmail`);
                                continue;
                            }

                            try {
                                const attRes = await uploadFile(att.filename, att.base64, true);
                                await attRes.text().catch(() => {});
                                uploadedCount++;
                                if (attRes.ok) {
                                    LOGI("addAssociate", "Attachment uploaded", { filename: att.filename });
                                    updateProgress(uploadedCount, totalAttachments, `Uploaded: ${att.filename}`);
                                } else {
                                    LOGW("addAssociate", "Attachment upload failed", {
                                        filename: att.filename, status: attRes.status,
                                    });
                                    updateProgress(uploadedCount, totalAttachments,
                                        `Warning: ${att.filename} upload failed — continuing`);
                                }
                            } catch (attErr) {
                                uploadedCount++;
                                LOGE("addAssociate", "Attachment upload error", {
                                    filename: att.filename, error: attErr.message,
                                });
                                updateProgress(uploadedCount, totalAttachments,
                                    `Warning: ${att.filename} — ${attErr.message}`);
                            }
                        }
                    }

                    // Final status
                    const attachLabel = totalAttachments > 1
                        ? `✓ ${itemTypeName} #${newItemId} created. ${uploadedCount}/${totalAttachments} attachments uploaded.`
                        : `✓ ${itemTypeName} #${newItemId} created and email attached.`;
                    setStatus(attachLabel);
                    LOGI("addAssociate", "All attachments processed", {
                        newItemId, uploaded: uploadedCount, total: totalAttachments,
                    });


                    // ── Step C: Render the new item as a card in the panel ────
                    // Instead of opening a browser tab, build a Get_Object-shaped
                    // synthetic record for the new item and display it as a card.
                    // The card is fully wired — clicking it fetches the full
                    // editable field set and opens the drill-down detail view,
                    // exactly as if the item had been retrieved from the email body.
                    LOGI("addAssociate", "Rendering new item as card", { newItemId, itemTypeName, itemTypeCode });

                    // Register in newItemArray BEFORE calling buildCardHtml.
                    // buildCardHtml looks up newItemArray to resolve itemType for
                    // the card header. Item must be the TYPE CODE (e.g. "RISK")
                    // not the label — the getdata API passes this directly to
                    // QW_Get_Item_Add_Edit which expects the code.
                    // Url is stored so viewCrm "View in Orcanos" can open the item
                    // without needing an Orcanos link in the email body.
                    // Use the same URL format as links found in real emails:
                    // {url}/web/{verId}/items/view?Item={itemTypeCode}&ItemId={newItemId}
                    // e.g. https://app.orcanos.com/orcanosdemotest/web/318/items/view?Item=ACTION_ITEM&ItemId=35574
                    // The path segment (318 in the example) is the Ver_id (version ID),
                    // not the project ID. Read it from _projectsCache which is populated
                    // by getProjects and contains versions[] per project.
                    const cachedProject = (_projectsCache?.data || []).find(
                        p => String(p.id) === String(projectId)
                    );
                    const firstVersion  = (cachedProject?.versions || []).find(v => !v.isLock)
                                      ?? cachedProject?.versions?.[0];
                    const verId         = firstVersion?.verId ?? projectId; // fallback to projectId if no version found

                    const orcanosItemUrl = `${ud.url.replace(/\/+$/, "")}/web/${verId}/items/view?Item=${itemTypeCode}&ItemId=${newItemId}`;
                    LOGI("addAssociate", "Constructed Orcanos item URL", { verId, orcanosItemUrl });

                    newItemArray.push({
                        Item:   itemTypeCode,   // code e.g. "RISK" — used by getdata
                        ItemId: String(newItemId),
                        Url:    orcanosItemUrl, // used by viewCrm "View in Orcanos"
                    });
                    LOGI("addAssociate", "Registered in newItemArray", { itemTypeCode, newItemId, orcanosItemUrl });

                    // Build a synthetic Get_Object record from what we know.
                    // Get_Object returns { IsSuccess, Data: { Id, Field: [...] } }.
                    // The card only needs Name, Status, and Routing State to render.
                    const syntheticRecord = {
                        IsSuccess: true,
                        Data: {
                            Id: String(newItemId),
                            Field: [
                                { Name: "Name",          Text: emailSubject },
                                { Name: "Status",        Text: "Open" },
                                { Name: "Routing State", Text: "" },
                                { Name: "Type",          Text: itemTypeName },
                            ],
                        },
                    };
                    storeData.push([syntheticRecord]);

                    // Build the card and inject it into a clean successPageContainer
                    const policy      = getHTMLPolicy();
                    const loaderEl    = document.querySelector(".loaderContainer");
                    const successEl   = document.querySelector(".successPageContainer");
                    const blankEl     = document.querySelector(".blankSuccessPage");
                    const menuNavEl   = document.querySelector(".menu-nav");
                    const indivEl     = document.querySelector(".individualMailContainer");

                    document.querySelectorAll(".scrollHide").forEach(el => el.remove());
                    const scrollDiv = document.createElement("div");
                    scrollDiv.className = "scrollHide";

                    const cardHtml = buildCardHtml(syntheticRecord);
                    if (cardHtml) {
                        const wrapper = document.createElement("div");
                        wrapper.innerHTML = policy.createHTML(cardHtml);
                        const cardEl = wrapper.firstElementChild;
                        if (cardEl) {
                            scrollDiv.appendChild(cardEl);
                            wireCardEvents(
                                cardEl,
                                [syntheticRecord],
                                loaderEl,
                                indivEl,
                                menuNavEl
                            );
                        }
                    }

                    successEl?.appendChild(scrollDiv);

                    // Switch panel from Add & Associate to the card view
                    blankEl    ? blankEl.style.display    = "none"  : null;
                    loaderEl   ? loaderEl.style.display   = "none"  : null;
                    successEl  ? successEl.style.display  = "block" : null;
                    indivEl    ? indivEl.style.display    = "none"  : null;
                    menuNavEl  ? menuNavEl.style.display  = "block" : null;
                    backHistory = backHistory.filter(i => i !== "successPageContainer");
                    backHistory.push("successPageContainer");

                    LOGI("addAssociate", "New item card rendered in panel", { newItemId });

                } catch (err) {
                    LOGE("addAssociate", "Add & Associate failed", { error: err.message });
                    setStatus(`Error: ${err.message}`, true);
                } finally {
                    // Re-query from DOM — the closure variable may point to a
                    // detached clone if the user navigated away and the panel
                    // was reinitialised while the request was in flight.
                    const liveBtn = document.getElementById("addAssociateBtn");
                    if (liveBtn) {
                        liveBtn.disabled    = false;
                        liveBtn.textContent = "Add & Associate";
                    }
                }
            });
        });

        // ── Clip & Add button ─────────────────────────────────────────────
        // Reads the clipboard, asks Claude to suggest a title, shows an
        // editable title field, then creates the record on confirmation.
        // Clone before attaching to remove any listeners from a prior panel init.
        const clipAddBtnOrig = document.getElementById("clipAddBtn");
        if (clipAddBtnOrig) {
            const clipAddBtn = clipAddBtnOrig.cloneNode(true);
            clipAddBtnOrig.parentNode.replaceChild(clipAddBtn, clipAddBtnOrig);
            clipAddBtn.addEventListener("click", async () => {
                const projectId    = document.getElementById("projectSelect").value;
                const itemTypeCode = document.getElementById("itemTypeSelect").value;
                const itemTypeName = document.getElementById("itemTypeSelect").options[document.getElementById("itemTypeSelect").selectedIndex]?.text ?? itemTypeCode;

                if (!projectId || !itemTypeCode) {
                    setStatus("Please select a project and record type first.", true);
                    return;
                }

                const clipPanel      = document.getElementById("clipAddPanel");
                const titleInput     = document.getElementById("clipTitleInput");
                const titleSpinner   = document.getElementById("clipTitleSpinner");
                const confirmBtn     = document.getElementById("clipAddConfirmBtn");

                // Show the subpanel immediately
                clipPanel.style.display  = "block";
                titleInput.value         = "";
                titleInput.placeholder   = "Reading clipboard…";
                titleInput.disabled      = true;
                if (titleSpinner) titleSpinner.style.display = "inline-block";
                clearStatus();

                // ── Read clipboard ────────────────────────────────────────
                let clipHtml    = "";
                let clipText    = "";
                let clipImgB64  = null;
                let clipImgType = "image/png";

                try {
                    const clipItems = await navigator.clipboard.read();
                    for (const item of clipItems) {
                        if (item.types.includes("text/html")) {
                            const blob = await item.getType("text/html");
                            clipHtml   = await blob.text();
                        }
                        if (item.types.includes("text/plain")) {
                            const blob = await item.getType("text/plain");
                            clipText   = await blob.text();
                        }
                        // Try PNG then JPEG for image content
                        for (const imgType of ["image/png", "image/jpeg", "image/gif", "image/webp"]) {
                            if (item.types.includes(imgType)) {
                                const blob    = await item.getType(imgType);
                                const arrBuf  = await blob.arrayBuffer();
                                const bytes   = new Uint8Array(arrBuf);
                                let binary    = "";
                                const CHUNK   = 8192;
                                for (let i = 0; i < bytes.length; i += CHUNK) {
                                    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
                                }
                                clipImgB64  = btoa(binary);
                                clipImgType = imgType;
                                LOGI("clipAdd", "Image captured from clipboard", { type: imgType, size: bytes.length });
                                break;
                            }
                        }
                    }
                    LOGI("clipAdd", "Clipboard read", {
                        hasHtml: !!clipHtml, hasText: !!clipText, hasImage: !!clipImgB64,
                    });
                } catch (clipErr) {
                    LOGE("clipAdd", "Clipboard read failed", { error: clipErr.message });
                    setStatus("Could not read clipboard. Please allow clipboard access.", true);
                    clipPanel.style.display = "none";
                    if (titleSpinner) titleSpinner.style.display = "none";
                    return;
                }

                if (!clipHtml && !clipText && !clipImgB64) {
                    setStatus("Clipboard is empty or contains unsupported content.", true);
                    clipPanel.style.display = "none";
                    if (titleSpinner) titleSpinner.style.display = "none";
                    return;
                }

                // ── Build description HTML ────────────────────────────────
                // If we have HTML, use it. If only text, wrap in <pre>.
                // If image-only, embed as data URI in an <img> tag.
                let descriptionHtml = "";
                if (clipHtml) {
                    descriptionHtml = clipHtml;
                } else if (clipText) {
                    descriptionHtml = `<pre style="white-space:pre-wrap;font-family:inherit;">${
                        clipText.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
                    }</pre>`;
                } else if (clipImgB64) {
                    descriptionHtml = `<img src="data:${clipImgType};base64,${clipImgB64}" style="max-width:100%;" alt="Clipboard image" />`;
                }

                // Plain text for the EML — strip HTML tags
                const plainForEml = clipText || descriptionHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g," ").trim();

                // ── Ask Claude for a suggested title ─────────────────────
                // ── Ask Claude for a suggested title (via background) ─────
                // The Anthropic API cannot be called directly from a content
                // script — CORS blocks requests from mail.google.com. We send
                // a message to the background service worker which is exempt
                // from CORS and has api.anthropic.com in host_permissions.
                const contentForTitle = (clipText || plainForEml).substring(0, 800);
                let suggestedTitle = "";

                try {
                    const aiResponse = await new Promise((resolve, reject) => {
                        chrome.runtime.sendMessage(
                            { type: "suggestTitle", text: contentForTitle },
                            response => {
                                if (chrome.runtime.lastError) {
                                    reject(new Error(chrome.runtime.lastError.message));
                                } else {
                                    resolve(response);
                                }
                            }
                        );
                    });

                    if (aiResponse?.ok) {
                        suggestedTitle = aiResponse.title || "";
                        LOGI("clipAdd", "AI title generated via background", { suggestedTitle });
                    } else {
                        throw new Error(aiResponse?.error || "No title returned");
                    }
                } catch (aiErr) {
                    LOGW("clipAdd", "Claude API failed — using fallback title", { error: aiErr.message });
                    suggestedTitle = plainForEml.substring(0, 80).trim();
                }

                // Show the editable title field
                titleInput.value       = suggestedTitle;
                titleInput.placeholder = "Enter a title…";
                titleInput.disabled    = false;
                titleInput.focus();
                titleInput.select();
                if (titleSpinner) titleSpinner.style.display = "none";

                // Store clipboard data in closure for the confirm button
                confirmBtn._clipData = {
                    descriptionHtml, plainForEml, clipImgB64, clipImgType,
                    projectId, itemTypeCode, itemTypeName,
                };
            });
        }

        // ── Clip & Add confirm button ─────────────────────────────────────
        // Clone clipAddConfirmBtn to prevent duplicate listeners across panel inits
        const clipConfirmOrig = document.getElementById("clipAddConfirmBtn");
        if (clipConfirmOrig) {
            const clipAddConfirmBtn = clipConfirmOrig.cloneNode(true);
            clipConfirmOrig.parentNode.replaceChild(clipAddConfirmBtn, clipConfirmOrig);
            clipAddConfirmBtn.addEventListener("click", async () => {
                // Guard: abort if user navigated away since panel was shown.
                // Only enforce when both IDs are non-empty.
                if (panelMailId && mailId && mailId !== panelMailId) {
                    LOGW("clipAdd", "Stale panel — mailId changed since init, aborting", {
                        panelMailId, currentMailId: mailId,
                    });
                    return;
                }

                const titleInput = document.getElementById("clipTitleInput");
                const itemTitle  = titleInput?.value?.trim();
                const clip       = clipAddConfirmBtn._clipData;

                if (!itemTitle) {
                    setStatus("Please enter a title.", true);
                    return;
                }
                if (!clip) {
                    setStatus("No clipboard data — please click Clip & Add again.", true);
                    return;
                }

                chrome.storage.local.get(["userData"], async storageItems => {
                    if (!storageItems.userData) {
                        setStatus("Session lost — please log in again.", true);
                        return;
                    }
                    const ud = JSON.parse(storageItems.userData);

                    clipAddConfirmBtn.disabled    = true;
                    clipAddConfirmBtn.textContent = "Creating…";
                    clearStatus();

                    try {
                        // ── Create the record ─────────────────────────────
                        setStatus(`Creating ${clip.itemTypeName}…`);
                        const createRes = await fetch(createItemApi, {
                            method:  "POST",
                            headers: { "Content-Type": "application/json" },
                            body:    JSON.stringify({
                                username:    ud.username,
                                password:    ud.password,
                                url:         ud.url,
                                projectId:   clip.projectId,
                                itemType:    clip.itemTypeName,
                                itemName:    itemTitle,
                                description: clip.descriptionHtml,
                            }),
                        });
                        const createJson = await createRes.json();
                        if (!createRes.ok || !createJson.itemId) {
                            const errMsg = createJson?.data?.message || createJson?.message || "Unknown error";
                            setStatus(`Failed to create record: ${errMsg}`, true);
                            return;
                        }
                        const newItemId = createJson.itemId;
                        setStatus(`${clip.itemTypeName} #${newItemId} created. Attaching files…`);

                        // ── Shared uploadFile helper (multipart/form-data) ─
                        async function uploadClipFile(fileName, fileContent, isBase64 = false) {
                            let blob;
                            if (isBase64) {
                                const binaryString = atob(fileContent);
                                const bytes = new Uint8Array(binaryString.length);
                                for (let i = 0; i < binaryString.length; i++) {
                                    bytes[i] = binaryString.charCodeAt(i);
                                }
                                blob = new Blob([bytes], { type: "application/octet-stream" });
                            } else {
                                blob = new Blob([fileContent], { type: "text/plain" });
                            }
                            const formData = new FormData();
                            formData.append("File", blob, fileName);
                            const queryParams = new URLSearchParams({
                                username:        ud.username,
                                password:        ud.password,
                                url:             ud.url,
                                Object_ID:       newItemId,
                                Object_Type:     clip.itemTypeCode,
                                Attachment_Type: "FILE",
                            });
                            return fetch(`${addAttachmentApi}?${queryParams.toString()}`, {
                                method: "POST",
                                body:   formData,
                            });
                        }

                        // ── Build .eml from clipboard content ─────────────
                        const safeTitle  = itemTitle.replace(/[^a-zA-Z0-9 _\-]/g, "").trim().substring(0, 80) || "clipboard";
                        const boundary   = `----=_Part_${Date.now()}_Orcanos`;
                        const emlContent = [
                            `MIME-Version: 1.0`,
                            `Date: ${new Date().toUTCString()}`,
                            `Subject: ${itemTitle}`,
                            `Content-Type: multipart/alternative; boundary="${boundary}"`,
                            ``,
                            `--${boundary}`,
                            `Content-Type: text/plain; charset=UTF-8`,
                            `Content-Transfer-Encoding: quoted-printable`,
                            ``,
                            clip.plainForEml,
                            ``,
                            `--${boundary}`,
                            `Content-Type: text/html; charset=UTF-8`,
                            `Content-Transfer-Encoding: quoted-printable`,
                            ``,
                            clip.descriptionHtml,
                            ``,
                            `--${boundary}--`,
                        ].join("\r\n");

                        // ── Calculate total uploads ────────────────────────
                        // 1 EML + 1 image (if any) + Gmail attachments
                        const emailAttachments  = getEmailAttachments();
                        const imgExt            = clip.clipImgB64 ? (clip.clipImgType.split("/")[1] || "png") : null;

                        // Pre-fetch Gmail attachment binaries immediately — tokens expire quickly
                        const prefetchedClipAtts = await Promise.all(
                            emailAttachments.map(async att => {
                                try {
                                    const fetched = await fetchAttachmentViaBackground(att.url, att.filename);
                                    return { filename: att.filename, base64: fetched.base64, ok: true };
                                } catch (e) {
                                    return { filename: att.filename, base64: null, ok: false, error: e.message };
                                }
                            })
                        );

                        const totalUploads  = 1 + (imgExt ? 1 : 0) + prefetchedClipAtts.length;
                        let   uploadedCount = 0;

                        // Show progress bar
                        const clipStatus = document.getElementById("addAssociateStatus");
                        if (clipStatus) {
                            clipStatus.style.display = "block";
                            clipStatus.innerHTML = `
                                <div class="attachProgress">
                                    Uploading attachments: <span id="attachProgressLabel">0 / ${totalUploads}</span>
                                </div>
                                <div class="attachProgressBar">
                                    <div class="attachProgressBar__fill" id="attachProgressFill"></div>
                                </div>`;
                        }

                        function updateClipProgress(current, total, label) {
                            const labelEl = document.getElementById("attachProgressLabel");
                            const fillEl  = document.getElementById("attachProgressFill");
                            if (labelEl) labelEl.textContent = `${current} / ${total}`;
                            if (fillEl)  fillEl.style.width  = `${Math.round((current / total) * 100)}%`;
                            setStatus(label);
                        }

                        // ── Upload 1: .eml ────────────────────────────────
                        updateClipProgress(0, totalUploads, `Uploading clipboard as EML…`);
                        try {
                            const emlRes = await uploadClipFile(`${safeTitle}.eml`, emlContent, false);
                            await emlRes.text().catch(() => {});
                            uploadedCount++;
                            updateClipProgress(uploadedCount, totalUploads,
                                emlRes.ok ? `Uploaded: ${safeTitle}.eml` : `Warning: EML upload failed — continuing`);
                            if (!emlRes.ok) LOGW("clipAdd", "EML upload failed", { status: emlRes.status });
                        } catch (emlErr) {
                            uploadedCount++;
                            LOGE("clipAdd", "EML upload error", { error: emlErr.message });
                            updateClipProgress(uploadedCount, totalUploads, `Warning: EML upload failed — continuing`);
                        }

                        // ── Upload 2: clipboard image (if any) ────────────
                        if (imgExt && clip.clipImgB64) {
                            updateClipProgress(uploadedCount, totalUploads, `Uploading clipboard image…`);
                            try {
                                const imgRes = await uploadClipFile(`${safeTitle}.${imgExt}`, clip.clipImgB64, true);
                                await imgRes.text().catch(() => {});
                                uploadedCount++;
                                updateClipProgress(uploadedCount, totalUploads,
                                    imgRes.ok ? `Uploaded: ${safeTitle}.${imgExt}` : `Warning: image upload failed — continuing`);
                                if (!imgRes.ok) LOGW("clipAdd", "Image upload failed", { status: imgRes.status });
                                else LOGI("clipAdd", "Image attachment uploaded", { imgExt });
                            } catch (imgErr) {
                                uploadedCount++;
                                LOGE("clipAdd", "Image upload error", { error: imgErr.message });
                                updateClipProgress(uploadedCount, totalUploads, `Warning: image upload failed — continuing`);
                            }
                        }

                        // ── Upload 3…N: Gmail file attachments ─────────────────
                        // Use pre-fetched binaries — tokens already consumed above.
                        if (prefetchedClipAtts.length > 0) {
                            LOGI("clipAdd", "Uploading pre-fetched email file attachments", { count: prefetchedClipAtts.length });
                            for (const att of prefetchedClipAtts) {
                                updateClipProgress(uploadedCount, totalUploads,
                                    `Uploading attachment: ${att.filename} (${uploadedCount + 1}/${totalUploads})…`);
                                if (!att.ok || !att.base64) {
                                    uploadedCount++;
                                    LOGW("clipAdd", "Skipping — pre-fetch failed", { filename: att.filename, error: att.error });
                                    updateClipProgress(uploadedCount, totalUploads,
                                        `Warning: ${att.filename} — could not fetch from Gmail`);
                                    continue;
                                }
                                try {
                                    const attRes = await uploadClipFile(att.filename, att.base64, true);
                                    await attRes.text().catch(() => {});
                                    uploadedCount++;
                                    updateClipProgress(uploadedCount, totalUploads,
                                        attRes.ok ? `Uploaded: ${att.filename}` : `Warning: ${att.filename} upload failed — continuing`);
                                    if (!attRes.ok) LOGW("clipAdd", "Attachment upload failed", { filename: att.filename });
                                    else LOGI("clipAdd", "Attachment uploaded", { filename: att.filename });
                                } catch (attErr) {
                                    uploadedCount++;
                                    LOGE("clipAdd", "Attachment upload error", { filename: att.filename, error: attErr.message });
                                    updateClipProgress(uploadedCount, totalUploads,
                                        `Warning: ${att.filename} — ${attErr.message}`);
                                }
                            }
                        }

                        LOGI("clipAdd", "All attachments processed", { newItemId, uploaded: uploadedCount, total: totalUploads });

                        // ── Render synthetic card in the panel ────────────
                        const attachSummary = totalUploads > 1
                            ? `✓ ${clip.itemTypeName} #${newItemId} created. ${uploadedCount}/${totalUploads} attachments uploaded.`
                            : `✓ ${clip.itemTypeName} #${newItemId} created from clipboard.`;
                        setStatus(attachSummary);
                        LOGI("clipAdd", "Complete — rendering card", { newItemId });

                        const cachedProject  = (_projectsCache?.data || []).find(p => String(p.id) === String(clip.projectId));
                        const firstVersion   = (cachedProject?.versions || []).find(v => !v.isLock) ?? cachedProject?.versions?.[0];
                        const verId          = firstVersion?.verId ?? clip.projectId;
                        const orcanosItemUrl = `${ud.url.replace(/\/+$/, "")}/web/${verId}/items/view?Item=${clip.itemTypeCode}&ItemId=${newItemId}`;

                        newItemArray.push({
                            Item:   clip.itemTypeCode,
                            ItemId: String(newItemId),
                            Url:    orcanosItemUrl,
                        });
                        storeData.push([{
                            IsSuccess: true,
                            Data: {
                                Id: String(newItemId),
                                Field: [
                                    { Name: "Name",          Text: itemTitle },
                                    { Name: "Status",        Text: "Open" },
                                    { Name: "Routing State", Text: "" },
                                ],
                            },
                        }]);

                        const policy    = getHTMLPolicy();
                        const loaderEl  = document.querySelector(".loaderContainer");
                        const successEl = document.querySelector(".successPageContainer");
                        const blankEl   = document.querySelector(".blankSuccessPage");
                        const menuNavEl = document.querySelector(".menu-nav");
                        const indivEl   = document.querySelector(".individualMailContainer");

                        document.querySelectorAll(".scrollHide").forEach(el => el.remove());
                        const scrollDiv = document.createElement("div");
                        scrollDiv.className = "scrollHide";

                        const syntheticRecord = storeData[storeData.length - 1][0];
                        const cardHtml = buildCardHtml(syntheticRecord);
                        if (cardHtml) {
                            const wrapper = document.createElement("div");
                            wrapper.innerHTML = policy.createHTML(cardHtml);
                            const cardEl = wrapper.firstElementChild;
                            if (cardEl) {
                                scrollDiv.appendChild(cardEl);
                                wireCardEvents(cardEl, [syntheticRecord], loaderEl, indivEl, menuNavEl);
                            }
                        }
                        successEl?.appendChild(scrollDiv);
                        blankEl   ? blankEl.style.display   = "none"  : null;
                        successEl ? successEl.style.display = "block" : null;
                        indivEl   ? indivEl.style.display   = "none"  : null;
                        menuNavEl ? menuNavEl.style.display = "block" : null;
                        backHistory = backHistory.filter(i => i !== "successPageContainer");
                        backHistory.push("successPageContainer");

                    } catch (err) {
                        LOGE("clipAdd", "Failed", { error: err.message });
                        setStatus(`Error: ${err.message}`, true);
                    } finally {
                        clipAddConfirmBtn.disabled    = false;
                        clipAddConfirmBtn.innerHTML   = `<span class="material-symbols-outlined">add_task</span> Create Record`;
                    }
                });
            });
        }

        LOGI("initAddAssociatePanel", "Panel wired successfully");
    });
}

// ─── initUpdateExistingPanel ─────────────────────────────────────────────
// Wires the "Update Existing Record" button and its expand/collapse panel.
// Called once at blank panel init — independent of project/type selection
// so the button is always available from first load and after refresh.
function initUpdateExistingPanel() {
    const updateBtn  = document.getElementById("updateExistingBtn");
    const panel      = document.getElementById("updateExistingPanel");
    if (!updateBtn || !panel) return;

    // Show immediately — no project/type selection required
    updateBtn.style.display = "flex";

    // Clone both buttons to remove any stale listeners from previous inits
    const freshUpdateBtn = updateBtn.cloneNode(true);
    updateBtn.parentNode.replaceChild(freshUpdateBtn, updateBtn);
    freshUpdateBtn.addEventListener("click", () => {
        const p = document.getElementById("updateExistingPanel");
        const isOpen = p.style.display === "flex";
        p.style.display = isOpen ? "none" : "flex";
        if (!isOpen) setTimeout(() => document.getElementById("updateWiIdInput")?.focus(), 50);
    });

    const confirmOrig = document.getElementById("updateExistingConfirmBtn");
    if (!confirmOrig) return;
    const freshConfirmBtn = confirmOrig.cloneNode(true);
    confirmOrig.parentNode.replaceChild(freshConfirmBtn, confirmOrig);

    // Single clean listener on the cloned button
    freshConfirmBtn.addEventListener("click", async () => {
                const wiId = updateWiIdInput?.value?.trim();
                if (!wiId || isNaN(wiId) || Number(wiId) < 1) {
                    if (updateExistingStatus) {
                        updateExistingStatus.style.display = "block";
                        updateExistingStatus.className = "addAssociateStatus addAssociateStatus--error";
                        updateExistingStatus.textContent = "Please enter a valid WI ID.";
                    }
                    return;
                }

                function setUpdateStatus(msg, isError = false) {
                    if (!updateExistingStatus) return;
                    updateExistingStatus.style.display = "block";
                    updateExistingStatus.className = "addAssociateStatus" + (isError ? " addAssociateStatus--error" : "");
                    updateExistingStatus.textContent = msg;
                }

                freshConfirmBtn.disabled = true;
                setUpdateStatus("Looking up WI " + wiId + "…");

                chrome.storage.local.get(["userData"], async items => {
                    if (!items.userData) {
                        setUpdateStatus("Not logged in.", true);
                        freshConfirmBtn.disabled = false;
                        return;
                    }
                    const ud = JSON.parse(items.userData);

                    // Step 1: Resolve WI by probing common item types.
                    // /getdata requires a valid Item_Type — we don't know it from
                    // the ID alone, so try most common types until one returns 200.
                    let itemTypeCode = "";
                    setUpdateStatus(`Looking up WI ${wiId}…`);
                    try {
                        const typesToTry = ["ACTION_ITEM","DEFECT","RISK","REQUIREMENT","TEST_CASE","TASK","CHANGE_REQUEST"];
                        for (const tryType of typesToTry) {
                            const lookupRes = await fetch(getDataApi, {
                                method:  "POST",
                                headers: { "Content-Type": "application/json" },
                                body:    JSON.stringify({
                                    username:  ud.username,
                                    password:  ud.password,
                                    url:       ud.url,
                                    Item_id:   wiId,
                                    Item_Type: tryType,
                                }),
                            });
                            const json = await lookupRes.json();
                            LOGI("updateExisting", "Type probe", { wiId, tryType, HttpCode: json?.data?.HttpCode });
                            if (lookupRes.ok && json?.data?.HttpCode === 200) {
                                itemTypeCode = tryType;
                                break;
                            }
                        }
                        if (!itemTypeCode) {
                            setUpdateStatus(`WI ${wiId} not found. Check the ID and try again.`, true);
                            freshConfirmBtn.disabled = false;
                            return;
                        }
                        LOGI("updateExisting", "WI lookup OK", { wiId, itemTypeCode });
                    } catch (lookupErr) {
                        setUpdateStatus("Lookup failed: " + lookupErr.message, true);
                        freshConfirmBtn.disabled = false;
                        return;
                    }

                    // Step 2: Build EML content from current email
                    const emailSubject  = _snapSubject || document.querySelector(".hP")?.textContent?.trim() || "Email";
                    const emailBodyEl   = _snapBodyEl  || document.querySelector(".AO .a3s.aiL:last-of-type");
                    const emailBodyText = emailBodyEl?.innerText?.trim() || "";
                    const safeFileName  = emailSubject.replace(/[^a-zA-Z0-9 _\-]/g, "").trim().substring(0, 80) || "email";
                    const emlFileName   = `${safeFileName}.eml`;
                    const emlContent = [
                        "MIME-Version: 1.0",
                        "Content-Type: text/plain; charset=utf-8",
                        `Subject: ${emailSubject}`,
                        `Date: ${new Date().toUTCString()}`,
                        "",
                        emailBodyText,
                    ].join("\r\n");

                    // Step 3: Pre-fetch email attachments
                    const emailAttachments = getEmailAttachments();
                    setUpdateStatus(`Fetching ${emailAttachments.length} attachment(s)…`);
                    const prefetched = await Promise.all(emailAttachments.map(async att => {
                        try {
                            const fetched = await fetchAttachmentViaBackground(att.url, att.filename);
                            return { filename: att.filename, base64: fetched.base64, ok: true };
                        } catch (e) {
                            return { filename: att.filename, base64: null, ok: false, error: e.message };
                        }
                    }));

                    // Step 4: Upload EML + attachments with progress
                    const total = 1 + prefetched.length;
                    let uploaded = 0;

                    function updateProg(msg) {
                        setUpdateStatus(`(${uploaded}/${total}) ${msg}`);
                    }

                    // Upload EML
                    updateProg(`Uploading ${emlFileName}…`);
                    try {
                        const emlRes = await uploadAttachmentFile(emlFileName, emlContent, false, ud, wiId, itemTypeCode);
                        await emlRes.text().catch(() => {});
                        uploaded++;
                        if (emlRes.ok) {
                            LOGI("updateExisting", "EML uploaded", { emlFileName });
                            updateProg(`Uploaded ${emlFileName}`);
                        } else {
                            LOGW("updateExisting", "EML upload failed", { status: emlRes.status });
                            updateProg(`Warning: EML upload failed — continuing`);
                        }
                    } catch (e) {
                        uploaded++;
                        LOGE("updateExisting", "EML upload error", { error: e.message });
                        updateProg("Warning: EML upload failed — continuing");
                    }

                    // Upload email attachments
                    for (const att of prefetched) {
                        updateProg(`Uploading ${att.filename}…`);
                        if (!att.ok || !att.base64) {
                            uploaded++;
                            LOGW("updateExisting", "Skipping attachment", { filename: att.filename });
                            updateProg(`Warning: ${att.filename} — fetch failed`);
                            continue;
                        }
                        try {
                            const attRes = await uploadAttachmentFile(att.filename, att.base64, true, ud, wiId, itemTypeCode);
                            await attRes.text().catch(() => {});
                            uploaded++;
                            if (attRes.ok) {
                                LOGI("updateExisting", "Attachment uploaded", { filename: att.filename });
                                updateProg(`Uploaded ${att.filename}`);
                            } else {
                                LOGW("updateExisting", "Attachment failed", { filename: att.filename });
                                updateProg(`Warning: ${att.filename} upload failed`);
                            }
                        } catch (e) {
                            uploaded++;
                            LOGE("updateExisting", "Attachment upload error", { filename: att.filename, error: e.message });
                            updateProg(`Warning: ${att.filename} — upload error`);
                        }
                    }

                    // Done — save to Recent Items and reset to home state
                    setUpdateStatus(`✓ WI ${wiId} updated — ${uploaded} file(s) attached.`);
                    freshConfirmBtn.disabled = false;
                    LOGI("updateExisting", "Done", { wiId, uploaded, total });

                    // Save to Recent Items with a proper Orcanos URL
                    const baseUrl  = ud.url.replace(/\/+$/, "");
                    const itemUrl  = `${baseUrl}/web/1/items/view?Item=${itemTypeCode}&ItemId=${wiId}`;
                    saveRecentItem(wiId, itemTypeCode, `${itemTypeCode}-${wiId}`, `WI ${wiId}`, itemUrl);

                    // Reset the panel — close the ID input and clear the input
                    setTimeout(() => {
                        const panelEl = document.getElementById("updateExistingPanel");
                        const inputEl = document.getElementById("updateWiIdInput");
                        const statusEl = document.getElementById("updateExistingStatus");
                        if (panelEl) panelEl.style.display = "none";
                        if (inputEl) inputEl.value = "";
                        if (statusEl) {
                            statusEl.style.display = "none";
                            statusEl.textContent   = "";
                        }
                    }, 2000);
                });
                });
}



// ─── reLoginAndRetry ─────────────────────────────────────────────────────
// Called when the backend returns 401 (server-side session expired, e.g. after
// Render.com free-tier sleep). Re-authenticates silently using credentials
// stored at login, which restores the server session, then calls retryFn().
async function reLoginAndRetry(ud, retryFn) {
    LOGI("reLoginAndRetry", "Session expired — re-authenticating silently", { username: ud.username });
    try {
        const loginResp = await fetch(session_url, {
            method:  "POST",
            headers: { "Content-Type": "application/json" },
            body:    JSON.stringify({ username: ud.username, password: ud.password, url: ud.url }),
        });
        const loginData = await loginResp.json();
        if (!loginResp.ok || loginData?.data?.HttpCode === 500) {
            LOGE("reLoginAndRetry", "Re-login failed", { status: loginResp.status });
            return undefined;
        }
        LOGI("reLoginAndRetry", "Re-login successful — retrying original request");
        return await retryFn();
    } catch (err) {
        LOGE("reLoginAndRetry", "Re-login fetch failed", { error: err.message });
        return undefined;
    }
}

// ─── fetchAndPopulateProjects ─────────────────────────────────────────────
// Fetches the list of projects for the logged-in user from the backend.
// The backend reads from its server-side session cache (populated at login).
// If the session has expired (401), re-authenticates and retries once.
async function fetchAndPopulateProjects(userId) {
    LOGI("fetchAndPopulateProjects", "Fetching projects", { userId });
    try {
        if (!userId) {
            LOGE("fetchAndPopulateProjects", "No userId provided");
            return;
        }

        const stored = await new Promise(resolve =>
            chrome.storage.local.get(["userData"], items => resolve(items.userData))
        );
        if (!stored) {
            LOGE("fetchAndPopulateProjects", "No userData in storage");
            return;
        }
        const ud = JSON.parse(stored);

        const doFetch = async () => {
            const response = await fetch("https://orcanoschromeextension-v2.onrender.com/getProjects", {
                method:  "POST",
                headers: { "Content-Type": "application/json" },
                body:    JSON.stringify({ userId }),
            });
            const result = await response.json();
            if (response.status === 401) {
                return { expired: true };
            }
            if (response.ok && result.data) {
                LOGI("fetchAndPopulateProjects", "Projects received", { count: result.data.length });
                return result.data;
            }
            LOGE("fetchAndPopulateProjects", "API returned error", { status: response.status, result });
            return undefined;
        };

        const first = await doFetch();
        if (first && first.expired) {
            // Server session gone — re-login and retry once
            return await reLoginAndRetry(ud, doFetch);
        }
        return first;
    } catch (err) {
        LOGE("fetchAndPopulateProjects", "Fetch failed", { error: err.message });
    }
}

// ─── handleProjectSelection ───────────────────────────────────────────────
// Fetches work item types for the selected project from the backend session cache.
// If the session has expired (401), re-authenticates and retries once.
async function handleProjectSelection(projectId, userId) {
    LOGI("handleProjectSelection", "Fetching work items for project", { projectId, userId });
    try {
        if (!projectId || !userId) {
            LOGE("handleProjectSelection", "Missing projectId or userId");
            return;
        }

        const stored = await new Promise(resolve =>
            chrome.storage.local.get(["userData"], items => resolve(items.userData))
        );
        if (!stored) {
            LOGE("handleProjectSelection", "No userData in storage");
            return;
        }
        const ud = JSON.parse(stored);

        const doFetch = async () => {
            const response = await fetch("https://orcanoschromeextension-v2.onrender.com/getWorkItems", {
                method:  "POST",
                headers: { "Content-Type": "application/json" },
                body:    JSON.stringify({ projectId, userId }),
            });
            const result = await response.json();
            if (response.status === 401) {
                return { expired: true };
            }
            if (response.ok && result.data) {
                LOGI("handleProjectSelection", "Work items received", { count: result.data.length });
                return result.data;
            }
            LOGE("handleProjectSelection", "API returned error", { status: response.status, result });
            return undefined;
        };

        const first = await doFetch();
        if (first && first.expired) {
            return await reLoginAndRetry(ud, doFetch);
        }
        return first;
    } catch (err) {
        LOGE("handleProjectSelection", "Fetch failed", { error: err.message });
    }
}

// ─── reLoginAndRetry ─────────────────────────────────────────────────────
// Called when the backend returns 401 (server-side session expired, e.g. after
// Render.com free-tier sleep). Re-authenticates silently using credentials
// stored at login, which restores the server session, then calls retryFn().
async function reLoginAndRetry(ud, retryFn) {
    LOGI("reLoginAndRetry", "Session expired — re-authenticating silently", { username: ud.username });
    try {
        const loginResp = await fetch(session_url, {
            method:  "POST",
            headers: { "Content-Type": "application/json" },
            body:    JSON.stringify({ username: ud.username, password: ud.password, url: ud.url }),
        });
        const loginData = await loginResp.json();
        if (!loginResp.ok || loginData?.data?.HttpCode === 500) {
            LOGE("reLoginAndRetry", "Re-login failed", { status: loginResp.status });
            return undefined;
        }
        LOGI("reLoginAndRetry", "Re-login successful — retrying original request");
        return await retryFn();
    } catch (err) {
        LOGE("reLoginAndRetry", "Re-login fetch failed", { error: err.message });
        return undefined;
    }
}

// ─── fetchAndPopulateProjects ─────────────────────────────────────────────
// Fetches the list of projects for the logged-in user from the backend.
// The backend reads from its server-side session cache (populated at login).
// If the session has expired (401), re-authenticates and retries once.
async function fetchAndPopulateProjects(userId) {
    LOGI("fetchAndPopulateProjects", "Fetching projects", { userId });
    try {
        if (!userId) {
            LOGE("fetchAndPopulateProjects", "No userId provided");
            return;
        }

        const stored = await new Promise(resolve =>
            chrome.storage.local.get(["userData"], items => resolve(items.userData))
        );
        if (!stored) {
            LOGE("fetchAndPopulateProjects", "No userData in storage");
            return;
        }
        const ud = JSON.parse(stored);

        const doFetch = async () => {
            const response = await fetch("https://orcanoschromeextension-v2.onrender.com/getProjects", {
                method:  "POST",
                headers: { "Content-Type": "application/json" },
                body:    JSON.stringify({ userId }),
            });
            const result = await response.json();
            if (response.status === 401) {
                return { expired: true };
            }
            if (response.ok && result.data) {
                LOGI("fetchAndPopulateProjects", "Projects received", { count: result.data.length });
                return result.data;
            }
            LOGE("fetchAndPopulateProjects", "API returned error", { status: response.status, result });
            return undefined;
        };

        const first = await doFetch();
        if (first && first.expired) {
            // Server session gone — re-login and retry once
            return await reLoginAndRetry(ud, doFetch);
        }
        return first;
    } catch (err) {
        LOGE("fetchAndPopulateProjects", "Fetch failed", { error: err.message });
    }
}

// ─── handleProjectSelection ───────────────────────────────────────────────
// Fetches work item types for the selected project from the backend session cache.
// If the session has expired (401), re-authenticates and retries once.
async function handleProjectSelection(projectId, userId) {
    LOGI("handleProjectSelection", "Fetching work items for project", { projectId, userId });
    try {
        if (!projectId || !userId) {
            LOGE("handleProjectSelection", "Missing projectId or userId");
            return;
        }

        const stored = await new Promise(resolve =>
            chrome.storage.local.get(["userData"], items => resolve(items.userData))
        );
        if (!stored) {
            LOGE("handleProjectSelection", "No userData in storage");
            return;
        }
        const ud = JSON.parse(stored);

        const doFetch = async () => {
            const response = await fetch("https://orcanoschromeextension-v2.onrender.com/getWorkItems", {
                method:  "POST",
                headers: { "Content-Type": "application/json" },
                body:    JSON.stringify({ projectId, userId }),
            });
            const result = await response.json();
            if (response.status === 401) {
                return { expired: true };
            }
            if (response.ok && result.data) {
                LOGI("handleProjectSelection", "Work items received", { count: result.data.length });
                return result.data;
            }
            LOGE("handleProjectSelection", "API returned error", { status: response.status, result });
            return undefined;
        };

        const first = await doFetch();
        if (first && first.expired) {
            return await reLoginAndRetry(ud, doFetch);
        }
        return first;
    } catch (err) {
        LOGE("handleProjectSelection", "Fetch failed", { error: err.message });
    }
}

// ─── linksCollector ──────────────────────────────────────────────────────
function linksCollector() {
    traceScrollState("linksCollector-entry");
    LOGI("linksCollector", "Called", { currentHash: window.location.hash });

    backHistory  = [];
    newItemArray = [];
    checkMailId();

    // ── Clear all per-email state on every navigation ─────────────────────
    // storeData is the item cache. It must be wiped here so that switching
    // from an email WITH Orcanos items to one WITHOUT doesn't leave stale
    // cards in successPageContainer or cause the empty-path to skip showing
    // the Add & Associate panel. Cache is only useful within a single email
    // session; the refresh button also clears it.
    storeData        = [];
    linksData        = "";
    _savedSelection  = null;   // stale text selection from previous email must not carry over
    // Note: _lastClickedSubject is intentionally NOT cleared here — it is
    // set by the row click listener and consumed by initAddAssociatePanel.

    // Remove any previously rendered card list from the DOM
    document.querySelectorAll(".scrollHide").forEach(el => el.remove());

    // Reset Add & Associate panel state so a fresh email gets a clean panel
    const aaPanel = document.querySelector(".addAssociatePanel");
    const gmailIC = document.querySelector(".gmailImgContainer");
    const blankM  = document.querySelector(".blankMess");
    if (aaPanel)  { aaPanel.style.display  = "none"; }
    if (gmailIC)  { gmailIC.style.display  = "block"; }
    if (blankM)   { blankM.style.display   = "block"; }

    LOGI("linksCollector", "mailId after checkMailId()", { mailId });

    const menuNav = document.querySelector(".menu-nav");
    const backBtn = document.querySelector("#backBtn");
    menuNav ? menuNav.style.display = "none" : null;
    backBtn ? backBtn.style.visibility = "hidden" : null;

    chrome.storage.local.get(["userData"], items => {
        if (!items.userData) {
            LOGW("linksCollector", "No userData in storage — user not logged in, aborting scan");
            return;
        }

        const loginFormContainer      = document.querySelector(".loginFormContainer");
        const loaderContainer         = document.querySelector(".loaderContainer");
        const successPageContainer    = document.querySelector(".successPageContainer");
        const editPageForm            = document.querySelector(".editPageForm");
        const individualMailContainer = document.querySelector(".individualMailContainer");

        LOGI("linksCollector", "Sidebar DOM check", {
            loaderContainer:         !!loaderContainer,
            successPageContainer:    !!successPageContainer,
            individualMailContainer: !!individualMailContainer,
            loginFormContainer:      !!loginFormContainer,
        });

        if (!loaderContainer) {
            LOGE("linksCollector", "CRITICAL: .loaderContainer not found in DOM — sidebar not injected yet");
            return;
        }

        loaderContainer.style.display = "block"; const lcw1 = loaderContainer.closest(".container"); if (lcw1) lcw1.style.display = "block";
        if (loginFormContainer)      loginFormContainer.style.display      = "none";
        if (successPageContainer)    successPageContainer.style.display    = "none";
        if (editPageForm)            editPageForm.style.display            = "none";
        if (individualMailContainer) individualMailContainer.style.display = "none";

        const userData = JSON.parse(items.userData);
        const org      = (userData.organization || "").toLowerCase().trim();
        setTrustedOrcanosOrigin(userData.url);

        LOGI("linksCollector", "User org from storage", { org, url: userData.url });

        let itemsArrayLocal = [];
        let urls            = [];

        // ── Scan email body for Orcanos URLs ──────────────────────────────
        // Priority: .AO (open reading pane) → .aUU (split-pane) → document.body
        function collectOrcanosLinks(container, source) {
            if (!container) return;
            const anchors = Array.from(container.getElementsByTagName("a"));
            LOGI("linksCollector", `Scanning ${source}`, { anchorCount: anchors.length });
            anchors.forEach(a => {
                try {
                    if (!a.href) return;
                    const u = new URL(a.href);
                    // SECURITY v1.0.0.275: exact origin match — substring
                    // "orcanos.com" accepted look-alike hosts.
                    if (!isTrustedOrcanosUrl(u)) return;

                    // Extract the virtual-dir segment from pathname
                    // URL: https://app.orcanos.com/orcanosdemo/web/424/QPackItems/View?Item=DEFECT&ItemId=33592
                    // pathname = "/orcanosdemo/web/424/QPackItems/View"
                    // segments[1] = "orcanosdemo"
                    const virtualDir = (u.pathname.split("/")[1] || "").toLowerCase().trim();

                    LOGI("linksCollector", "Found orcanos.com link", {
                        href: a.href,
                        virtualDir,
                        org,
                        orgMatch: !org || virtualDir === org,
                        params: u.search,
                    });

                    // If org is known, only accept links from that org
                    if (org && virtualDir !== org) {
                        LOGW("linksCollector", "Skipping link — org mismatch", { virtualDir, org });
                        return;
                    }
                    if (!urls.includes(a.href)) urls.push(a.href);
                } catch (err) {
                    LOGW("linksCollector", "Skipping malformed href", { href: a.href, err: err.message });
                }
            });
        }

        const aoPane  = document.querySelector(".AO");
        const adnPane = document.querySelector(".adn");
        const adPane  = document.querySelector(".AD");   // Scheduled emails
        LOGI("linksCollector", "Reading pane check", { AO: !!aoPane, adn: !!adnPane, mailId });

        // ── Scope scan to the current message ────────────────────────────
        // .AO is a persistent accumulating container — Gmail appends every
        // opened email into it and never clears it between page navigations.
        // We MUST scope to the specific message matching the current mailId.
        //
        // Strategy 1: standard Gmail message container attributes
        // Strategy 2: .gs node whose child href contains the mailId
        // Strategy 3: last .a3s.aiL body in pane (least reliable but broadest)
        let activeMessageContainer = null;

        if (mailId) {
            activeMessageContainer =
                document.querySelector(`[data-legacy-message-id="${mailId}"]`) ||
                document.querySelector(`[data-message-id="${mailId}"]`)        ||
                document.querySelector(`[id="m_${mailId}"]`)                  ||
                null;

            // Strategy 2: find a .gs message node containing a link to this mailId
            if (!activeMessageContainer && aoPane) {
                const gsNodes = aoPane.querySelectorAll(".gs");
                for (const gs of gsNodes) {
                    if (gs.querySelector(`a[href*="${mailId}"]`)) {
                        activeMessageContainer = gs;
                        LOGI("linksCollector", "Found message via .gs href match", { mailId });
                        break;
                    }
                }
            }

            if (activeMessageContainer) {
                LOGI("linksCollector", "Scoped to current message via mailId", { mailId });
            } else {
                LOGW("linksCollector", "mailId scoping failed — using last body fallback", { mailId });
            }
        }

        if (activeMessageContainer) {
            collectOrcanosLinks(activeMessageContainer, `message[${mailId}]`);
        } else {
            // Strategy 3: last .a3s.aiL in any pane (including scheduled .AD)
            const allBodies = [
                ...(aoPane  ? Array.from(aoPane.querySelectorAll(".a3s.aiL"))  : []),
                ...(adnPane ? Array.from(adnPane.querySelectorAll(".a3s.aiL")) : []),
                ...(adPane  ? Array.from(adPane.querySelectorAll(".a3s.aiL"))  : []),
            ];
            const activeBody = allBodies.length > 0
                ? allBodies[allBodies.length - 1]
                : (aoPane || adnPane || adPane);
            if (activeBody) collectOrcanosLinks(activeBody, ".a3s.aiL (last)");
        }

        if (urls.length === 0) {
            LOGW("linksCollector", "No links in primary container — trying .aUU (split-pane layout)");
            document.querySelectorAll(".aUU").forEach((el, i) => collectOrcanosLinks(el, `.aUU[${i}]`));
        }

        if (urls.length === 0) {
            LOGW("linksCollector", "No links in .aUU — falling back to full document.body scan");
            collectOrcanosLinks(document.body, "document.body");
        }

        LOGI("linksCollector", "Orcanos URLs found after scan", { count: urls.length, urls });

        // ── Parse Item type and ItemId from each URL ──────────────────────
        // Also detect SignDocument URLs:
        //   https://app.orcanos.com/<org>/web/account/signdocument?ItemId=18449
        // These carry only ItemId (no Item/type param). We record them as
        // SignUrl on the matching newItemArray entry so showLinkData can render
        // the locked card with the correct e-sign URL even without an API
        // routing-state field. The sign URL is passed AS-IS to the button per spec.
        const signUrlMap     = {}; // itemId → sign URL (raw href from email)
        const downloadUrlMap = {}; // itemId → download URL (raw href from email)

        urls.forEach(href => {
            try {
                const u          = new URL(href);
                const pathLower  = u.pathname.toLowerCase();
                const isSign     = pathLower.includes("signdocument");
                const isDownload = pathLower.includes("downloadmailattachment");

                if (isSign) {
                    const itemId = u.searchParams.get("ItemId");
                    if (itemId) {
                        const id = String(itemId.trim());
                        signUrlMap[id] = href;
                        LOGI("linksCollector", "Found SignDocument URL", { href, itemId: id });
                    } else {
                        LOGW("linksCollector", "SignDocument URL missing ItemId", { href });
                    }
                    return; // sign URLs don't have Item/type — skip normal parsing
                }

                if (isDownload) {
                    const itemId = u.searchParams.get("ItemId");
                    if (itemId) {
                        const id = String(itemId.trim());
                        downloadUrlMap[id] = href;
                        LOGI("linksCollector", "Found DownloadMailAttachment URL", { href, itemId: id });
                    } else {
                        LOGW("linksCollector", "DownloadMailAttachment URL missing ItemId", { href });
                    }
                    return; // download URLs don't carry Item/type — skip normal parsing
                }

                const params = new URLSearchParams(u.search);
                const item   = params.get("Item");
                const itemId = params.get("ItemId");

                LOGI("linksCollector", "Parsing URL params", { href, item, itemId });

                if (item && itemId) {
                    const id = String(itemId.trim());
                    if (!itemsArrayLocal.includes(id)) {
                        itemsArrayLocal.push(id);
                        // Store the item-view URL so the "View in Orcanos" button works
                        newItemArray.push({ Item: item.trim(), ItemId: id, Url: href });
                        LOGI("linksCollector", "Added item to scan list", { Item: item.trim(), ItemId: id });
                    } else {
                        LOGW("linksCollector", "Duplicate ItemId — skipping", { id });
                    }
                } else {
                    LOGW("linksCollector", "URL missing Item or ItemId params", { href, item, itemId });
                }
            } catch (err) {
                LOGE("linksCollector", "Failed to parse URL", { href, err: err.message });
            }
        });

        // Attach any sign URLs to the matching newItemArray entries.
        // If an ItemId appears ONLY as a SignDocument URL (no QPackItems URL),
        // synthesise a minimal entry so the card is still rendered.
        Object.entries(signUrlMap).forEach(([id, signUrl]) => {
            const existing = newItemArray.find(d => String(d.ItemId) === id);
            if (existing) {
                existing.SignUrl = signUrl;
                LOGI("linksCollector", "Attached SignUrl to existing item", { id, signUrl });
            } else {
                // Sign-only entry: no QPackItems URL in this email.
                // We still need to fetch the record via the API so the card
                // shows name/status — push the id with a placeholder type.
                itemsArrayLocal.push(id);
                newItemArray.push({ Item: "", ItemId: id, SignUrl: signUrl });
                LOGI("linksCollector", "Sign-only item — added synthetic entry", { id, signUrl });
            }
        });

        // Attach any download URLs to the matching newItemArray entries.
        Object.entries(downloadUrlMap).forEach(([id, downloadUrl]) => {
            const existing = newItemArray.find(d => String(d.ItemId) === id);
            if (existing) {
                existing.DownloadUrl = downloadUrl;
                LOGI("linksCollector", "Attached DownloadUrl to existing item", { id, downloadUrl });
            } else {
                // Download-only entry — synthesise so the card is fetched and rendered
                itemsArrayLocal.push(id);
                newItemArray.push({ Item: "", ItemId: id, DownloadUrl: downloadUrl });
                LOGI("linksCollector", "Download-only item — added synthetic entry", { id, downloadUrl });
            }
        });

        LOGI("linksCollector", "Final item list to fetch", { itemsArrayLocal, newItemArray });
        callgetObjectApiFun(itemsArrayLocal, _scanToken);
    });
}

// ─── checkMailId ─────────────────────────────────────────────────────────
// Gmail hash patterns and the correct segment to use as the email ID:
//
//   Inbox:        #inbox/18f123abc456          → split[1] = email ID  ✓
//   Sent/All:     #sent/18f123abc456           → split[1] = email ID  ✓
//   Search:       #search/query/18f123abc456   → split[2] = email ID  ✓
//   Label/Tag:    #label/TagName/18f123abc456  → split[2] = email ID
//                 (split[1] = tag name — wrong, was the old bug)
//   Label list:   #label/TagName               → split[2] = undefined → ""
//
// Gmail email IDs are 16-character hex strings.  Tag names / folder names
// are human-readable words.  We use this to disambiguate: if split[1] starts
// with a known folder token OR the hash has 3+ segments, take the LAST segment
// as the email ID — but only when it looks like a hex ID (length >= 8, hex chars).
function checkMailId() {
    const hash    = window.location.hash;
    const prevId  = mailId;
    const parts   = hash.split("/");

    let candidate = "";

    if (hash.includes("#search")) {
        // #search/query/ID  or  #search/query/label/ID
        // The email ID is always the last segment
        candidate = parts[parts.length - 1] ?? "";
    } else if (parts.length >= 3) {
        // 3+ segments: #label/TagName/ID  or  #all/label/TagName/ID etc.
        // The email ID is the last segment
        candidate = parts[parts.length - 1] ?? "";
    } else {
        // 2 segments: #inbox/ID  #sent/ID  #all/ID  #starred/ID
        candidate = parts[1] ?? "";
    }

    // Validate: a real Gmail email ID is a 16-char hex string.
    // Folder/tag names are human words and won't match this pattern.
    // If the candidate doesn't look like an ID, treat mailId as empty
    // (user is on a list view, not reading an individual email).
    const looksLikeId = /^[0-9a-f]{8,}$/i.test(candidate.trim());
    mailId = looksLikeId ? candidate.trim() : "";

    LOGI("checkMailId", "Resolved mailId", {
        hash, parts, candidate, looksLikeId, mailId, changed: prevId !== mailId,
    });
}

// ─── buildCardHtml ────────────────────────────────────────────────────────
// Builds the HTML string for a single item record. Called both from the
// streaming path (one record at a time) and from showLinkData (cache hits).
// Returns null if the record should be skipped (IsSuccess=false or no Data).
function buildCardHtml(e) {
    if (!e.IsSuccess) {
        LOGW("buildCardHtml", "Skipping — IsSuccess=false", {
            id: e.Data?.Id, ErrorMessage: e.ErrorMessage ?? e.Message ?? "(none)",
        });
        return null;
    }
    if (!e.Data) {
        LOGW("buildCardHtml", "Skipping — Data is null", { raw: e });
        return null;
    }

    const fieldArray  = Array.isArray(e.Data.Field) ? e.Data.Field : [];
    const itemMeta    = newItemArray.find(d => String(d.ItemId) === String(e.Data.Id));
    const itemType    = itemMeta?.Item ?? "";
    const itemName    = fieldArray.find(f => f.Name === "Name")?.Text ?? "";
    const itemStatus  = fieldArray.find(f => f.Name === "Status")?.Text ?? "";

    const routingState   = fieldArray.find(f => f.Name === "Routing State")?.Text ?? "";
    const isInWork       = routingState.trim().toLowerCase() === "in work";
    const orcanosDrillUrl = itemMeta?.Url ?? "";
    const signDocUrl     = itemMeta?.SignUrl ?? "";
    const downloadUrl    = itemMeta?.DownloadUrl ?? "";
    const hasSignUrl     = !!signDocUrl;
    const hasDownloadUrl = !!downloadUrl;
    const isLocked       = isInWork || hasSignUrl;
    const badgeLabel     = isInWork ? "Routing: In Work" : "Pending e-Signature";

    LOGI("buildCardHtml", "Building card", { id: e.Data.Id, itemType, isLocked });

    if (isLocked) {
        return `<div class="mailBoxContainer mailBoxContainer--locked" data-locked="true">
            <div class="mailBox_inner mailBox_inner--locked">
                <div class="cardBody">
                    <div class="cardLine cardLine--id"><span class="cardTypeId">${escapeHtml(itemType)} - ${escapeHtml(e.Data.Id)}</span></div>
                    <div class="cardLine cardLine--name"><span class="cardName">${escapeHtml(itemName)}</span></div>
                    <div class="cardLine cardLine--status"><span class="cardStatusLabel">Status:</span><span class="cardStatusValue">${escapeHtml(itemStatus)}</span></div>
                    <div class="cardLine cardLine--badge"><span class="routingBadge__label">${badgeLabel}</span></div>
                </div>
                <div class="itemActionBtns">
                    <button class="itemActionBtn itemActionBtn--sign" title="e-Sign this record"
                        data-item-id="${escapeHtml(e.Data.Id)}" data-item-type="${escapeHtml(itemType)}" data-sign-url="${escapeHtml(safeOrcanosUrl(signDocUrl))}">
                        <span class="material-symbols-outlined">draw</span>
                    </button>
                    <button class="itemActionBtn itemActionBtn--view" title="Show in Orcanos" data-url="${escapeHtml(safeOrcanosUrl(orcanosDrillUrl))}">
                        <span class="material-symbols-outlined">open_in_new</span>
                    </button>
                </div>
            </div>
        </div>`;
    }

    const downloadBtnHtml = hasDownloadUrl
        ? `<button class="cardDownloadBtn" data-download-url="${escapeHtml(safeOrcanosUrl(downloadUrl))}" title="Download attached file">
               <span class="material-symbols-outlined">download</span> Download File
           </button>`
        : "";

    return `<div class="mailBoxContainer">
        <div class="mailBox_inner">
            <div class="cardBody">
                <div class="cardLine cardLine--id"><span class="cardTypeId">${escapeHtml(itemType)} - ${escapeHtml(e.Data.Id)}</span></div>
                <div class="cardLine cardLine--name"><span class="cardName">${escapeHtml(itemName)}</span></div>
                <div class="cardLine cardLine--status cardLine--status-download">
                    <span class="cardStatusLabel">Status:</span>
                    <span class="cardStatusValue">${escapeHtml(itemStatus)}</span>
                    ${downloadBtnHtml}
                </div>
            </div>
        </div>
    </div>`;
}

// ─── showLinkData ────────────────────────────────────────────────────────
// Used only by the cache-hit path. Builds all cards at once from cached data
// and wires events. The live-fetch path uses buildCardHtml + wireCardEvents
// directly to stream cards one-by-one as they arrive.
function showLinkData(linksData) {
    LOGI("showLinkData", "Rendering item list from cache", {
        totalItems:   linksData.length,
        ids:          linksData.map(e => e.Data?.Id),
    });

    const successPageContainer = document.querySelector(".successPageContainer");
    const policy               = getHTMLPolicy();
    const loaderContainer      = document.querySelector(".loaderContainer");
    const individualMailContainer = document.querySelector(".individualMailContainer");
    const menuNav              = document.querySelector(".menu-nav");

    document.querySelectorAll(".scrollHide").forEach(el => el.remove());

    const scrollDiv = document.createElement("div");
    scrollDiv.className = "scrollHide";

    linksData.forEach(e => {
        const html = buildCardHtml(e);
        if (!html) return;
        const wrapper = document.createElement("div");
        wrapper.innerHTML = policy.createHTML(html);
        const cardEl = wrapper.firstElementChild;
        if (cardEl) {
            scrollDiv.appendChild(cardEl);
            wireCardEvents(cardEl, linksData, loaderContainer, individualMailContainer, menuNav);
        }
    });

    successPageContainer?.appendChild(scrollDiv);
    LOGI("showLinkData", "Cache render complete", { rendered: scrollDiv.children.length });
}

// ─── showLinkData_LEGACY_UNUSED ──────────────────────────────────────────
// Original full implementation kept below for reference — superseded by
// buildCardHtml + wireCardEvents used in both streaming and cache paths.
function _showLinkData_legacy_unused(linksData) {
    const policy = getHTMLPolicy();
    document.querySelectorAll(".scrollHide").forEach(el => el.remove());
    const linksDataBox = document.createElement("div");
    /* FIX v35→v36 note preserved: e.Data.Field could be null for PRT items */
    const rows = linksData
        .filter(e => {
            if (!e.IsSuccess) {
                LOGW("showLinkData", "Skipping item — IsSuccess=false — full API record below", {
                    id:           e.Data?.Id,
                    IsSuccess:    e.IsSuccess,
                    ErrorMessage: e.ErrorMessage ?? e.Message ?? e.error ?? "(no error field)",
                    StatusCode:   e.StatusCode ?? e.HttpCode ?? "(none)",
                    rawData:      e.Data,
                    rawRecord:    e,
                });
                return false;
            }
            if (!e.Data) {
                LOGW("showLinkData", "Skipping item — Data is null/undefined", { raw: e });
                return false;
            }
            return true;
        })
        .map(e => {
            const fieldArray = Array.isArray(e.Data.Field) ? e.Data.Field : [];
            if (!Array.isArray(e.Data.Field)) {
                LOGW("showLinkData", "Item has no Field array — will render with empty name/status", {
                    id:        e.Data.Id,
                    fieldType: typeof e.Data.Field,
                    fieldVal:  e.Data.Field,
                });
            }

            const itemMeta = newItemArray.find(
                d => String(d.ItemId) === String(e.Data.Id)
            );
            const itemType = itemMeta?.Item ?? "";
            const itemName = fieldArray.find(f => f.Name === "Name")?.Text ?? "";
            const itemStatus = fieldArray.find(f => f.Name === "Status")?.Text ?? "";

            LOGI("showLinkData", "Rendering item card", {
                id: e.Data.Id, itemType, itemName, itemStatus,
            });

            // Locked-card conditions (either is sufficient):
            //   A) Routing State = "In Work"  — API field signals active routing
            //   B) Email body contains a SignDocument?ItemId= URL for this item
            //      — the record is awaiting e-signature regardless of routing field
            const routingState = fieldArray.find(
                f => f.Name === "Routing State"
            )?.Text ?? "";
            const isInWork = routingState.trim().toLowerCase() === "in work";

            // Find the original Orcanos URLs for this item from newItemArray
            const itemMeta2   = newItemArray.find(
                d => String(d.ItemId) === String(e.Data.Id)
            );
            const orcanosDrillUrl = itemMeta2?.Url ?? "";
            const signDocUrl      = itemMeta2?.SignUrl ?? "";     // from email body
            const downloadUrl     = itemMeta2?.DownloadUrl ?? ""; // from email body
            const hasSignUrl      = !!signDocUrl;
            const hasDownloadUrl  = !!downloadUrl;

            // Locked when routing is In Work OR a sign URL was found in the email
            const isLocked = isInWork || hasSignUrl;

            // Badge label reflects which trigger fired
            const badgeLabel = isInWork
                ? "Routing: In Work"
                : "Pending e-Signature";

            LOGI("showLinkData", "Lock state check", {
                id: e.Data.Id, routingState, isInWork, hasSignUrl, hasDownloadUrl, isLocked, signDocUrl, downloadUrl,
            });

            if (isLocked) {
                // ── Locked card: show action icons, no drill-down ──────────
                // e-sign button: use signDocUrl (from email) when available,
                // otherwise fall back to item-level stub (API endpoint TBD).
                return `<div class="mailBoxContainer mailBoxContainer--locked" data-locked="true">
                    <div class="mailBox_inner mailBox_inner--locked">
                        <div class="cardBody">
                            <div class="cardLine cardLine--id">
                                <span class="cardTypeId">${itemType} - ${e.Data.Id ?? ""}</span>
                            </div>
                            <div class="cardLine cardLine--name">
                                <span class="cardName">${itemName}</span>
                            </div>
                            <div class="cardLine cardLine--status">
                                <span class="cardStatusLabel">Status:</span>
                                <span class="cardStatusValue">${itemStatus}</span>
                            </div>
                            <div class="cardLine cardLine--badge">
                                <span class="routingBadge__label">${badgeLabel}</span>
                            </div>
                        </div>
                        <div class="itemActionBtns">
                            <button class="itemActionBtn itemActionBtn--sign"
                                    title="e-Sign this record"
                                    data-item-id="${e.Data.Id ?? ""}"
                                    data-item-type="${itemType}"
                                    data-sign-url="${signDocUrl}">
                                <span class="material-symbols-outlined">draw</span>
                            </button>
                            <button class="itemActionBtn itemActionBtn--view"
                                    title="Show in Orcanos"
                                    data-url="${orcanosDrillUrl}">
                                <span class="material-symbols-outlined">open_in_new</span>
                            </button>
                        </div>
                    </div>
                </div>`;
            }

            // ── Normal card: clickable, drill-down enabled ─────────────────
            // If a downloadmailattachment URL was found for this item in the email,
            // show a "Download File" button inline on the card alongside the status.
            const downloadBtnHtml = hasDownloadUrl
                ? `<button class="cardDownloadBtn"
                           data-download-url="${downloadUrl}"
                           title="Download attached file">
                       <span class="material-symbols-outlined">download</span>
                       Download File
                   </button>`
                : "";

            return `<div class="mailBoxContainer">
                <div class="mailBox_inner">
                    <div class="cardBody">
                        <div class="cardLine cardLine--id">
                            <span class="cardTypeId">${itemType} - ${e.Data.Id ?? ""}</span>
                        </div>
                        <div class="cardLine cardLine--name">
                            <span class="cardName">${itemName}</span>
                        </div>
                        <div class="cardLine cardLine--status cardLine--status-download">
                            <span class="cardStatusLabel">Status:</span>
                            <span class="cardStatusValue">${itemStatus}</span>
                            ${downloadBtnHtml}
                        </div>
                    </div>
                </div>
            </div>`;
        });

    LOGI("showLinkData", "Item cards built", { rendered: rows.length, of: linksData.length });

    linksDataBox.innerHTML = policy.createHTML(
        `<div class="scrollHide">${rows.join("")}</div>`
    );

    successPageContainer?.appendChild(linksDataBox);

    const loaderContainer     = document.querySelector(".loaderContainer");
    const individualMailContainer = document.querySelector(".individualMailContainer");
    const backBtn             = document.getElementById("backBtn");
    const menuNav             = document.querySelector(".menu-nav");

    // Wire action buttons on routing-locked cards (e-sign + view in Orcanos)
    document.querySelectorAll(".itemActionBtn--sign").forEach(btn => {
        btn.addEventListener("click", e => {
            e.stopPropagation();
            const itemId   = btn.dataset.itemId;
            const itemType = btn.dataset.itemType;
            const signUrl  = btn.dataset.signUrl;

            if (signUrl) {
                // Sign URL taken AS-IS from the email body per spec
                LOGI("eSignBtn", "Opening SignDocument URL from email", { itemId, itemType, signUrl });
                openExternal(safeOrcanosUrl(signUrl));
            } else {
                // Routing State = "In Work" lock — construct sign URL dynamically
                // from the user's server URL stored at login:
                //   [userData.url]/web/async/signdocument?ItemId=[itemId]
                // e.g. https://app.orcanos.com/orcanosdemotest/web/async/signdocument?ItemId=35105
                chrome.storage.local.get(["userData"], items => {
                    if (!items.userData) {
                        LOGE("eSignBtn", "No userData in storage — cannot construct sign URL");
                        return;
                    }
                    const userData  = JSON.parse(items.userData);
                    // userData.url is stored as base URL up to (not including) /web
                    const baseUrl   = userData.url.replace(/\/+$/, ""); // strip trailing slash
                    const builtUrl  = `${baseUrl}/web/async/signdocument?ItemId=${encodeURIComponent(itemId)}`;
                    LOGI("eSignBtn", "Opening constructed sign URL (Routing State = In Work)", {
                        itemId, itemType, baseUrl, builtUrl,
                    });
                    openExternal(builtUrl);
                });
            }
        });
    });

    document.querySelectorAll(".itemActionBtn--view").forEach(btn => {
        btn.addEventListener("click", e => {
            e.stopPropagation();
            const url = btn.dataset.url;
            LOGI("viewInOrcanosBtn", "View in Orcanos clicked", { url });
            openExternal(safeOrcanosUrl(url));
        });
    });

    // Wire Download File buttons on normal cards
    document.querySelectorAll(".cardDownloadBtn").forEach(btn => {
        btn.addEventListener("click", e => {
            e.stopPropagation(); // don't trigger the card's drill-down click
            const url = btn.dataset.downloadUrl;
            LOGI("cardDownloadBtn", "Download File clicked", { url });
            openExternal(safeOrcanosUrl(url));
        });
    });

    document.querySelectorAll(".mailBoxContainer").forEach((ele, index) => {
        // Skip routing-locked cards — they are handled by the action buttons above
        if (ele.dataset.locked === "true") return;

        ele.addEventListener("click", () => {
            LOGI("itemClick", "Work item selected from list", { index, itemId: linksData[index]?.Data?.Id });
            menuNav.style.display = "none";
            ele.closest(".successPageContainer").style.display = "none";
            loaderContainer.style.display = "block";

            chrome.storage.local.get(["userData"], async items => {
                const userloginData = JSON.parse(items.userData);
                singleLinkData = linksData[index].Data;
                const item_id    = singleLinkData.Id;
                const checkIdType = newItemArray.find(
                    d => String(d.ItemId) === String(item_id)
                )?.Item ?? "";

                LOGI("itemClick", "Fetching item detail", { item_id, checkIdType });

                if (checkIdType === "DEFECT") {
                    setObject.Defect_ID = item_id;
                } else {
                    setObject.Object_ID = item_id;
                }

                if (!(userloginData.username && userloginData.password && userloginData.url)) {
                    LOGE("itemClick", "Missing credentials — cannot fetch item detail");
                    return;
                }

                const credentials = {
                    username:  userloginData.username,
                    password:  userloginData.password,
                    url:       userloginData.url,
                    Item_id:   item_id,
                    Item_Type: checkIdType,
                };

                LOGI("itemClick", "Calling getdata API", { url: getDataApi, Item_id: item_id, Item_Type: checkIdType });

                try {
                    const res  = await fetch(getDataApi, {
                        method:  "POST",
                        headers: { "Content-Type": "application/json" },
                        body:    JSON.stringify(credentials),
                    });
                    const json = await res.json();
                    const data = { response: json, status: res.status };

                    LOGI("itemClick", "getdata API response", { httpStatus: res.status, httpCode: json?.data?.HttpCode, fieldCount: json?.data?.Data?.field?.length });

                    if (data.response.data.HttpCode === 200) {
                        editData = data.response.data.Data;
                        loaderContainer.style.display          = "none";
                        individualMailContainer.style.display  = "block";
                        backBtn.style.visibility                  = "visible";
                        menuNav.style.display                  = "block";
                        backHistory = backHistory.filter(i => i !== "individualMailContainer");
                        backHistory.push("individualMailContainer");
                        const captured = JSON.parse(items.userData);
                        LOGI("itemClick", "Rendering item detail view", { item_id });
                        showgetDataFu(editData.field, captured, item_id);
                    } else {
                        LOGE("itemClick", "getdata returned non-200 HttpCode", { HttpCode: data.response.data.HttpCode });
                    }
                } catch (err) {
                    LOGE("itemClick", "getdata fetch failed", { error: err.message });
                }
            });
        });
    });
}

// ─── showgetDataFu ───────────────────────────────────────────────────────
function showgetDataFu(editData, collectData, item_id) {
    traceScrollState("showgetDataFu-entry");
    LOGI("showgetDataFu", "Rendering item detail/view", { item_id, fieldCount: editData?.length });
    signLink    = "";
    disabledBtn = false;

    const policy = getHTMLPolicy(); // FIX v32→v33 RC-7

    // Determine lock/sign state from linksData or storeData
    const allRecords = [
        ...(Array.isArray(linksData) ? linksData : []),
        ...storeData.flat()
    ];
    allRecords.forEach(d => {
        if (String(d.Data.Id) === String(item_id)) {
            const lockStatus = newItemArray.find(
                m => String(m.ItemId) === String(item_id)
            )?.Item ?? "";
            disabledBtn = (lockStatus === "PROJECT");
        }
    });

    // Clear previous detail view
    document.querySelectorAll(".showData_inner").forEach(el => el.remove());

    let itemName = editData.find(f => f.title === "Name")?.Text ?? "";

    const showData_inner = document.createElement("div");
    showData_inner.classList.add("showData_inner");
    showData_inner.innerHTML = policy.createHTML(
        `<div class="userBox_inner">
            <div class="mailBoxImg"><img src="${userBoxImg}"></div>
            <div class="mailBoxTxt userInfo">
                <h4>${escapeHtml(itemName.substring(0, 45))}</h4>
            </div>
        </div>
        <div class="leadInfo_outer">
            <h5>Record Info</h5>
            <div class="leadInfo_actions">
                <button id="editBtn">Edit</button>
                <button id="signBtn">Sign</button>
                <button type="button" id="updateRecordBtn" title="Attach the latest email and its attachments to this record">Update</button>
            </div>
        </div>
        <div class="updateRecordPanel" id="updateRecordPanel" style="display:none;">
            <div class="updateRecordPanel__title">Attach to this record</div>
            <ul class="updateRecordPanel__list" id="updateRecordList"></ul>
            <div id="updateRecordStatus" class="addAssociateStatus"></div>
            <div class="updateRecordPanel__actions">
                <button type="button" id="updateRecordCancelBtn" class="updateRecordPanel__cancel">Cancel</button>
                <button type="button" id="updateRecordConfirmBtn" class="updateRecordPanel__confirm">Attach email</button>
            </div>
        </div>
        <div class="associate_outer" id="summarizeBtn">
            <div class="claudeIcon">
                <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" width="18" height="18" fill="currentColor">
                    <path d="M12 1.5L4.5 6.75v10.5L12 22.5l7.5-5.25V6.75L12 1.5zm0 2.1l5.7 3.99v7.82L12 19.4l-5.7-3.99V7.59L12 3.6z"/>
                </svg>
            </div>
            <h5>Summarize this record</h5>
        </div>
        <div class="aiSummaryBox" id="aiSummaryBox" style="display:none;">
            <div class="aiSummaryBox__content" id="aiSummaryContent"></div>
        </div>

        <div class="associate_outer" id="proposeActionsBtn" style="margin-top:8px;">
            <div class="claudeIcon">
                <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" width="18" height="18" fill="currentColor">
                    <path d="M12 1.5L4.5 6.75v10.5L12 22.5l7.5-5.25V6.75L12 1.5zm0 2.1l5.7 3.99v7.82L12 19.4l-5.7-3.99V7.59L12 3.6z"/>
                </svg>
            </div>
            <h5>Propose Actions</h5>
        </div>

        <div class="proposePanel" id="proposePanel" style="display:none;">
            <div class="proposePanel__selectors" id="proposePanelSelectors">
                <div class="proposePanel__label">Select project for proposed items:</div>
                <div class="aaSearchCombo" id="proposeProjectComboWrap">
                    <div class="aaComboTrigger" id="proposeProjectTrigger" tabindex="0">
                        <span class="aaComboDisplay" id="proposeProjectDisplay">Loading projects…</span>
                        <span class="material-symbols-outlined aaComboChevron">expand_more</span>
                    </div>
                    <div class="aaComboDropdown" id="proposeProjectDropdown">
                        <div class="msSearchWrap">
                            <input type="text" class="msSearchInput aaComboSearch" id="proposeProjectSearch" placeholder="🔍 Filter…" autocomplete="off">
                        </div>
                        <div class="msCheckList aaComboList" id="proposeProjectList"></div>
                    </div>
                    <select id="proposeProjectSelect" style="display:none;"></select>
                </div>
                <button class="proposePanel__generateBtn" id="proposeGenerateBtn">
                    <span class="material-symbols-outlined" style="font-size:15px;">auto_awesome</span>
                    Generate Proposals
                </button>
            </div>
            <div class="proposePanel__cards" id="proposeDraftCards" style="display:none;"></div>
        </div>
        <div class="viewTags_outer">
            <div class="viewTags_inner">
                <span class="material-symbols-outlined">open_in_new</span>
            </div>
            <h5 id="viewCrm">View in Orcanos</h5>
        </div>
        <div class="showDataContainer">
            ${(() => {
                const fields = editData.filter(e => e.type !== "html");
                const VISIBLE = 5;
                const visible = fields.slice(0, VISIBLE);
                const hidden  = fields.slice(VISIBLE);
                const renderField = (e, idx) => `
                    <div class="userDetails_outer_singleMail${idx >= VISIBLE ? " showData__extra" : ""}">
                        <div class="userDetailsImg">
                            <span class="material-symbols-outlined">info</span>
                        </div>
                        <div class="userDetailsTxt_singleMail">
                            <span class="fieldLabel">${escapeHtml(toTitleCase(e.title)) || "---"}</span>
                            <span class="fieldValue">${e.Text ? escapeHtml(e.Text.substring(0, 45)) : "---"}</span>
                        </div>
                    </div>`;
                return `
                    <div class="showData__fields" id="showDataFields">
                        ${fields.map((e, i) => renderField(e, i)).join("")}
                        ${hidden.length > 0 ? `
                        <button class="showMoreBtn" id="showMoreBtn">
                            <span class="showMoreBtn__label">Show ${hidden.length} more field${hidden.length > 1 ? "s" : ""}</span>
                            <span class="material-symbols-outlined showMoreBtn__icon">expand_more</span>
                        </button>` : ""}`;
            })()}
        </div>`
    );

    // Clear any previously rendered content before injecting new card view.
    // Without this, each card open appends to existing content, causing
    // scrollHeight to grow unboundedly and scroll to break intermittently.
    const showDataEl = document.querySelector(".showData");
    if (showDataEl) showDataEl.innerHTML = "";
    showDataEl?.appendChild(showData_inner);

    const editBtn = document.getElementById("editBtn");
    const signBtn = document.getElementById("signBtn");

    if (disabledBtn) {
        editBtn.disabled   = true;
        editBtn.style.color = "gray";
    } else {
        editBtn.disabled   = false;
        editBtn.style.color = "rgb(64, 126, 255)";
    }

    // Sign button
    document.querySelectorAll("a").forEach(a => {
        if (a.href.includes("SignDocument") && safeOrcanosUrl(a.href)) signLink = a.href;
    });

    if (signLink) {
        signBtn.style.display = "block";
        editBtn.style.display = "none";
        signBtn.addEventListener("click", () => openExternal(signLink));
    } else {
        signBtn.style.display = "none";
        editBtn.style.display = "block";
    }

    const individualMailContainer = document.querySelector(".individualMailContainer");
    const loaderContainer         = document.querySelector(".loaderContainer");

    editBtn.addEventListener("click", () => {
        individualMailContainer.style.display = "none";
        loaderContainer.style.display         = "block";
        createEditForm(editData);
    });

    // ── Update: attach latest email + its attachments to this record ──────
    const viewItemType = newItemArray.find(
        m => String(m.ItemId) === String(item_id) && m.Item
    )?.Item || editData?.type || "";
    wireUpdateRecordButton(item_id, viewItemType, disabledBtn);

    // ── Show More / Show Less fields toggle ───────────────────────────────
    const showMoreBtn    = document.getElementById("showMoreBtn");
    const showDataFields = document.getElementById("showDataFields");

    if (showMoreBtn && showDataFields) {
        showMoreBtn.addEventListener("click", () => {
            // Reveal hidden fields
            showDataFields.classList.add("showData__expanded");
            showMoreBtn.style.display = "none";

            // Append "Show less" as a native field row at the very bottom —
            // same DOM structure as every other field so the scroll container
            // measures it naturally with no height surprises.
            const existingLess = document.getElementById("showLessRow");
            if (!existingLess) {
                const lessRow = document.createElement("div");
                lessRow.className = "userDetails_outer_singleMail";
                lessRow.id = "showLessRow";
                lessRow.style.cursor = "pointer";
                lessRow.innerHTML = `
                    <div class="userDetailsImg">
                        <span class="material-symbols-outlined" style="color:#652AA5;font-size:20px;">expand_less</span>
                    </div>
                    <div class="userDetailsTxt_singleMail">
                        <span class="fieldLabel" style="color:#652AA5;font-weight:600;">Show less</span>
                    </div>`;
                lessRow.addEventListener("click", () => {
                    showDataFields.classList.remove("showData__expanded");
                    lessRow.remove();
                    showMoreBtn.style.display = "";
                });
                showDataFields.appendChild(lessRow);
                // Scroll the row into view so user can confirm it exists
            }
        });
    }

    // ── Summarize this record ─────────────────────────────────────────────
    const summarizeBtn    = document.getElementById("summarizeBtn");
    const aiSummaryBox    = document.getElementById("aiSummaryBox");
    const aiSummaryContent = document.getElementById("aiSummaryContent");

    if (summarizeBtn) {
        // Check if API key is set — disable button if not
        chrome.storage.local.get(["anthropicApiKey"], storage => {
            const hasKey = !!(storage.anthropicApiKey?.trim());
            if (!hasKey) {
                summarizeBtn.classList.add("associate_outer--disabled");
                summarizeBtn.title = "Set your Anthropic API key in Settings to use this feature";
            } else {
                summarizeBtn.title = "Generate an AI summary of this record";
            }

            summarizeBtn.addEventListener("click", async () => {
                if (!hasKey) return; // silently ignore if no key

                // Toggle: if summary already shown, hide it
                if (aiSummaryBox.style.display !== "none") {
                    aiSummaryBox.style.display = "none";
                    return;
                }

                // Show spinner while generating
                aiSummaryBox.style.display = "block";
                aiSummaryContent.innerHTML = `<div class="aiSummaryBox__spinner"></div>`;

                // Build field data payload — include all non-empty fields
                const fields = editData
                    .filter(e => e.type !== "html")
                    .map(e => ({ title: toTitleCase(e.title) || e.title, text: e.Text || "" }))
                    .filter(f => f.text.trim() && f.text !== "---");

                LOGI("summarizeRecord", "Requesting AI summary", { fieldCount: fields.length, item_id });

                chrome.runtime.sendMessage(
                    { type: "summarizeRecord", fields, maxWords: 30 },
                    response => {
                        if (chrome.runtime.lastError || !response?.ok) {
                            const err = chrome.runtime.lastError?.message || response?.error || "Unknown error";
                            LOGE("summarizeRecord", "Summary failed", { err });
                            aiSummaryContent.innerHTML = `<span class="aiSummaryBox__error">⚠ ${escapeHtml(err)}</span>`;
                            return;
                        }
                        LOGI("summarizeRecord", "Summary received", { length: response.summary.length });
                        aiSummaryContent.innerHTML = `
                            <div class="aiSummaryBox__label">
                                <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor">
                                    <path d="M12 1.5L4.5 6.75v10.5L12 22.5l7.5-5.25V6.75L12 1.5zm0 2.1l5.7 3.99v7.82L12 19.4l-5.7-3.99V7.59L12 3.6z"/>
                                </svg>
                                AI Summary
                            </div>
                            <div class="aiSummaryBox__text">${escapeHtml(response.summary)}</div>`;
                    }
                );
            });
        });
    }

    // ── Propose Actions ───────────────────────────────────────────────────
    const proposeActionsBtn = document.getElementById("proposeActionsBtn");

    if (proposeActionsBtn) {
        chrome.storage.local.get(["anthropicApiKey", "userData", "lastAASelection"], async storage => {
            const hasKey = !!(storage.anthropicApiKey?.trim());

            if (!hasKey) {
                proposeActionsBtn.classList.add("associate_outer--disabled");
                proposeActionsBtn.title = "Set your Anthropic API key in Settings to use this feature";
            } else {
                proposeActionsBtn.title = "Propose follow-up actions using AI";
            }

            // ── Toggle panel on button click ──────────────────────────────
            proposeActionsBtn.addEventListener("click", async () => {
                if (!hasKey) return;

                // Re-query elements fresh on every click — avoids stale
                // closure references if showgetDataFu re-rendered the panel
                const proposePanel       = document.getElementById("proposePanel");
                const proposeGenerateBtn = document.getElementById("proposeGenerateBtn");
                const proposeDraftCards  = document.getElementById("proposeDraftCards");
                if (!proposePanel) return;

                const isOpen = proposePanel.style.display !== "none";
                if (isOpen) {
                    proposePanel.style.display = "none";
                    return;
                }
                proposePanel.style.display = "block";

                // ── Wire project combobox ─────────────────────────────────
                const proposeProjectSelect = document.getElementById("proposeProjectSelect");
                const proposeTypeSelect    = document.getElementById("proposeTypeSelect");

                if (!proposeProjectSelect._wired) {
                    proposeProjectSelect._wired = true;

                    // Populate projects
                    const ud = storage.userData ? JSON.parse(storage.userData) : null;
                    if (!ud) return;

                    const projects = _projectsCache?.data
                        || await fetchAndPopulateProjects(ud.Id).catch(() => []);

                    const sortedProjects = [...(Array.isArray(projects) ? projects :
                        (_projectsCache?.data || []))]
                        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

                    // Build project options
                    proposeProjectSelect.innerHTML = `<option value="">— Select a project —</option>`;
                    sortedProjects.forEach(p => {
                        const opt = document.createElement("option");
                        opt.value = p.id;
                        opt.textContent = p.name;
                        proposeProjectSelect.appendChild(opt);
                    });

                    // Reset display text now that options are ready
                    const projDisplay = document.getElementById("proposeProjectDisplay");
                    if (projDisplay) projDisplay.textContent = "— Select a project —";

                    // Wire project combobox
                    wireAaCombo("proposeProjectTrigger", "proposeProjectDropdown", "proposeProjectSearch",
                        "proposeProjectList", "proposeProjectDisplay", proposeProjectSelect,
                        async (projectId) => {
                            // Pre-load item types into cache when project is selected
                            if (!_workItemsCache[projectId]) {
                                const types = await handleProjectSelection(projectId, ud.Id).catch(() => []);
                                _workItemsCache[projectId] = types || [];
                            }
                        }
                    );


                    // ── Restore last selection if available ───────────────
                    const last = storage.lastAASelection;
                    if (last?.projectId) {
                        const projectExists = [...proposeProjectSelect.options]
                            .some(o => o.value === last.projectId);
                        if (projectExists) {
                            proposeProjectSelect.value = last.projectId;
                            const selOpt = [...proposeProjectSelect.options]
                                .find(o => o.value === last.projectId);
                            document.getElementById("proposeProjectDisplay").textContent =
                                selOpt?.textContent || last.projectId;
                            const projTrigger = document.getElementById("proposeProjectTrigger");
                            if (projTrigger?._syncOptions) projTrigger._syncOptions();

                        }
                    }
                }
            });

                // Wire Generate button once per panel open
                if (proposeGenerateBtn && !proposeGenerateBtn._wired) {
                    proposeGenerateBtn._wired = true;
                    proposeGenerateBtn.addEventListener("click", async () => {
                        const pProjSel  = document.getElementById("proposeProjectSelect");
                        const pDraftCards = document.getElementById("proposeDraftCards");
                        const projectId    = pProjSel?.value;

                    if (!projectId) {
                        pDraftCards.style.display = "block";
                        pDraftCards.innerHTML =
                            `<div class="proposePanel__error">⚠ Please select a project first.</div>`;
                        return;
                    }

                    // Show spinner
                    pDraftCards.style.display = "block";
                    pDraftCards.innerHTML = `
                        <div class="proposePanel__generating">
                            <div class="aiSummaryBox__spinner"></div>
                            <span>Analysing record and email…</span>
                        </div>`;

                    // Build record context from editData fields
                    const recordContext = (Array.isArray(editData) ? editData : [])
                        .filter(f => f.Text && f.Text.trim() && f.Text !== "---")
                        .map(f => `${toTitleCase(f.title)}: ${f.Text}`)
                        .join("\n")
                        .substring(0, 1200);

                    // Get email body from current active email
                    let emailBody = "";
                    const bodyContainers = [
                        document.querySelector(`[data-legacy-message-id="${mailId}"]`),
                        document.querySelector(".AO .a3s.aiL:last-of-type"),
                        document.querySelector(".AO"),
                    ].filter(Boolean);
                    if (bodyContainers[0]) {
                        emailBody = (bodyContainers[0].innerText || "").trim().substring(0, 1200);
                    }

                    LOGI("proposeActions", "Sending propose request", {
                        projectId, recordFields: recordContext.length,
                    });

                    chrome.runtime.sendMessage(
                        { type: "proposeActions", recordContext, emailBody, count: 4 },
                        response => {
                            if (chrome.runtime.lastError || !response?.ok) {
                                const err = chrome.runtime.lastError?.message || response?.error || "Unknown error";
                                LOGE("proposeActions", "Proposal failed", { err });
                                pDraftCards.innerHTML =
                                    `<div class="proposePanel__error">⚠ ${escapeHtml(err)}</div>`;
                                return;
                            }

                            const actions = response.actions || [];
                            LOGI("proposeActions", "Proposals received", { count: actions.length });

                            if (!actions.length) {
                                pDraftCards.innerHTML =
                                    `<div class="proposePanel__error">No proposals returned. Try again.</div>`;
                                return;
                            }

                            // ── Snapshot available item types for this project ──
                            const availableTypes = [...(_workItemsCache[projectId] || [])]
                                .sort((a, b) => a.label.localeCompare(b.label));

                            // ── Render draft cards ───────────────────────────
                            pDraftCards.innerHTML = `
                                <div class="proposePanel__cardHeader">
                                    <span class="material-symbols-outlined" style="font-size:14px;color:#652AA5;">auto_awesome</span>
                                    Proposed Actions in <em>${escapeHtml(pProjSel.options[pProjSel.selectedIndex]?.textContent)}</em>
                                </div>
                                ${actions.map((a, i) => `
                                <div class="proposeDraftCard" id="draftCard_${i}">
                                    <div class="proposeDraftCard__tag">Proposed</div>
                                    <div class="proposeDraftCard__title">${escapeHtml(a.title)}</div>
                                    <div class="proposeDraftCard__desc">${escapeHtml(a.description)}</div>
                                    <div class="proposeDraftCard__typeRow">
                                        <span class="proposeDraftCard__typeLabel">Record Type</span>
                                        <div class="aaSearchCombo" id="cardTypeWrap_${i}">
                                            <div class="aaComboTrigger proposeDraftCard__typeTrigger" id="cardTypeTrigger_${i}" tabindex="0">
                                                <span class="aaComboDisplay" id="cardTypeDisplay_${i}">-- Select a type --</span>
                                                <span class="material-symbols-outlined aaComboChevron" style="font-size:16px;">expand_more</span>
                                            </div>
                                            <div class="aaComboDropdown" id="cardTypeDropdown_${i}">
                                                <div class="msSearchWrap">
                                                    <input type="text" class="msSearchInput aaComboSearch" id="cardTypeSearch_${i}" placeholder="\uD83D\uDD0D Filter\u2026" autocomplete="off">
                                                </div>
                                                <div class="msCheckList aaComboList" id="cardTypeList_${i}"></div>
                                            </div>
                                            <select id="cardTypeSelect_${i}" style="display:none;">
                                                ${availableTypes.map(t => `<option value="${escapeHtml(t.code)}">${escapeHtml(t.label)}</option>`).join("")}
                                            </select>
                                        </div>
                                    </div>
                                    <button class="proposeDraftCard__createBtn" id="draftCreate_${i}"
                                        data-title="${escapeHtml(a.title)}"
                                        data-desc="${escapeHtml(a.description)}"
                                        data-project="${escapeHtml(projectId)}"
                                        disabled>
                                        <span class="material-symbols-outlined" style="font-size:14px;">add_circle</span>
                                        Create
                                    </button>
                                </div>`).join("")}`;

                            // Wire per-card type comboboxes and Create buttons
                            actions.forEach((_, i) => {
                                const cardTypeSelect = document.getElementById(`cardTypeSelect_${i}`);
                                const btn = document.getElementById(`draftCreate_${i}`);
                                if (cardTypeSelect) {
                                    wireAaCombo(
                                        `cardTypeTrigger_${i}`, `cardTypeDropdown_${i}`,
                                        `cardTypeSearch_${i}`, `cardTypeList_${i}`,
                                        `cardTypeDisplay_${i}`, cardTypeSelect,
                                        (val) => { if (btn) btn.disabled = !val; }
                                    );
                                }
                                if (!btn) return;
                                btn.addEventListener("click", async () => {
                                    const cardSel      = document.getElementById(`cardTypeSelect_${i}`);
                                    const cardTypeCode  = cardSel?.value;
                                    const cardTypeLabel = cardSel?.options[cardSel?.selectedIndex]?.textContent?.trim() || "";
                                    if (!cardTypeCode) return;
                                    btn.disabled = true;
                                    btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:14px;">hourglass_empty</span> Creating…`;
                                    chrome.storage.local.get(["userData"], async storageItems => {
                                        if (!storageItems.userData) {
                                            btn.disabled = false; btn.textContent = "Error: not logged in"; return;
                                        }
                                        const ud = JSON.parse(storageItems.userData);
                                        try {
                                            const createRes = await fetch(createItemApi, {
                                                method: "POST",
                                                headers: { "Content-Type": "application/json" },
                                                body: JSON.stringify({
                                                    username: ud.username, password: ud.password, url: ud.url,
                                                    projectId: btn.dataset.project,
                                                    itemType:  cardTypeLabel,
                                                    itemName:  btn.dataset.title,
                                                    description: btn.dataset.desc,
                                                }),
                                            });
                                            const createJson = await createRes.json();
                                            if (createRes.ok && createJson.itemId) {
                                                LOGI("proposeActions", "Draft created", { itemId: createJson.itemId, cardTypeLabel });
                                                const card = document.getElementById(`draftCard_${i}`);
                                                if (card) {
                                                    card.classList.add("proposeDraftCard--created");
                                                    card.querySelector(".proposeDraftCard__tag").textContent = `#${createJson.itemId}`;
                                                    btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:14px;color:#3d723d;">check_circle</span> Created`;
                                                    btn.style.background = "#e8f5e8"; btn.style.color = "#3d723d"; btn.style.borderColor = "#3d723d";
                                                }
                                                // ── Save to recent items ──────────────────────
                                                saveRecentItem(
                                                    createJson.itemId,
                                                    cardTypeCode,
                                                    `${cardTypeCode}-${createJson.itemId}`,
                                                    btn.dataset.title,
                                                    ""   // URL not available at create time; Priority 3 construction will handle it
                                                );
                                            } else {
                                                btn.disabled = false;
                                                btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:14px;">add_circle</span> Retry`;
                                                LOGE("proposeActions", "Create failed", createJson);
                                            }
                                        } catch (err) {
                                            btn.disabled = false;
                                            btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:14px;">add_circle</span> Retry`;
                                            LOGE("proposeActions", "Create error", { error: err.message });
                                        }
                                    });
                                });
                            });
                        }
                    );
                });
            }
        });
    }

    // FIX v32→v33 RC-9: `viewCrm` was used as an undeclared variable (implicit
    // global via id="viewCrm"). In strict ES module mode this throws ReferenceError.
    // Now explicitly queried from the DOM.
    //
    // FIX v1.0.0.103: The old handler re-scanned .AO anchors to find the item URL.
    // This failed for Add & Associate items (no Orcanos link in the email body).
    // New priority order:
    //   1. newItemArray[item_id].Url  — set by linksCollector for email items
    //                                   and by Add & Associate for synthetic cards
    //   2. Construct from userData.url + itemType + itemId (always works)
    //   3. .AO anchor scan (legacy fallback — kept for edge cases)
    const viewCrmEl = document.getElementById("viewCrm");
    if (viewCrmEl) {
        viewCrmEl.addEventListener("click", () => {
            // Priority 1: URL already stored in newItemArray (email card path)
            const itemMeta = newItemArray.find(d => String(d.ItemId) === String(item_id));
            if (itemMeta?.Url) {
                LOGI("viewCrm", "Opening item URL from newItemArray", { url: itemMeta.Url });
                openExternal(safeOrcanosUrl(itemMeta.Url));
                return;
            }

            // Priority 2: URL stored in recentItems (recent item path)
            chrome.storage.local.get(["recentItems", "userData"], items => {
                const recentList = Array.isArray(items.recentItems) ? items.recentItems : [];
                const recentEntry = recentList.find(r => String(r.itemId) === String(item_id));
                if (recentEntry?.itemUrl) {
                    LOGI("viewCrm", "Opening item URL from recentItems", { url: recentEntry.itemUrl });
                    openExternal(safeOrcanosUrl(recentEntry.itemUrl));
                    return;
                }

                // Priority 3: Construct URL from credentials + project cache
                if (items.userData) {
                    const ud       = JSON.parse(items.userData);
                    const itemType = itemMeta?.Item ?? recentEntry?.itemType ?? "";
                    let fbVerId = "";
                    const allCachedProjects = _projectsCache?.data || [];
                    outerLoop: for (const proj of allCachedProjects) {
                        for (const ver of (proj.versions || [])) {
                            if (!ver.isLock) { fbVerId = ver.verId; break outerLoop; }
                        }
                    }
                    const built = fbVerId
                        ? `${ud.url.replace(/\/+$/, "")}/web/${fbVerId}/items/view?Item=${itemType}&ItemId=${item_id}`
                        : `${ud.url.replace(/\/+$/, "")}/web/items/view?Item=${itemType}&ItemId=${item_id}`;
                    LOGI("viewCrm", "Opening constructed item URL", { url: built, fbVerId, itemType, item_id });
                    openExternal(built);
                    return;
                }

                // Priority 4: Legacy .AO anchor scan fallback
                LOGW("viewCrm", "No userData — falling back to .AO anchor scan");
                const aoPane = document.querySelector(".AO");
                if (!aoPane) return;
                const anchors = Array.from(aoPane.getElementsByTagName("a"));
                anchors.forEach(a => {
                    try {
                        const params = new URLSearchParams(new URL(a.href).search);
                        if (params.get("Item") && params.get("ItemId")) {
                            if (String(params.get("ItemId").trim()) === String(item_id)) {
                                openExternal(safeOrcanosUrl(a.href));
                            }
                        }
                    } catch (_) {}
                });
            });
        });
    }
}

// ─── createEditForm ──────────────────────────────────────────────────────
// Field types createEditForm knows how to render — anything else is skipped.
const EDIT_FORM_TYPES = new Set(["date", "text", "combobox", "numeric", "number", "multiline", "multiSelect", "checkBox"]);

function createEditForm(selectedData) {
    LOGI("createEditForm", "Opening edit form", { fieldCount: selectedData?.length });
    // Diagnostic: surface fields the form can't render (otherwise they vanish silently)
    const skippedFields = (selectedData || [])
        .filter(f => !EDIT_FORM_TYPES.has(f.type))
        .map(f => `${f.title} (${f.type})`);
    if (skippedFields.length) LOGW("createEditForm", "Fields not shown in edit form — unsupported type", { skippedFields });
    backHistory = backHistory.filter(i => i !== "editPageForm");
    backHistory.push("editPageForm");

    const policy     = getHTMLPolicy(); // FIX v32→v33 RC-7
    const editPageForm   = document.querySelector(".editPageForm");
    const loaderContainer= document.querySelector(".loaderContainer");
    const editPageBtn    = document.querySelector("#editPageBtn");

    // editPageForm uses display:flex (flex-column layout with scrollable fields
    // and pinned Submit footer). Setting display:block here would collapse the
    // layout and kill scrolling — must use flex to match the CSS.
    if (editPageForm)    editPageForm.style.display    = "block";
    if (editPageBtn)     editPageBtn.style.display     = "block";
    setTimeout(() => traceScrollState("edit-form-shown"), 300);
    if (loaderContainer) loaderContainer.style.display = "none";

    // Hide the .container wrapper so it doesn't consume flex space
    const containerWrapper = document.querySelector(".container");
    if (containerWrapper) containerWrapper.style.display = "none";

    document.querySelectorAll(".individualMailInner").forEach(el => el.remove());

    const editDataBox = document.createElement("div");
    editDataBox.innerHTML = policy.createHTML(
        `<div class="dFlex individualMailInner">
            <form class="contactInfoContainer">
            ${selectedData.map((e, index) => {
                let finalElem = "";
                let dateVal   = "";

                if (e.type === "date" && e.Text && e.Text.includes("-")) {
                    const parts = e.Text.split("-");
                    dateVal = `${parts[2]}-${parts[1]}-${parts[0]}`;
                }

                if (e.type === "date") {
                    finalElem += `<div class="searchformfld">
                        <input type="date" class="inputTextFields textFields ${escapeHtml(e.ws_edit_col_name)}"
                            id="${escapeHtml(e.ws_edit_col_name)}" name="textFields"
                            value="${e.Text && dateVal ? escapeHtml(dateVal) : ""}">
                        <label for="textFields">${escapeHtml(toTitleCase(e.title))}</label>
                    </div>`;
                }

                if (e.type === "text") {
                    finalElem += `<div class="searchformfld">
                        <input type="text" class="inputTextFields textFields ${escapeHtml(e.ws_edit_col_name)}"
                            id="${escapeHtml(e.ws_edit_col_name)}" name="textFields"
                            value="${escapeHtml(e.Text)}">
                        <label for="textFields">${escapeHtml(toTitleCase(e.title))}</label>
                    </div>`;
                }

                if (e.type === "combobox") {
                    // Sort options A→Z by label, keep current value pre-selected
                    const sortedOpts = [...(e.val || [])].sort((a, b) =>
                        (a.label || "").localeCompare(b.label || "", undefined, { sensitivity: "base" })
                    );
                    const useCode    = e.ws_edit_col_name === "customer_id" ||
                                       e.ws_edit_col_name === "site_id";
                    const currentVal = e.Text ?? "";

                    finalElem += `<div class="salutationDropdown cbSearchContainer" id="cbWrap_${escapeHtml(e.ws_edit_col_name)}">
                        <label>${escapeHtml(toTitleCase(e.title))}</label>
                        <div class="cbTrigger" tabindex="0"
                            data-field="${escapeHtml(e.ws_edit_col_name)}"
                            data-value="${escapeHtml(useCode ? (sortedOpts.find(o => o.label === currentVal)?.code ?? "") : currentVal)}">
                            <span class="cbDisplay">${escapeHtml(currentVal) || "— select —"}</span>
                            <span class="material-symbols-outlined cbChevron">expand_more</span>
                        </div>
                        <div class="cbDropdown" id="cbDrop_${escapeHtml(e.ws_edit_col_name)}">
                            <div class="msSearchWrap">
                                <input type="text" class="msSearchInput cbSearchInput"
                                    placeholder="🔍 Type to filter…"
                                    autocomplete="off">
                            </div>
                            <div class="msCheckList cbOptionList">
                                <div class="cbOption" data-value="" data-label="— select —">
                                    <em style="color:#aaa">— select —</em>
                                </div>
                                ${sortedOpts.map(opt => {
                                    const val  = useCode ? opt.code : opt.label;
                                    const sel  = opt.label === currentVal ? "cbOptionSelected" : "";
                                    return `<div class="cbOption ${sel}" data-value="${escapeHtml(val)}" data-label="${escapeHtml(opt.label)}">
                                        ${escapeHtml(opt.label)}
                                    </div>`;
                                }).join("")}
                            </div>
                        </div>
                        <input type="hidden"
                            class="salutation simpleDrodownData ${escapeHtml(e.ws_edit_col_name)}"
                            id="${escapeHtml(e.ws_edit_col_name)}"
                            value="${escapeHtml(useCode ? (sortedOpts.find(o => o.label === currentVal)?.code ?? "") : currentVal)}">
                    </div>`;
                }

                // Numeric fields (e.g. E.E. effort estimation) — were silently
                // dropped because no branch rendered them. "number" is accepted
                // too: the API docs list both names.
                if (e.type === "numeric" || e.type === "number") {
                    finalElem += `<div class="searchformfld">
                        <input type="number" step="any" class="inputTextFields textFields ${escapeHtml(e.ws_edit_col_name)}"
                            id="${escapeHtml(e.ws_edit_col_name)}" name="textFields"
                            value="${escapeHtml(e.Text)}">
                        <label for="textFields">${escapeHtml(toTitleCase(e.title))}</label>
                    </div>`;
                }

                if (e.type === "multiline") {
                    finalElem += `<div class="searchformfld textareaBox">
                        <textarea class="textFields multilineTextFields ${escapeHtml(e.ws_edit_col_name)}"
                            id="${escapeHtml(e.ws_edit_col_name)}" name="textFields" rows="4">${escapeHtml(e.Text)}</textarea>
                        <label for="textFields">${escapeHtml(toTitleCase(e.title))}</label>
                    </div>`;
                }

                if (e.type === "multiSelect" || e.type === "checkBox") {
                    // Sort options A→Z by label
                    const sortedOpts = [...(e.val || [])].sort((a, b) =>
                        (a.label || "").localeCompare(b.label || "", undefined, { sensitivity: "base" })
                    );
                    const selectedVals = (e.Text ?? "").split(",").map(s => s.trim()).filter(Boolean);

                    finalElem += `<div class="multiDropdownContainer" id="mdc_${escapeHtml(e.ws_edit_col_name)}">
                        <label>${escapeHtml(toTitleCase(e.title))}</label>
                        <div class="customCombobox">
                            <input type="text" id="inputCheckbox${index}"
                                class="${escapeHtml(e.ws_edit_col_name)} msSelectedDisplay"
                                data-field="${escapeHtml(e.ws_edit_col_name)}"
                                value="${escapeHtml(selectedVals.join(", "))}"
                                readonly
                                placeholder="— select —">
                            <span class="material-symbols-outlined">expand_more</span>
                        </div>
                        <div class="optionsContainer divOptions checkBoxContainer_outer multiLineOnChange"
                            id="${escapeHtml(e.ws_edit_col_name)}">
                            <div class="msSearchWrap">
                                <input type="text"
                                    class="msSearchInput"
                                    placeholder="🔍 Type to filter…"
                                    autocomplete="off">
                            </div>
                            <div class="msCheckList">
                            ${sortedOpts.map(opt => {
                                const useLabel = e.ws_edit_col_name.startsWith("CS");
                                const val      = useLabel ? opt.label : opt.code;
                                const checked  = selectedVals.includes(val) ? "checked" : "";
                                return `<div class="checkBox_inner">
                                    <input type="checkbox"
                                        class="${escapeHtml(e.ws_edit_col_name)}_checked"
                                        name="${escapeHtml(e.ws_edit_col_name)}"
                                        id="${escapeHtml(e.ws_edit_col_name)}"
                                        value="${escapeHtml(val)}" ${checked}>
                                    <label>${escapeHtml(opt.label)}</label>
                                </div>`;
                            }).join("")}
                            </div>
                        </div>
                    </div>`;
                }

                return finalElem;
            }).join("")}
            </form>
        </div>`
    );

    // Rescue the submit button BEFORE clearing __fields — innerHTML="" destroys it.
    const editFieldsWrapper = editPageForm?.querySelector(".editPageForm__fields");
    const editBtnEl = editPageForm?.querySelector("#editPageBtn")
                   || document.getElementById("editPageBtn");
    if (editBtnEl) editPageForm?.appendChild(editBtnEl); // park it on editPageForm temporarily

    // Now safe to clear accumulated content from previous card opens
    if (editFieldsWrapper) editFieldsWrapper.innerHTML = "";

    // Append new fields
    editFieldsWrapper?.appendChild(editDataBox);

    // Append submit button as last child of editDataBox —
    // same element, re-parented into the new fields list so it scrolls naturally
    if (editDataBox && editBtnEl) {
        editDataBox.appendChild(editBtnEl);
        editBtnEl.style.display = "block";
        editBtnEl.style.width   = "100%";
        editBtnEl.style.margin  = "16px 0 0 0";
    }

    // ── Field change listeners ────────────────────────────────────────────
    document.querySelectorAll(".inputTextFields").forEach(el => {
        el.addEventListener("change", e => {
            if (e.target.id.startsWith("CS")) {
                const base = e.target.id.split("_")[0];
                const meta = selectedData.find(i => i.ws_add_col_name?.startsWith("CS"));
                setObject = { ...setObject, [meta?.ws_add_col_name]: meta?.title,
                    [`${base}_value`]: e.target.value };
            } else {
                setObject = { ...setObject, [e.target.id]: e.target.value };
            }
        });
    });

    document.querySelectorAll(".simpleDrodownData").forEach(el => {
        el.addEventListener("change", e => {
            const id   = e.target.id;
            const base = id.split("_")[0];
            const meta = selectedData.find(i => i.ws_add_col_name === id);
            if (id.startsWith("CS")) {
                setObject = { ...setObject, [meta?.ws_add_col_name]: meta?.title,
                    [`${base}_value`]: e.target.value };
            } else {
                setObject = { ...setObject, [id]: e.target.value };
            }
        });
    });

    // ── Searchable combobox wire-up ───────────────────────────────────────
    document.querySelectorAll(".cbSearchContainer").forEach(wrap => {
        const trigger    = wrap.querySelector(".cbTrigger");
        const dropdown   = wrap.querySelector(".cbDropdown");
        const searchInp  = wrap.querySelector(".cbSearchInput");
        const optionList = wrap.querySelector(".cbOptionList");
        const hiddenInp  = wrap.querySelector(".simpleDrodownData");
        const displayEl  = wrap.querySelector(".cbDisplay");
        if (!trigger || !dropdown || !hiddenInp) return;

        // Toggle open/close on trigger click
        trigger.addEventListener("click", () => {
            const isOpen = dropdown.classList.contains("cbOpen");
            // Close all other open dropdowns first
            document.querySelectorAll(".cbDropdown.cbOpen").forEach(d => d.classList.remove("cbOpen"));
            if (!isOpen) {
                dropdown.classList.add("cbOpen");
                requestAnimationFrame(() => searchInp?.focus());
            }
        });

        // Keyboard: open on Enter/Space, close on Escape
        trigger.addEventListener("keydown", e => {
            if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                trigger.click();
            } else if (e.key === "Escape") {
                dropdown.classList.remove("cbOpen");
                trigger.focus();
            }
        });

        // Filter options as user types
        searchInp?.addEventListener("input", () => {
            const q = searchInp.value.toLowerCase().trim();
            optionList?.querySelectorAll(".cbOption").forEach(opt => {
                const label = (opt.dataset.label || "").toLowerCase();
                opt.style.display = label.includes(q) ? "" : "none";
            });
        });

        // Prevent search input click from bubbling to document close handler
        searchInp?.addEventListener("click", e => e.stopPropagation());

        // Select an option
        optionList?.querySelectorAll(".cbOption").forEach(opt => {
            opt.addEventListener("click", () => {
                const val   = opt.dataset.value || "";
                const label = opt.dataset.label || "";

                // Update display and hidden input
                displayEl.textContent    = label || "— select —";
                hiddenInp.value          = val;
                trigger.dataset.value    = val;

                // Highlight selected
                optionList.querySelectorAll(".cbOption").forEach(o =>
                    o.classList.remove("cbOptionSelected"));
                opt.classList.add("cbOptionSelected");

                // Fire change event so simpleDrodownData listener updates setObject
                hiddenInp.dispatchEvent(new Event("change", { bubbles: true }));

                // Close dropdown, reset search
                dropdown.classList.remove("cbOpen");
                if (searchInp) { searchInp.value = ""; }
                optionList.querySelectorAll(".cbOption").forEach(o =>
                    o.style.display = "");
            });
        });
    });

    // Close any open combobox when clicking outside
    document.addEventListener("click", e => {
        if (!e.target.closest(".cbSearchContainer")) {
            document.querySelectorAll(".cbDropdown.cbOpen").forEach(d =>
                d.classList.remove("cbOpen"));
        }
    }, { capture: true });

    document.querySelectorAll(".multilineTextFields").forEach(el => {
        el.addEventListener("change", e => {
            const id   = e.target.id;
            const base = id.split("_")[0];
            const meta = selectedData.find(i => i.ws_add_col_name === id);
            if (id.startsWith("CS")) {
                setObject = { ...setObject, [meta?.ws_add_col_name]: meta?.title,
                    [`${base}_value`]: e.target.value };
            } else {
                setObject = { ...setObject, [id]: e.target.value };
            }
        });
    });

    document.querySelectorAll(".multiLineOnChange").forEach(el => {
        el.addEventListener("change", e => {
            const id   = e.target.id;
            const base = id.split("_")[0];
            const meta = selectedData.find(i => i.ws_add_col_name === id);
            let vals   = "";
            let labels = [];
            document.querySelectorAll(`.${id}_checked`).forEach(cb => {
                if (cb.checked) {
                    vals += `${cb.value},`;
                    labels.push(cb.closest(".checkBox_inner")?.querySelector("label")?.textContent?.trim() || cb.value);
                }
            });
            // Update the read-only display input with selected labels (A–Z already sorted in DOM)
            const mdc = el.closest(".multiDropdownContainer");
            const displayInput = mdc?.querySelector(".msSelectedDisplay");
            if (displayInput) displayInput.value = labels.join(", ");
            if (id.startsWith("CS")) {
                setObject = { ...setObject, [meta?.ws_add_col_name]: meta?.title,
                    [`${base}_value`]: vals };
            } else {
                setObject = { ...setObject, [id]: vals };
            }
        });
    });

    // ── Auto-focus search input when any multi-select dropdown opens ──────
    // Works for both custom cbDropdown and library-based optionsContainer dropdowns
    const msObserver = new MutationObserver(mutations => {
        for (const m of mutations) {
            if (m.type === "attributes" && m.attributeName === "class") {
                const el = m.target;
                if (el.classList.contains("cbOpen") || el.classList.contains("active")) {
                    const search = el.querySelector(".cbSearchInput, .msSearchInput");
                    if (search) requestAnimationFrame(() => search.focus());
                }
            }
            if (m.type === "attributes" && m.attributeName === "style") {
                const el = m.target;
                if (el.classList.contains("optionsContainer") &&
                    el.style.display !== "none" && el.offsetHeight > 0) {
                    const search = el.querySelector(".msSearchInput");
                    if (search) requestAnimationFrame(() => search.focus());
                }
            }
        }
    });
    document.querySelectorAll(".cbDropdown, .optionsContainer").forEach(el => {
        msObserver.observe(el, { attributes: true });
    });

    // ── Multi-select dropdown: click-toggle (not hover), auto-focus search ──
    // Close all open optionsContainers when clicking outside
    document.addEventListener("click", e => {
        if (!e.target.closest(".multiDropdownContainer")) {
            document.querySelectorAll(".optionsContainer.divOptions--open")
                .forEach(d => d.classList.remove("divOptions--open"));
        }
    }, { capture: true });

    document.querySelectorAll(".multiDropdownContainer").forEach(mdc => {
        const trigger = mdc.querySelector(".customCombobox");
        const opts    = mdc.querySelector(".optionsContainer");
        const search  = mdc.querySelector(".msSearchInput");
        if (!trigger || !opts) return;

        // Initially hidden
        opts.classList.remove("divOptions--open");

        trigger.addEventListener("click", e => {
            e.stopPropagation();
            const isOpen = opts.classList.contains("divOptions--open");
            // Close all others first
            document.querySelectorAll(".optionsContainer.divOptions--open")
                .forEach(d => d.classList.remove("divOptions--open"));
            if (!isOpen) {
                opts.classList.add("divOptions--open");
                // Bug 1: auto-focus search input
                requestAnimationFrame(() => search?.focus());
            }
        });
    });

    // ── Search/filter within each multi-select dropdown ───────────────────
    document.querySelectorAll(".msSearchInput").forEach(searchInput => {
        searchInput.addEventListener("input", () => {
            const query    = searchInput.value.toLowerCase().trim();
            const checkList = searchInput.closest(".optionsContainer")?.querySelector(".msCheckList");
            if (!checkList) return;
            checkList.querySelectorAll(".checkBox_inner").forEach(item => {
                const label = item.querySelector("label")?.textContent?.toLowerCase() || "";
                item.style.display = label.includes(query) ? "" : "none";
            });
        });
        // Prevent dropdown from closing when clicking inside the search input
        searchInput.addEventListener("click", e => e.stopPropagation());
    });

    const optCollector = {};
    document.querySelectorAll(".optionsContainer").forEach(el => {
        el.addEventListener("click", e => {
            const mdc = e.target.closest(".multiDropdownContainer");
            const inp = mdc?.querySelector(".msSelectedDisplay");
            if (!inp) return;
            const fieldId = inp.dataset.field;
            if (!fieldId) return;
            if (!optCollector[fieldId]) optCollector[fieldId] = [];
            const label = e.target.closest(".checkBox_inner")?.querySelector("label")?.textContent?.trim();
            if (!label) return;
            if (e.target.checked) {
                if (!optCollector[fieldId].includes(label)) optCollector[fieldId].push(label);
            } else {
                const idx = optCollector[fieldId].indexOf(label);
                if (idx > -1) optCollector[fieldId].splice(idx, 1);
            }
            inp.value = optCollector[fieldId].join(", ");
        });
    });
}

// ─── Init ─────────────────────────────────────────────────────────────────
// FIX v32→v33 RC-1: FirstTimePageLoad() previously only called checkMailId()
// + EmailItemFunction(). It never called loginPopup(), so the sidebar HTML
// was never injected on page-load when hidePage=show. Every subsequent DOM
// lookup (loaderContainer, etc.) returned null and crashed silently.
// Fix: call loginPopup() unconditionally — it guards against double-injection
// via the checkDynamicData.length check inside it.
async function FirstTimePageLoad() {
    LOGI("FirstTimePageLoad", "Page load detected", { readyState: document.readyState, hash: window.location.hash });
    checkMailId();
    LOGI("FirstTimePageLoad", "Calling loginPopup()");
    await loginPopup();
    LOGI("FirstTimePageLoad", "loginPopup() complete — starting email list observer");
    startEmailListObserver();
}

if (document.readyState === "complete") {
    chrome.storage.local.get(["hidePage"], items => {
        LOGI("init", "Document already complete", { hidePage: items.hidePage });
        // Show on fresh install (undefined) or when explicitly set to "show".
        // Only stay hidden when the user has explicitly closed it ("hide").
        if (items.hidePage !== "hide") FirstTimePageLoad();
    });
} else {
    window.addEventListener("load", () => {
        chrome.storage.local.get(["hidePage"], items => {
            LOGI("init", "Document load event fired", { hidePage: items.hidePage });
            if (items.hidePage !== "hide") FirstTimePageLoad();
        });
    });
}

// ─── loginPopup ──────────────────────────────────────────────────────────
async function loginPopup() {
    LOGI("loginPopup", "Called");
    const bodyContainer        = document.querySelector(".aqk");
    const gmailheaderContainer = document.querySelector("header")?.children[1];
    const checkDynamicData     = document.querySelectorAll(".headerContainer");

    LOGI("loginPopup", "Gmail DOM anchors", {
        bodyContainer:         !!bodyContainer,
        gmailheaderContainer:  !!gmailheaderContainer,
        sidebarAlreadyInjected: checkDynamicData.length,
    });

    try {
        const policy = getHTMLPolicy();

        function loginFormFun() {
            LOGI("loginFormFun", "Injecting sidebar HTML into Gmail DOM");
            const headernode = document.createElement("div");
            gmailheaderContainer.lastElementChild.parentNode.insertBefore(
                headernode, gmailheaderContainer.lastElementChild.nextSibling
            );

            const loginform = document.createElement("div");
            loginform.classList.add("currentPage");
            loginform.style.backgroundColor = "#FFFFFF";
            loginform.style.width = "290px";
            loginform.style.minWidth = "290px";

            // If Gmail's sidebar container is too narrow (icon-strip only mode,
            // non-split layout), fix the panel to the right edge of the viewport
            // so it always occupies the correct amount of screen space.
            const sidebarWidth = bodyContainer ? bodyContainer.getBoundingClientRect().width : 0;
            if (sidebarWidth < 200) {
                // Measure the Gmail toolbar bottom to start the panel below it,
                // matching how Zoho CRM positions its sidebar panel.
                const gmailToolbar = document.querySelector("header") ||
                                     document.querySelector(".gb_2d") ||
                                     document.querySelector("[role='banner']");
                const toolbarBottom = gmailToolbar
                    ? Math.round(gmailToolbar.getBoundingClientRect().bottom)
                    : 0;
                loginform.style.position   = "fixed";
                loginform.style.top        = toolbarBottom + "px";
                loginform.style.right      = "0";
                loginform.style.height     = `calc(100vh - ${toolbarBottom}px)`;
                loginform.style.zIndex     = "9999";
                loginform.style.boxShadow  = "-4px 0 16px rgba(0,0,0,0.18)";
                LOGI("loginFormFun", "Sidebar too narrow — using fixed overlay mode", { sidebarWidth, toolbarBottom });
            }

            // Also force white on Gmail's sidebar wrapper so no grey bleeds through
            if (bodyContainer) {
                bodyContainer.style.backgroundColor = "#FFFFFF";
                bodyContainer.style.overflow = "visible";
                bodyContainer.style.margin   = "0";
                bodyContainer.style.padding  = "0";
                // Also reset the parent container which Gmail may have given margin-top
                const bqParent = bodyContainer.parentElement;
                if (bqParent) {
                    bqParent.style.marginTop = "0";
                    bqParent.style.paddingTop = "0";
                }
            }
            loginform.innerHTML = policy.createHTML(`
                <html>
                <head>
                    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200">
                    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@48,400,0,0">
                    <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/habibmhamadi/multi-select-tag/dist/css/multi-select-tag.css">
                </head>
                <body>
                <div class="container">
                    <div class="loaderContainer">
                        <div class="loader_outer">
                            <img src="${chrome.runtime.getURL('assets/ajaxloader.gif')}"
                                 alt="Loading…" style="width:48px;height:48px;">
                        </div>
                    </div>
                </div>
                <div class="headerContainer">
                    <div class="dFlex">
                        <button id="backBtn">
                            <span class="material-symbols-outlined">keyboard_backspace</span>
                        </button>
                        <img src="${chrome.runtime.getURL('assets/orcanos-logo-purple.png')}"
                             class="headerLogo" alt="Orcanos" title="Orcanos">
                    </div>
                    <div class="dFlex">
                        <div class="menu-nav">
                            <div class="dropdown-container">
                                <div class="three-dots">
                                    <span class="material-symbols-outlined">more_vert</span>
                                </div>
                                <div class="dropdown">
                                    <button type="button" class="dropdownMenu" id="settings"><span class="material-symbols-outlined">settings</span>Settings</button>
                                    <button type="button" class="dropdownMenu" id="searchRecords" disabled><span class="material-symbols-outlined">search</span>Search records</button>
                                    <button type="button" class="dropdownMenu" id="refreshBtn"><span class="material-symbols-outlined">refresh</span>Refresh</button>
                                    <button type="button" class="dropdownMenu" id="manageAddOn" disabled><span class="material-symbols-outlined">extension</span>Manage add-on</button>
                                </div>
                            </div>
                        </div>
                        <button id="recentItemsBtn" title="Recent Records">
                            <span class="material-symbols-outlined">history</span>
                            <span class="recentBadge" id="recentBadge"></span>
                        </button>
                        <div class="recentDropdown" id="recentDropdown">
                            <div class="recentDropdown__header">Recent Records</div>
                            <ul class="recentDropdown__list" id="recentDropdownList">
                                <li class="recentDropdown__empty">No recent items found</li>
                            </ul>
                        </div>
                        <button id="refreshIconBtn" title="Refresh">
                            <span class="material-symbols-outlined">refresh</span>
                        </button>
                        <button id="closeBtn">
                            <span class="material-symbols-outlined">close</span>
                        </button>
                    </div>
                </div>
                <div class="container_one loginFormContainer">
                    <div class="logoContainer">
                        <img src="https://resizeimagedrag.s3.ap-south-1.amazonaws.com/Orcanoslogo.png">
                    </div>
                    <div class="loginContainer">
                        <form>
                            <label for="url">Orcanos URL</label>
                            <div class="passwordBox">
                                <div class="inputFieldsContainer">
                                    <span class="material-symbols-outlined"
                                        style="font-size:20px;color:#652AA5;margin-right:5px;flex-shrink:0;">language</span>
                                </div>
                                <input class="inputFields" type="text" id="url" name="url"
                                    placeholder="https://app.orcanos.com/yourorg"
                                    autocomplete="url" spellcheck="false">
                            </div>
                            <label for="username">Username</label>
                            <div class="passwordBox">
                                <div class="inputFieldsContainer">
                                    <img class="formIcons"
                                        src="https://resizeimagedrag.s3.ap-south-1.amazonaws.com/user.png">
                                </div>
                                <input class="inputFields" type="text" id="username" name="Login">
                            </div>
                            <label for="pwd">Password</label>
                            <div class="passwordBox">
                                <div class="inputFieldsContainer">
                                    <img class="formIcons"
                                        src="https://resizeimagedrag.s3.ap-south-1.amazonaws.com/unlock.png">
                                </div>
                                <input class="inputFields" type="password" id="pwd" name="pwd">
                                <div id="showPass">
                                    <img id="eyeIcon"
                                        src="https://resizeimagedrag.s3.ap-south-1.amazonaws.com/hide.png">
                                </div>
                            </div>
                            <button id="submitBtn">Submit</button>
                        </form>
                        <span id="errorSpan"></span>
                    </div>
                </div>
                <div class="container_one tryAgainContainer">
                    <div class="tryAgain">
                        <img src="https://resizeimagedrag.s3.ap-south-1.amazonaws.com/Sad_Orcanos.png">
                    </div>
                    <h2>Ooops, sorry we could not recognize your credentials. Please try again.</h2>
                    <button id="tryAgainBtn">Try Again</button>
                </div>
                <div class="container blankSuccessPage">
                    <div class="gmailImgContainer">
                        <div class="gmailImg">
                            <img src="https://cdn.dribbble.com/users/78433/screenshots/10905315/media/213b6ea7ee6ea9906d990b918927cb1d.png?compress=1&resize=400x300&vertical=center">
                        </div>
                        <div class="blankMess">To get started select an email to process the data</div>
                    </div>
                    <!-- Add & Associate panel — shown only when no Orcanos items found -->
                    <div class="addAssociatePanel" style="display:none;">
                        <div class="addAssociateEmpty">
                            <div class="addAssociateEmpty__icon">
                                <span class="material-symbols-outlined">mail</span>
                            </div>
                            <p class="addAssociateEmpty__title">No linked items yet</p>
                            <p class="addAssociateMsg">This email isn't associated with any Orcanos record. Create one or link an existing record.</p>
                        </div>
                        <div class="addAssociateField">
                            <label class="aaLabel">Project</label>
                            <div class="aaSearchCombo" id="projectComboWrap">
                                <div class="aaComboTrigger" id="projectComboTrigger" tabindex="0">
                                    <span class="aaComboDisplay" id="projectComboDisplay">Loading projects…</span>
                                    <span class="material-symbols-outlined aaComboChevron">expand_more</span>
                                </div>
                                <div class="aaComboDropdown" id="projectComboDropdown">
                                    <div class="msSearchWrap">
                                        <input type="text" class="msSearchInput aaComboSearch" id="projectComboSearch" placeholder="🔍 Type to filter…" autocomplete="off">
                                    </div>
                                    <div class="msCheckList aaComboList" id="projectComboList"></div>
                                </div>
                                <select id="projectSelect" class="aaSelect" style="display:none;">
                                    <option value="">Loading projects...</option>
                                </select>
                            </div>
                        </div>
                        <div class="addAssociateField" id="itemTypeField" style="display:none;">
                            <label class="aaLabel">Record type</label>
                            <div class="aaSearchCombo" id="itemTypeComboWrap">
                                <div class="aaComboTrigger" id="itemTypeComboTrigger" tabindex="0">
                                    <span class="aaComboDisplay" id="itemTypeComboDisplay">— Select a record type —</span>
                                    <span class="material-symbols-outlined aaComboChevron">expand_more</span>
                                </div>
                                <div class="aaComboDropdown" id="itemTypeComboDropdown">
                                    <div class="msSearchWrap">
                                        <input type="text" class="msSearchInput aaComboSearch" id="itemTypeComboSearch" placeholder="🔍 Type to filter…" autocomplete="off">
                                    </div>
                                    <div class="msCheckList aaComboList" id="itemTypeComboList"></div>
                                </div>
                                <select id="itemTypeSelect" class="aaSelect" style="display:none;">
                                    <option value="">Select item type...</option>
                                </select>
                            </div>
                        </div>
                        <button id="addAssociateBtn" class="addAssociateBtn" style="display:none;">
                            <span class="material-symbols-outlined">add_link</span>
                            Add &amp; Associate
                        </button>
                        <div class="aaOrDivider"><span>or</span></div>
                        <button id="clipAddBtn" class="addAssociateBtn clipAddBtn" style="display:none;">
                            <span class="material-symbols-outlined">content_paste</span>
                            Clip &amp; Add
                        </button>
                        <!-- Clip & Add subpanel — shown after clipboard is read -->
                        <div id="clipAddPanel" class="clipAddPanel" style="display:none;">
                            <div class="clipAddField">
                                <label class="aaLabel">Suggested Title</label>
                                <div class="clipTitleWrapper">
                                    <input id="clipTitleInput" class="clipTitleInput"
                                           type="text" placeholder="Generating title…" />
                                    <span id="clipTitleSpinner"
                                          class="material-symbols-outlined clipTitleSpinner"
                                          style="display:none;">progress_activity</span>
                                </div>
                            </div>
                            <button id="clipAddConfirmBtn" class="addAssociateBtn clipAddConfirmBtn">
                                <span class="material-symbols-outlined">add_task</span>
                                Create Record
                            </button>
                        </div>

                        <!-- Propose Actions from email (no Orcanos items found) -->
                        <button id="emailProposeBtn" class="addAssociateBtn emailProposeBtn" style="display:none;">
                            <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" style="flex-shrink:0;">
                                <path d="M12 1.5L4.5 6.75v10.5L12 22.5l7.5-5.25V6.75L12 1.5zm0 2.1l5.7 3.99v7.82L12 19.4l-5.7-3.99V7.59L12 3.6z"/>
                            </svg>
                            Propose Actions
                        </button>

                        <!-- Update Existing Record -->
                        <button id="updateExistingBtn" class="addAssociateBtn updateExistingBtn">
                            <span class="material-symbols-outlined">upload_file</span>
                            Update existing record
                        </button>
                        <div id="updateExistingPanel" class="updateExistingPanel" style="display:none;">
                            <div class="clipAddField">
                                <label class="aaLabel">Orcanos Work Item ID</label>
                                <input id="updateWiIdInput" class="clipTitleInput updateWiIdInput"
                                       type="number" min="1" placeholder="Enter WI ID (e.g. 12345)" />
                            </div>
                            <div id="updateExistingStatus" class="addAssociateStatus" style="display:none;"></div>
                            <button id="updateExistingConfirmBtn" class="addAssociateBtn updateExistingConfirmBtn">
                                <span class="material-symbols-outlined">cloud_upload</span>
                                Attach Email &amp; Files to WI
                            </button>
                        </div>
                        <div id="emailProposePanel" class="proposePanel" style="display:none;">
                            <div class="proposePanel__selectors">
                                <div class="proposePanel__label">Select project for proposed items:</div>
                                <div class="aaSearchCombo" id="emailProposeProjectWrap">
                                    <div class="aaComboTrigger" id="emailProposeProjectTrigger" tabindex="0">
                                        <span class="aaComboDisplay" id="emailProposeProjectDisplay">Loading projects…</span>
                                        <span class="material-symbols-outlined aaComboChevron">expand_more</span>
                                    </div>
                                    <div class="aaComboDropdown" id="emailProposeProjectDropdown">
                                        <div class="msSearchWrap">
                                            <input type="text" class="msSearchInput aaComboSearch" id="emailProposeProjectSearch" placeholder="🔍 Filter…" autocomplete="off">
                                        </div>
                                        <div class="msCheckList aaComboList" id="emailProposeProjectList"></div>
                                    </div>
                                    <select id="emailProposeProjectSelect" style="display:none;"></select>
                                </div>
                                <button class="proposePanel__generateBtn" id="emailProposeGenerateBtn">
                                    <span class="material-symbols-outlined" style="font-size:15px;">auto_awesome</span>
                                    Generate Proposals
                                </button>
                            </div>
                            <div class="proposePanel__cards" id="emailProposeDraftCards" style="display:none;"></div>
                        </div>
                        <div id="addAssociateStatus" class="addAssociateStatus"></div>
                    </div>
                </div>
                <div class="successPageContainer"></div>
                <div class="container settingsPageContainer">
                    <h2 class="settingsTitle">Settings</h2>
                    <div class="settingsSectionLabel">Account</div>
                    <div class="userDetails_outer settingsCard">
                        <div class="userDetails_inner">
                            <div class="userDetailsIcon">
                                <span class="material-symbols-outlined">person</span>
                            </div>
                            <div><h5>Logged in as</h5><h4 id="userId"></h4></div>
                        </div>
                        <div class="userDetails_inner">
                            <div class="userDetailsIcon">
                                <span class="material-symbols-outlined">corporate_fare</span>
                            </div>
                            <div>
                                <h5>Organization</h5>
                                <h4 id="currOrganisation"></h4>
                            </div>
                        </div>
                    </div>
                    <div class="apiKeySection">
                        <label class="apiKeyLabel" for="anthropicApiKeyInput">Anthropic API key</label>
                        <span class="apiKeyHint">Used for Clip &amp; Add AI titles</span>
                        <div class="apiKeyInputWrapper">
                            <input id="anthropicApiKeyInput" class="apiKeyInput"
                                   type="password" placeholder="sk-ant-…" autocomplete="off" />
                            <button id="apiKeyToggleBtn" class="apiKeyToggleBtn" title="Show/hide" aria-label="Show or hide key">
                                <span class="material-symbols-outlined">visibility</span>
                            </button>
                        </div>
                        <button id="apiKeySaveBtn" class="apiKeySaveBtn">Save key</button>
                        <p id="apiKeyStatus" class="apiKeyStatus"></p>
                    </div>
                    <div class="settingsSectionLabel">Support</div>
                    <div class="otherOptions settingsCard">
                        <button type="button" id="getHelpBtn">
                            <span class="material-symbols-outlined">help</span>Get help
                        </button>
                        <button type="button" id="feedBack">
                            <span class="material-symbols-outlined">chat_bubble</span>Give feedback
                        </button>
                        <button type="button" id="logoutBtn">
                            <span class="material-symbols-outlined">logout</span>Log out
                        </button>
                    </div>
                    <div class="versionBar">
                        <span class="versionPill" title="Installed version">v${chrome.runtime.getManifest().version}</span>
                        <a id="releaseNotesLink" class="releaseNotesLink" href="#" title="See what changed in each release">
                            <span class="material-symbols-outlined">new_releases</span>What's new
                        </a>
                    </div>
                </div>
                <div class="individualMailContainer">
                    <div class="showData"></div>
                </div>
                <div class="editPageForm">
                    <div class="editPageForm__fields">
                        <h5>Record Info</h5>
                    </div>
                    <div class="editPageForm__footer">
                        <button id="editPageBtn">Submit</button>
                    </div>
                    <div class="submitOverlay" id="submitOverlay">
                        <div class="submitOverlay__spinner"></div>
                        <div class="submitOverlay__msg" id="submitOverlayMsg"></div>
                    </div>
                </div>
                <div class="alertBox"></div>
                </body>
                </html>
            `);

            bodyContainer.lastElementChild.parentNode.insertBefore(
                loginform, bodyContainer.lastElementChild.nextSibling
            );
            LOGI("loginFormFun", "Sidebar HTML injected successfully");

            // ── Pre-fill URL from last login if available ─────────────────
            chrome.storage.local.get(["lastLoginUrl", "userData"], prefillItems => {
                const urlInput = document.getElementById("url");
                if (!urlInput) return;
                if (prefillItems.userData) {
                    // Already logged in — restore URL from active session
                    try {
                        urlInput.value = JSON.parse(prefillItems.userData).url || "";
                    } catch (_) {}
                } else if (prefillItems.lastLoginUrl) {
                    urlInput.value = prefillItems.lastLoginUrl;
                }
            });
            const showPass             = document.getElementById("showPass");
            const eyeIcon              = document.getElementById("eyeIcon");
            const closeBtn             = document.getElementById("closeBtn");
            const tryAgainContainer    = document.querySelector(".tryAgainContainer");
            const loginFormContainer   = document.querySelector(".loginFormContainer");
            const loaderContainer      = document.querySelector(".loaderContainer");
            const blankSuccessPage     = document.querySelector(".blankSuccessPage");
            const successPageContainer = document.querySelector(".successPageContainer");
            const settingsPageContainer= document.querySelector(".settingsPageContainer");
            const individualMailContainer = document.querySelector(".individualMailContainer");
            const menuNav              = document.querySelector(".menu-nav");
            const backBtn              = document.getElementById("backBtn");
            const refreshBtn           = document.getElementById("refreshBtn");
            const refreshIconBtn       = document.getElementById("refreshIconBtn");
            const recentItemsBtn       = document.getElementById("recentItemsBtn");
            const recentDropdown       = document.getElementById("recentDropdown");
            const recentDropdownList   = document.getElementById("recentDropdownList");
            const settings             = document.getElementById("settings");
            const getHelpBtn           = document.getElementById("getHelpBtn");
            const feedBack             = document.getElementById("feedBack");
            const logoutBtn            = document.getElementById("logoutBtn");
            const editPageForm         = document.querySelector(".editPageForm");
            const editPageBtn          = document.querySelector("#editPageBtn");

            // Settings
            settings.addEventListener("click", () => {
                chrome.storage.local.get(["userData", "anthropicApiKey"], items => {
                    const d = JSON.parse(items.userData);
                    document.getElementById("currOrganisation").innerText = d.organization;
                    document.getElementById("userId").innerText           = d.username;

                    // Pre-fill API key field (masked) if already saved
                    const keyInput = document.getElementById("anthropicApiKeyInput");
                    if (keyInput) keyInput.value = items.anthropicApiKey || "";
                    const keyStatus = document.getElementById("apiKeyStatus");
                    if (keyStatus) {
                        keyStatus.textContent = items.anthropicApiKey
                            ? "✓ API key saved"
                            : "";
                        keyStatus.className = "apiKeyStatus" + (items.anthropicApiKey ? " apiKeyStatus--ok" : "");
                    }
                });
                loginFormContainer.style.display      = "none";
                settingsPageContainer.style.display   = "block";
                tryAgainContainer.style.display       = "none";
                successPageContainer.style.display    = "none";
                blankSuccessPage.style.display        = "none";
                individualMailContainer.style.display = "none";
                editPageForm.style.display            = "none";
                editPageBtn.style.display             = "none";
                backBtn.style.visibility                 = "visible";
                // Snapshot the currently visible page so the back button
                // can restore it. When opening Settings from the initial
                // blank state, backHistory is empty and there is nothing to
                // return to — we detect what is actually visible now and
                // push it first so it becomes the "previous page".
                const visiblePageCls = (() => {
                    if (blankSuccessPage?.style.display       === "block") return "blankSuccessPage";
                    if (successPageContainer?.style.display   === "block") return "successPageContainer";
                    if (individualMailContainer?.style.display=== "block") return "individualMailContainer";
                    if (editPageForm?.style.display           === "block")  return "editPageForm";
                    return "blankSuccessPage"; // safe default
                })();
                // Only push if not already the last entry (avoid duplicates)
                const lastEntry = backHistory[backHistory.length - 1];
                if (lastEntry !== visiblePageCls && lastEntry !== "settingsPageContainer") {
                    backHistory.push(visiblePageCls);
                } else if (backHistory.length === 0) {
                    backHistory.push(visiblePageCls);
                }

                backHistory = backHistory.filter(i => i !== "settingsPageContainer");
                backHistory.push("settingsPageContainer");

                // ── API key Save button ───────────────────────────────────
                const apiKeySaveBtn = document.getElementById("apiKeySaveBtn");
                if (apiKeySaveBtn) {
                    // Clone to remove any prior listener (settings can open multiple times)
                    const fresh = apiKeySaveBtn.cloneNode(true);
                    apiKeySaveBtn.parentNode.replaceChild(fresh, apiKeySaveBtn);
                    fresh.addEventListener("click", () => {
                        const keyInput  = document.getElementById("anthropicApiKeyInput");
                        const keyStatus = document.getElementById("apiKeyStatus");
                        const key       = keyInput?.value?.trim() || "";
                        if (!key) {
                            chrome.storage.local.remove(["anthropicApiKey"]);
                            if (keyStatus) { keyStatus.textContent = "Key cleared."; keyStatus.className = "apiKeyStatus"; }
                            return;
                        }
                        chrome.storage.local.set({ anthropicApiKey: key }, () => {
                            LOGI("settings", "Anthropic API key saved");
                            if (keyStatus) { keyStatus.textContent = "✓ API key saved"; keyStatus.className = "apiKeyStatus apiKeyStatus--ok"; }
                            // Re-init panels that gate on API key
                            if (typeof initEmailProposePanel === 'function') initEmailProposePanel();
                            if (typeof initUpdateExistingPanel === 'function') initUpdateExistingPanel();
                            // Toggle panel off and on to fully reload the UI
                            setTimeout(() => {
                                chrome.runtime.sendMessage("toggle").catch(() => {});
                                setTimeout(() => chrome.runtime.sendMessage("toggle").catch(() => {}), 400);
                            }, 1000);
                        });
                    });
                }

                // ── Show/hide toggle ──────────────────────────────────────
                const toggleBtn = document.getElementById("apiKeyToggleBtn");
                if (toggleBtn) {
                    const freshToggle = toggleBtn.cloneNode(true);
                    toggleBtn.parentNode.replaceChild(freshToggle, toggleBtn);
                    freshToggle.addEventListener("click", () => {
                        const keyInput = document.getElementById("anthropicApiKeyInput");
                        if (!keyInput) return;
                        const isHidden = keyInput.type === "password";
                        keyInput.type  = isHidden ? "text" : "password";
                        freshToggle.querySelector(".material-symbols-outlined").textContent =
                            isHidden ? "visibility_off" : "visibility";
                    });
                }
            });

            // Back
            backBtn.addEventListener("click", () => {
                const uniq       = [...new Set(backHistory)];
                const last       = uniq[uniq.length - 1];
                const secondLast = uniq[uniq.length - 2];
                const currPage   = document.querySelector(`.${last}`);
                const prevPage   = document.querySelector(`.${secondLast}`);

                LOGI("backBtn", "Back pressed", { last, secondLast, uniq });
                setTimeout(() => traceScrollState("backBtn"), 300);

                if (uniq.length === 0) return;

                // Hide the current page
                if (currPage) currPage.style.display = "none";

                // ── Returning from Settings ───────────────────────────────
                // Settings is an overlay — going back just restores whatever
                // was visible before opening Settings. Never re-scan the email.
                if (last === "settingsPageContainer") {
                    if (prevPage) prevPage.style.display = "block";
                    // If returning to the blank/home state, ensure the panel
                    // looks correct (no stale cards visible)
                    if (secondLast === "blankSuccessPage" || !secondLast) {
                        blankSuccessPage.style.display = "block";
                    }
                    backHistory.pop();
                    const remaining = [...new Set(backHistory)];
                    if (remaining.length <= 1 ||
                        remaining[remaining.length - 1] === "blankSuccessPage" ||
                        remaining[remaining.length - 1] === "successPageContainer") {
                        backBtn.style.visibility = "hidden";
                    }
                    menuNav.style.display = "block";
                    return;
                }

                // ── Standard back navigation ──────────────────────────────
                if (secondLast === "successPageContainer" ||
                    secondLast === "blankSuccessPage") {
                    backBtn.style.visibility  = "hidden";
                    menuNav.style.display  = "block";
                    if (prevPage) prevPage.style.display = "block";
                    linksCollector();
                } else {
                    if (individualMailContainer.style.display === "block") {
                        successPageContainer.style.display = "block";
                    }
                    if (prevPage) prevPage.style.display = "block";
                }

                backHistory.pop();

                const remaining = [...new Set(backHistory)];
																				   
																				 
																
                if (remaining.length <= 1) {
                    backBtn.style.visibility = "hidden";
                    menuNav.style.display = "block";
					 
                }
            });

            // Refresh (dropdown menu item — preserved)
            refreshBtn.addEventListener("click", () => {
                backBtn.style.visibility = "hidden";
                storeData = [];
                _projectsCache  = null;
                _workItemsCache = {};

                linksCollector();
            });

            // Refresh (header quick-access icon button)
            refreshIconBtn.addEventListener("click", () => {
                LOGI("refreshIconBtn", "Quick refresh triggered from header");
                backBtn.style.visibility = "hidden";
                storeData = [];
                _projectsCache  = null;
                _workItemsCache = {};

                linksCollector();
            });

            // ── Recent Records button ─────────────────────────────────────
            function renderRecentDropdown() {
                chrome.storage.local.get(["recentItems"], storage => {
                    const list = Array.isArray(storage.recentItems) ? storage.recentItems : [];
                    if (list.length === 0) {
                        recentDropdownList.innerHTML =
                            `<li class="recentDropdown__empty">No recent items found</li>`;
                        return;
                    }
                    recentDropdownList.innerHTML = list.map(r => {
                        const displayName = r.itemName
                            ? r.itemName.substring(0, 30) + (r.itemName.length > 30 ? "…" : "")
                            : "—";
                        return `<li class="recentDropdown__item"
                            data-itemid="${escapeHtml(r.itemId)}"
                            data-itemtype="${escapeHtml(r.itemType)}"
                            data-itemkey="${escapeHtml(r.itemKey)}"
                            data-itemurl="${escapeHtml(r.itemUrl)}">
                            <span class="recentDropdown__key">${escapeHtml(r.itemKey)}</span>
                            <span class="recentDropdown__name">${escapeHtml(displayName)}</span>
                        </li>`;
                    }).join("");

                    // Wire click on each recent item
                    recentDropdownList.querySelectorAll(".recentDropdown__item").forEach(li => {
                        li.addEventListener("click", async () => {
                            recentDropdown.classList.remove("recentDropdown--open");
                            const rItemId   = li.dataset.itemid;
                            const rItemType = li.dataset.itemtype;

                            LOGI("recentItems", "Opening recent item", { rItemId, rItemType });

                            loaderContainer.style.display = "block";

                            try {
                                chrome.storage.local.get(["userData"], async storageItems => {
                                    if (!storageItems.userData) return;
                                    const ud = JSON.parse(storageItems.userData);
                                    const body = JSON.stringify({
                                        username:  ud.username,
                                        password:  ud.password,
                                        url:       ud.url,
                                        Item_id:   rItemId,
                                        Item_Type: rItemType,
                                    });
                                    try {
                                        const res  = await fetch(getDataApi, {
                                            method:  "POST",
                                            headers: { "Content-Type": "application/json" },
                                            body,
                                        });
                                        const json = await res.json();
                                        loaderContainer.style.display = "none";

                                        if (json?.data?.HttpCode === 200) {
                                            // editData must be the field ARRAY — createEditForm
                                            // and the submit handler both expect editData to be
                                            // an array of field objects, not the wrapper object.
                                            editData  = json.data.Data.field ?? json.data.Data;
                                            setObject = {};

                                            // ── Set Object_ID / Defect_ID in setObject ────────
                                            // wireCardEvents normally does this for email cards.
                                            // For recent items we must set it here, otherwise
                                            // the update API call has no item ID → "no row at
                                            // position 0" error from Orcanos.
                                            if (rItemType === "DEFECT") {
                                                setObject.Defect_ID = rItemId;
                                            } else {
                                                setObject.Object_ID = rItemId;
                                            }

                                            // ── Preserve item type on the field array ─────────
                                            // createEditForm / submit handler reads editData.type
                                            // to pick updateData vs updateDefect endpoint.
                                            // Since editData is now the field array (not the
                                            // wrapper), we attach the type as a non-enumerable
                                            // property so it doesn't interfere with field loops.
                                            Object.defineProperty(editData, "type", {
                                                value:        rItemType,
                                                writable:     true,
                                                configurable: true,
                                                enumerable:   false,
                                            });

                                            // Store a synthetic entry in newItemArray so
                                            // viewCrm "View in Orcanos" can construct the URL.
                                            // Without this, Priority 1 lookup always misses for
                                            // items opened from the recent list.
                                            const existingEntry = newItemArray.find(
                                                d => String(d.ItemId) === String(rItemId)
                                            );
                                            if (!existingEntry) {
                                                newItemArray.push({
                                                    ItemId: rItemId,
                                                    Item:   rItemType,
                                                    Url:    "",   // no email URL — will use Priority 2
                                                });
                                            }

                                            // ── Switch panels to VIEW mode ────────────────
                                            // Hide card list and any other active panels,
                                            // including blankSuccessPage which contains the
                                            // Add & Associate panel (project/type selectors).
                                            const successEl   = document.querySelector(".successPageContainer");
                                            const gmailEl     = document.querySelector(".gmailImgContainer");
                                            const editFrm     = document.querySelector(".editPageForm");
                                            const blankEl     = document.querySelector(".blankSuccessPage");
                                            if (successEl) successEl.style.display = "none";
                                            if (gmailEl)   gmailEl.style.display   = "none";
                                            if (editFrm)   editFrm.style.display   = "none";
                                            if (blankEl)   blankEl.style.display   = "none";

                                            loaderContainer.style.display          = "none";
                                            individualMailContainer.style.display  = "block";
                                            backBtn.style.visibility                  = "visible";
                                            menuNav.style.display                  = "block";

                                            // Ensure backHistory has the prior panel so the
                                            // Back button restores the correct view.
                                            // If blankSuccessPage was showing (no-items email),
                                            // push it so Back restores it.
                                            backHistory = backHistory.filter(
                                                i => i !== "individualMailContainer"
                                            );
                                            if (!backHistory.length) {
                                                backHistory.push("blankSuccessPage");
                                            }
                                            backHistory.push("individualMailContainer");

                                            showgetDataFu(editData, ud, rItemId);

                                            // Update recent list (move to top), preserving existing URL
                                            const keyField   = editData.find(f => f.title === "Key"  || f.name === "User_Prefix");
                                            const nameField  = editData.find(f => f.title === "Name" || f.name === "Obj_name");
                                            saveRecentItem(
                                                rItemId, rItemType,
                                                keyField?.Text  || `${rItemType}-${rItemId}`,
                                                nameField?.Text || "",
                                                li.dataset.itemurl || ""
                                            );
                                        } else {
                                            LOGE("recentItems", "Failed to load item", { HttpCode: json?.data?.HttpCode });
                                        }
                                    } catch (fetchErr) {
                                        loaderContainer.style.display = "none";
                                        LOGE("recentItems", "Fetch error", { error: fetchErr.message });
                                    }
                                });
                            } catch (err) {
                                loaderContainer.style.display = "none";
                                LOGE("recentItems", "Error opening recent item", { error: err.message });
                            }
                        });
                    });
                });
            }

            recentItemsBtn.addEventListener("click", e => {
                e.stopPropagation();
                setTimeout(() => traceScrollState("recentItemsBtn-click"), 500);
                const isOpen = recentDropdown.classList.contains("recentDropdown--open");
                recentDropdown.classList.toggle("recentDropdown--open", !isOpen);
                if (!isOpen) renderRecentDropdown();
            });

            // Close recent dropdown when clicking outside
            document.addEventListener("click", e => {
                if (!e.target.closest("#recentItemsBtn") && !e.target.closest("#recentDropdown")) {
                    recentDropdown.classList.remove("recentDropdown--open");
                }
            });

            // What's new — opens the release notes page in a new tab
            document.getElementById("releaseNotesLink")?.addEventListener("click", e => {
                e.preventDefault();
                openExternal(chrome.runtime.getURL("release_notes.html"));
            });

            // Get Help — opens the built-in help page in a new tab
            if (getHelpBtn) {
                getHelpBtn.addEventListener("click", () => {
                    const helpUrl = chrome.runtime.getURL("help.html");
                    openExternal(helpUrl);
                });
            }

            // Feedback
            feedBack.addEventListener("click", () => {
                abortRequest = "AbortRequest";
                chrome.storage.local.get(["userData"], items => {
                    collectData = JSON.parse(items.userData);
                });
                document.getElementsByClassName("T-I T-I-KE L3")[0]?.click();
                setTimeout(() => {
                    for (let i = 0; i < 9; i++) {
                        const to   = document.getElementsByClassName("agP")[i];
                        const subj = document.getElementsByClassName("aoT")[i];
                        const body = document.getElementsByClassName("Am ")[i];
                        if (to)   to.value   = "product@orcanos.com";
                        if (subj) subj.value = "Orcanos for Gmail";
                        if (body) body.innerHTML = `
                            <div>Hi Team,</div><br>
                            <div>Orcanos account user: ${escapeHtml(collectData?.username)}</div>
                            <div>Orcanos URL: ${escapeHtml(collectData?.url)}</div><br>
                            <div>Regards,</div>`;
                    }
                }, 1000);
            });

            // Logout
            logoutBtn.addEventListener("click", () => {
                LOGI("logout", "User logged out");
                // Clear server-side session so the backend doesn't hold stale data
                chrome.storage.local.get(["userData"], items => {
                    if (items.userData) {
                        const ud = JSON.parse(items.userData);
                        if (ud.Id) {
                            fetch("https://orcanoschromeextension-v2.onrender.com/logout", {
                                method:  "POST",
                                headers: { "Content-Type": "application/json" },
                                body:    JSON.stringify({ userId: ud.Id }),
                            }).catch(() => {}); // fire-and-forget, don't block UI
                        }
                        // ── 5. Save last URL so it's pre-filled after logout ──
                        if (ud.url) {
                            chrome.storage.local.set({ lastLoginUrl: ud.url });
                        }
                    }
                });
                loginFormContainer.style.display    = "block";
                loginFormContainer.style.opacity    = "1";
                loginFormContainer.style.pointerEvents = "all";
                settingsPageContainer.style.display = "none";
                tryAgainContainer.style.display     = "none";
                blankSuccessPage.style.display      = "none";
                menuNav.style.display               = "none";
                backBtn.style.visibility               = "hidden";
                // Clear credentials but restore URL
                document.getElementById("username").value = "";
                document.getElementById("pwd").value      = "";
                chrome.storage.local.get(["lastLoginUrl"], storage => {
                    const urlInput = document.getElementById("url");
                    if (urlInput) urlInput.value = storage.lastLoginUrl || "";
                });
                _projectsCache  = null;
                _workItemsCache = {};
                _trustedOrcanosOrigin = "";
                // SECURITY v1.0.0.275: also clear per-user data, not just credentials.
                // anthropicApiKey is a device setting and is kept (remove in Settings).
                chrome.storage.local.remove(["userData", "orcanosLog", "recentItems", "lastAASelection"]);
            });

            // Close
            closeBtn.addEventListener("click", () => {
                linksData = "";
                document.querySelectorAll(".currentPage")[0].style.display = "none";
                document.querySelectorAll(".gmailHeader")[0].style.display = "none";
                chrome.storage.local.set({ hidePage: "hide" });
            });

            // Show/hide password
            showPass.addEventListener("click", () => {
                const pwd = document.getElementById("pwd");
                if (pwd.type === "password") {
                    pwd.type     = "text";
                    eyeIcon.src  = "https://resizeimagedrag.s3.ap-south-1.amazonaws.com/eye.png";
                } else {
                    pwd.type     = "password";
                    eyeIcon.src  = "https://resizeimagedrag.s3.ap-south-1.amazonaws.com/hide.png";
                }
            });

            // Login submit
            document.getElementById("submitBtn").addEventListener("click", e => {
                e.preventDefault();
                const username  = document.getElementById("username").value.trim();
                const password  = document.getElementById("pwd").value;
                const rawUrl    = document.getElementById("url").value.trim();

                // ── Smart URL extraction ──────────────────────────────────
                // Accept any Orcanos URL the user pastes — full login page URLs,
                // deep links, copied browser addresses, etc.
                // Format: https://{host}/{orgName}/{anything...}
                // We keep only: https://{host}/{orgName}
                // Examples handled:
                //   https://app.orcanos.com/myorg/Web/Account/Login  → https://app.orcanos.com/myorg
                //   https://app.orcanos.com/myorg/web/items/view?... → https://app.orcanos.com/myorg
                //   https://app.orcanos.com/myorg/                   → https://app.orcanos.com/myorg
                //   https://app.orcanos.com/myorg                    → https://app.orcanos.com/myorg
                let url = rawUrl;
                try {
                    const parsed  = new URL(rawUrl.startsWith("http") ? rawUrl : "https://" + rawUrl);
                    const parts   = parsed.pathname.replace(/^\//, "").split("/");
                    const orgName = parts[0] || "";
                    url = orgName
                        ? `${parsed.protocol}//${parsed.host}/${orgName}`
                        : `${parsed.protocol}//${parsed.host}`;
                } catch (_) {
                    // URL() failed — fall back to simple string split
                    url = rawUrl.split(/\/web\b/i)[0].replace(/\/+$/, "");
                }
                const errorSpan = document.getElementById("errorSpan");

                errorSpan.textContent = "";
                errorSpan.style.color = "#b71111";

                // ── 1. Empty field check ──────────────────────────────────
                if (!url || !username || !password) {
                    errorSpan.textContent = "Please enter your Orcanos URL, username and password.";
                    return;
                }

                // ── 2. URL validation ─────────────────────────────────────
                const urlLower = url.toLowerCase();
                if (!urlLower.startsWith("https://")) {
                    errorSpan.textContent = "URL must start with https:// (e.g. https://app.orcanos.com/yourorg)";
                    return;
                }
                const validHosts = ["app.orcanos.com", "us.orcanos.com", "eu.orcanos.com", "il.orcanos.com"];
                // SECURITY v1.0.0.275: exact host match — substring matching let
                // "app.orcanos.com.evil.net" through, sending credentials there.
                let urlHost = "";
                try { urlHost = new URL(url).host.toLowerCase(); } catch (_) {}
                const hasValidHost = validHosts.includes(urlHost);
                if (!hasValidHost) {
                    errorSpan.textContent = "URL must be an Orcanos address (app.orcanos.com, us.orcanos.com, eu.orcanos.com …)";
                    return;
                }

                LOGI("loginSubmit", "Login attempted", { username, url, hasPassword: !!password });

                // Show spinner constrained to the extension panel bounds
                const loginSpinner = document.createElement("div");
                loginSpinner.id = "loginSpinner";
                const hdr  = document.querySelector(".headerContainer")?.getBoundingClientRect();
                const pg   = document.querySelector(".currentPage")?.getBoundingClientRect();
                if (hdr && pg) {
                    loginSpinner.style.cssText = `
                        position:fixed;
                        top:${hdr.bottom}px; left:${pg.left}px;
                        width:${pg.width}px; bottom:${window.innerHeight - pg.bottom}px;
                        z-index:99999; background:rgba(255,255,255,0.95);
                        display:flex; flex-direction:column;
                        align-items:center; justify-content:center; gap:12px;`;
                }
                loginSpinner.innerHTML = `
                    <div style="width:36px;height:36px;border:4px solid #e0d4f5;
                        border-top-color:#652AA5;border-radius:50%;
                        animation:spin 0.8s linear infinite;"></div>
                    <span style="font-size:13px;color:#652AA5;font-weight:500;">Connecting…</span>`;
                document.body.appendChild(loginSpinner);
                loginFormContainer.style.opacity = "0.4";
                loginFormContainer.style.pointerEvents = "none";

                // ── 3. 10-second timeout ──────────────────────────────────
                const loginAbort = new AbortController();
                const loginTimer = setTimeout(() => loginAbort.abort(), 10000);

                LOGI("loginSubmit", "Calling login API", { url: session_url });
                fetch(session_url, {
                    method:  "POST",
                    headers: { "Content-Type": "application/json" },
                    body:    JSON.stringify({ username, password, url }),
                    signal:  loginAbort.signal,
                })
                .then(r => r.json())
                .then(data => {
                    clearTimeout(loginTimer);
                    LOGI("loginSubmit", "Login API response", { HttpCode: data?.data?.HttpCode });

                    if (data.data.HttpCode === 500) {
                        // ── 4. Better error message ───────────────────────
                        LOGW("loginSubmit", "Login failed — showing error");
                        document.getElementById("loginSpinner")?.remove();
                        loginFormContainer.style.opacity = "1";
                        loginFormContainer.style.pointerEvents = "all";

                        const msg = data.data.Message || "";
                        let friendlyMsg = "Login failed. Please check your URL, username and password.";
                        if (/url|host|address|not found|resolve/i.test(msg)) {
                            friendlyMsg = "Could not reach that URL. Please check it is correct (e.g. https://app.orcanos.com/yourorg).";
                        } else if (/user|credential|unauthori|invalid/i.test(msg)) {
                            friendlyMsg = "Username or password is incorrect. Please try again.";
                        } else if (/password/i.test(msg)) {
                            friendlyMsg = "Password is incorrect. Please try again.";
                        }
                        errorSpan.textContent = friendlyMsg;

                    } else {
                        collectApiData = data.data.Data.User_details;
                        const userData = {
                            Id:           collectApiData.Id,
                            username:     collectApiData.User_name,
                            email:        collectApiData.User_email,
                            // The password the user typed — not User_pwd from the response.
                            // The proxy may strip User_pwd (it is the plaintext password),
                            // which left this empty → every call failed "Missing: password".
                            password,
                            url,
                            organization: collectApiData.Virtual_dir,
                        };
                        document.getElementById("loginSpinner")?.remove();
                        loginFormContainer.style.opacity = "1";
                        LOGI("loginSubmit", "Login successful — storing userData", {
                            Id:           userData.Id,
                            username:     userData.username,
                            organization: userData.organization,
                            url:          userData.url,
                        });
                        setTrustedOrcanosOrigin(userData.url);
                        chrome.storage.local.set({ userData: JSON.stringify(userData) });
                        successPageContainer.style.display = "none";
                        linksCollector();
                        startEmailListObserver();
                    }
                })
                .catch(err => {
                    clearTimeout(loginTimer);
                    loaderContainer.style.display    = "none";
                    loginFormContainer.style.display = "block";
                    loginFormContainer.style.opacity = "1";
                    loginFormContainer.style.pointerEvents = "all";

                    if (err.name === "AbortError") {
                        // ── 3. Timeout message ────────────────────────────
                        document.getElementById("loginSpinner")?.remove();
                        loginFormContainer.style.opacity = "1";
                        loginFormContainer.style.pointerEvents = "all";
                        LOGW("loginSubmit", "Login timed out after 10s");
                        errorSpan.textContent = "Login timed out. Please check your URL and internet connection, then try again.";
                    } else {
                        document.getElementById("loginSpinner")?.remove();
                        loginFormContainer.style.opacity = "1";
                        loginFormContainer.style.pointerEvents = "all";
                        LOGE("loginSubmit", "Login fetch failed", { error: err.message });
                        errorSpan.textContent = "Network error. Please check your connection and try again.";
                    }
                });
            });

            // Edit/save submit
            editPageBtn.addEventListener("click", () => {
                LOGI("editPageBtn", "Save button clicked", { setObject });

                // ── Submit overlay helpers ────────────────────────────────
                const overlay    = document.getElementById("submitOverlay");
                const overlayMsg = document.getElementById("submitOverlayMsg");

                function showSubmitSpinner() {
                    if (!overlay) return;
                    const hdr = document.querySelector(".headerContainer")?.getBoundingClientRect();
                    const pg  = document.querySelector(".currentPage")?.getBoundingClientRect();
                    if (hdr && pg) {
                        overlay.style.position = "fixed";
                        overlay.style.top      = hdr.bottom + "px";
                        overlay.style.left     = pg.left + "px";
                        overlay.style.width    = pg.width + "px";
                        overlay.style.bottom   = (window.innerHeight - pg.bottom) + "px";
                        overlay.style.right    = "auto";
                        overlay.style.zIndex   = "99999";
                        document.body.appendChild(overlay);
                    }
                    overlayMsg.textContent    = "";
                    overlayMsg.style.display  = "none";
                    overlay.classList.remove("submitOverlay--success", "submitOverlay--error");
                    overlay.querySelector(".submitOverlay__spinner").style.display = "block";
                    overlay.style.display = "flex";
                }

                function showSubmitResult(message, isSuccess) {
                    if (!overlay) return;
                    overlay.querySelector(".submitOverlay__spinner").style.display = "none";
                    overlayMsg.textContent   = message;
                    overlayMsg.style.display = "block";
                    overlay.classList.add(isSuccess ? "submitOverlay--success" : "submitOverlay--error");
                }

                function hideSubmitOverlay() {
                    if (!overlay) return;
                    overlay.style.display = "none";
                    overlay.classList.remove("submitOverlay--success", "submitOverlay--error");
                }
                // ─────────────────────────────────────────────────────────

                editPageBtn.style.display = "none";
                showSubmitSpinner();

                chrome.storage.local.get(["userData"], async items => {
                    const userloginData = JSON.parse(items.userData);
                    const updateApi = (editData.type === "DEFECT")
                        ? updateDefectDataApi : updateDataApi;

                    if (!(userloginData.username && userloginData.password && userloginData.url)) {
                        LOGE("editPageBtn", "Missing credentials — cannot save");
                        return;
                    }

                    LOGI("editPageBtn", "Calling update API", { updateApi, setObject });

                    const credentials = {
                        username:       userloginData.username,
                        password:       userloginData.password,
                        url:            userloginData.url,
                        responseObject: setObject,
                    };

                    try {
                        const res  = await fetch(updateApi, {
                            method:  "POST",
                            headers: { "Content-Type": "application/json" },
                            body:    JSON.stringify(credentials),
                        });
                        const data = await res.json();
                        LOGI("editPageBtn", "Update API response", { HttpCode: data?.data?.HttpCode, Message: data?.data?.Message });
																			 

                        if (data.data.HttpCode === 200) {
                            // ── Show success message in overlay ──────────────
                            showSubmitResult((data.data.Message || "Saved successfully").replace(/Object updated/i, "Record updated"), true);
															
																		  
											  
																
															  
									 

                            // ── Navigate back to the item detail view ────────
                            // Re-fetch the updated record via getdata so the
                            // detail view reflects the saved changes, then call
                            // showgetDataFu — one screen back, not a full rescan.
                            const savedItemId = String(data.data.Data);
                            const checkIdType = newItemArray.find(
                                d => String(d.ItemId) === savedItemId
                            )?.Item ?? editData.type ?? "";

                            LOGI("editPageBtn", "Save OK — re-fetching updated detail", {
                                savedItemId, checkIdType,
                            });

                            const reloadCreds = {
                                username:  userloginData.username,
                                password:  userloginData.password,
                                url:       userloginData.url,
                                Item_id:   savedItemId,
                                Item_Type: checkIdType,
                            };

                            // Wait 1.5 s so user sees the success message, then navigate
                            await new Promise(resolve => setTimeout(resolve, 1500));

                            try {
                                const r2   = await fetch(getDataApi, {
                                    method:  "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body:    JSON.stringify(reloadCreds),
                                });
                                const rd   = await r2.json();

																   
                                setObject = {};

                                if (rd?.data?.HttpCode === 200) {
                                    editData  = rd.data.Data;
                                    setObject = {};
																	   

																							  
																					   
																						
																						
															 
                                    LOGI("editPageBtn", "Save OK — returning to view mode", { savedItemId });

                                    const editFrm   = document.querySelector(".editPageForm");
                                    const indivEl   = document.querySelector(".individualMailContainer");
                                    const backBtnEl = document.getElementById("backBtn");
                                    const menuNavEl = document.querySelector(".menu-nav");

                                    hideSubmitOverlay();

                                    // Hide edit form, show read-only detail container
                                    if (editFrm)   editFrm.style.display   = "none";
                                    if (indivEl)   indivEl.style.display   = "block";
                                    if (backBtnEl) backBtnEl.style.visibility = "visible";
                                    if (menuNavEl) menuNavEl.style.display = "block";

                                    // backHistory: remove editPageForm, ensure
                                    // individualMailContainer is the current top
                                    backHistory = backHistory.filter(
                                        i => i !== "editPageForm" && i !== "individualMailContainer"
                                    );
                                    backHistory.push("individualMailContainer");

                                    const captured = JSON.parse(items.userData);
                                    showgetDataFu(editData.field, captured, savedItemId);

                                } else {
                                    // Reload failed — fall back to card list
                                    LOGW("editPageBtn", "Re-fetch failed — falling back to card list", {
                                        HttpCode: rd?.data?.HttpCode,
                                    });
                                    hideSubmitOverlay();
                                    setObject = {};
                                    linksCollector();
                                }
                            } catch (reloadErr) {
                                LOGE("editPageBtn", "Re-fetch error — falling back to card list", {
                                    error: reloadErr.message,
                                });
                                hideSubmitOverlay();
                                setObject = {};
                                linksCollector();
                            }
                        }

                        if (data.data.HttpCode === 500) {
                            showSubmitResult(data.data.Message || "Save failed. Please try again.", false);
                            // Show error for 2.5 s then re-enable the submit button
																  
															 
															
																		  
                            setTimeout(() => {
                                hideSubmitOverlay();
                                editPageBtn.style.display = "block";
                            }, 2500);
                        }
                    } catch (err) {
                        console.warn("[Orcanos] update error:", err);
                        showSubmitResult("Network error. Please try again.", false);
                        setTimeout(() => {
                            hideSubmitOverlay();
                            editPageBtn.style.display = "block";
                        }, 2500);
                    }
                });
            });
        } // end loginFormFun

        if (checkDynamicData.length < 1) {
            LOGI("loginPopup", "Sidebar not yet in DOM — checking storage before injecting");
            chrome.storage.local.get(["userData", "hidePage"], items => {
                LOGI("loginPopup", "Storage check result", { hasUserData: !!items.userData, hidePage: items.hidePage });
                if (items.userData) {
                    try {
                        const storedUd = JSON.parse(items.userData);
                        if (!storedUd.password) {
                            // Login saved before v1.0.0.277 without a password
                            // (proxy omitted User_pwd) — every call would fail.
                            LOGW("loginPopup", "Stored login has no password — asking user to log in again");
                            chrome.storage.local.remove("userData");
                            items.userData = undefined;
                        } else {
                            setTrustedOrcanosOrigin(storedUd.url);
                        }
                    } catch (_) {}
                }
                if (items.userData && items.hidePage === "show") {
                    LOGI("loginPopup", "User logged in + sidebar visible — injecting + running linksCollector");
                    loginFormFun();
                    linksCollector();
                    checkMailId();
                } else if (!items.userData) {
                    LOGI("loginPopup", "No userData — injecting login form only");
                    loginFormFun();
                }
            });
        } else {
            LOGI("loginPopup", "Sidebar already in DOM — skipping re-injection", { count: checkDynamicData.length });
        }
    } catch (err) {
        LOGE("loginPopup", "Unhandled error in loginPopup", { error: err.message });
    }
}
