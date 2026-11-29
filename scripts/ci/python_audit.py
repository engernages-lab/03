#!/usr/bin/env python3
"""Python dependency audit for PocketScore AI (V1.1-C.2.3.4.3 supplement).

Why this exists
---------------
`pip-audit -r requirements.txt` is not usable in this environment: pip-audit shells
out to `pip` to resolve the file, and that subprocess either hangs or produces no
report, which is how earlier CI runs ended up "green" with no JSON at all.

The audit therefore runs in two explicit stages:

1. `uv pip compile` turns each requirements file into a fully pinned lock (the
   complete transitive closure, resolved for the image's interpreter).
2. `pip-audit -r <lock> --no-deps --disable-pip` audits those pins without ever
   invoking pip, so a report either exists or the step fails loudly.

The module keeps the report handling in pure functions (`parse_audit`,
`classify_scan`, `summarise`, `render_text`) so the CI logic is unit-testable
offline; the CLI wires them to the real scanner.

Exit-code semantics of pip-audit 2.9: 0 = no vulns, 1 = vulns found, anything else
is a tool/network failure. A scan that found vulnerabilities has still *completed*,
which is why scan status and vulnerability status are reported separately.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import platform
import subprocess
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

#: Interpreter the locks are resolved for (the deployment target since R.2).
DEFAULT_PYTHON_VERSION = "3.12"

SCAN_COMPLETED = "COMPLETED"
SCAN_NOT_VERIFIED = "NOT_VERIFIED"

VULN_CLEAN = "CLEAN"
VULN_FINDINGS = "FINDINGS"
VULN_BLOCKING = "BLOCKING_FINDINGS"

#: pip-audit exit codes that still mean "the audit ran".
_COMPLETED_EXIT_CODES = (0, 1)

_BAND_ORDER = {"CRITICAL": 0, "HIGH": 1, "MODERATE": 2, "LOW": 3, "UNKNOWN": 4}


class AuditReportError(ValueError):
    """Raised when a pip-audit report is missing, empty or not the expected shape."""


@dataclass
class Scope:
    """One audited dependency set."""

    name: str
    label: str
    lock: Path
    json_path: Path
    exit_code: int = 0
    seconds: float = 0.0
    dependencies: List[Dict[str, Any]] = field(default_factory=list)
    stderr_tail: str = ""
    error: str = ""

    @property
    def scan_status(self) -> str:
        return SCAN_COMPLETED if not self.error else SCAN_NOT_VERIFIED

    @property
    def vulnerability_status(self) -> str:
        if self.scan_status != SCAN_COMPLETED:
            return "UNKNOWN"
        return VULN_FINDINGS if self.findings else VULN_CLEAN

    @property
    def findings(self) -> List[Dict[str, Any]]:
        return findings_of(self.dependencies)


def parse_audit(text: str) -> List[Dict[str, Any]]:
    """Parse a pip-audit JSON report into its dependency list.

    Raises AuditReportError for empty input, invalid JSON, or a payload without the
    expected ``dependencies`` list -- an empty or malformed report must never be
    mistaken for "no vulnerabilities".
    """
    if not text or not text.strip():
        raise AuditReportError("report is empty")
    try:
        payload = json.loads(text)
    except json.JSONDecodeError as exc:
        raise AuditReportError(f"report is not valid JSON: {exc}") from exc
    if not isinstance(payload, dict):
        raise AuditReportError("report root is not an object")
    dependencies = payload.get("dependencies")
    if not isinstance(dependencies, list):
        raise AuditReportError("report has no 'dependencies' list")
    for item in dependencies:
        if not isinstance(item, dict) or "name" not in item or "version" not in item:
            raise AuditReportError("dependency entry is missing name/version")
    return dependencies


def findings_of(dependencies: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Flatten ``dependencies[].vulns[]`` into one finding per (package, advisory)."""
    findings: List[Dict[str, Any]] = []
    for dependency in dependencies:
        for vuln in dependency.get("vulns") or []:
            findings.append({
                "package": dependency.get("name", ""),
                "version": dependency.get("version", ""),
                "id": vuln.get("id", ""),
                "aliases": list(vuln.get("aliases") or []),
                "fix_versions": list(vuln.get("fix_versions") or []),
            })
    return findings


