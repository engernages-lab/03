// V2.0.1 转录评估核心：指标纯函数 + A/B/C 链。
// 链复用生产后处理（dedupeNotes/mergeSensitiveNotes/postProcessNotes），
// 保证「评估所用的 B 链」与「生产管线」行为一致。
// 本模块只依赖 notePostProcess（运行时无浏览器 API），可被 vitest 与浏览器共用。

import { dedupeNotes, mergeSensitiveNotes, mergeWeakTails, postProcessNotes } from './notePostProcess';
import type { RawNote } from './types';

// ---------- 快照与指标类型 ----------

export type EvalSnapshot = {
  segmentId: string;
  durationSeconds: number;
  /** strict 提取：extract(0.5, 0.3, 5, 0.18) 过滤后的事件 */
  strict: RawNote[];
  /** sensitive 提取：extract(0.42, 0.26, 4, 0.15) 过滤后的事件 */
  sensitive: RawNote[];
  inferenceMs: number;
  peakMemMB: number;
};

export type NoteMatchReport = {
  tp: number;
  fp: number;
  fn: number;
  matched: number;
  precision: number; // TP/(TP+FP)，无预测时为 0
  recall: number; // TP/(TP+FN)，无 GT 时为 0
  f1: number; // 0 当 P+R=0
  ghostRate: number; // FP/(TP+FP)
  onsetErrorMs: { mean: number; median: number; p95: number } | null;
  durationErrorMs: { mean: number; median: number; p95: number } | null;
};

export type MatchOptions = {
  onsetToleranceMs: number; // 主容差（默认 50）
};

export type ChainName = 'A_raw' | 'B_current' | 'C_candidate';

export type SegmentEval = {
  segmentId: string;
  gt: RawNote[];
  groundTruthCount: number;
  predictedCount: number;
  byChain: Record<ChainName, NoteMatchReport>;
};

export type PooledEval = {
  byChain: Record<
    ChainName,
    NoteMatchReport & { macroF1: number; ci95: [number, number] }
  >;
  perSegment: SegmentEval[];
};

// ---------- 链定义 ----------

function sortRaw(notes: RawNote[]): RawNote[] {
  return [...notes].sort(
    (a, b) => a.startTimeSeconds - b.startTimeSeconds || a.pitchMidi - b.pitchMidi,
  );
}

/** A = 原始模型输出（单遍 strict 事件，仅排序，不做任何后处理）。 */
export function chainRaw(strict: RawNote[]): RawNote[] {
  return sortRaw(strict);
}

/** B = 当前生产管线：dedupe + 敏感双遍合并 + 谐波抑制 + 弱尾合并（与 transcribe.ts 完全一致）。 */
export function chainCurrent(strict: RawNote[], sensitive: RawNote[]): RawNote[] {
  const primary = dedupeNotes(strict);
  const merged = mergeSensitiveNotes(primary, dedupeNotes(sensitive), 0.17);
  return postProcessNotes(merged);
}

/**
 * C = 候选新后处理（评估用，不改生产）。
 * 假设：生产 `suppressWeakHarmonics` 会一并抑制五度等非八度泛音，可能误删
 * 真实和声内容；候选仅抑制较弱的纯八度/双八度，且要求更紧的 onset 窗口。
 * 默认参数即为该假设的实现；结果如实报告（C 可能与 B 持平或更差）。
 */
export function chainCandidate(strict: RawNote[], sensitive: RawNote[]): RawNote[] {
  const primary = dedupeNotes(strict);
  const merged = mergeSensitiveNotes(primary, dedupeNotes(sensitive), 0.17);
  return sortRaw(mergeWeakTails(suppressCandidateHarmonics(merged)));
}

const CANDIDATE_OCTAVES = new Set([12, 24]);
const CANDIDATE_ONSET_TOLERANCE = 0.045;
const CANDIDATE_WEAK_RATIO = 0.6;
const CANDIDATE_DURATION_RATIO = 1.15;

