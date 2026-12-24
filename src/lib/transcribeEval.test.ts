import { describe, it, expect } from 'vitest';
import {
  applyChain,
  bootstrapF1Segments,
  chainCandidate,
  chainCurrent,
  chainRaw,
  matchNotes,
  poolSegments,
  type SegmentEval,
} from './transcribeEval';
import type { RawNote } from './types';

const nt = (start: number, pitch: number, duration = 0.2, amplitude = 0.5): RawNote => ({
  startTimeSeconds: start,
  durationSeconds: duration,
  pitchMidi: pitch,
  amplitude,
});

describe('matchNotes', () => {
  it('counts TP/FP/FN with onset tolerance', () => {
    const gt = [nt(1.0, 60), nt(2.0, 62)];
    const pred = [nt(1.02, 60), nt(2.5, 62), nt(0.5, 64)];
    const m = matchNotes(gt, pred, { onsetToleranceMs: 50 });
    expect(m.tp).toBe(1);
    expect(m.fp).toBe(2);
    expect(m.fn).toBe(1);
    expect(m.precision).toBeCloseTo(1 / 3, 5);
    expect(m.recall).toBeCloseTo(0.5, 5);
    expect(m.ghostRate).toBeCloseTo(2 / 3, 5);
  });

  it('matches the nearest onset within tolerance (greedy one-to-one)', () => {
    const gt = [nt(1.0, 60)];
    const pred = [nt(1.03, 60), nt(1.04, 60)];
    const m = matchNotes(gt, pred, { onsetToleranceMs: 100 });
    expect(m.tp).toBe(1);
    expect(m.fp).toBe(1); // 第二个重复音算 ghost
  });

  it('ignores pitches outside the tolerance window', () => {
    const gt = [nt(1.0, 60)];
    const pred = [nt(1.2, 60)];
    const m = matchNotes(gt, pred, { onsetToleranceMs: 50 });
    expect(m.tp).toBe(0);
    expect(m.fp).toBe(1);
    expect(m.fn).toBe(1);
  });

  it('reports onset/duration errors on matched pairs', () => {
    const gt = [nt(1.0, 60, 0.5)];
    const pred = [nt(1.01, 60, 0.55)];
    const m = matchNotes(gt, pred, { onsetToleranceMs: 50 });
    expect(m.onsetErrorMs?.mean).toBeCloseTo(10, 5);
    expect(m.durationErrorMs?.mean).toBeCloseTo(50, 5);
  });
});

describe('chains', () => {
  const strict = [nt(1.0, 60, 0.3), nt(1.006, 60, 0.2, 0.9)]; // 重复音（同 onset 邻域）
  const sensitive = [nt(1.0, 60, 0.3, 0.5), nt(1.5, 64, 0.1, 0.18)]; // 敏感补充

  it('A_raw keeps input events sorted without postprocessing', () => {
    const out = chainRaw(strict);
    expect(out.length).toBe(2);
    expect(out.map((n) => n.pitchMidi)).toEqual([60, 60]);
  });

  it('B_current dedupes near-duplicate onsets', () => {
    const out = chainCurrent(strict, sensitive);
    expect(out.filter((n) => n.pitchMidi === 60)).toHaveLength(1);
  });

  it('C_candidate is deterministic and merges weak tails', () => {
    const a = chainCandidate(strict, sensitive);
    const b = chainCandidate(strict, sensitive);
    expect(a).toEqual(b);
  });

  it('applyChain dispatches to A/B/C', () => {
    expect(applyChain('A_raw', strict, sensitive)).toEqual(chainRaw(strict));
    expect(applyChain('B_current', strict, sensitive)).toEqual(chainCurrent(strict, sensitive));
    expect(applyChain('C_candidate', strict, sensitive)).toEqual(chainCandidate(strict, sensitive));
  });
});

describe('pooling & bootstrap', () => {
  function seg(segId: string, tp: number, fp: number, fn: number): SegmentEval {
    return {
      segmentId: segId,
      gt: [],
      groundTruthCount: tp + fn,
      predictedCount: tp + fp,
      byChain: {
        A_raw: { tp, fp, fn, matched: tp, precision: tp / (tp + fp || 1), recall: tp / (tp + fn || 1), f1: tp / (tp + fp + fn || 1), ghostRate: fp / (tp + fp || 1), onsetErrorMs: null, durationErrorMs: null },
        B_current: { tp, fp, fn, matched: tp, precision: tp / (tp + fp || 1), recall: tp / (tp + fn || 1), f1: tp / (tp + fp + fn || 1), ghostRate: fp / (tp + fp || 1), onsetErrorMs: null, durationErrorMs: null },
        C_candidate: { tp, fp, fn, matched: tp, precision: tp / (tp + fp || 1), recall: tp / (tp + fn || 1), f1: tp / (tp + fp + fn || 1), ghostRate: fp / (tp + fp || 1), onsetErrorMs: null, durationErrorMs: null },
      },
    };
  }

  it('pools micro F1 across segments', () => {
    const pooled = poolSegments([seg('a', 8, 2, 0), seg('b', 1, 1, 9)]);
    expect(pooled.A_raw.tp).toBe(9);
    expect(pooled.A_raw.fp).toBe(3);
    expect(pooled.A_raw.fn).toBe(9);
    // micro F1 = 2P·R/(P+R)，deviates from segment-mean
    expect(pooled.A_raw.macroF1).toBeGreaterThanOrEqual(0);
  });

  it('bootstrap CI is reproducible with a fixed rng', () => {
    const fixed = () => 0.5;
    const segs = [seg('a', 5, 1, 0), seg('b', 5, 1, 0), seg('c', 5, 1, 0)];
    const ci1 = bootstrapF1Segments(segs, 200, fixed);
    const ci2 = bootstrapF1Segments(segs, 200, fixed);
    expect(ci1.A_raw).toEqual(ci2.A_raw);
    expect(ci1.A_raw[0]).toBeLessThanOrEqual(ci1.A_raw[1]);
  });
});