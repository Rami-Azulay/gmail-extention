"""
tests/run_tests.py
==================
Runs the Orcanos Gmail extension test suite (static checks — no backend needed)
and generates an HTML report in tests/reports/<timestamp>/index.html
(also copied to tests/reports/latest.html).

Adapted from the orcanos-test-automation skill template: this project has no
FastAPI backend, so there is no test backend to start. The report header
shows the Render proxy URL the extension targets (never called).

Usage:
    python3 tests/run_tests.py            (or ./tests/run_tests.sh — sets up a venv)
"""

from __future__ import annotations

import os, sys, io, json, subprocess, datetime
import xml.etree.ElementTree as ET
from pathlib import Path

# Force UTF-8 stdout so unicode test output doesn't crash on Windows cp1252
if hasattr(sys.stdout, 'buffer'):
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

# ── Config ────────────────────────────────────────────────────────────────────
SCRIPT_DIR  = Path(__file__).parent
REPO_ROOT   = SCRIPT_DIR.parent
TEST_DIR    = SCRIPT_DIR / "app"
REPORTS_DIR = SCRIPT_DIR / "reports"
PROXY_URL   = "https://orcanoschromeextension-v2.onrender.com"


def get_extension_version() -> str:
    try:
        return json.loads((REPO_ROOT / "extension" / "manifest.json").read_text(encoding="utf-8"))["version"]
    except Exception as e:
        return f"unreadable ({e})"


# ── pytest runner ─────────────────────────────────────────────────────────────

def run_pytest(junit_xml_path: Path, extra_args: list) -> tuple[int, str]:
    env = os.environ.copy()

    cmd = [
        sys.executable, "-m", "pytest", str(TEST_DIR), *extra_args,
        "-v", "--tb=short", f"--junit-xml={junit_xml_path}",
        "--no-header", "-p", "no:warnings",
    ]
    lines = []
    MAX_CONSECUTIVE_ERRORS = 5
    consecutive_errors = 0

    proc = subprocess.Popen(cmd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            text=True, encoding="utf-8", errors="replace", cwd=str(REPO_ROOT))

    print(f"\n{'=' * 60}\nRunning extension tests (v{get_extension_version()})\n{'=' * 60}\n")

    for line in proc.stdout:
        s = line.rstrip()
        if   " PASSED" in s: print(f"  \033[32mPASS\033[0m {s}"); consecutive_errors = 0
        elif " FAILED" in s: print(f"  \033[31mFAIL\033[0m {s}"); consecutive_errors = 0
        elif " ERROR"  in s: print(f"  \033[33m!\033[0m {s}");    consecutive_errors += 1
        else:                print(f"  {s}")
        lines.append(s)
        if consecutive_errors >= MAX_CONSECUTIVE_ERRORS:
            print(f"\n[!] {MAX_CONSECUTIVE_ERRORS} consecutive ERRORs — aborting.\n")
            proc.terminate()
            break

    proc.wait()
    return proc.returncode, "\n".join(lines)


# ── JUnit XML parser ──────────────────────────────────────────────────────────

def parse_junit(xml_path: Path) -> dict:
    if not xml_path.exists():
        return {}
    root = ET.parse(xml_path).getroot()
    suites_el = root.findall("testsuite") if root.tag == "testsuites" else [root]
    suites: dict = {}
    for suite in suites_el:
        for tc in suite.findall("testcase"):
            cls     = tc.get("classname", "unknown").split(".")[-1]
            failure = tc.find("failure")
            error   = tc.find("error")
            skipped = tc.find("skipped")
            if   failure is not None: status, detail = "FAIL",  failure.text or failure.get("message", "")
            elif error   is not None: status, detail = "ERROR", error.text   or error.get("message", "")
            elif skipped is not None: status, detail = "SKIP",  skipped.get("message", "")
            else:                     status, detail = "PASS",  ""
            suites.setdefault(cls, []).append({
                "name":   tc.get("name", ""),
                "status": status,
                "time_s": float(tc.get("time", 0)),
                "detail": detail,
            })
    return suites


# ── HTML report ───────────────────────────────────────────────────────────────

