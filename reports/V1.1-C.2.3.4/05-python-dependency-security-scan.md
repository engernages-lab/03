# V1.1-C.2.3.4.3 补充 · Python 依赖安全扫描报告

- 阶段：V1.1-C.2.3.4.3（Upload Rate Limiting, Supply-chain & Runtime Hardening）· Python Dependency Security Scan 补充验证
- 日期：2026-11-29
- 分支：`pocketscore-v1.1-b`
- 起点提交：`56a713a`（C.2.3.4.3 报告提交）
- 扫描与实现提交：`a571db6` → `7f03d6a`（CI 修复）
- 最终 CI 运行：`46231129747`（两个 job 均 success）
- 上一阶段遗留项：`pip-audit NOT VERIFIED`

---

## 1. 结论速览

| 维度 | 结果 |
| --- | --- |
| 扫描执行状态（scan_status） | **COMPLETED** —— 四个依赖集合全部产出可解析、非空的报告 |
| 漏洞状态（vulnerability_status） | **BLOCKING_FINDINGS** —— 14 条公告，其中 6 条 HIGH 影响镜像内包 |
| 漏洞总数 | 14（去重后）· HIGH 6 / MODERATE 8 |
| 受影响包 | `cryptography 44.0.3`、`starlette 0.46.2`、`pytest 8.4.2` |
| 本次是否修改依赖 | **否**（原因见 §9，属独立整改） |
| CI 真实执行 | `46231129747` @ `7f03d6a`：`python-audit` job 8/8 步成功；`docker-verify` job 亦成功 |
| CI 独立佐证 | annotation：`python-audit: 6 HIGH/CRITICAL advisory(ies) affect packages shipped in the image`（与本机结果一致） |

### 判定

- **扫描任务：PASS**（真实执行、报告有效、CI 可核验、状态未混用）。
- **C.2.3.4.3 阶段：仍为 CONDITIONAL PASS**。理由：发现 6 条 HIGH 影响生产镜像，且**本次未修复**（修复需要放弃 Python 3.9 + FastAPI/Starlette 大版本升级，属独立整改）。按任务书 §14，扫描完成不等于安全 PASS。

---

## 2. Git 与工作区基线

```
branch              pocketscore-v1.1-b
HEAD                7f03d6a   (a571db6 audit 实现, 7f03d6a CI 修复)
origin/main         9e7cd419…  (未改动)
origin/pocketscore-v1.1-b   7f03d6a
workspace           clean (git status --short 为空)
```

说明：任务书标注的起点提交为 `ed9e947`；实际 HEAD 为 `56a713a`（其后是上一轮的纯文档报告提交 `56a713a`），两者差异**仅文档**，无代码变更。未执行任何 reset / force / clean。

---

## 3. Python 版本（三个不同角色，必须区分）

| 角色 | 版本 | 说明 |
| --- | --- | --- |
| 生产镜像解释器 | **CPython 3.11** | `backend/Dockerfile` 基础镜像 `python:3.11-slim@sha256:7032…` |
| 依赖解析目标 | **3.11** | `uv pip compile --python-version 3.11 --python-platform linux`，与镜像一致 |
| 扫描工具解释器 | **3.11.15** | `.audit/venv311`（`uv venv --python 3.11`），pip-audit 2.9.0 运行于此 |
| 本地开发解释器 | 3.9.13 | `backend/.venv`，仅用于跑测试与驱动脚本；**不是**扫描目标 |
| CI 驱动解释器 | runner 自带 `python3` | 只负责调用脚本；实际审计在 uv 建出的 3.11 环境 + 锁文件上完成 |

`requirements.txt` 头注释声明支持 CPython 3.9 与 3.11 双解释器，这一声明直接影响修复方案（§9）。

---

## 4. 依赖文件清单与实际安装关系

| 文件 | 内容 | 在镜像中的安装方式 |
| --- | --- | --- |
| `backend/requirements.txt` | 运行时闭包 85 个包（含 `pytest`/`pytest-asyncio` 测试工具） | `pip install -r requirements.txt` |
| `backend/requirements-model.txt` | `basic-pitch>=0.4,<0.5` | `pip install --no-deps -r requirements-model.txt`（刻意不装 TensorFlow，改用镜像内 `nmp.onnx` + onnxruntime） |
| `backend/requirements-dev.txt` | `-r requirements.txt` + `ruff==0.5.0` | 仅开发/CI，不入镜像 |
| `backend/pyproject.toml` | ruff 配置（无 `[project]` 依赖段） | 不参与安装 |

