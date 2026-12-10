"""R.2: the production/dev dependency split must stay true over time.

These assertions are cheap and catch the most likely regression: someone adding a
test tool back to requirements.txt (or the production image installing it), which
would silently undo the split this phase introduced.
"""

from __future__ import annotations

import ast
import pathlib

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"


def _lines(name: str) -> list[str]:
    text = (BACKEND / name).read_text(encoding="utf-8")
    return [line.strip() for line in text.splitlines()
            if line.strip() and not line.strip().startswith("#")]


# --- requirements.txt ------------------------------------------------------

@pytest.mark.parametrize("forbidden", ["pytest", "pytest-asyncio", "ruff"])
def test_runtime_requirements_carry_no_dev_tooling(forbidden: str) -> None:
    names = {line.split(">=")[0].split("==")[0].split("<")[0].split("[")[0].strip().lower()
             for line in _lines("requirements.txt")}
    assert forbidden not in names, f"{forbidden} must live in requirements-dev.txt"


def test_runtime_requirements_pin_the_security_baseline() -> None:
    text = (BACKEND / "requirements.txt").read_text(encoding="utf-8")
    assert "fastapi==0.162.5" in text
    assert "starlette==1.7.0" in text
    assert "cryptography==50.0.2" in text
    # resampy 0.4.2 still imports pkg_resources, removed in setuptools 81
    assert "setuptools>=68,<81" in text


# --- requirements-dev.txt --------------------------------------------------

def test_dev_requirements_extend_runtime_and_pin_the_runner() -> None:
    lines = _lines("requirements-dev.txt")
    assert "-r requirements.txt" in lines
    text = "\n".join(lines)
    assert "pytest>=9.2,<9.3" in text
    assert "pytest-asyncio>=1.5,<1.6" in text


# --- production code -------------------------------------------------------

def _runtime_modules() -> list[pathlib.Path]:
    return sorted((BACKEND / "app").rglob("*.py"))


def test_application_never_imports_test_tooling() -> None:
    offenders = []
    for module in _runtime_modules():
        tree = ast.parse(module.read_text(encoding="utf-8"), filename=str(module))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                names = [alias.name.split(".")[0] for alias in node.names]
            elif isinstance(node, ast.ImportFrom):
                names = [(node.module or "").split(".")[0]]
            else:
                continue
            for name in names:
                if name in {"pytest", "pytest_asyncio", "ruff"}:
                    offenders.append(f"{module.relative_to(BACKEND)}:{node.lineno} imports {name}")
    assert not offenders, offenders


# --- image / lockfiles -----------------------------------------------------

def test_dockerfile_installs_only_runtime_requirements() -> None:
    dockerfile = (BACKEND / "Dockerfile").read_text(encoding="utf-8")
    assert "requirements.txt" in dockerfile
    assert "requirements-dev" not in dockerfile


@pytest.mark.parametrize("name", ["requirements.lock", "requirements-dev.lock"])
def test_lockfiles_exist_and_carry_hashes(name: str) -> None:
    path = BACKEND / name
    if not path.is_file():  # pragma: no cover - lockfiles are committed in R.2
        pytest.skip(f"{name} is not present in this checkout")
    text = path.read_text(encoding="utf-8")
    pins = [line for line in text.splitlines() if "==" in line and not line.startswith(" ")]
    assert len(pins) > 50, f"{name} looks like a direct-dependency file, not a lock"
    assert text.count("--hash=sha256:") > 100, f"{name} has no hashes"
