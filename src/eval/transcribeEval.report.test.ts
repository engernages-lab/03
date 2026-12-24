// V2.0.1 评估 runner（vitest 规格，方便复用 TS 评估核心）：
// 读取 datasets/model-output/*.json（模型快照）+ datasets/synth/gt/*.json（GT），
// 对每个合成段跑 A_raw / B_current / C_candidate 链，输出 pooled micro/macro F1 +
// bootstrap 95% CI、onset/duration error、ghost rate、延迟与峰值内存，并把结果写入
// datasets/reports/transcription-eval.md 与 .json。
//
// 若无快照（模型未跑），本测试静默跳过：CI 在无 datasets/model-output 时不误报。
// 运行：npm run eval:transcription

import { readFileSync, readdirSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
  applyChain,
  bootstrapF1Segments,
  matchNotes,
  poolSegments,
  type EvalSnapshot,
  type SegmentEval,
  type NoteMatchReport,
} from '../lib/transcribeEval';
import type { RawNote } from '../lib/types';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT_DIR = join(ROOT, 'datasets', 'model-output');
const GT_DIR = join(ROOT, 'datasets', 'synth', 'gt');
const REPORT_DIR = join(ROOT, 'datasets', 'reports');

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function loadRawNotes(snapshot: EvalSnapshot, gtJson: { notes: RawNote[] }): {
  strict: RawNote[];
  sensitive: RawNote[];
  gt: RawNote[];
} {
  return {
    strict: snapshot.strict,
    sensitive: snapshot.sensitive,
    gt: gtJson.notes,
  };
}

function noteSummary(m: NoteMatchReport): string {
  const onset = m.onsetErrorMs
    ? `onset mean ${m.onsetErrorMs.mean.toFixed(1)}ms / p95 ${m.onsetErrorMs.p95.toFixed(1)}ms`
    : 'onset n/a';
  const dur = m.durationErrorMs
    ? `dur mean ${m.durationErrorMs.mean.toFixed(1)}ms`
    : 'dur n/a';
  return `P=${(m.precision * 100).toFixed(1)}% R=${(m.recall * 100).toFixed(1)}% F1=${(m.f1 * 100).toFixed(1)}% ghost=${(m.ghostRate * 100).toFixed(1)}% ${onset} ${dur}`;
}

describe('V2.0.1 合成段转录评估（A/B/C）', () => {
  const ids = existsSync(OUT_DIR)
    ? readdirSync(OUT_DIR, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.json'))
        .map((e) => e.name.replace(/\.json$/, ''))
    : [];

  it('存在模型快照时执行 A/B/C 评估并生成报告', { timeout: 120000 }, () => {
    if (!ids.length) {
      console.log('NO_SNAPSHOTS datasets/model-output 为空，跳过评估（先运行 node scripts/capture-model-output.mjs）');
      expect(ids.length).toBeGreaterThanOrEqual(0); // 跳过
      return;
    }

    const perSegment: SegmentEval[] = [];
    const chains = ['A_raw', 'B_current', 'C_candidate'] as const;
    let latencyTotalMs = 0;
    let peakMemMaxMB = 0;

    for (const id of ids) {
      const snapshot = readJson<EvalSnapshot>(join(OUT_DIR, `${id}.json`));
      const gtJson = readJson<{ notes: RawNote[] }>(join(GT_DIR, `${id}.json`));
      const { strict, sensitive, gt } = loadRawNotes(snapshot, gtJson);
      latencyTotalMs += snapshot.inferenceMs;
      peakMemMaxMB = Math.max(peakMemMaxMB, snapshot.peakMemMB);

      const byChain = {} as SegmentEval['byChain'];
      for (const chain of chains) {
        const predicted = applyChain(chain, strict, sensitive);
        byChain[chain] = matchNotes(gt, predicted, { onsetToleranceMs: 50 });
      }
      perSegment.push({ segmentId: id, gt, groundTruthCount: gt.length, predictedCount: strict.length, byChain });
    }

    const pooled = poolSegments(perSegment);
    const ci = bootstrapF1Segments(perSegment, 1000, mulberry32(20241224));

    const lines: string[] = [];
    lines.push('# 星弦 V2.0.1 合成段转录评估报告');
    lines.push('');
    lines.push(`- 生成时间: ${new Date().toISOString()}`);
    lines.push(`- 段数: ${perSegment.length}（datasets/synth，全部为程序合成、无第三方素材）`);
    lines.push(`- 匹配容差: onset ±50ms，同四舍五入 pitch`);
    lines.push(`- 模型推理总耗时: ${latencyTotalMs}ms，峰值内存 ${peakMemMaxMB}MB（Node CPU 后端）`);
    lines.push('');
    lines.push('## 汇总（micro 池化）');
    lines.push('');
    lines.push('| 链 | TP | FP | FN | Precision | Recall | F1 | macro F1 | Ghost | F1 95% CI |');
    lines.push('|---|---|---|---|---|---|---|---|---|---|');
    for (const chain of chains) {
      const p = pooled[chain];
      const [lo, hi] = ci[chain];
      lines.push(
        `| ${chain} | ${p.tp} | ${p.fp} | ${p.fn} | ${(p.precision * 100).toFixed(1)}% | ${(p.recall * 100).toFixed(1)}% | ${(p.f1 * 100).toFixed(1)}% | ${(p.macroF1 * 100).toFixed(1)}% | ${(p.ghostRate * 100).toFixed(1)}% | [${(lo * 100).toFixed(1)}, ${(hi * 100).toFixed(1)}] |`,
      );
    }
    lines.push('');
    lines.push('## 分段明细');
    lines.push('');
    for (const seg of perSegment) {
      lines.push(`### ${seg.segmentId}（GT ${seg.groundTruthCount} 注记）`);
      for (const chain of chains) {
        lines.push(`- **${chain}** ${noteSummary(seg.byChain[chain])}`);
      }
      lines.push('');
    }

    mkdirSync(REPORT_DIR, { recursive: true });
    writeFileSync(join(REPORT_DIR, 'transcription-eval.md'), lines.join('\n'));
    writeFileSync(
      join(REPORT_DIR, 'transcription-eval.json'),
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          segments: perSegment.map((s) => ({ segmentId: s.segmentId, byChain: s.byChain })),
          pooled,
          ci,
          inference: { latencyTotalMs, peakMemMaxMB },
        },
        null,
        2,
      ),
    );
    console.log('评估完成 → datasets/reports/transcription-eval.md');
    console.log(lines.join('\n'));
  });
});

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}