因此**不存在**独立的 `basic-pitch` 依赖闭包：它的非 TensorFlow 闭包已被手工列进 `requirements.txt`（镜像注释明确说明）。这决定了「模型集合」的扫描范围（§5）。

未使用：pip editable 安装、本地包、Git URL、私有索引、`direct URL`、可选依赖组。

---

## 5. 扫描范围设计

| 集合 | 锁文件 | 包数 | 构成 |
| --- | --- | --- | --- |
| Production | `prod.lock` | 85 | `uv pip compile backend/requirements.txt`（完整传递闭包） |
| Model | `model.lock` | 86 | `prod.lock` ∪ `{basic-pitch==0.4.0}` —— 即镜像真实安装形态 |
| Development | `dev.lock` | 86 | `uv pip compile backend/requirements-dev.txt`（运行时 + ruff） |
| Combined | `combined.lock` | 87 | 三者并集 |

「Model」为何不是独立解析：若对 `requirements-model.txt` 做完整解析，会按 `basic-pitch` 的 `tensorflow>=2.4.1` 标记把 TensorFlow 拉进来——而镜像**刻意不安装**它。把 TensorFlow 纳入扫描会报告一组镜像中根本不存在的包，属失真。真实覆盖由 `prod.lock ∪ basic-pitch` 给出，报告在此明确声明该范围约束。

---

## 6. 扫描环境与工具

| 项 | 值 |
| --- | --- |
| 扫描工具 | `pip-audit 2.9.0`（固定版本） |
| 解析工具 | `uv 0.11.26`（固定版本，CI 由 `astral-sh/setup-uv@37802adc…` 安装） |
| 漏洞数据源 | **OSV**（`--vulnerability-service osv`，批量查询） |
| 审计命令 | `pip-audit -r <lock> --no-deps --disable-pip --format json --output … --timeout 45` |
| OS | 本地 Windows；CI `ubuntu-latest` |
| 扫描时间（本地） | 2026-11-29T05:40Z |
| 扫描时间（CI） | run `46231129747` |

### 6.1 为什么必须 `--disable-pip`（本次真正的根因）

之前两轮 CI 都拿不到报告，原因不是网络，而是 **pip-audit 解析 requirements 时会 fork `pip` 子进程**：

```
DEBUG:pip_audit._cli:parsed arguments: Namespace(... no_deps=True ...)
（此后不再有任何输出，直到被杀）
```

- 本地同样命令 45 秒无任何进展、无报告；换成 `--disable-pip` + 已锁定文件后，**4.5 秒**产出合法 JSON。
- 早前 CI 的「步骤成功但没有 `python-audit.json`」因此不是偶发，而是必然：进程退出 0，文件从未写入。

现在的流程把「解析」和「审计」彻底分开：`uv pip compile` 负责解析（只读元数据，不 fork pip），`pip-audit --no-deps --disable-pip` 只核对已锁定的版本。两者都不可能再出现「空报告 + 成功退出」。

---

## 7. 漏洞数据库访问

- 数据源：`https://api.osv.dev/v1/vulns/<id>`（严重度/CVSS 富化）+ pip-audit 内置 OSV 批量接口。
- 连通性验证：`POST /v1/querybatch` → HTTP 200（1 秒）；`GET /v1/vulns/PYSEC-2026-1942` → 200。
- 若富化失败（网络/限流），脚本把该条标为 `UNKNOWN` 并在报告中保留 `severity_source: unavailable`，**不会**当作「无风险」。
- 安装失败与数据库不可用被区分：`scan_status` 只反映「是否拿到可解析报告」；`vulnerability_status` 只在 `COMPLETED` 时才给出 CLEAN/FINDINGS。

---

## 8. 扫描结果

### 8.1 各集合状态

| 扫描集合 | scan_status | pip-audit 退出码 | 包数 | 发现数 |
| --- | --- | --- | ---: | ---: |
| Production | COMPLETED | 1（有漏洞） | 85 | 14 |
| Model | COMPLETED | 1 | 86 | 14 |
| Development | COMPLETED | 1 | 86 | 14 |
| Combined | COMPLETED | 1 | 87 | 14 |

> 退出码 1 = 扫描成功且发现漏洞；这**不是**失败。四个集合的发现集合相同，说明差异包（`ruff`、`basic-pitch`）本身无公告。

