# V1.1-C.2.3.4.3 · CI 补充验收记录（附于 04 报告之后）

- 性质：**增量补充**。原报告 [04-ci-supplementary-verification-report.md](04-ci-supplementary-verification-report.md) 保持原样，不覆盖、不重写。
- 日期：2026-11-29
- 补充报告：[05-python-dependency-security-scan.md](05-python-dependency-security-scan.md)
- 本次提交：`a571db6`（审计实现）→ `7f03d6a`（CI 修复）
- 本次 CI：Run **46231129747**，commit **7f03d6a**，两个 job 均 success

---

## 1. 原报告的遗留项

原报告 §8 记录：

> **Python 依赖漏洞扫描（pip-audit）** — NOT VERIFIED — CI 环境下 pip-audit 在三种安装方式（venv / uvx / pipx）× 两种模式（resolved / `--no-deps`）下均未产出报告。

当时的处置是把该步骤降级为「尽力项 + 显式告警」，并明确：**这个缺口会作为条件项保留**。本次补充即针对该缺口。

## 2. 本次实际完成情况

| 项 | 原状态 | 现状态 |
| --- | --- | --- |
| pip-audit 真实执行 | NOT VERIFIED | **已完成**（4 个依赖集合，CI 8/8 步成功） |
| 报告有效性 | 无报告 | 4 份 JSON + 汇总 JSON/TXT + 元数据 + 包清单，全部非空且可解析，CI 有强制校验步 |
| 覆盖范围 | 仅运行时单集合 | Production / Model / Development / Combined 四集合，状态分别记录 |
| 状态语义 | 「尽力项」告警 | `scan_status` 与 `vulnerability_status` 双状态，空/缺报告一律 NOT_VERIFIED |
| CI 可核验性 | 无 | artifact `python-security-audit-46231129747` + job summary + annotation |
| 报告解析测试 | 无 | 32 例离线测试（8 种失败模式全覆盖） |

## 3. 是否发现漏洞

**是。** 去重后 14 条公告：**HIGH 6 / MODERATE 8**，集中于 `cryptography 44.0.3`、`starlette 0.46.2`、`pytest 8.4.2`。

CI 独立复核：annotation 输出 `python-audit: 6 HIGH/CRITICAL advisory(ies) affect packages shipped in the image`，与本机结果一致。

## 4. 是否修复漏洞

**否**，且属有意决定：

- `cryptography` 全部修复需 **≥50.0.0**，而 `>=50` 在 **Python 3.9 不可解析**（实测），会与 `requirements.txt` 声明的 3.9/3.11 双支持冲突。
- `starlette` 全部修复需 **≥1.3.1**，牵动 FastAPI 从 0.115 升到 0.165（框架大版本）。
- `pytest` 9.x 需同步升级 `pytest-asyncio`。

按任务书 §7.2/§7.4，这属于必须独立立项的升级，不在扫描任务中顺手改。整改顺序与已验证的目标版本写在 05 报告 §10。

## 5. 是否仍有遗留风险

| 风险 | 等级 | 说明 |
| --- | --- | --- |
| 6 条 HIGH 影响镜像内包 | P1 | 其中 starlette 的 Range/multipart DoS 路径**可达**，已被限流部分缓解；cryptography 打包 OpenSSL 漏洞影响面 `NOT DETERMINED` |
| CI artifact 内容匿名不可读 | P2 | 已用本机同脚本同提交的报告归档 + CI annotation 交叉验证关键数字 |
| `pytest` 混在运行时依赖文件 | P2 | 测试工具进入镜像；拆分可顺带消除 1 条 Moderate |
| 依赖无 hash 锁定 | P3 | 构建可复现性依赖 uv 解析结果 |

## 6. 阶段结论更新

| 项 | 原判定 | 现判定 |
| --- | --- | --- |
| 供应链**可见性** | 未达标（pip-audit 未验证） | **达标**（四集合真实扫描 + 双状态 + 产物校验 + CI 成功） |
| 供应链**风险处置** | 未评估 | 已分级、已做可利用性分析、已给出整改路线；**未修复** |
| C.2.3.4.3 整体 | CONDITIONAL PASS（条件：扫描未执行） | **CONDITIONAL PASS**（条件改为：6 条 HIGH 待升级修复） |

结论没有升级为 PASS，理由与任务书 §14 一致：扫描完成不等于安全达标，高危生产依赖尚未处置。

## 7. 后续动作

1. C.2.3.4.4（身份与归属隔离）之前，先完成依赖升级立项（Python 3.9 支持范围 → FastAPI/Starlette → cryptography → pytest）。
2. 升级后用同一脚本复扫，目标 `14 → 0` 且 `scan_status` 仍为 COMPLETED。
3. 若短期内不升级，先实施 05 报告 §10.2 的两项低成本缓解（Range 限制、Host 校验）。