def classify_scan(exit_code: int, report_text: str | None) -> Tuple[str, str]:
    """Return ``(scan_status, reason)`` for one scope.

    A missing/empty/unparseable report is NOT_VERIFIED regardless of the exit code:
    pip-audit can exit 0 while writing nothing, which is exactly the failure mode
    that made the earlier CI run look green.
    """
    if report_text is None:
        return SCAN_NOT_VERIFIED, "no report file was produced"
    try:
        parse_audit(report_text)
    except AuditReportError as exc:
        return SCAN_NOT_VERIFIED, str(exc)
    if exit_code not in _COMPLETED_EXIT_CODES:
        return SCAN_NOT_VERIFIED, f"scanner exited {exit_code} after writing a report"
    return SCAN_COMPLETED, ""


def cvss_base(vector: str) -> Optional[float]:
    """Compute a CVSS v3.0/3.1 base score from a vector string (None if unsupported).

    Follows the specification: ISCBase, scope-dependent Impact, Exploitability and
    the official round-up (ceiling to one decimal).
    """
    if not vector.startswith("CVSS:3"):
        return None
    metrics = dict(part.split(":", 1) for part in vector.split("/")[1:] if ":" in part)
    av = {"N": 0.85, "A": 0.62, "L": 0.55, "P": 0.2}.get(metrics.get("AV", ""))
    ac = {"L": 0.77, "H": 0.44}.get(metrics.get("AC", ""))
    ui = {"N": 0.85, "R": 0.62}.get(metrics.get("UI", ""))
    changed = metrics.get("S") == "C"
    pr = {"N": 0.85, "L": 0.62 if changed else 0.55, "H": 0.27 if changed else 0.5}.get(
        metrics.get("PR", ""))
    cia = {"H": 0.56, "L": 0.22, "N": 0.0}
    conf = cia.get(metrics.get("C", ""))
    integ = cia.get(metrics.get("I", ""))
    avail = cia.get(metrics.get("A", ""))
    if None in (av, ac, ui, pr, conf, integ, avail):
        return None

    isc_base = 1.0 - (1.0 - conf) * (1.0 - integ) * (1.0 - avail)
    impact = (7.52 * (isc_base - 0.029) - 3.25 * (isc_base - 0.02) ** 15
              if changed else 6.42 * isc_base)
    exploitability = 8.22 * av * ac * pr * ui
    if impact <= 0:
        return 0.0
    total = (1.08 if changed else 1.0) * (impact + exploitability)
    total = min(total, 10.0)
    return math.ceil(round(total, 6) * 10) / 10


def band(score: Optional[float], label: str = "") -> str:
    """Map a CVSS score / advisory label onto the report's severity bands."""
    normalised = label.upper()
    if normalised in {"CRITICAL", "HIGH", "MODERATE", "MEDIUM", "LOW"}:
        return "MODERATE" if normalised == "MEDIUM" else normalised
    if score is None:
        return "UNKNOWN"
    if score >= 9.0:
        return "CRITICAL"
    if score >= 7.0:
        return "HIGH"
    if score >= 4.0:
        return "MODERATE"
    return "LOW"