### 8.2 严重程度分布（去重后 14 条）

| 等级 | 数量 |
| --- | ---: |
| Critical | 0 |
| High | **6** |
| Moderate | **8** |
| Low | 0 |
| Unknown | 0 |

### 8.3 逐条明细

| # | 包 | 版本 | 公告 | 等级 | CVSS | 修复版本 | 在镜像内 | 说明 |
| ---: | --- | --- | --- | --- | ---: | --- | --- | --- |
| 1 | `cryptography` | 44.0.3 | `GHSA-537c-gmf6-5ccf` | HIGH | 7.5 | 48.0.1 | 是 | 打包 OpenSSL 漏洞；需 ≥48.0.1 |
| 2 | `cryptography` | 44.0.3 | `PYSEC-2026-2141` | MODERATE | 6.5 | 46.0.5 | 是 | 见 OSV 记录 |
| 3 | `cryptography` | 44.0.3 | `PYSEC-2026-35` | MODERATE | 5.3 | 46.0.6 | 是 | 见 OSV 记录 |
| 4 | `cryptography` | 44.0.3 | `PYSEC-2026-3552` | HIGH | — | 50.0.0 | 是 | PKCS#7 解密；本项目未使用 PKCS#7 |
| 5 | `cryptography` | 44.0.3 | `PYSEC-2026-3553` | HIGH | — | 49.0.0 | 是 | X.509 链校验；本项目无链校验代码 |
| 6 | `cryptography` | 44.0.3 | `PYSEC-2026-3554` | MODERATE | — | 49.0.0 | 是 | 通配符 DNS 校验；本项目无主机名校验 |
| 7 | `pytest` | 8.4.2 | `PYSEC-2026-1845` | MODERATE | 6.8 | 9.0.3 | 是 | 见 OSV 记录 |
| 8 | `starlette` | 0.46.2 | `PYSEC-2026-161` | MODERATE | 6.5 | 1.0.1 | 是 | Host 头污染；暴露面待定 |
| 9 | `starlette` | 0.46.2 | `PYSEC-2026-1941` | MODERATE | 5.3 | 0.47.2 | 是 | 大文件 multipart DoS；上传可达，受 50MB 限制 |
| 10 | `starlette` | 0.46.2 | `PYSEC-2026-1942` | HIGH | 7.5 | 0.49.1 | 是 | Range 头 O(n²) DoS；/static 可达 |
| 11 | `starlette` | 0.46.2 | `PYSEC-2026-2280` | MODERATE | 5.3 | 1.1.0 | 是 | 见 OSV 记录 |
| 12 | `starlette` | 0.46.2 | `PYSEC-2026-2281` | HIGH | 7.5 | 1.1.0 | 是 | 见 OSV 记录 |
| 13 | `starlette` | 0.46.2 | `PYSEC-2026-248` | MODERATE | 5.3 | 1.3.0 | 是 | 见 OSV 记录 |
| 14 | `starlette` | 0.46.2 | `PYSEC-2026-249` | HIGH | 7.5 | 1.3.1 | 是 | 见 OSV 记录 |

### 8.4 分级方法

- 优先采用 OSV 记录自带的 CVSS v3 向量，按 CVSS v3.1 规范计算 base score（`scripts/ci/python_audit.py::cvss_base`，含官方 round-up），再映射到 Critical≥9.0 / High≥7.0 / Moderate≥4.0。
- 无 CVSS 的记录回退到 `database_specific.severity`（GHSA 标签）。
- **已知分歧**：`PYSEC-2026-1845`（pytest）OSV CVSS 为 6.8（Moderate），而其 GHSA 别名 `GHSA-6w46-j5rx-g56g` 标注 HIGH。本报告采用 OVS CVSS（6.8 → Moderate）并在此标注该分歧，不擅自改写工具原始数值。

---

## 9. 生产镜像包含情况与可利用性分析

### 9.1 是否进入镜像

`runtime_included=true` 的判定依据是「包名出现在 `prod.lock`（镜像安装闭包）中」。因此 `pytest` 虽为测试工具，仍会随 `pip install -r requirements.txt` 进入镜像（`requirements.txt` 同时包含运行时与测试依赖），但**不被应用代码导入**。

