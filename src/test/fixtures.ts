import type { ScoreInfo, ScoreRecord, SkyNote } from '../lib/types';

export function note(time: number, key: number, layer = 1): SkyNote {
  return {
    time,
    key,
    layer,
    srcPitch: 60 + key,
    how: 'exact',
  };
}

export function makeInfo(overrides: Partial<ScoreInfo> = {}): ScoreInfo {
  return {
    bpm: 1920,
    tempo: { initial: 120, min: 120, max: 120, forced: true },
    transpose: 0,
    unitMs: 31,
    timeUnitBeats: 0.0625,
    range: [60, 84],
    stat: { exact: 3, octave: 0, snapped: 0, merged: 0, dropped: 0 },
    drums: 0,
    src: 3,
    playability: 100,
    melody: { total: 3, kept: 3, rate: 100 },
    pitchLevel: 0,
    gridOk: true,
    ...overrides,
  };
}

export function makeScore(overrides: Partial<ScoreRecord> = {}): ScoreRecord {
  const notes = overrides.notes ?? [note(0, 0), note(500, 2), note(1000, 4)];
  return {
    id: 'score-test',
    title: '测试曲',
    author: '测试作者',
    sourceName: 'test.wav',
    createdAt: '2026-12-22T08:00:00.000Z',
    durationMs: 4000,
    rawCount: notes.length,
    notes,
    info: makeInfo(),
    settings: { maxPoly: 3, autoTranspose: true },
    rawNotes: notes.map((item) => ({
      startTimeSeconds: item.time / 1000,
      durationSeconds: 0.3,
      pitchMidi: item.srcPitch,
      amplitude: 0.8,
    })),
    ...overrides,
  };
}