def summarise(scopes: Sequence[Scope], runtime_packages: Iterable[str] = ()) -> Dict[str, Any]:
    """Build the machine-readable summary, keeping scan and vulnerability status apart."""
    runtime = {name.lower() for name in runtime_packages}
    rows: List[Dict[str, Any]] = []
    unique: Dict[Tuple[str, str], Dict[str, Any]] = {}

    for scope in scopes:
        findings = scope.findings
        for finding in findings:
            key = (finding["package"].lower(), finding["id"])
            entry = unique.setdefault(key, {
                **finding,
                "scopes": [],
                "runtime_included": finding["package"].lower() in runtime,
            })
            if scope.name not in entry["scopes"]:
                entry["scopes"].append(scope.name)
        rows.append({
            "scope": scope.name,
            "label": scope.label,
            "lock": str(scope.lock),
            "report": str(scope.json_path),
            "scan_status": scope.scan_status,
            "vulnerability_status": scope.vulnerability_status,
            "scanner_exit_code": scope.exit_code,
            "seconds": scope.seconds,
            "packages": len(scope.dependencies),
            "findings": len(findings),
            "error": scope.error,
        })

    runtime_findings = [f for f in unique.values() if f["runtime_included"]]
    blocking = [f for f in runtime_findings if f.get("band") in ("CRITICAL", "HIGH")]
    scan_statuses = {row["scan_status"] for row in rows}
    overall_scan = SCAN_COMPLETED if scan_statuses == {SCAN_COMPLETED} else SCAN_NOT_VERIFIED

    if overall_scan != SCAN_COMPLETED:
        overall_vulns = "UNKNOWN"
    elif blocking:
        overall_vulns = VULN_BLOCKING
    elif unique:
        overall_vulns = VULN_FINDINGS
    else:
        overall_vulns = VULN_CLEAN

    counts: Dict[str, int] = {}
    for finding in unique.values():
        severity = finding.get("band", "UNKNOWN")
        counts[severity] = counts.get(severity, 0) + 1

    return {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "scan_status": overall_scan,
        "vulnerability_status": overall_vulns,
        "severity_counts": counts,
        "scopes": rows,
        "findings": sorted(unique.values(),
                           key=lambda f: (_BAND_ORDER.get(f.get("band", "UNKNOWN"), 9),
                                          f["package"], f["id"])),
    }


def finalise_vulnerability_status(summary: Dict[str, Any]) -> str:
    """Derive vulnerability_status from the findings, after any enrichment.

    Kept separate from summarise() because severity bands only exist once the OSV
    enrichment has run; computing the status earlier would hide blocking findings.
    """
    if summary.get("scan_status") != SCAN_COMPLETED:
        return "UNKNOWN"
    findings = summary.get("findings") or []
    if not findings:
        return VULN_CLEAN
    blocking = [f for f in findings
                if f.get("runtime_included") and f.get("band") in ("CRITICAL", "HIGH")]
    return VULN_BLOCKING if blocking else VULN_FINDINGS


def recount_severities(summary: Dict[str, Any]) -> Dict[str, int]:
    """Recompute severity counts after enrichment (summarise() runs too early)."""
    counts: Dict[str, int] = {}
    for finding in summary.get("findings") or []:
        severity = finding.get("band", "UNKNOWN")
        counts[severity] = counts.get(severity, 0) + 1
    summary["severity_counts"] = counts
    return counts


def render_text(summary: Dict[str, Any]) -> str:
    """Human-readable report; every NOT VERIFIED item is called out explicitly."""
    lines: List[str] = []
    lines.append("PocketScore AI - Python dependency audit")
    lines.append(f"generated: {summary['generated_at']}")
    lines.append(f"scan_status: {summary['scan_status']}")
    lines.append(f"vulnerability_status: {summary['vulnerability_status']}")
    lines.append("")
    lines.append(f"{'scope':<14}{'scan':<14}{'vulns':<12}{'packages':>9}{'findings':>10}{'exit':>6}")
    for row in summary["scopes"]:
        lines.append(
            f"{row['scope']:<14}{row['scan_status']:<14}{row['vulnerability_status']:<12}"
            f"{row['packages']:>9}{row['findings']:>10}{row['scanner_exit_code']:>6}")
        if row.get("error"):
            lines.append(f"    reason: {row['error']}")
    lines.append("")
    counts = summary.get("severity_counts") or {}
    if counts:
        lines.append("severity: " + ", ".join(f"{k}={v}" for k, v in sorted(
            counts.items(), key=lambda kv: _BAND_ORDER.get(kv[0], 9))))
    else:
        lines.append("severity: none reported")
    lines.append("")
    if summary["findings"]:
        lines.append("findings:")
        for finding in summary["findings"]:
            runtime = "runtime" if finding.get("runtime_included") else "not-in-image"
            fixes = ", ".join(finding.get("fix_versions") or []) or "no fixed version listed"
            lines.append(
                f"  [{finding.get('band', 'UNKNOWN'):<8}] {finding['package']}=={finding['version']} "
                f"{finding['id']} ({runtime}) -> fix: {fixes}")
    else:
        lines.append("findings: none")
    if summary["scan_status"] != SCAN_COMPLETED:
        lines.append("")
        lines.append("NOT VERIFIED: at least one scope produced no usable report; "
                     "this is not a clean result.")
    return "\n".join(lines) + "\n"


