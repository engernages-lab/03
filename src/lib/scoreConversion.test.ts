import { describe, it, expect } from 'vitest';
import { scoreRecordToMusicDocument, musicDocumentToScoreRecord } from './scoreConversion';
import { validateMusicDocumentV2, synthesizeEffectiveNotes } from './musicDocument';
import type { ScoreRecord } from './types';

function makeRecord(id: string): ScoreRecord {
  return {
    id,
    title: 'Title',
    author: 'Author',
    sourceName: 'a.mp3',
    createdAt: '2026-01-01T00:00:00.000Z',
    durationMs: 2500,
    rawCount: 2,
    notes: [
      { time: 124, key: 0, layer: 1, srcPitch: 60, how: 'exact' },
      { time: 465, key: 2, layer: 1, srcPitch: 64, how: 'snapped' },
    ],
    info: { bpm: 120, transpose: 0, pitchLevel: 0, stat: { exact: 1, octave: 0, snapped: 1, merged: 0, dropped: 0 } },
    settings: { maxPoly: 3, autoTranspose: true, preserveKey: true },
    rawNotes: [
      { startTimeSeconds: 0.123, durationSeconds: 0.2, pitchMidi: 60, amplitude: 0.5 },
      { startTimeSeconds: 0.4567, durationSeconds: 0.31, pitchMidi: 64, amplitude: 0.7 },
    ],
  };
}

describe('scoreRecord <-> MusicDocument conversion', () => {
  it('converts forward and validates', () => {
    const doc = scoreRecordToMusicDocument(makeRecord('d1'));
    expect(validateMusicDocumentV2(doc)).toBe(true);
    expect(doc.documentId).toBe('d1');
    expect(doc.schemaVersion).toBe(2);
    expect(doc.rawNotes).toHaveLength(2);
    expect(doc.adaptedNotes).toHaveLength(2);
    // 旧数据绝不伪造来源映射
    expect(doc.adaptedNotes.every((n) => n.sourceRawId === null && n.provenance === 'unlinked')).toBe(true);
    // 旧数据绝不伪造时值/力度/置信度
    expect(doc.adaptedNotes.every((n) => n.duration === null && n.velocity === null)).toBe(true);
    expect(doc.rawNotes.every((r) => r.confidence === null)).toBe(true);
    // 保留原始时间（秒）
    expect(doc.adaptedNotes[0].start).toBeCloseTo(0.124, 5);
    expect(doc.rawNotes[0].start).toBeCloseTo(0.123, 5);
    // BeatGrid 默认：不量化
    expect(doc.beatGrid.quantization.enabled).toBe(false);
    expect(doc.beatGrid.bpm).toBeNull();
  });

  it('marks migration meta when fromLegacy', () => {
    const doc = scoreRecordToMusicDocument(makeRecord('d2'), { fromLegacy: true, fingerprint: 'fp-x' });
    expect(doc.migration?.fromVersion).toBe(1);
    expect(doc.migration?.sourceFingerprint).toBe('fp-x');
    expect(doc.timestamps.migratedAt).toBeTruthy();
    expect(doc.rawNotes[0].sourceRunId).toBe('legacy-v1');
  });

  it('round-trips back to the legacy view preserving notes/raw/info/settings', () => {
    const rec = makeRecord('d3');
    const doc = scoreRecordToMusicDocument(rec);
    const back = musicDocumentToScoreRecord(doc);
    expect(back.id).toBe('d3');
    expect(back.title).toBe('Title');
    expect(back.author).toBe('Author');
    expect(back.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(back.rawCount).toBe(2);
    expect(back.notes).toEqual(rec.notes);
    expect(back.rawNotes).toEqual(rec.rawNotes);
    expect(back.info).toEqual(rec.info);
    expect(back.settings).toEqual(rec.settings);
  });

  it('synthesizeEffectiveNotes reflects overrides/added/removed edits', () => {
    const doc = scoreRecordToMusicDocument(makeRecord('d4'));
    doc.editingState.overrides = { [doc.adaptedNotes[0].id]: { keyIndex: 9 } };
    doc.editingState.addedNotes.push({
      id: 'manual-1',
      sourceRawId: null,
      sourceRawIds: [],
      keyIndex: 5,
      start: 1.0,
      duration: 0.2,
      velocity: 0.6,
      layer: 1,
      srcPitch: 72,
      how: 'manual',
      provenance: 'manual',
      editing: { edited: true },
    });
    doc.editingState.removedNoteIds = [doc.adaptedNotes[1].id];
    const eff = synthesizeEffectiveNotes(doc);
    expect(eff).toHaveLength(2);
    expect(eff[0].keyIndex).toBe(9);
    expect(eff[0].editing.edited).toBe(true);
    expect(eff[1].id).toBe('manual-1');
  });
});