import { describe, expect, it } from 'vitest';
import { KEY_MIDI, KEY_NAMES } from './constants';
import { detectKey, effectivePitchLevel, midiAtPitchLevel, normalizePitchLevel } from './pitch';
import type { RawNote } from './types';

function note(pitchMidi: number, durationSeconds = 0.6, amplitude = 0.8): RawNote {
  return { pitchMidi, startTimeSeconds: 0, durationSeconds, amplitude };
}

describe('R6 pitch mapping and key detection', () => {
  it('maps the 15 Sky keys to C-major white keys C4..C6, not chromatic semitones', () => {
    expect(KEY_MIDI).toEqual([60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84]);
    expect(KEY_MIDI).toHaveLength(15);
    expect(KEY_MIDI[0]).toBe(60);
    expect(KEY_MIDI[7]).toBe(72);
    expect(KEY_MIDI[14]).toBe(84);
    expect(KEY_NAMES[1]).toBe('D4');
    expect(KEY_NAMES[14]).toBe('C6');
  });

  it('turns a conversion transpose into the pitchLevel that restores the original key', () => {
    expect(normalizePitchLevel(9)).toBe(3);
    expect(normalizePitchLevel(-2)).toBe(2);
    expect(normalizePitchLevel(2)).toBe(10);
    expect(normalizePitchLevel(0)).toBe(0);
    expect(normalizePitchLevel(12)).toBe(0);
    expect(normalizePitchLevel(-14)).toBe(2);
    expect(effectivePitchLevel(9, true)).toBe(3);
    expect(effectivePitchLevel(-2)).toBe(2);
    expect(effectivePitchLevel(9, false)).toBe(0);
    expect(effectivePitchLevel(3, false)).toBe(0);
  });

  it('applies pitchLevel to playback MIDI and clamps to the MIDI range', () => {
    expect(midiAtPitchLevel(60, 3)).toBe(63);
    expect(midiAtPitchLevel(84, 3)).toBe(87);
    expect(midiAtPitchLevel(125, 10)).toBe(127);
    expect(midiAtPitchLevel(1, -10)).toBe(0);
  });

  it('detects C major from a C-major pitch set', () => {
    const notes = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81].map((pitch) => note(pitch));
    const key = detectKey(notes);
    expect(key?.label).toBe('C 大调');
    expect(key?.confidence).toBeGreaterThan(0.7);
  });

  it('detects C minor from a C-minor pitch set (the original test video case)', () => {
    const notes = [60, 62, 63, 65, 67, 68, 70, 72, 74, 75, 77, 79, 80].map((pitch) => note(pitch));
    const key = detectKey(notes);
    expect(key?.label).toBe('C 小调');
    expect(key?.confidence).toBeGreaterThan(0.7);
  });

  it('returns null when there are no usable notes', () => {
    expect(detectKey([])).toBeNull();
  });
});