| 包 | 在镜像内 | 应用是否使用 |
| --- | --- | --- |
| `cryptography 44.0.3` | 是 | **是**：`app/core/crypto.py` 用 `Fernet` 加密第三方令牌；`app/services/sources/apple.py` 用 `ec` + `serialization` 生成 Apple Music ES256 开发者令牌 |
| `starlette 0.46.2` | 是 | **是**（FastAPI 底层）：`app/main.py` 挂载 `/static`（`StaticFiles`），上传走 multipart |
| `pytest 8.4.2` | 是 | **否**（仅测试期） |

### 9.2 逐组可利用性（有证据才下结论）

**cryptography（6 条）**

| 公告 | 主题 | 本项目可利用性 |
| --- | --- | --- |
| `GHSA-537c-gmf6-5ccf` | 轮子内打包的 OpenSSL 漏洞 | `NOT DETERMINED` —— 需按 OpenSSL 具体 CVE 与所用 API 逐条核对，本任务未做 |
| `PYSEC-2026-3552` | PKCS#7 EnvelopedData 解密（Bleichenbacher） | **不可达**：全仓库无 `pkcs7`/`PKCS7` 调用（grep 证据），仅用 `Fernet` 与 ECDSA 签名 |
| `PYSEC-2026-3553` | 重复自签名中间证书导致过期校验被绕过 | **不可达**：无 X.509 链校验代码（无 `x509`、`load_pem_private_key` 仅用于读取自己的私钥） |
| `PYSEC-2026-3554` | 通配符 DNS 名称校验缺陷 | **不可达**：无主机名/证书校验路径 |
| `PYSEC-2026-2141`、`PYSEC-2026-35` | 见 §8.3 明细 | `NOT DETERMINED` |

**starlette（7 条）**

| 公告 | 主题 | 本项目可利用性 |
| --- | --- | --- |
| `PYSEC-2026-1942` (HIGH) | `FileResponse` 的 Range 头合并 O(n²) DoS | **可达**：`/static` 由 `StaticFiles` 提供 Range 支持；缓解=通用限流 120 req/min/IP（`app/core/ratelimit.py`），但单请求 CPU 放大未被独立限制 → **部分缓解，NOT FIXED** |
| `PYSEC-2026-1941` | 大文件 multipart 解析 DoS | **可达**：上传接口；缓解=`POCKETSCORE_MAX_UPLOAD_MB=50` 与上传桶 10 req/min |
| `PYSEC-2026-161` (BadHost) | 缺失 Host 头校验导致 `request.url.path` 被污染 | `NOT DETERMINED` —— 应用不校验 Host，实际暴露面取决于 Railway 边缘代理行为，未验证 |
| `PYSEC-2026-2280/2281/248/249` | 见明细 | `NOT DETERMINED` |

**pytest（1 条）**：仅测试期，生产运行时不可达。

> 结论：`NOT DETERMINED` 是刻意的——没有 PoC 或明确源码证据时不得宣称不可利用。

---

## 10. 修复版本与兼容性（为什么本次不改依赖）

| 包 | 当前 | 修复全部所需版本 | 兼容性判定 |
| --- | --- | --- | --- |
| `cryptography` | 44.0.3 | **≥50.0.0**（`3552` 需 50.0.0；`3553/3554` 需 49.0.0；`537c` 需 48.0.1） | **与 Python 3.9 不兼容**：`uv pip compile --python-version 3.9` 实测不可满足（`cryptography>=50 only supports >3.9.0, <3.9.1`），即需要放弃 3.9 |
| `starlette` | 0.46.2 | **≥1.3.1**（`249` 需 1.3.1；`2280/2281` 需 1.1.0；`161` 需 1.0.1） | 需要 FastAPI 大版本升级（当前锁 `fastapi 0.115.x` → 候选 `0.165.0` 配 `starlette 1.10.0`），属框架级变更 |
| `pytest` | 8.4.2 | 9.0.3 | 超出 `pytest<9` 约束，需同步升级 `pytest-asyncio`（当前 `<0.24`），影响测试基础设施 |

候选组合在 **Python 3.11** 下可解析（实测）：`cryptography==50.0.2`、`fastapi==0.165.0`、`starlette==1.10.0`、`pytest==9.2.0`。

**本次决定：不修改任何依赖 pin。** 依据任务书 §7.2/§7.4：这属于「大规模依赖升级 + 需要放弃 Python 3.9 + 框架大版本迁移」，必须独立立项，不能在扫描任务里顺手改。分支上也不留半完成的升级。