def _read(path: Path) -> Optional[str]:
    try:
        return path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None


SCOPE_LABELS = {
    "production": "runtime closure installed in the image",
    "model": "basic-pitch plus its non-TensorFlow closure (image install)",
    "development": "runtime closure plus ruff (test/build tooling)",
    "combined": "union of runtime, model and development sets",
}


def _compile(uv: str, requirements: Path, out: Path, env: Dict[str, str],
             python_version: str = DEFAULT_PYTHON_VERSION,
             no_deps: bool = False) -> None:
    """Resolve a requirements file into a fully pinned lock with uv."""
    command = [uv, "pip", "compile", str(requirements),
               "--python-version", python_version,
               "--python-platform", "linux", "--no-header", "-o", str(out)]
    if no_deps:
        command.append("--no-deps")
    completed = subprocess.run(command, capture_output=True, text=True, encoding="utf-8",
                               env=env, timeout=900)
    if completed.returncode != 0:
        raise SystemExit(f"lock compilation failed for {requirements}:\n"
                         f"{(completed.stderr or '')[-800:]}")


def _pins(path: Path) -> List[str]:
    return [line.strip() for line in path.read_text(encoding="utf-8").splitlines()
            if "==" in line and not line.strip().startswith("#")]


def compile_locks(repo_root: Path, uv: str, work_dir: Path, env: Dict[str, str],
                  python_version: str = DEFAULT_PYTHON_VERSION) -> List[Tuple[str, Path]]:
    """Build the four locks the audit needs, matching how the image installs.

    The image installs requirements.txt, then basic-pitch with --no-deps, whose
    non-TensorFlow closure is already part of requirements.txt. The model set is
    therefore that union, not a TensorFlow resolution.
    """
    work_dir.mkdir(parents=True, exist_ok=True)
    backend = repo_root / "backend"
    _compile(uv, backend / "requirements.txt", work_dir / "prod.lock", env, python_version)
    _compile(uv, backend / "requirements-model.txt", work_dir / "model-only.lock", env,
             python_version, no_deps=True)
    _compile(uv, backend / "requirements-dev.txt", work_dir / "dev.lock", env, python_version)

    model_pins = sorted({*_pins(work_dir / "prod.lock"), *_pins(work_dir / "model-only.lock")})
    combined_pins = sorted({*model_pins, *_pins(work_dir / "dev.lock")})
    (work_dir / "model.lock").write_text("\n".join(model_pins) + "\n", encoding="utf-8")
    (work_dir / "combined.lock").write_text("\n".join(combined_pins) + "\n", encoding="utf-8")

    return [
        ("production", work_dir / "prod.lock"),
        ("model", work_dir / "model.lock"),
        ("development", work_dir / "dev.lock"),
        ("combined", work_dir / "combined.lock"),
    ]