STATUS_COLOR = {"PASS": "#22c55e", "FAIL": "#ef4444", "ERROR": "#f97316", "SKIP": "#a3a3a3"}
STATUS_ICON  = {"PASS": "✓",       "FAIL": "✗",       "ERROR": "!",       "SKIP": "–"}

# Map pytest class names → human-readable labels.
# Add your own test class names here as the project grows.
TC_MAP = {
    "TestManifest":        "TC-00 — Manifest integrity",
    "TestVersionSync":     "TC-01 — Version sync (release workflow)",
    "TestReleaseNotes":    "TC-02 — Release notes & changelog",
    "TestSyntax":          "TC-03 — JS / CSS / JSON syntax",
    "TestHardRules":       "TC-04 — CLAUDE.md hard rules",
    "TestFromDefinitions": "TC-05 — Source rules (JSON-driven)",
}


def _render_suite(classname: str, tests: list) -> str:
    passed   = sum(1 for t in tests if t["status"] == "PASS")
    failed   = sum(1 for t in tests if t["status"] in ("FAIL", "ERROR"))
    suite_ok = failed == 0
    color    = STATUS_COLOR["PASS"] if suite_ok else STATUS_COLOR["FAIL"]
    label    = TC_MAP.get(classname, classname)
    rows     = ""
    for t in tests:
        sc   = STATUS_COLOR[t["status"]]
        icon = STATUS_ICON[t["status"]]
        detail_html = ""
        if t["detail"]:
            esc = (t["detail"].replace("&","&amp;").replace("<","&lt;").replace(">","&gt;"))
            detail_html = f'<pre class="detail">{esc[:800]}</pre>'
        rows += (
            f'<tr><td><span class="badge" style="background:{sc}">{icon}</span></td>'
            f'<td class="test-name">{t["name"]}</td>'
            f'<td class="test-time">{t["time_s"]:.2f}s</td></tr>'
            + (f'<tr><td colspan="3">{detail_html}</td></tr>' if detail_html else "")
        )
    pills     = f'<span class="pill pass">{passed} passed</span> <span class="pill fail">{failed} failed</span>'
    collapsed = " collapsed" if suite_ok else ""
    return (
        f'<div class="suite{collapsed}">'
        f'<div class="suite-header" onclick="this.parentElement.classList.toggle(\'collapsed\')">'
        f'<span class="suite-icon" style="color:{color}">{"✓" if suite_ok else "✗"}</span>'
        f'<span class="suite-title">{label}</span>'
        f'<span class="suite-summary">{pills}</span>'
        f'<span class="chevron">▾</span></div>'
        f'<div class="suite-body"><table class="test-table">{rows}</table></div></div>'
    )


