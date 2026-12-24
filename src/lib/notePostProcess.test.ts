import { describe, expect, it } from 'vitest';
import {
  mergeSensitiveNotes,
  mergeWeakTails,
  postProcessNotes,
  suppressWeakHarmonics,
} from './notePostProcess';
import type { RawNote } from './types';

function note(
  pitchMidi: number,
  startTimeSeconds: number,
  durationSeconds: number,
  amplitude: number,
): RawNote {
  return { pitchMidi, startTimeSeconds, durationSeconds, amplitude };
}

describe('R6 transcription note cleanup', () => {
  it('removes a weak upper harmonic but keeps a real octave and a fifth', () => {
    const fundamental = note(60, 1, 1, 0.7);
    const weakHarmonic = note(72, 1.005, 0.9, 0.25);
    expect(suppressWeakHarmonics([fundamental, weakHarmonic])).toEqual([fundamental]);

    const strongOctave = note(72, 1.005, 0.95, 0.55);
    expect(suppressWeakHarmonics([fundamental, strongOctave]).map((n) => n.pitchMidi)).toEqual([60, 72]);

    const fifth = note(67, 1.005, 0.95, 0.2);
    expect(suppressWeakHarmonics([fundamental, fifth]).map((n) => n.pitchMidi)).toEqual([60, 67]);
  });

  it('adds only sensitive-pass notes that the primary pass missed', () => {
    const primary = [note(60, 1, 1, 0.7)];
    const sensitive = [
      note(60, 1.03, 0.9, 0.2),
      note(64, 2, 0.5, 0.18),
      note(67, 2.5, 0.5, 0.12),
    ];
    const merged = mergeSensitiveNotes(primary, sensitive, 0.16);
    expect(merged.map((n) => n.pitchMidi)).toEqual([60, 64]);
  });

  it('merges a tiny weak same-pitch tail fragment into the note', () => {
    const notes = [note(60, 1.52, 0.08, 0.2), note(60, 1, 0.5, 0.7)];
    const merged = mergeWeakTails(notes);
    expect(merged).toHaveLength(1);
    expect(merged[0].durationSeconds).toBeCloseTo(0.6, 6);
  });

  it('keeps a genuine repeated note with comparable loudness', () => {
    const notes = [note(60, 1, 0.5, 0.7), note(60, 1.55, 0.3, 0.6)];
    expect(mergeWeakTails(notes)).toHaveLength(2);
  });

  it('cleans overtones and tails in combination without inventing notes', () => {
    const result = postProcessNotes([
      note(60, 1, 0.5, 0.7),
      note(72, 1.002, 0.4, 0.2),
      note(60, 1.52, 0.08, 0.2),
    ]);
    expect(result).toHaveLength(1);
    expect(result[0].pitchMidi).toBe(60);
    expect(result[0].durationSeconds).toBeCloseTo(0.6, 6);
  });
});
