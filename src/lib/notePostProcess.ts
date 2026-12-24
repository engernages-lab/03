import type { RawNote } from './types';

/**
 * Conservative, deterministic post-processing for Basic Pitch events.
 *
 * Basic Pitch's raw output is already musical, but on polyphonic recordings it
 * can emit a quiet upper harmonic alongside the fundamental and can leave a
 * very short tail fragment of the same pitch.  These helpers only remove/merge
 * events under narrow evidence rules; they never generate new notes, never
 * quantize time, and keep genuine octaves/fifths/repeated notes.  They are pure
 * functions so the rules are covered by unit tests.
 */

const HARMONIC_INTERVALS = new Set([12, 19, 24, 28, 31, 34, 36, 38, 40, 43, 48]);
const ONSET_TOLERANCE_SECONDS = 0.07;

function noteEnd(note: RawNote): number {
  return note.startTimeSeconds + note.durationSeconds;
}

function overlapSeconds(a: RawNote, b: RawNote): number {
  return Math.max(0, Math.min(noteEnd(a), noteEnd(b)) - Math.max(a.startTimeSeconds, b.startTimeSeconds));
}

function sortNotes(notes: RawNote[]): RawNote[] {
  return [...notes].sort(
    (a, b) => a.startTimeSeconds - b.startTimeSeconds || a.pitchMidi - b.pitchMidi,
  );
}

/**
 * Keep one note per (pitch, onset) neighbourhood. Basic Pitch can occasionally
 * return the same semitone twice when a note has a pitch bend or vibrato.
 * (Moved here from transcribe.ts so the evaluation harness shares the exact
 * production rule.)
 */
export function dedupeNotes(notes: RawNote[]): RawNote[] {
  const sorted = sortNotes(notes);
  const kept: RawNote[] = [];
  for (const note of sorted) {
    const previous = [...kept]
      .reverse()
      .find(
        (candidate) =>
          Math.round(candidate.pitchMidi) === Math.round(note.pitchMidi) &&
          Math.abs(candidate.startTimeSeconds - note.startTimeSeconds) < 0.045,
      );
    if (previous) {
      if (note.amplitude > previous.amplitude) {
        const index = kept.indexOf(previous);
        kept[index] = note;
      }
    } else {
      kept.push(note);
    }
  }
  return kept;
}

/**
 * Add notes that only the more sensitive pass found, unless the primary pass
 * already has the same pitch near that onset.  This improves recall for quiet
 * notes (and repeated notes the strict pass missed) without duplicating the
 * stable primary detections.
 */
export function mergeSensitiveNotes(
  primary: RawNote[],
  sensitive: RawNote[],
  minSensitiveAmplitude = 0.16,
): RawNote[] {
  const merged = sortNotes(primary);
  const accepted = [...merged];
  for (const candidate of sortNotes(sensitive)) {
    if (candidate.amplitude < minSensitiveAmplitude) continue;
    if (candidate.durationSeconds < 0.05) continue;
    const pitch = Math.round(candidate.pitchMidi);
    if (pitch < 33 || pitch > 98) continue;
    const covered = accepted.some(
      (note) =>
        Math.round(note.pitchMidi) === pitch &&
        Math.abs(note.startTimeSeconds - candidate.startTimeSeconds) < ONSET_TOLERANCE_SECONDS,
    );
    if (!covered) accepted.push(candidate);
  }
  return sortNotes(accepted);
}

/**
 * Remove an upper note only when it looks like an overtone of a simultaneous
 * lower note: harmonic interval, same attack, weak amplitude relative to the
 * fundamental, and not substantially longer than it.  A real octave/fifth chord
 * played at a comparable strength/length is preserved.
 */
export function suppressWeakHarmonics(notes: RawNote[]): RawNote[] {
  const sorted = sortNotes(notes);
  const removed = new Set<RawNote>();
  for (const upper of sorted) {
    if (removed.has(upper) || upper.amplitude < 0.05) continue;
    for (const lower of sorted) {
      if (removed.has(lower) || lower === upper) continue;
      const interval = Math.round(upper.pitchMidi) - Math.round(lower.pitchMidi);
      if (!HARMONIC_INTERVALS.has(interval)) continue;
      const sameOnset =
        Math.abs(upper.startTimeSeconds - lower.startTimeSeconds) <= ONSET_TOLERANCE_SECONDS;
      if (!sameOnset) continue;
      if (overlapSeconds(lower, upper) < 0.04) continue;
      const weaker = upper.amplitude <= lower.amplitude * 0.55;
      const shorterOrSimilar = upper.durationSeconds <= lower.durationSeconds * 1.25;
      const fundamentalConfident = lower.amplitude >= 0.2;
      if (weaker && shorterOrSimilar && fundamentalConfident) {
        removed.add(upper);
        break;
      }
    }
  }
  return sorted.filter((note) => !removed.has(note));
}

/**
 * Merge a quiet, tiny same-pitch tail fragment into its predecessor.  Genuine
 * repeated notes are normally comparable in loudness (or separated by a clear
 * gap) and are therefore kept separate.
 */
export function mergeWeakTails(notes: RawNote[]): RawNote[] {
  const kept: RawNote[] = [];
  for (const note of sortNotes(notes)) {
    let merged = false;
    for (let index = kept.length - 1; index >= Math.max(0, kept.length - 4); index -= 1) {
      const previous = kept[index];
      if (Math.round(previous.pitchMidi) !== Math.round(note.pitchMidi)) continue;
      const gap = note.startTimeSeconds - noteEnd(previous);
      if (gap > 0.05 || gap < -0.02) continue;
      const weaker = note.amplitude <= previous.amplitude * 0.6;
      const tiny = note.durationSeconds <= 0.18;
      if (!weaker || !tiny) continue;
      previous.durationSeconds = Math.max(previous.durationSeconds, noteEnd(note) - previous.startTimeSeconds);
      merged = true;
      break;
    }
    if (!merged) kept.push({ ...note });
  }
  return sortNotes(kept);
}

/** Apply the conservative cleanup in a stable order. */
export function postProcessNotes(notes: RawNote[]): RawNote[] {
  return mergeWeakTails(suppressWeakHarmonics(notes));
}