def generate_html(suites: dict, fe_ver: str, be_ver: str, backend_url: str, run_ts: str, console: str) -> str:
    all_tests = [t for tests in suites.values() for t in tests]
    passed    = sum(1 for t in all_tests if t["status"] == "PASS")
    failed    = sum(1 for t in all_tests if t["status"] in ("FAIL", "ERROR"))
    total     = len(all_tests)
    overall   = "PASS" if failed == 0 else "FAIL"
    oc        = STATUS_COLOR["PASS"] if overall == "PASS" else STATUS_COLOR["FAIL"]
    suites_h  = "".join(_render_suite(cls, tests) for cls, tests in suites.items())
    esc_con   = console.replace("&","&amp;").replace("<","&lt;").replace(">","&gt;")
    return f"""<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"/>
<title>Test Report {run_ts}</title><style>
*{{box-sizing:border-box;margin:0;padding:0}}
body{{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#0f172a;color:#e2e8f0}}
.header{{background:#1e293b;border-bottom:1px solid #334155;padding:20px 28px;display:flex;justify-content:space-between;align-items:center}}
.header h1{{font-size:1.3rem;font-weight:700;color:#f1f5f9}}
.header .meta{{font-size:0.78rem;color:#94a3b8;text-align:right;line-height:1.8}}
.overall{{padding:20px 28px}}
.oc{{background:#1e293b;border-radius:10px;padding:18px 24px;display:flex;align-items:center;gap:18px;border-left:5px solid {oc}}}
.os{{font-size:2.2rem;font-weight:800;color:{oc}}}
.counts{{font-size:0.95rem;color:#94a3b8}}.counts strong{{color:#f1f5f9;font-size:1rem}}
.versions{{display:flex;gap:10px;margin-left:auto}}
.vtag{{background:#334155;border-radius:6px;padding:5px 12px;font-size:0.78rem;font-weight:600}}
.vtag span{{color:#94a3b8;margin-right:5px}}
.content{{padding:0 28px 40px}}
.suite{{background:#1e293b;border-radius:8px;margin-bottom:10px;border:1px solid #334155;border-left:4px solid #22c55e;overflow:hidden}}
.suite:not(.collapsed) .suite-body{{display:block}}
.suite.collapsed .suite-body{{display:none}}
.suite-header{{display:flex;align-items:center;gap:10px;padding:12px 16px;cursor:pointer;user-select:none}}
.suite-header:hover{{background:#263344}}
.suite-icon{{font-size:1rem;font-weight:700;width:18px;text-align:center}}
.suite-title{{font-weight:600;font-size:0.9rem;flex:1}}
.suite-summary,.chevron{{font-size:0.78rem;color:#94a3b8}}
.suite.collapsed .chevron{{transform:rotate(-90deg)}}
.suite-body{{padding:0 16px 12px}}
.test-table{{width:100%;border-collapse:collapse;font-size:0.82rem}}
.test-table tr{{border-top:1px solid #263344}}
.test-table td{{padding:5px 6px;vertical-align:top}}
.test-name{{color:#cbd5e1;font-family:monospace;word-break:break-all}}
.test-time{{color:#64748b;text-align:right;white-space:nowrap}}
.badge{{display:inline-block;width:16px;height:16px;border-radius:3px;color:#fff;font-weight:700;font-size:0.65rem;text-align:center;line-height:16px}}
.pill{{display:inline-block;border-radius:4px;padding:1px 7px;font-size:0.72rem;font-weight:600}}
.pill.pass{{background:#14532d;color:#86efac}}.pill.fail{{background:#7f1d1d;color:#fca5a5}}
pre.detail{{background:#0f172a;border-radius:5px;padding:8px;font-size:0.72rem;color:#fca5a5;white-space:pre-wrap;margin:3px 0 6px;border-left:3px solid #ef4444}}
.console-section{{margin-top:20px}}
.console-section h2{{font-size:0.85rem;color:#64748b;margin-bottom:6px}}
.console{{background:#0f172a;border-radius:6px;padding:14px;font-size:0.72rem;font-family:monospace;color:#94a3b8;white-space:pre-wrap;max-height:350px;overflow-y:auto;border:1px solid #1e293b}}
</style></head><body>
<div class="header"><h1>Orcanos Gmail Extension — Test Report</h1><div class="meta">Run: {run_ts}<br/>Proxy: {backend_url}</div></div>
<div class="overall"><div class="oc">
  <div class="os">{overall}</div>
  <div class="counts"><strong>{passed}/{total}</strong> tests passed<br/><span style="color:#ef4444">{failed} failed</span></div>
  <div class="versions"><div class="vtag"><span>Extension</span>v{fe_ver}</div></div>
</div></div>
<div class="content">{suites_h}
  <div class="console-section"><h2>Console output</h2><div class="console">{esc_con[:10000]}</div></div>
</div></body></html>"""


# ── Main ──────────────────────────────────────────────────────────────────────

def main() -> None:
    # Any CLI args are passed through to pytest, e.g. -k HardRules
    run_ts    = datetime.datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
    rep_dir   = REPORTS_DIR / run_ts
    rep_dir.mkdir(parents=True, exist_ok=True)
    junit_xml = rep_dir / "junit.xml"

    rc, console = run_pytest(junit_xml, sys.argv[1:])
    suites = parse_junit(junit_xml)
    html   = generate_html(suites, get_extension_version(), "proxy", PROXY_URL, run_ts, console)

    report_path = rep_dir / "index.html"
    report_path.write_text(html, encoding="utf-8")
    (REPORTS_DIR / "latest.html").write_text(html, encoding="utf-8")

    print(f"\nReport: {report_path}")
    sys.exit(rc)


if __name__ == "__main__":
    main()
