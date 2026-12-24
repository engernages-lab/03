import type { RawNote } from './types';

/**
 * Pitch helpers shared by audition, export metadata and tests.
 *
 * muscriptor2sky transposes the source into a C-major-shaped white-key score.
 * The file's `pitchLevel` declares how many semitones the instrument should be
 * shifted from C. Setting it to `-transpose (mod 12)` restores the original
 * sound key (for example D major transposed -2 -> pitchLevel 2; C minor
 * transposed +9 -> pitchLevel 3). This is metadata only: note keys are never
 * rewritten and the 15-key white-key layout stays valid.
 */

export const PITCH_CLASS_LABELS = [
  'C',
  'D♭',
  'D',
  'E♭',
  'E',
  'F',
  'G♭',
  'G',
  'A♭',
  'A',
  'B♭',
  'B',
] as const;

export function normalizePitchLevel(transpose: number): number {
  const rounded = Number.isFinite(transpose) ? Math.round(transpose) : 0;
  return ((-rounded % 12) + 12) % 12;
}

/** Output pitchLevel: original key restoration unless explicitly disabled. */
export function effectivePitchLevel(transpose: number, preserveKey = true): number {
  return preserveKey ? normalizePitchLevel(transpose) : 0;
}

/** Sounding MIDI pitch for a white-key score at a given pitchLevel. */
export function midiAtPitchLevel(keyMidi: number, pitchLevel: number): number {
  const shift = Number.isFinite(pitchLevel) ? Math.round(pitchLevel) : 0;
  return Math.max(0, Math.min(127, Math.round(keyMidi) + shift));
}

function correlation(xs: number[], ys: number[]): number {
  const n = xs.length;
  let meanX = 0;
  let meanY = 0;
  for (let i = 0; i < n; i += 1) {
    meanX += xs[i];
    meanY += ys[i];
  }
  meanX /= n;
  meanY /= n;
  let numerator = 0;
  let denomX = 0;
  let denomY = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    numerator += dx * dy;
    denomX += dx * dx;
    denomY += dy * dy;
  }
  const denominator = Math.sqrt(denomX * denomY);
  return denominator > 1e-9 ? numerator / denominator : 0;
}

// Krumhansl-Kessler key profiles, starting from the tonic.
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export type DetectedKey = {
  tonic: number;
  mode: 'major' | 'minor';
  label: string;
  /** Pearson correlation of the winning profile (0..1). */
  confidence: number;
};

/**
 * Estimate the source key from detected notes. This is a display/analysis
 * aid; it does not retune or alter any note. Weights favour longer, louder
 * notes so a single loud accidental does not dominate the tonal centre.
 */
export function detectKey(notes: RawNote[]): DetectedKey | null {
  const chroma = new Array<number>(12).fill(0);
  for (const note of notes) {
    if (!Number.isFinite(note.pitchMidi)) continue;
    const pitchClass = ((Math.round(note.pitchMidi) % 12) + 12) % 12;
    const amplitude = Math.max(0.01, Math.min(1, note.amplitude || 0));
    const duration = Math.sqrt(Math.max(0.02, Math.min(8, note.durationSeconds || 0.1)));
    chroma[pitchClass] += amplitude * duration;
  }
  const total = chroma.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return null;

  let best: DetectedKey | null = null;
  for (const mode of ['major', 'minor'] as const) {
    const profile = mode === 'major' ? MAJOR_PROFILE : MINOR_PROFILE;
    for (let tonic = 0; tonic < 12; tonic += 1) {
      // Compare pitch classes relative to this tonic against the profile.
      const rotated = new Array<number>(12);
      for (let degree = 0; degree < 12; degree += 1) {
        rotated[degree] = chroma[(tonic + degree) % 12];
      }
      const score = correlation(rotated, profile);
      if (!best || score > best.confidence) {
        best = {
          tonic,
          mode,
          label: `${PITCH_CLASS_LABELS[tonic]} ${mode === 'major' ? '大调' : '小调'}`,
          confidence: score,
        };
      }
    }
  }
  return best;
}