function suppressCandidateHarmonics(notes: RawNote[]): RawNote[] {
  const sorted = sortRaw(notes);
  const removed = new Set<RawNote>();
  for (const upper of sorted) {
    if (removed.has(upper) || upper.amplitude < 0.05) continue;
    for (const lower of sorted) {
      if (removed.has(lower) || lower === upper) continue;
      const interval = Math.round(upper.pitchMidi) - Math.round(lower.pitchMidi);
      if (!CANDIDATE_OCTAVES.has(interval)) continue;
      if (Math.abs(upper.startTimeSeconds - lower.startTimeSeconds) > CANDIDATE_ONSET_TOLERANCE) continue;
      const overlap = Math.min(
        upper.startTimeSeconds + upper.durationSeconds,
        lower.startTimeSeconds + lower.durationSeconds,
      ) - Math.max(upper.startTimeSeconds, lower.startTimeSeconds);
      if (overlap < 0.04) continue;
      const weaker = upper.amplitude <= lower.amplitude * CANDIDATE_WEAK_RATIO;
      const shorter = upper.durationSeconds <= lower.durationSeconds * CANDIDATE_DURATION_RATIO;
      if (weaker && shorter) {
        removed.add(upper);
        break;
      }
    }
  }
  return sorted.filter((note) => !removed.has(note));
}

/** 供 runner 选择链。 */
export function applyChain(
  name: ChainName,
  strict: RawNote[],
  sensitive: RawNote[],
): RawNote[] {
  switch (name) {
    case 'A_raw':
      return chainRaw(strict);
    case 'B_current':
      return chainCurrent(strict, sensitive);
    case 'C_candidate':
      return chainCandidate(strict, sensitive);
  }
}

// ---------- 匹配与指标 ----------

