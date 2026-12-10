# Python dependency audit artefacts

Local run of `scripts/ci/python_audit.py` on commit `56a713a` (branch
`pocketscore-v1.1-b`), produced because CI artefact contents are not downloadable
from this environment. The same script runs in the `python-audit` job of
`.github/workflows/docker-verify.yml`, and that job uploads its own copy as
`python-security-audit-<run_id>`.

| file | meaning |
| --- | --- |
| `metadata.json` | commit, timestamps, audited interpreter target, scanner and uv versions, data source, per-scope exit codes |
| `python-audit-production.json` | raw pip-audit report for `backend/requirements.txt` (full transitive closure) |
| `python-audit-model.json` | raw report for `basic-pitch` plus its non-TensorFlow closure (the way the image installs it) |
| `python-audit-development.json` | raw report for `backend/requirements-dev.txt` (runtime closure + ruff) |
| `python-audit-combined.json` | raw report for the union of the three sets |
| `python-audit-summary.json` | scan status, vulnerability status, per-scope table, deduplicated findings |
| `python-audit-summary.txt` | the same summary in the form CI prints and puts in the job summary |
| `dependency-inventory.json` | package/version inventory per scope (what was actually audited) |
| `vulnerabilities-enriched.json`, `vulnerabilities-graded.json` | per-advisory severity enrichment used while writing the report |

Reading the two status fields:

* `scan_status` is `COMPLETED` only when pip-audit produced a parseable, non-empty
  report for that scope. A scope that produced nothing is `NOT_VERIFIED`.
* `vulnerability_status` is `CLEAN`, `FINDINGS`, `BLOCKING_FINDINGS` (a HIGH or
  CRITICAL advisory affects a package that ships in the image) or `UNKNOWN` when
  the scan did not complete. Findings never downgrade `scan_status`, so "the scan
  found problems" and "the scan did not run" can never be confused.

Scan setup, for reproducibility:

```
uv venv --python 3.11 .audit/venv311
uv pip install --python .audit/venv311/bin/python pip-audit==2.9.0
python3 scripts/ci/python_audit.py --compile --repo-root . --work-dir .audit/ci \
    --out artifacts/python-security-audit \
    --audit-cmd .audit/venv311/bin/pip-audit \
    --runtime-lock .audit/ci/prod.lock --enrich
```

`pip-audit` runs with `--no-deps --disable-pip` against locks produced by
`uv pip compile`, because pip-audit's own resolver shells out to `pip` and, in that
mode, produced no report at all (no JSON, exit code 0). No report is ever treated as
a clean result.
