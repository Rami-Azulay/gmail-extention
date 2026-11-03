"""
tests/conftest.py — shared pytest config and fixtures.

Adapted from the orcanos-test-automation template. This project is a Chrome
extension with no backend, so instead of a /health check the session aborts
fast if the extension folder is missing or its manifest is unreadable.
"""

import json
import pytest
from pathlib import Path

REPO_ROOT = Path(__file__).parent.parent
EXT_DIR   = REPO_ROOT / "extension"


def pytest_configure(config):
    config.addinivalue_line("markers", "slow: marks tests as slow (deselect with -m 'not slow')")
    config.addinivalue_line("markers", "chrome: needs Google Chrome or node for JS syntax checks")


def pytest_sessionstart(session):
    """Abort the entire run if the extension can't be found."""
    try:
        json.loads((EXT_DIR / "manifest.json").read_text(encoding="utf-8"))
    except Exception as e:
        pytest.exit(
            f"\n❌ Cannot read {EXT_DIR / 'manifest.json'}.\n"
            f"   Run from the repo root: python3 tests/run_tests.py\n"
            f"   Error: {e}",
            returncode=1,
        )


@pytest.fixture(scope="session")
def ext_dir() -> Path:
    return EXT_DIR


@pytest.fixture(scope="session")
def manifest() -> dict:
    return json.loads((EXT_DIR / "manifest.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def version(manifest) -> str:
    return manifest["version"]
