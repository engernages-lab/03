# 星弦 V2.0.1 转录评估数据集

本目录存放 AI 转录质量评估所需的**合成评估段**（程序生成、无第三方素材、可自由分发）与评估产物。

## 结构

```
datasets/
  synth/
    manifest.json        # 12 段合成段的元数据（id/描述/bpm/音符数/时长/文件路径）
    gt/<id>.json         # 每段 ground truth（annotationVersion: A1，与合成参数一一对应）
    wav/<id>.json        # 合成音频（22.05kHz 16-bit 单声道；gitignore，可再生成）
  model-output/<id>.json # Basic Pitch 真实模型输出快照（strict/sensitive raw events；
                         # gitignore，含推理延迟与峰值内存）
  reports/               # 评估报告（gitignore，可再生成）
```

## 段构成

- **D01–D12 全部为合成段**：单音旋律、带休止、二声部/三声部复调、柱式和弦、力度变化、
  十六分快速音阶、慢长音、断奏短音、加噪旋律、八度/五度和声叠置、弱音量旋律。
- **GT 来源**：程序合成参数直接导出（精确），无需人工标注。annotationVersion `A1`。
- **许可证**：全部为 `self-generated synthetic audio; no third-party samples`，可自由分发与入库审计。
- 真实录音段（D13–D16）**暂不纳入**：需授权/自录音频并人工标注，待确认后扩展。

## 复现流程

1. 生成合成段（可复现，固定随机种子）：

   ```bash
   npm run synth:dataset
   ```

2. 抓取模型快照（Node CPU 推理，~2.5 分钟/12 段；输出 strict/sensitive raw events，
   与生产 transcribe 管线使用完全相同的模型文件与提取参数）：

   ```bash
   npm run capture:model-output
   ```

3. 跑 A/B/C 评估（micro/macro F1、bootstrap 95% CI、onset/duration error、ghost rate）并生成报告：

   ```bash
   npm run eval:transcription
   ```

报告输出到 `datasets/reports/transcription-eval.md` 与 `.json`。

## 配置说明

- A_raw：单遍 strict 事件（不后处理）。
- B_current：当前生产管线（dedupe + 双遍合并 + 谐波抑制 + 弱尾合并）。
- C_candidate：候选后处理（仅抑制较弱八度/双八度，onset 窗口更紧），不改生产。
- 匹配：onset 容差 ±50ms、同四舍五入 pitch、一对一贪心。Ghost rate = FP/(TP+FP)。