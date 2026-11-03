"""
tests/app/test_extension.py
===========================
Static test suite for the Orcanos Gmail extension. No backend, no Gmail login —
runs in a couple of seconds, so run it after every change:

    python3 tests/run_tests.py

Test categories:
  TC-00  TestManifest         — manifest.json is valid MV3 and every file it names exists
  TC-01  TestVersionSync      — release workflow step 1: version is the same everywhere
  TC-02  TestReleaseNotes     — release workflow step 2: changelog + release_notes.json
  TC-03  TestSyntax           — JSON parses, CSS braces balance, JS compiles (node or Chrome)
  TC-04  TestHardRules        — CLAUDE.md hard rules that need more than a regex
  TC-05  TestFromDefinitions  — regex rules from tests/test_definitions.json

Add a regex rule by adding an entry to test_definitions.json. Add a new class
here and register it in run_tests.py TC_MAP so the HTML report labels it.
"""

import json
import re
import shutil
import subprocess
import tempfile
import pytest
from pathlib import Path

REPO_ROOT        = Path(__file__).parent.parent.parent
EXT_DIR          = REPO_ROOT / "extension"
DEFINITIONS_PATH = Path(__file__).parent.parent / "test_definitions.json"
CHROME           = Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")

JS_FILES = ["content_script.js", "background.js", "popup.js", "release_notes.js"]

# ─────────────────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────────────────

def read(rel: str) -> str:
    return (REPO_ROOT / rel).read_text(encoding="utf-8")


def code_lines(text: str):
    """Yield (line_no, line) for lines that aren't whole-line comments."""
    in_block = False
    for i, line in enumerate(text.splitlines(), 1):
        s = line.strip()
        if in_block:
            if "*/" in s:
                in_block = False
            continue
        if s.startswith("/*"):
            in_block = "*/" not in s
            continue
        if s.startswith("//") or s.startswith("*"):
            continue
        yield i, line


def build_no(version: str) -> int:
    """'1.0.0.274' → 274, '1.0.0.268–269' → 269."""
    return int(re.split(r"[–-]", version)[-1].split(".")[-1])


def load_definitions():
    if not DEFINITIONS_PATH.exists():
        return []
    return json.loads(DEFINITIONS_PATH.read_text(encoding="utf-8"))


# ─────────────────────────────────────────────────────────────────────────────
# TC-00  Manifest integrity
# ─────────────────────────────────────────────────────────────────────────────

class TestManifest:

    def test_manifest_v3(self, manifest):
        assert manifest.get("manifest_version") == 3

    def test_version_format(self, version):
        assert re.fullmatch(r"\d+\.\d+\.\d+\.\d+", version), f"Bad version '{version}'"

    def test_referenced_files_exist(self, manifest):
        refs = [manifest["background"]["service_worker"]]
        for cs in manifest.get("content_scripts", []):
            refs += cs.get("js", []) + cs.get("css", [])
        refs += list(manifest.get("icons", {}).values())
        refs.append(manifest.get("action", {}).get("default_icon"))
        for war in manifest.get("web_accessible_resources", []):
            refs += war.get("resources", [])
        missing = [r for r in refs if r and not (EXT_DIR / r).exists()]
        assert not missing, f"Files named in manifest.json but missing: {missing}"

    def test_gmail_host_permission(self, manifest):
        assert "https://mail.google.com/*" in manifest.get("host_permissions", [])

    @pytest.mark.parametrize("page", ["help.html", "release_notes.html", "popup.html"])
    def test_html_local_refs_exist(self, page):
        html = (EXT_DIR / page).read_text(encoding="utf-8")
        refs = re.findall(r'(?:src|href)="([^"#:?]+)"', html)
        missing = [r for r in refs if not (EXT_DIR / r).exists()]
        assert not missing, f"{page} references missing files: {missing}"


# ─────────────────────────────────────────────────────────────────────────────
# TC-01  Version sync — CLAUDE.md release workflow step 1
# ─────────────────────────────────────────────────────────────────────────────

