import { describe, it, expect } from 'vitest';
import { melodySalience, selectMelody, MELODY_DEFAULTS } from './melody';
import type { RawNote } from './types';

const nt = (start: number, pitch: number, duration = 0.2, amplitude = 0.5): RawNote => ({
  startTimeSeconds: start,
  durationSeconds: duration,
  pitchMidi: pitch,
  amplitude,
});

describe('melodySalience', () => {
  it('favours louder and longer notes', () => {
    expect(melodySalience(nt(0, 60, 0.2, 0.5))).toBeGreaterThan(melodySalience(nt(0, 60, 0.2, 0.1)));
    expect(melodySalience(nt(0, 60, 1.0, 0.5))).toBeGreaterThan(melodySalience(nt(0, 60, 0.1, 0.5)));
  });
});

describe('selectMelody (salience-dp-1)', () => {
  it('returns empty selection for empty input', () => {
    const sel = selectMelody([]);
    expect(sel.selectedIndices).toEqual([]);
    expect(sel.score).toBe(0);
  });

  it('selects a loud, continuous melody line over a quiet accompaniment', () => {
    // 主旋律：60, 62, 64 每个 0.5s 一拍，幅度大
    // 伴奏：每拍同 onset 的低音 40，幅度小（同窗口只能留一个 → 主旋律胜出）
    const notes: RawNote[] = [
      nt(0, 40, 0.9, 0.2), // 低音伴奏
      nt(0, 60, 0.4, 0.7), // 主旋律
      nt(0.5, 40, 0.9, 0.2),
      nt(0.5, 62, 0.4, 0.7),
      nt(1.0, 40, 0.9, 0.2),
      nt(1.0, 64, 0.4, 0.7),
    ];
    const sel = selectMelody(notes);
    expect(sel.selectedIndices).toEqual([1, 3, 5]);
  });

  it('does not select a chord as multiple melody notes within minIntervalMs', () => {
    // 前导旋律音 60（0s）+ 0.6s 的 72；0.5s 处插入同窗口三音和弦 60/64/67。
    // minIntervalMs 窗口内最多一个音：和弦不能以复调形式同时入选。
    const notes: RawNote[] = [
      nt(0, 60, 0.3, 0.7),
      nt(0.5, 60, 0.2, 0.5),
      nt(0.5, 64, 0.2, 0.5),
      nt(0.5, 67, 0.2, 0.5),
      nt(0.6, 72, 0.3, 0.7),
    ];
    const sel = selectMelody(notes);
    // 0.5s 的三个 chord 音（index 1,2,3）不能同时入选
    const chordPicked = sel.selectedIndices.filter((i) => i >= 1 && i <= 3);
    expect(chordPicked.length).toBeLessThanOrEqual(1);
  });

  it('keeps both melody runs separated by a long rest (no drop of second run)', () => {
    // 第一段 0..0.5s，第二段 10..10.5s（> maxGapMs 4000 → 分段但两段都选）
    const notes: RawNote[] = [nt(0, 60, 0.3, 0.7), nt(0.5, 62, 0.3, 0.7), nt(10, 72, 0.3, 0.7), nt(10.5, 74, 0.3, 0.7)];
    const sel = selectMelody(notes);
    expect(sel.selectedIndices).toHaveLength(4);
  });

  it('recovers a weak sustained melody note after a big jump (jump cost is bounded)', () => {
    // 大跳进 12 半音（八度），弱音（amp 0.4，仍显著）应被跳进成本（上限 1.5）容忍而恢复。
    // 注意：amp 0.2 会因 salience 过低被单音重启压过（设计如此）；此处用 0.4 验证跳进上限。
    const notes: RawNote[] = [nt(0, 60, 0.5, 0.6), nt(0.5, 72, 0.5, 0.4), nt(1.0, 74, 0.5, 0.6)];
    const sel = selectMelody(notes);
    expect(sel.selectedIndices).toContain(1);
  });

  it('is deterministic (same input, same selection)', () => {
    const notes: RawNote[] = [nt(0, 60, 0.3, 0.7), nt(0, 40, 0.9, 0.2), nt(0.5, 62, 0.3, 0.7), nt(0.5, 40, 0.9, 0.2)];
    expect(selectMelody(notes)).toEqual(selectMelody(notes));
  });

  it('treats gap exceeding maxGapMs as segment boundaries', () => {
    const sel = selectMelody(
      [nt(0, 60, 0.3, 0.7), nt(9, 70, 0.3, 0.7)],
      { ...MELODY_DEFAULTS, maxGapMs: 2000 },
    );
    expect(sel.selectedIndices).toHaveLength(2);
  });
});