def run_scope(scope: Scope, audit_cmd: Sequence[str], env: Dict[str, str],
              timeout: int, cache_dir: Optional[Path] = None) -> None:
    """Execute pip-audit for one lock and record the outcome (never raises)."""
    if scope.json_path.exists():
        scope.json_path.unlink()
    started = time.perf_counter()
    try:
        completed = subprocess.run(
            [*audit_cmd, "-r", str(scope.lock), "--no-deps", "--disable-pip",
             "--format", "json", "--output", str(scope.json_path),
             "--progress-spinner", "off", "--timeout", "45",
             *(["--cache-dir", str(cache_dir)] if cache_dir else [])],
            capture_output=True, text=True, encoding="utf-8", errors="replace", env=env, timeout=timeout,
        )
        scope.exit_code = completed.returncode
        scope.stderr_tail = (completed.stderr or "")[-500:]
    except subprocess.TimeoutExpired:
        scope.exit_code = -1
        scope.error = f"scanner timed out after {timeout}s"
    except OSError as exc:
        scope.exit_code = -1
        scope.error = f"scanner could not start: {exc}"
    scope.seconds = round(time.perf_counter() - started, 1)

    status, reason = classify_scan(scope.exit_code, _read(scope.json_path))
    if status != SCAN_COMPLETED:
        scope.error = scope.error or reason
        return
    try:
        scope.dependencies = parse_audit(_read(scope.json_path) or "")
    except AuditReportError as exc:  # pragma: no cover - classify_scan already parsed
        scope.error = str(exc)


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Audit PocketScore Python dependencies")
    parser.add_argument("--lock", action="append", nargs=2, metavar=("NAME", "PATH"),
                        default=[], help="scope name and its pinned lock file")
    parser.add_argument("--compile", action="store_true",
                        help="build the four locks from backend/requirements*.txt with uv")
    parser.add_argument("--repo-root", type=Path, default=Path("."))
    parser.add_argument("--work-dir", type=Path, default=Path(".audit"))
    parser.add_argument("--uv", default="uv", help="uv executable used for lock compilation")
    parser.add_argument("--python-version", default=DEFAULT_PYTHON_VERSION,
                        help="interpreter the locks are resolved for")
    parser.add_argument("--label", action="append", default=[], metavar="NAME=TEXT")
    parser.add_argument("--out", type=Path, required=True, help="artefact directory")
    parser.add_argument("--runtime-lock", type=Path,
                        help="lock describing the packages that ship in the image")
    parser.add_argument("--audit-cmd", default="pip-audit",
                        help="pip-audit executable (pinned in CI)")
    parser.add_argument("--timeout", type=int, default=300)
    parser.add_argument("--enrich", action="store_true",
                        help="query OSV for severity/CVSS (network dependent)")
    args = parser.parse_args(argv)

    args.out.mkdir(parents=True, exist_ok=True)
    labels = {}
    for item in args.label:
        name, _, text = item.partition("=")
        labels[name] = text

    env = dict(os.environ)
    env.setdefault("UV_CACHE_DIR", str((args.work_dir / "uv-cache").resolve()))

    pairs = [tuple(item) for item in args.lock]
    if args.compile:
        compiled = compile_locks(args.repo_root.resolve(), args.uv,
                                 args.work_dir.resolve(), env, args.python_version)
        pairs = [*compiled, *pairs]
    if not pairs:
        print("::error title=python-audit::no scope to audit (pass --compile or --lock)",
              file=sys.stderr)
        return 1

    # Read after compilation: --runtime-lock usually points at a freshly built lock.
    runtime_packages: List[str] = []
    if args.runtime_lock and args.runtime_lock.is_file():
        for line in args.runtime_lock.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if "==" in line and not line.startswith("#"):
                runtime_packages.append(line.split("==", 1)[0].strip())

    scopes: List[Scope] = []
    for name, path in pairs:
        lock = Path(path)
        scope = Scope(name=name, label=labels.get(name, SCOPE_LABELS.get(name, name)),
                      lock=lock,
                      json_path=args.out / f"python-audit-{name}.json")
        if not lock.is_file():
            scope.error = f"lock file missing: {lock}"
        else:
            cache = (args.work_dir / "pip-audit-cache").resolve()
            cache.mkdir(parents=True, exist_ok=True)
            run_scope(scope, [args.audit_cmd], env, args.timeout, cache)
        print(f"[{name}] scan={scope.scan_status} exit={scope.exit_code} "
              f"packages={len(scope.dependencies)} findings={len(scope.findings)}"
              + (f" error={scope.error}" if scope.error else ""))
        if scope.stderr_tail:
            print(scope.stderr_tail, file=sys.stderr)
        scopes.append(scope)

    summary = summarise(scopes, runtime_packages)
    if args.enrich:
        summary["findings"] = _enrich(summary["findings"])
    summary["vulnerability_status"] = finalise_vulnerability_status(summary)
    recount_severities(summary)

    metadata = {
        "project": "PocketScore AI",
        "phase": "V1.1-C.2.3.4.3-python-audit",
        "commit": os.environ.get("GITHUB_SHA", "") or _git_sha(args.repo_root),
        "generated_at": summary["generated_at"],
        # The locks are resolved for the image interpreter; the driver that runs this
        # script is irrelevant to what was audited, so both are recorded separately.
        "python_target": f"{args.python_version} (uv pip compile --python-version "
                           f"{args.python_version} --python-platform linux)",
        "python_driver": platform.python_version(),
        "platform": platform.platform(),
        "audit_tool": args.audit_cmd,
        "audit_tool_version": _tool_version(args.audit_cmd),
        "uv_version": _tool_version("uv"),
        "vulnerability_source": "OSV (pip-audit --vulnerability-service osv, batched)",
        "scopes": [{"name": s.name, "lock": str(s.lock), "scan_status": s.scan_status,
                    "scanner_exit_code": s.exit_code, "seconds": s.seconds}
                   for s in scopes],
        "scan_status": summary["scan_status"],
        "vulnerability_status": summary["vulnerability_status"],
    }

    (args.out / "python-audit-summary.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8")
    (args.out / "python-audit-summary.txt").write_text(
        render_text(summary), encoding="utf-8")
    (args.out / "metadata.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    (args.out / "dependency-inventory.json").write_text(json.dumps(
        {s.name: [{"name": d["name"], "version": d["version"]} for d in s.dependencies]
         for s in scopes}, indent=2), encoding="utf-8")

    print(render_text(summary))

    if summary["scan_status"] != SCAN_COMPLETED:
        print("::error title=python-audit::at least one scope was NOT VERIFIED", file=sys.stderr)
        return 1
    if summary["vulnerability_status"] == VULN_BLOCKING:
        blocking = [f for f in summary["findings"]
                    if f.get("runtime_included") and f.get("band") in ("CRITICAL", "HIGH")]
        print(f"::warning title=python-audit::{len(blocking)} HIGH/CRITICAL advisory(ies) "
              f"affect packages shipped in the image", file=sys.stderr)
    return 0


