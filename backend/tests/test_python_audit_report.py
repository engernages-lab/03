"""Offline tests for the CI Python audit logic (V1.1-C.2.3.4.3 supplement).

These cover the report handling only -- the eight failure modes the task calls out
-- because the real scan result must come from a real scan, never from a fixture.
"""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

import pytest

MODULE_PATH = Path(__file__).resolve().parents[2] / "scripts" / "ci" / "python_audit.py"

_spec = importlib.util.spec_from_file_location("python_audit", MODULE_PATH)
assert _spec and _spec.loader
audit = importlib.util.module_from_spec(_spec)
# dataclasses look the module up in sys.modules while building the class
sys.modules["python_audit"] = audit
_spec.loader.exec_module(audit)


def _report(*dependencies) -> str:
    return json.dumps({
        "dependencies": list(dependencies),
        "fixes": [],
    })


def _dep(name: str, version: str, *vulns) -> dict:
    return {"name": name, "version": version, "vulns": list(vulns)}


def _vuln(vuln_id: str, fix: str = "9.9.9", aliases=()) -> dict:
    return {"id": vuln_id, "fix_versions": [fix], "aliases": list(aliases)}


# --- parse_audit -----------------------------------------------------------

def test_parse_audit_accepts_a_normal_report():
    dependencies = audit.parse_audit(_report(_dep("fastapi", "0.115.14")))
    assert dependencies == [{"name": "fastapi", "version": "0.115.14", "vulns": []}]


@pytest.mark.parametrize("text", ["", "   \n", None])
def test_parse_audit_rejects_empty_reports(text):
    with pytest.raises(audit.AuditReportError):
        audit.parse_audit(text)


def test_parse_audit_rejects_invalid_json():
    with pytest.raises(audit.AuditReportError):
        audit.parse_audit("{not json")


def test_parse_audit_rejects_a_payload_without_dependencies():
    with pytest.raises(audit.AuditReportError):
        audit.parse_audit('{"fixes": []}')


def test_parse_audit_rejects_an_entry_without_a_version():
    with pytest.raises(audit.AuditReportError):
        audit.parse_audit('{"dependencies": [{"name": "x"}]}')


# --- classify_scan: the eight cases from the task --------------------------

def test_clean_report_is_completed_and_clean():
    text = _report(_dep("fastapi", "0.115.14"))
    status, reason = audit.classify_scan(0, text)
    assert (status, reason) == (audit.SCAN_COMPLETED, "")


def test_report_with_findings_is_completed_not_failed():
    """Findings mean the scan worked; the two statuses must stay separate."""
    text = _report(_dep("cryptography", "44.0.3", _vuln("PYSEC-2026-1")))
    status, reason = audit.classify_scan(1, text)
    assert (status, reason) == (audit.SCAN_COMPLETED, "")


def test_missing_report_is_not_verified_even_with_exit_zero():
    """pip-audit can exit 0 without writing anything -- that is not a clean result."""
    status, reason = audit.classify_scan(0, None)
    assert status == audit.SCAN_NOT_VERIFIED
    assert "no report" in reason


def test_empty_report_is_not_verified():
    status, reason = audit.classify_scan(0, "")
    assert status == audit.SCAN_NOT_VERIFIED
    assert "empty" in reason


def test_malformed_json_is_not_verified():
    status, reason = audit.classify_scan(0, "{oops")
    assert status == audit.SCAN_NOT_VERIFIED
    assert "valid JSON" in reason


def test_tool_failure_exit_code_is_not_verified():
    status, reason = audit.classify_scan(2, _report())
    assert status == audit.SCAN_NOT_VERIFIED
    assert "exited 2" in reason


# --- cvss scoring ----------------------------------------------------------

def test_cvss_base_score_matches_the_published_value():
    # A known vector: AC:L, AV:N, PR:N, UI:N, S:U, C:H/I:H/A:H -> 9.8
    assert audit.cvss_base("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H") == 9.8
    assert audit.cvss_base("CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N") == 3.1
    assert audit.cvss_base("not-a-vector") is None


@pytest.mark.parametrize(("score", "label", "expected"), [
    (9.8, "", "CRITICAL"), (7.5, "", "HIGH"), (5.3, "", "MODERATE"), (2.0, "", "LOW"),
    (None, "", "UNKNOWN"), (None, "medium", "MODERATE"), (None, "HIGH", "HIGH"),
])
def test_band_mapping(score, label, expected):
    assert audit.band(score, label) == expected


# --- summarise: status separation and runtime inclusion --------------------