class TestVersionSync:

    @pytest.mark.parametrize("js", ["content_script.js", "background.js", "popup.js"])
    def test_js_header(self, js, version):
        first = (EXT_DIR / js).read_text(encoding="utf-8").splitlines()[0]
        assert f"v{version}" in first, f"{js} header is '{first}', expected v{version}"

    def test_help_version_pill(self, version):
        html = read("extension/help.html")
        m = re.search(r'id="versionPill">v([\d.]+)<', html)
        assert m, "versionPill not found in help.html"
        assert m.group(1) == version

    def test_claude_md_current_version(self, version):
        assert f"Current version: {version}" in read("CLAUDE.md")


# ─────────────────────────────────────────────────────────────────────────────
# TC-02  Release notes — CLAUDE.md release workflow step 2
# ─────────────────────────────────────────────────────────────────────────────

class TestReleaseNotes:

    @pytest.fixture(scope="class")
    def notes(self):
        return json.loads(read("extension/release_notes.json"))

    def test_schema(self, notes):
        assert isinstance(notes, list) and notes
        for n in notes:
            assert isinstance(n.get("version"), str), n
            assert isinstance(n.get("changes"), list) and n["changes"], f"{n['version']}: no changes"
            assert all(isinstance(c, str) and c.strip() for c in n["changes"]), n["version"]
            if "date" in n:
                assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", n["date"]), f"{n['version']}: bad date"

    def test_newest_entry_is_current_version(self, notes, version):
        assert build_no(notes[0]["version"]) == build_no(version), \
            f"release_notes.json top entry is {notes[0]['version']}, manifest is {version}"

    def test_versions_descending_and_unique(self, notes):
        builds = [build_no(n["version"]) for n in notes]
        assert builds == sorted(builds, reverse=True), f"Not newest-first: {builds}"
        assert len(builds) == len(set(builds)), "Duplicate versions"

    def test_changelog_has_current_version(self, version):
        assert re.search(rf"^## v{re.escape(version)}\b", read("docs/CHANGELOG.md"), re.M), \
            f"docs/CHANGELOG.md has no '## v{version}' entry"

    def test_changelog_entries_have_prefix(self, version):
        log = read("docs/CHANGELOG.md")
        section = log.split(f"## v{version}", 1)[1].split("\n## ", 1)[0]
        bullets = [l for l in section.splitlines() if l.startswith("- ")]
        assert bullets, "Current changelog entry is empty"
        bad = [b for b in bullets if not re.match(r"- (FIX|FEATURE|UI|DIAGNOSTIC|SECURITY|PERF|DOCS)( \([^)]*\))?:", b)]
        assert not bad, f"Changelog bullets without a FIX/FEATURE/UI/DIAGNOSTIC prefix: {bad}"


# ─────────────────────────────────────────────────────────────────────────────
# TC-03  Syntax
# ─────────────────────────────────────────────────────────────────────────────

def _compile_js_with_chrome(src: str) -> str:
    """Compile (not run) src in headless Chrome. Returns 'OK' or the error."""
    payload = json.dumps(src).replace("</", "<\\/")
    page = f"""<!doctype html><pre id="out">PENDING</pre><script>
var out = "OK";
try {{ new Function({payload}); }} catch (e) {{ out = "ERR " + e.name + ": " + e.message; }}
document.getElementById("out").textContent = out;
</script>"""
    with tempfile.TemporaryDirectory() as tmp:
        html = Path(tmp) / "compile.html"
        html.write_text(page, encoding="utf-8")
        res = subprocess.run(
            [str(CHROME), "--headless=new", "--disable-gpu", "--no-first-run",
             f"--user-data-dir={tmp}/profile", "--dump-dom", html.as_uri()],
            capture_output=True, text=True, timeout=90,
        )
    m = re.search(r'<pre id="out">(.*?)</pre>', res.stdout, re.S)
    return m.group(1) if m else f"no output from Chrome: {res.stderr[-300:]}"