function pct(arr: number[], p: number): number {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

function median(arr: number[]): number {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * 一对一注记匹配：GT 音符找同四舍五入 pitch、onset 差在容差内的最近未用预测。
 * 剩余的预测 = FP（ghost 候选）；剩余 GT = FN。
 */
export function matchNotes(reference: RawNote[], predicted: RawNote[], opts: MatchOptions): NoteMatchReport {
  const usedPred = new Set<number>();
  const onsetErrors: number[] = [];
  const durationErrors: number[] = [];
  let tp = 0;

  const tolerance = opts.onsetToleranceMs / 1000;
  // 贪心：先按 GT 起始排序，为每个 GT 找 onset 差最小的匹配
  const gtSorted = [...reference].sort((a, b) => a.startTimeSeconds - b.startTimeSeconds);
  for (const gt of gtSorted) {
    const candidates = predicted
      .map((pred, index) => ({ pred, index }))
      .filter(
        ({ pred, index }) =>
          !usedPred.has(index) &&
          Math.round(pred.pitchMidi) === Math.round(gt.pitchMidi) &&
          Math.abs(pred.startTimeSeconds - gt.startTimeSeconds) <= tolerance,
      )
      .sort(
        (a, b) =>
          Math.abs(a.pred.startTimeSeconds - gt.startTimeSeconds) -
          Math.abs(b.pred.startTimeSeconds - gt.startTimeSeconds),
      );
    if (!candidates.length) continue;
    const picked = candidates[0];
    usedPred.add(picked.index);
    tp += 1;
    onsetErrors.push(Math.abs(picked.pred.startTimeSeconds - gt.startTimeSeconds) * 1000);
    durationErrors.push(Math.abs((picked.pred.durationSeconds ?? 0) - gt.durationSeconds) * 1000);
  }

  const fp = predicted.length - usedPred.size;
  const fn = reference.length - tp;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = reference.length > 0 ? tp / reference.length : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const ghostRate = tp + fp > 0 ? fp / (tp + fp) : 0;

  return {
    tp,
    fp,
    fn,
    matched: tp,
    precision,
    recall,
    f1,
    ghostRate,
    onsetErrorMs:
      onsetErrors.length > 0
        ? { mean: onsetErrors.reduce((s, v) => s + v, 0) / onsetErrors.length, median: median(onsetErrors), p95: pct(onsetErrors, 95) }
        : null,
    durationErrorMs:
      durationErrors.length > 0
        ? { mean: durationErrors.reduce((s, v) => s + v, 0) / durationErrors.length, median: median(durationErrors), p95: pct(durationErrors, 95) }
        : null,
  };
}

// ---------- 汇总与 bootstrap CI ----------

/** 池化（micro）：把所有段落的 TP/FP/FN 相加后算一次 P/R/F1。 */
export function poolSegments(segments: SegmentEval[]): Record<ChainName, NoteMatchReport & { macroF1: number; ci95: [number, number] }> {
  const names: ChainName[] = ['A_raw', 'B_current', 'C_candidate'];
  const out = {} as PooledEval['byChain'];
  for (const name of names) {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    let matched = 0;
    const perSegF1: number[] = [];
    for (const seg of segments) {
      const m = seg.byChain[name];
      tp += m.tp;
      fp += m.fp;
      fn += m.fn;
      matched += m.matched;
      perSegF1.push(m.f1);
    }
    const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    const macroF1 = perSegF1.length > 0 ? perSegF1.reduce((s, v) => s + v, 0) / perSegF1.length : 0;
    out[name] = {
      tp,
      fp,
      fn,
      matched,
      precision,
      recall,
      f1,
      macroF1,
      ghostRate: tp + fp > 0 ? fp / (tp + fp) : 0,
      onsetErrorMs: null,
      durationErrorMs: null,
      ci95: [0, 0], // 在 bootstrap 里填充
    };
  }
  return out;
}

/** 段级 bootstrap：按段有放回重采样，每次池化算 micro F1，取 2.5/97.5 百分位。 */
export function bootstrapF1Segments(
  segments: SegmentEval[],
  samples = 1000,
  rng: () => number = Math.random,
): Record<ChainName, [number, number]> {
  const names: ChainName[] = ['A_raw', 'B_current', 'C_candidate'];
  const result = {} as Record<ChainName, [number, number]>;
  if (!segments.length) {
    for (const name of names) result[name] = [0, 0];
    return result;
  }
  for (const name of names) {
    const f1s: number[] = [];
    for (let s = 0; s < samples; s += 1) {
      let tp = 0;
      let fp = 0;
      let fn = 0;
      for (let i = 0; i < segments.length; i += 1) {
        const seg = segments[Math.floor(rng() * segments.length)];
        const m = seg.byChain[name];
        tp += m.tp;
        fp += m.fp;
        fn += m.fn;
      }
      const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
      const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
      f1s.push(precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0);
    }
    const sorted = [...f1s].sort((a, b) => a - b);
    result[name] = [
      sorted[Math.floor(sorted.length * 0.025)] ?? 0,
      sorted[Math.floor(sorted.length * 0.975)] ?? 0,
    ];
  }
  return result;
}

// ---------- 主旋律提取评估（V2.0.2 专项） ----------
//
// 在带 isMelody 标注的 GT 上，衡量「算法选出主旋律」的质量。
// 与音符级 matchNotes 不同：这里 reference 是 GT 中 isMelody===true 的子集，
// predicted 是算法选出的主旋律候选（二者都来自同一段快照的 strict/sensitive）。

export type MelodyMetricReport = {
  /** 选出的音符中，有多少命中真实主旋律（TP / (TP+FP)） */
  melodyPrecision: number;
  /** 真实主旋律音符有多少被选中（TP / (TP+FN)） */
  melodyRecall: number;
  /** 旋律综合质量 */
  melodyF1: number;
  /** 伴奏混入主旋律结果的比例：选出的非旋律音符 / 全部选出的音符 */
  accompanimentLeakage: number;
  /** 主旋律覆盖程度：命中的真实旋律音符数 / 真实旋律总数（等价 recall，语义化命名） */
  melodyCoverage: number;
  octaveErrorRate: number | null;
  tp: number;
  fp: number;
  fn: number;
  onsetErrorMs: number | null;
  durationErrorMs: number | null;
};

/**
 * 评估主旋律选择结果。
 * @param gtAll 该段全部 GT 音符（含 isMelody 标记）
 * @param selectedIndices 选中的索引（相对 predicted 数组）
 * @param predicted 候选音符数组（选择发生在其上，通常为 strict/sensitive 合并后的原始模型输出）
 */
export function evaluateMelody(
  gtAll: Array<RawNote & { isMelody?: boolean }>,
  selectedIndices: number[],
  predicted: RawNote[],
  onsetToleranceMs = 50,
): MelodyMetricReport {
  const selected = selectedIndices.map((i) => predicted[i]).filter(Boolean);
  const melodyGt = gtAll
    .map((n, i) => ({ n, i }))
    .filter((x) => x.n.isMelody === true);

  const usedGt = new Set<number>();
  const onsetErrors: number[] = [];
  const durationErrors: number[] = [];
  let octaveErrors = 0;
  let matchedCount = 0;
  let tp = 0;

  const tolerance = onsetToleranceMs / 1000;
  for (const note of selected) {
    const candidates = melodyGt
      .filter(
        ({ n: gt, i }) =>
          !usedGt.has(i) &&
          Math.round(gt.pitchMidi) === Math.round(note.pitchMidi) &&
          Math.abs(gt.startTimeSeconds - note.startTimeSeconds) <= tolerance,
      )
      .sort(
        (a, b) =>
          Math.abs(a.n.startTimeSeconds - note.startTimeSeconds) -
          Math.abs(b.n.startTimeSeconds - note.startTimeSeconds),
      );
    if (candidates.length) {
      const picked = candidates[0];
      usedGt.add(picked.i);
      tp += 1;
      matchedCount += 1;
      onsetErrors.push(Math.abs(picked.n.startTimeSeconds - note.startTimeSeconds) * 1000);
      durationErrors.push(Math.abs((picked.n.durationSeconds ?? 0) - (note.durationSeconds ?? 0)) * 1000);
      // 八度误差：同一拍、pitch class 相同但绝对音高差 12 的倍数
      const diff = Math.abs(Math.round(picked.n.pitchMidi) - Math.round(note.pitchMidi));
      if (diff % 12 === 0 && diff !== 0) octaveErrors += 1;
    }
  }

  const totalSelected = selected.length;
  const totalMelody = melodyGt.length;
  const fp = totalSelected - matchedCount; // 选出的非旋律（含未匹配的旋律）
  const fn = totalMelody - usedGt.size;

  const melodyPrecision = totalSelected > 0 ? tp / totalSelected : 0;
  const melodyRecall = totalMelody > 0 ? tp / totalMelody : 0;
  const melodyF1 = melodyPrecision + melodyRecall > 0
    ? (2 * melodyPrecision * melodyRecall) / (melodyPrecision + melodyRecall)
    : 0;
  const accompanimentLeakage = totalSelected > 0 ? fp / totalSelected : 0;
  const melodyCoverage = melodyRecall;
  const octaveErrorRate = matchedCount > 0 ? octaveErrors / matchedCount : null;

  return {
    melodyPrecision,
    melodyRecall,
    melodyF1,
    accompanimentLeakage,
    melodyCoverage,
    octaveErrorRate,
    tp,
    fp,
    fn,
    onsetErrorMs: onsetErrors.length ? mean(onsetErrors) : null,
    durationErrorMs: durationErrors.length ? mean(durationErrors) : null,
  };
}

function mean(xs: number[]): number {
  return xs.reduce((s, v) => s + v, 0) / xs.length;
}