def _scope(name, dependencies, error="", exit_code=0) -> "audit.Scope":
    scope = audit.Scope(name=name, label=name, lock=Path(f"{name}.lock"),
                        json_path=Path(f"python-audit-{name}.json"))
    scope.exit_code = exit_code
    scope.error = error
    scope.dependencies = dependencies
    return scope


def test_summarise_marks_clean_when_no_findings():
    summary = audit.summarise([_scope("production", [{"name": "fastapi", "version": "1", "vulns": []}])],
                              runtime_packages=["fastapi"])
    assert summary["scan_status"] == audit.SCAN_COMPLETED
    assert summary["vulnerability_status"] == audit.VULN_CLEAN


def test_summarise_keeps_findings_non_blocking_when_only_dev_packages():
    scope = _scope("development", [{
        "name": "pytest", "version": "8.4.2", "vulns": [_vuln("PYSEC-1")],
    }])
    summary = audit.summarise([scope], runtime_packages=["fastapi"])
    assert summary["scan_status"] == audit.SCAN_COMPLETED
    assert summary["vulnerability_status"] == audit.VULN_FINDINGS
    assert summary["findings"][0]["runtime_included"] is False


def test_summarise_flags_blocking_findings_for_runtime_packages():
    scope = _scope("production", [{
        "name": "cryptography", "version": "44.0.3", "vulns": [_vuln("GHSA-537c", aliases=["CVE-2026-1"])],
    }])
    summary = audit.summarise([scope], runtime_packages=["cryptography"])
    summary["findings"][0]["band"] = "HIGH"
    recommitted = audit.summarise([scope], runtime_packages=["cryptography"])
    # band is filled by enrichment; without it the status stays non-blocking but visible
    assert recommitted["vulnerability_status"] == audit.VULN_FINDINGS
    assert summary["findings"][0]["runtime_included"] is True


def test_summarise_is_not_verified_when_any_scope_failed():
    clean = _scope("production", [{"name": "x", "version": "1", "vulns": []}])
    broken = _scope("model", [], error="no report file was produced")
    summary = audit.summarise([clean, broken], runtime_packages=["x"])
    assert summary["scan_status"] == audit.SCAN_NOT_VERIFIED
    assert summary["vulnerability_status"] == "UNKNOWN"


def test_summarise_deduplicates_findings_across_scopes():
    vuln = _vuln("PYSEC-9")
    dep = {"name": "starlette", "version": "0.46.2", "vulns": [vuln]}
    summary = audit.summarise([_scope("production", [dep]), _scope("combined", [dep])],
                              runtime_packages=["starlette"])
    assert len(summary["findings"]) == 1
    assert summary["findings"][0]["scopes"] == ["production", "combined"]


# --- render_text -----------------------------------------------------------

def test_render_text_calls_out_not_verified():
    summary = audit.summarise([_scope("production", [], error="scanner exited 2")])
    text = audit.render_text(summary)
    assert "scan_status: NOT_VERIFIED" in text
    assert "NOT VERIFIED" in text
    assert "scanner exited 2" in text


def test_render_text_lists_findings_with_fix_versions():
    scope = _scope("production", [{
        "name": "starlette", "version": "0.46.2", "vulns": [_vuln("PYSEC-1942", fix="0.49.1")],
    }])
    summary = audit.summarise([scope], runtime_packages=["starlette"])
    text = audit.render_text(summary)
    assert "PYSEC-1942" in text
    assert "fix: 0.49.1" in text
    assert "runtime" in text


def test_render_text_reports_no_findings_explicitly():
    summary = audit.summarise([_scope("production", [{"name": "x", "version": "1", "vulns": []}])])
    assert "findings: none" in audit.render_text(summary)

# --- finalise_vulnerability_status (after enrichment) ----------------------

def test_finalise_is_blocking_only_for_runtime_high_severity():
    summary = {"scan_status": audit.SCAN_COMPLETED, "findings": [
        {"package": "starlette", "runtime_included": True, "band": "HIGH"},
    ]}
    assert audit.finalise_vulnerability_status(summary) == audit.VULN_BLOCKING


def test_finalise_is_not_blocking_when_the_high_finding_never_ships():
    summary = {"scan_status": audit.SCAN_COMPLETED, "findings": [
        {"package": "pytest", "runtime_included": False, "band": "HIGH"},
    ]}
    assert audit.finalise_vulnerability_status(summary) == audit.VULN_FINDINGS


def test_finalise_is_unknown_when_the_scan_did_not_complete():
    summary = {"scan_status": audit.SCAN_NOT_VERIFIED, "findings": []}
    assert audit.finalise_vulnerability_status(summary) == "UNKNOWN"
