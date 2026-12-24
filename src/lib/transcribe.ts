import { MAX_RAW_NOTES } from './constants';
import { mergeSensitiveNotes, postProcessNotes } from './notePostProcess';
import type { RawNote } from './types';

type BasicPitchModule = typeof import('@spotify/basic-pitch');

let modulePromise: Promise<BasicPitchModule> | null = null;

function loadBasicPitchModule(): Promise<BasicPitchModule> {
  if (!modulePromise) {
    modulePromise = import('@spotify/basic-pitch').catch((error: unknown) => {
      modulePromise = null;
      throw new Error(
        `AI 模型脚本加载失败：${error instanceof Error ? error.message : '未知错误'}。请检查网络后刷新页面重试。`,
      );
    });
  }
  return modulePromise;
}

function modelUrl(): string {
  return new URL('basic-pitch/model.json', document.baseURI).href;
}

/**
 * Keep one note per (pitch, onset) neighbourhood. Basic Pitch can occasionally
 * return the same semitone twice when a note has a pitch bend or vibrato.
 */
function dedupeNotes(notes: RawNote[]): RawNote[] {
  const sorted = [...notes].sort(
    (a, b) => a.startTimeSeconds - b.startTimeSeconds || a.pitchMidi - b.pitchMidi,
  );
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

export type TranscribeResult = {
  notes: RawNote[];
  frameCount: number;
};

/**
 * Real audio-to-notes inference with Spotify's Basic Pitch model running in
 * this tab through TensorFlow.js. Returns actual model output (no templates or
 * randomly generated placeholders).
 */
export async function transcribeAudio(
  samples: Float32Array,
  onProgress?: (percent: number) => void,
): Promise<TranscribeResult> {
  if (!samples.length) throw new Error('没有可用于识别的音频数据。');

  let bp: BasicPitchModule;
  try {
    bp = await loadBasicPitchModule();
  } catch (error) {
    throw error instanceof Error ? error : new Error('AI 模型加载失败。');
  }

  const frames: number[][] = [];
  const onsets: number[][] = [];
  const contours: number[][] = [];
  let basicPitch: InstanceType<BasicPitchModule['BasicPitch']> | null = null;

  try {
    basicPitch = new bp.BasicPitch(modelUrl());
    await basicPitch.evaluateModel(
      samples,
      (frameBatch, onsetBatch, contourBatch) => {
        frames.push(...frameBatch);
        onsets.push(...onsetBatch);
        contours.push(...contourBatch);
      },
      (percent) => {
        onProgress?.(Math.min(1, Math.max(0, percent)));
      },
    );
  } catch (error) {
    throw new Error(
      `AI 听音失败：${error instanceof Error ? error.message : '模型推理出现异常'}。请刷新页面或换一段更清晰的音频重试。`,
    );
  }

  if (!frames.length) {
    throw new Error('AI 没有从这段音频里读到可用的音符，请换一段更清晰的音频。');
  }

  try {
    const extract = (
      onsetThreshold: number,
      frameThreshold: number,
      minimumFrames: number,
      minimumAmplitude: number,
    ): RawNote[] => {
      const noteEvents = bp.outputToNotesPoly(
        frames,
        onsets,
        onsetThreshold,
        frameThreshold,
        minimumFrames,
        true,
        null,
        null,
        true,
      );
      const withBends = bp.addPitchBendsToNoteEvents(contours, noteEvents);
      const timed = bp.noteFramesToTime(withBends);
      return timed
        .filter(
          (note) =>
            Number.isFinite(note.startTimeSeconds) &&
            Number.isFinite(note.durationSeconds) &&
            note.startTimeSeconds >= 0 &&
            note.durationSeconds >= 0.05 &&
            note.pitchMidi >= 33 &&
            note.pitchMidi <= 98 &&
            note.amplitude >= minimumAmplitude,
        )
        .map((note) => ({
          startTimeSeconds: note.startTimeSeconds,
          durationSeconds: note.durationSeconds,
          pitchMidi: note.pitchMidi,
          amplitude: Math.min(1, Math.max(0, note.amplitude)),
        }));
    };

    // Two decoding passes over the same model tensors: the strict pass keeps
    // precision, the sensitive pass recovers quiet notes.  A sensitive-only
    // note is added only when the strict pass has no same-pitch note near that
    // onset, then conservative cleanup removes weak overtones/tail fragments.
    const primary = dedupeNotes(extract(0.5, 0.3, 5, 0.18));
    const sensitive = dedupeNotes(extract(0.42, 0.26, 4, 0.15));
    let notes: RawNote[] = postProcessNotes(mergeSensitiveNotes(primary, sensitive, 0.17));
    notes.sort(
      (a, b) => a.startTimeSeconds - b.startTimeSeconds || a.pitchMidi - b.pitchMidi,
    );

    if (notes.length > MAX_RAW_NOTES) {
      notes = notes
        .slice()
        .sort((a, b) => b.amplitude * Math.sqrt(b.durationSeconds) - a.amplitude * Math.sqrt(a.durationSeconds))
        .slice(0, MAX_RAW_NOTES)
        .sort((a, b) => a.startTimeSeconds - b.startTimeSeconds || a.pitchMidi - b.pitchMidi);
    }

    if (!notes.length) {
      throw new Error('没有识别到清晰的音符。请尝试音量更大、背景更干净、以单件乐器为主的音频。');
    }

    return { notes, frameCount: frames.length };
  } catch (error) {
    if (error instanceof Error && error.message.includes('没有识别到')) throw error;
    throw new Error('把模型输出转换成音符时失败，请刷新页面重试。');
  }
}
