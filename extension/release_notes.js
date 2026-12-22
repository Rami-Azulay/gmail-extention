// release_notes.js — v1.0.0.276
// Renders release_notes.json into release_notes.html.
// Change strings support **bold** and [text](https://…) links (http/https only,
// opened in a new tab). Everything else is HTML-escaped.

function escapeHtml(s) {
    return String(s)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function renderChange(text) {
    let html = escapeHtml(text);
    html = html.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, url) => {
        // url is already escaped; only allow absolute http(s) links
        if (!/^https?:\/\//i.test(url)) return label;
        return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });
    return html;
}

function renderReleases(releases, currentVersion) {
    const list = document.getElementById("releaseList");
    if (!Array.isArray(releases) || releases.length === 0) {
        list.innerHTML = '<p class="status">No release notes yet.</p>';
        return;
    }
    list.innerHTML = releases.map(r => {
        const isCurrent = r.version === currentVersion;
        const date      = r.date ? `<span class="release-date">${escapeHtml(r.date)}</span>` : "";
        const tag       = isCurrent ? '<span class="tag-current">Installed</span>' : "";
        const items     = (r.changes || []).map(c => `<li>${renderChange(c)}</li>`).join("");
        return `
            <section class="release${isCurrent ? " is-current" : ""}" id="v${escapeHtml(r.version)}">
                <div class="release-head">
                    <h2>v${escapeHtml(r.version)}</h2>${tag}${date}
                </div>
                <ul>${items}</ul>
            </section>`;
    }).join("");
}

(function init() {
    let currentVersion = "";
    try { currentVersion = chrome.runtime.getManifest().version; } catch (_) {}
    if (currentVersion) document.getElementById("currentPill").textContent = "v" + currentVersion;

    fetch("release_notes.json")
        .then(r => r.json())
        .then(releases => renderReleases(releases, currentVersion))
        .catch(() => {
            document.getElementById("releaseList").innerHTML =
                '<p class="status">Release notes could not be loaded.</p>';
        });
})();