### 10.1 建议的整改顺序（供下一阶段）

1. 决策 Python 3.9 是否仍在支持矩阵（本地开发环境为 3.9.13，生产为 3.11）。若放弃 3.9 → 可一次升到 `cryptography>=50`。
2. FastAPI/Starlette 升级：`fastapi>=0.165` + `starlette>=1.3.1`，跑全量 613 测试 + 真实 Basic Pitch 转写 + 镜像内测试。
3. `pytest` → 9.x 并同步 `pytest-asyncio`，仅影响 CI。
4. 每步后用本报告的同一脚本复扫，确认 14 → 0 且 `scan_status` 仍为 COMPLETED。

### 10.2 立即可做的低成本缓解（未在本次实施）

- 对 `/static` 的 Range 请求加单请求大小/次数上限（缓解 `PYSEC-2026-1942`）。
- 校验 `Host` 头（缓解 `PYSEC-2026-161`，需确认 Railway 代理行为后实施）。

---

## 11. CI 集成

工作流：`.github/workflows/docker-verify.yml`，新增并行 job **`python-audit`**（Docker 无关，避免扫描故障掩盖运行时验证）。

| # | 步骤 | 作用 |
| --- | --- | --- |
| 1 | Check out repository | 固定 SHA |
| 2 | Install uv (pinned) | `astral-sh/setup-uv@37802adc…`（v7.1.1），`version: 0.11.26` |
| 3 | Prepare the audit toolchain | 建 3.11 venv，装 `pip-audit==2.9.0`，打印版本 |
| 4 | Compile locks and audit every dependency set | `scripts/ci/python_audit.py` 四个集合 |
| 5 | Verify the reports exist, are non-empty and parse | 8 个产物逐个 `test -s` + 全 JSON 解析 + 必须存在 `scan_status:` 行 |
| 6 | Upload audit artefacts | `python-security-audit-<run_id>`，保留 30 天 |
| 7 | Write job summary | 摘要入 `$GITHUB_STEP_SUMMARY` |

同时**移除了** `docker-verify` 里原来那个「尽力而为」的 pip-audit 步骤与其产物告警，避免两处结果互相模糊。

### 11.1 假成功防护

- 工具缺失 → 步骤显式 `::error` + 非零退出（首次运行即触发：runner 无 uv）。
- 报告缺失/为空/不可解析 → `scan_status=NOT_VERIFIED` → 脚本退出 1 → job 失败。
- 依赖数据库不可用 → 该集合无报告 → 同上（不会变成 CLEAN）。
- 发现漏洞 → `vulnerability_status=FINDINGS/BLOCKING_FINDINGS`，job 仍通过，并在 annotation 中显式提示高危项数量。
- 两项状态在 JSON、TXT、job summary 中分别输出，从不合并。

---

## 12. 本地验证（推送前）

| 检查 | 结果 |
| --- | --- |
| YAML 解析（2 个 job / 50 个 step） | 通过 |
| 每个 `run:` 块 `bash -n` | 50/50 通过 |
| 全部 Action 40 位 SHA 固定 | 10/10 通过 |
| 报告解析单测 | **32 例通过**（`backend/tests/test_python_audit_report.py`） |
| 空报告 / 非法 JSON / 缺文件 / 工具失败 → NOT_VERIFIED | 覆盖并通过 |
| 有漏洞但扫描完成 → COMPLETED / FINDINGS | 覆盖并通过 |
| CVSS 计算与分级映射 | 覆盖并通过（含 9.8、3.1 两个已知向量） |
| 去重与 runtime 标记 | 覆盖并通过 |
| 全量后端回归 | **613 passed, 3 skipped** |
| ruff（`app` + `scripts/ci`） | 通过 |

---

## 13. CI 真实执行结果

| 项 | 值 |
| --- | --- |
| Run ID | **46231129747** |
| Workflow | `docker-verify`（含 `docker-verify` 与 `python-audit` 两个 job） |
| Commit SHA | **7f03d6a**（与推送一致） |
| `python-audit` job | **success** —— 8/8 步（含安装、编译、审计、产物校验、上传） |
| `docker-verify` job | **success** —— 44 步，非 root / 卷 A-B-C / 镜像内测试 / 真实转写全部保持通过 |
| Artifact | `python-security-audit-46231129747`（内容不可匿名下载，见 §15） |
| CI 结论注解 | `python-audit: 6 HIGH/CRITICAL advisory(ies) affect packages shipped in the image` |
| 与本机结果一致性 | 一致：6 HIGH / 8 MODERATE、14 条、同样三个包 |