class TestSyntax:

    @pytest.mark.parametrize("rel", ["extension/manifest.json", "extension/release_notes.json",
                                     "extension/package.json", "tests/test_definitions.json"])
    def test_json_parses(self, rel):
        json.loads(read(rel))

    @pytest.mark.parametrize("css", ["extension/css/style.css", "extension/style.css"])
    def test_css_braces_balance(self, css):
        text = re.sub(r"/\*.*?\*/", "", read(css), flags=re.S)
        text = re.sub(r'"[^"\n]*"|\'[^\'\n]*\'', '""', text)
        depth = 0
        for i, line in enumerate(text.splitlines(), 1):
            for ch in line:
                depth += (ch == "{") - (ch == "}")
                assert depth >= 0, f"{css}: unmatched '}}' at line {i}"
        assert depth == 0, f"{css}: {depth} unclosed '{{'"

    @pytest.mark.chrome
    @pytest.mark.parametrize("js", JS_FILES)
    def test_js_compiles(self, js):
        path = EXT_DIR / js
        node = shutil.which("node")
        if node:
            res = subprocess.run([node, "--check", str(path)], capture_output=True, text=True)
            assert res.returncode == 0, res.stderr
        elif CHROME.exists():
            result = _compile_js_with_chrome(path.read_text(encoding="utf-8"))
            assert result == "OK", f"{js}: {result}"
        else:
            pytest.skip("Neither node nor Google Chrome found — cannot syntax-check JS")


# ─────────────────────────────────────────────────────────────────────────────
# TC-04  Hard rules that need more than a regex
# ─────────────────────────────────────────────────────────────────────────────

class TestHardRules:

    def test_current_page_css_never_display_block(self):
        """Hard rule 1: .currentPage is display:flex or none — never block."""
        css = re.sub(r"/\*.*?\*/", "", read("extension/css/style.css"), flags=re.S)
        bad = []
        for selector, body in re.findall(r"([^{}]+)\{([^{}]*)\}", css):
            targets = [s.strip().split()[-1] for s in selector.split(",") if s.strip()]
            if any(re.search(r"\.currentPage(?![\w-])", t) for t in targets) \
                    and re.search(r"(?<![\w-])display\s*:\s*block", body):
                bad.append(selector.strip())
        assert not bad, f".currentPage set to display:block in: {bad}"

    @pytest.mark.parametrize("helper", ["olog", "LOGI", "LOGW", "LOGE", "getHTMLPolicy", "formatLabel"])
    def test_shared_helpers_at_module_level(self, helper):
        """Hard rule 4: helpers used from more than one place live at module level."""
        src = read("extension/content_script.js")
        assert re.search(rf"^(?:async\s+)?(?:function\s+{helper}\b|(?:const|let|var)\s+{helper}\b)", src, re.M), \
            f"{helper} is not defined at module level (column 0) in content_script.js"

    def test_anthropic_calls_routed_through_background(self):
        """Hard rule 8: the worker that calls Anthropic must hold the host permission."""
        manifest = json.loads(read("extension/manifest.json"))
        if "api.anthropic.com" in read("extension/background.js"):
            assert "https://api.anthropic.com/*" in manifest.get("host_permissions", [])


# ─────────────────────────────────────────────────────────────────────────────
# TC-05  JSON-driven source rules
# ─────────────────────────────────────────────────────────────────────────────

class TestFromDefinitions:
    """Regex rules — add cases to test_definitions.json.

    check = "forbid": pattern must not match any non-comment line
    check = "count":  pattern must match exactly expected_count non-comment lines (all files)
    """

    @pytest.mark.parametrize("tc", load_definitions(), ids=lambda tc: f"{tc['id']} {tc['title']}")
    def test_rule(self, tc):
        rx = re.compile(tc["pattern"])
        hits = []
        for rel in tc["files"]:
            if not (REPO_ROOT / rel).exists():
                continue
            for n, line in code_lines(read(rel)):
                if rx.search(line):
                    hits.append(f"{rel}:{n}: {line.strip()[:120]}")

        if tc["check"] == "forbid":
            assert not hits, f"{tc['description']}\n" + "\n".join(hits)
        elif tc["check"] == "count":
            assert len(hits) == tc["expected_count"], \
                f"Expected {tc['expected_count']} match(es), found {len(hits)}:\n" + "\n".join(hits)
        else:
            pytest.fail(f"Unknown check '{tc['check']}' in {tc['id']}")
