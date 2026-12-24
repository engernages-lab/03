import { describe, it, expect } from 'vitest';
import { judgeMonophonic, MONO_THRESHOLD } from './monophonic';

describe('judgeMonophonic', () => {
  it('detects a monophonic signal (avg candidates near 1)', () => {
    const r = judgeMonophonic({ totalFrames: 100, totalPitchCandidates: 105 });
    expect(r.monophonic).toBe(true);
    expect(r.confidence).toBeGreaterThan(0.5);
  });

  it('detects a polyphonic signal (avg candidates well above threshold)', () => {
    const r = judgeMonophonic({ totalFrames: 100, totalPitchCandidates: 250 });
    expect(r.monophonic).toBe(false);
  });

  it('conservatively classifies the ambiguous band as polyphonic', () => {
    // 1.35~1.8 中间带 → 保守判复音
    const r = judgeMonophonic({ totalFrames: 100, totalPitchCandidates: 150 });
    expect(r.monophonic).toBe(false);
  });

  it('handles empty input safely', () => {
    const r = judgeMonophonic({ totalFrames: 0, totalPitchCandidates: 0 });
    expect(r.monophonic).toBe(true);
    expect(r.confidence).toBe(0);
  });

  it('exposes a usable threshold constant', () => {
    expect(MONO_THRESHOLD).toBeGreaterThan(1);
    expect(MONO_THRESHOLD).toBeLessThan(2);
  });
});