---

## 14. 产物归档

| 路径 | 说明 |
| --- | --- |
| `artifacts/python-security-audit/metadata.json` | commit、时间、审计目标解释器、工具版本、数据源、逐集合退出码、双状态 |
| `artifacts/python-security-audit/python-audit-production.json` | Production 原始报告 |
| `artifacts/python-security-audit/python-audit-model.json` | Model 原始报告 |
| `artifacts/python-security-audit/python-audit-development.json` | Development 原始报告 |
| `artifacts/python-security-audit/python-audit-combined.json` | Combined 原始报告 |
| `artifacts/python-security-audit/python-audit-summary.json` | 机器可读汇总（含去重后发现与 runtime 标记） |
| `artifacts/python-security-audit/python-audit-summary.txt` | 人类可读汇总（与 CI job summary 同源） |
| `artifacts/python-security-audit/dependency-inventory.json` | 每个集合实际审计到的包与版本 |
| `artifacts/python-security-audit/vulnerabilities-*.json` | 严重度富化的中间证据 |
| `artifacts/python-security-audit/README.md` | 文件含义、双状态语义、复现命令 |

未包含：`.env`、任何令牌、数据库文件、真实音频、Railway 变量。

---

## 15. NOT VERIFIED 清单（逐条）

| 项 | 状态 | 原因 |
| --- | --- | --- |
| CI artifact **内容** | NOT VERIFIED | 仓库对匿名请求：运行日志 403、artifact 下载 401；只能看到 artifact 名称与大小。因此归档的是本机用同一脚本、同一提交产生的报告（§14），并用 CI annotation 交叉验证了关键数字 |
| 逐 CVE 可利用性 PoC | NOT DETERMINED | 未编写/执行利用代码；仅对 cryptography 三条给出基于源码检索的「不可达」结论 |
| `GHSA-537c-gmf6-5ccf`（打包 OpenSSL）具体影响 | NOT DETERMINED | 需按 OpenSSL 子 CVE 与所用 API 逐条核对 |
| `PYSEC-2026-161`（Host 头）实际暴露面 | NOT DETERMINED | 取决于 Railway 边缘代理行为，未验证 |
| Python 3.9 下的修复可行性 | 已证明不可行 | `cryptography>=50` 在 3.9 不可解析（实测） |
| 修复后的回归 | 不适用 | 本次未改依赖 |

---

## 16. 风险与后续

1. **P1（安全）**：6 条 HIGH 公告影响镜像内包，其中 `starlette` 的 Range/multipart DoS 路径**可达**（已被限流部分缓解）；`cryptography` 的 OpenSSL 打包漏洞影响面待定。建议在 C.2.3.4.5 之前完成 §10.1 的升级。
2. **P2（工程）**：`pytest`/`pytest-asyncio` 混在 `requirements.txt`（运行时文件）中，导致测试工具进入镜像。建议拆分到 `requirements-dev.txt`，可同时消除 1 条 Moderate 并减小镜像。
3. **P2（工程）**：CI artifact 对匿名不可读，使外部复核依赖本机归档。若要真正「可核验」，需要在报告仓库侧提供公开可读的扫描摘要（本次已用 annotation 补足关键结论）。
4. **P3**：`requirements.txt` 使用宽松范围 + 无 hash 锁定，构建可复现性依赖 uv 解析结果。建议在整改时引入 `--generate-hashes` 的锁文件。

---

## 17. 最终结论

- **扫描执行**：PASS —— 四个集合真实执行、报告有效、CI 8/8 步成功、状态未混用。
- **漏洞状态**：FINDINGS，其中 6 条 HIGH 进入生产镜像（`BLOCKING_FINDINGS`）。
- **修复**：本次未修复，且**不是**因为忽略——而是修复需要放弃 Python 3.9 与 FastAPI/Starlette 大版本迁移，属独立整改（§10）。
- **C.2.3.4.3 阶段**：由「CONDITIONAL PASS（pip-audit 未验证）」升级为 **「扫描缺口已关闭，但存在待整改的高危依赖」** —— 即供应链**可见性**达标，**风险处置**未达标。阶段整体仍记 **CONDITIONAL PASS**，条件项从「扫描未执行」变为「6 条 HIGH 待升级修复」。
