// V2.0.2 主旋律提取评估 runner。
// 读取 M 系列合成段（datasets/model-output/M*.json 快照 + datasets/synth/gt/M*.json 的 isMelody 标注），
// 用 selectMelody（salience-dp-1）在 strict/sensitive 合并后的模型输出上选主旋律，
// 用 evaluateMelody 计算 Melody P/R/F1、Accompaniment Leakage、Coverage、Octave Error 等，
// 输出 datasets/reports/melody-eval.md/.json。
//
// 无 M 段快照时静默跳过（CI 安全）。

import { readFileSync, readdirSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { dedupeNotes, mergeSensitiveNotes } from '../lib/notePostProcess';
import { selectMelody, MELODY_DEFAULTS } from '../lib/melody';
import { evaluateMelody, type MelodyMetricReport } from '../lib/transcribeEval';
import type { RawNote } from '../lib/types';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT_DIR = join(ROOT, 'datasets', 'model-output');
const GT_DIR = join(ROOT, 'datasets', 'synth', 'gt');
const REPORT_DIR = join(ROOT, 'datasets', 'reports');

type Snapshot = {
  segmentId: string;
  strict: RawNote[];
  sensitive: RawNote[];
  inferenceMs: number;
  peakMemMB: number;
};

type GtNote = RawNote & { isMelody?: boolean };
type GtJson = { notes: GtNote[] };

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function melodyCandidatesFor(snapshot: Snapshot): RawNote[] {
  // 与生产「B 链」一致的合并（dedupe + mergeSensitive），但不含谐波/弱尾抑制，
  // 因为我们评估的是「从模型原始输出选主旋律」这一步，后处理可另行叠加。
  return mergeSensitiveNotes(dedupeNotes(snapshot.strict), dedupeNotes(snapshot.sensitive), 0.17);
}

describe('V2.0.2 主旋律提取评估（M 系列合成段）', () => {
  const ids = existsSync(OUT_DIR)
    ? readdirSync(OUT_DIR, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.json') && e.name.startsWith('M'))
        .map((e) => e.name.replace(/\.json$/, ''))
        .sort()
    : [];

  it('在 M 段快照上评估主旋律提取并生成报告', { timeout: 60000 }, () => {
    if (!ids.length) {
      console.log('NO_M_SNAPSHOTS 无 M 段快照，跳过（先 npm run synth:dataset && npm run capture:model-output -- M01 M02 M03 M04）');
      expect(ids.length).toBeGreaterThanOrEqual(0);
      return;
    }

    const rows: Array<{ id: string; gtMelody: number; report: MelodyMetricReport }> = [];
    for (const id of ids) {
      const snapshot = readJson<Snapshot>(join(OUT_DIR, `${id}.json`));
      const gt = readJson<GtJson>(join(GT_DIR, `${id}.json`));
      const candidates = melodyCandidatesFor(snapshot);
      const selection = selectMelody(candidates, MELODY_DEFAULTS);
      const report = evaluateMelody(gt.notes, selection.selectedIndices, candidates, 50);
      rows.push({ id, gtMelody: gt.notes.filter((n) => n.isMelody).length, report });
    }

    // 池化汇总（micro）
    let tp = 0;
    let fp = 0;
    let totalSelected = 0;
    let totalMelody = 0;
    const f1s: number[] = [];
    for (const r of rows) {
      tp += r.report.tp;
      fp += r.report.fp;
      totalSelected += r.report.tp + r.report.fp;
      totalMelody += r.gtMelody;
      f1s.push(r.report.melodyF1);
    }
    const pooledPrecision = totalSelected > 0 ? tp / totalSelected : 0;
    const pooledRecall = totalMelody > 0 ? tp / totalMelody : 0;
    const pooledF1 = pooledPrecision + pooledRecall > 0
      ? (2 * pooledPrecision * pooledRecall) / (pooledPrecision + pooledRecall)
      : 0;
    const macroF1 = f1s.length ? f1s.reduce((s, v) => s + v, 0) / f1s.length : 0;
    const leakage = totalSelected > 0 ? fp / totalSelected : 0;

    const lines: string[] = [];
    lines.push('# 星弦 V2.0.2 主旋律提取评估报告（合成 M 段）');
    lines.push('');
    lines.push(`- 生成时间: ${new Date().toISOString()}`);
    lines.push(`- 段数: ${rows.length}（M 系列，程序合成、无第三方素材）`);
    lines.push(`- 算法: salience-dp-1（音高显著性 + 时间连续性 DP，不按音高高低判定）`);
    lines.push(`- 匹配容差: onset ±50ms，同四舍五入 pitch`);
    lines.push('');
    lines.push('## 汇总（micro 池化）');
    lines.push('');
    lines.push(`- Melody Precision: ${(pooledPrecision * 100).toFixed(1)}%`);
    lines.push(`- Melody Recall: ${(pooledRecall * 100).toFixed(1)}%`);
    lines.push(`- Melody F1: ${(pooledF1 * 100).toFixed(1)}%（macro ${(macroF1 * 100).toFixed(1)}%）`);
    lines.push(`- Accompaniment Leakage: ${(leakage * 100).toFixed(1)}%`);
    lines.push('');
    lines.push('## 分段明细');
    lines.push('');
    lines.push('| 段 | GT旋律 | MelP | MelR | MelF1 | 伴奏泄漏 | 覆盖 | 八度误 |');
    lines.push('|---|---|---|---|---|---|---|---|');
    for (const r of rows) {
      const m = r.report;
      lines.push(
        `| ${r.id} | ${r.gtMelody} | ${(m.melodyPrecision * 100).toFixed(1)}% | ${(m.melodyRecall * 100).toFixed(1)}% | ${(m.melodyF1 * 100).toFixed(1)}% | ${(m.accompanimentLeakage * 100).toFixed(1)}% | ${(m.melodyCoverage * 100).toFixed(1)}% | ${m.octaveErrorRate === null ? 'n/a' : (m.octaveErrorRate * 100).toFixed(1) + '%'} |`,
      );
    }
    lines.push('');

    mkdirSync(REPORT_DIR, { recursive: true });
    writeFileSync(join(REPORT_DIR, 'melody-eval.md'), lines.join('\n'));
    writeFileSync(
      join(REPORT_DIR, 'melody-eval.json'),
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          algorithm: 'salience-dp-1',
          params: MELODY_DEFAULTS,
          pooled: { precision: pooledPrecision, recall: pooledRecall, f1: pooledF1, macroF1, leakage },
          segments: rows.map((r) => ({ id: r.id, gtMelody: r.gtMelody, ...r.report })),
        },
        null,
        2,
      ),
    );
    console.log('评估完成 → datasets/reports/melody-eval.md');
    console.log(lines.join('\n'));
  });
});