def _git_sha(repo_root: Path) -> str:
    """Best-effort commit id so a local run is attributable too."""
    try:
        completed = subprocess.run(["git", "rev-parse", "HEAD"], cwd=repo_root,
                                   capture_output=True, text=True, encoding="utf-8",
                                   errors="replace", timeout=30)
        return (completed.stdout or "").strip()
    except Exception:  # noqa: BLE001
        return ""


def _tool_version(command: str) -> str:
    try:
        completed = subprocess.run([command, "--version"], capture_output=True, text=True, encoding="utf-8",
                                   errors="replace", timeout=60)
        return (completed.stdout or completed.stderr or "").strip().splitlines()[0][:120]
    except Exception:  # noqa: BLE001
        return "unavailable"


def _enrich(findings: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Attach severity from OSV, best effort; failures leave the band UNKNOWN."""
    import urllib.error
    import urllib.request

    def fetch(vuln_id: str) -> Dict[str, Any]:
        try:
            with urllib.request.urlopen(
                    f"https://api.osv.dev/v1/vulns/{vuln_id}", timeout=25) as response:
                return json.load(response)
        except (urllib.error.URLError, TimeoutError, ValueError):
            return {}

    for finding in findings:
        record = fetch(finding["id"])
        if not record:
            finding["band"] = "UNKNOWN"
            finding["severity_source"] = "unavailable"
            continue
        label = str((record.get("database_specific") or {}).get("severity") or "")
        vectors = [item.get("score", "") for item in record.get("severity") or []]
        score = cvss_base(vectors[0]) if vectors else None
        if band(score, label.upper()) == "UNKNOWN":
            for alias in finding.get("aliases") or []:
                if alias.startswith("GHSA"):
                    alt = fetch(alias)
                    label = str((alt.get("database_specific") or {}).get("severity") or "")
                    vectors = [item.get("score", "") for item in alt.get("severity") or []]
                    score = cvss_base(vectors[0]) if vectors else score
                    break
        finding["band"] = band(score, label.upper())
        finding["cvss_score"] = score
        finding["cvss_vector"] = vectors[0] if vectors else ""
        finding["summary"] = str(record.get("summary") or "")[:200]
        finding["severity_source"] = "OSV"
    return findings


if __name__ == "__main__":
    raise SystemExit(main())
