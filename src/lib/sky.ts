import { Midi } from '@tonejs/midi';
import type { RawNote, ScoreInfo, ScoreSettings, SkyNote } from './types';
import { clamp } from './format';
import { effectivePitchLevel } from './pitch';

type SkyConvertResult = {
  notes: SkyNote[];
  info: ScoreInfo;
  bytes: Uint8Array;
  text: string;
  fileName: string;
};

type SkyCoreApi = {
  VERSION: string;
  convert(bytes: Uint8Array, options: Record<string, unknown>): SkyConvertResult;
  writeSky(
    notes: SkyNote[],
    options: Record<string, unknown>,
    info: ScoreInfo,
  ): { bytes: Uint8Array; text: string };
};

declare global {
  interface Window {
    SkyCore?: SkyCoreApi;
    __skyCoreError?: string;
  }
}

let corePromise: Promise<SkyCoreApi> | null = null;

/**
 * Load the MIT-licensed muscriptor2sky Rust/WASM conversion core. It lives in
 * public/vendor so it can be served as a static asset on GitHub Pages.
 */
export function loadSkyCore(): Promise<SkyCoreApi> {
  if (window.SkyCore) return Promise.resolve(window.SkyCore);
  if (corePromise) return corePromise;

  corePromise = new Promise<SkyCoreApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('vendor/sky-core.js', document.baseURI).href;
    script.async = true;
    script.onload = () => {
      if (window.SkyCore) {
        resolve(window.SkyCore);
      } else {
        corePromise = null;
        reject(
          new Error(
            `光遇谱面核心加载失败：${window.__skyCoreError ?? '文件已加载，但没有导出 SkyCore。'}`,
          ),
        );
      }
    };
    script.onerror = () => {
      corePromise = null;
      reject(new Error('光遇谱面核心加载失败，请检查网络后刷新页面重试。'));
    };
    document.head.appendChild(script);
  });
  return corePromise;
}

function rawNotesToMidi(rawNotes: RawNote[]): Uint8Array {
  const midi = new Midi();
  midi.header.setTempo(120);
  const track = midi.addTrack();
  track.name = 'Basic Pitch AI';
  for (const note of rawNotes) {
    track.addNote({
      midi: Math.round(note.pitchMidi),
      time: note.startTimeSeconds,
      duration: Math.max(0.03, note.durationSeconds),
      velocity: clamp(note.amplitude, 0.1, 1),
    });
  }
  return midi.toArray();
}

function skyOptions(title: string, author: string, settings: ScoreSettings) {
  return {
    name: (title.trim() || '未命名乐谱').slice(0, 60),
    author: author.trim().slice(0, 40),
    transcribed: 'Basic Pitch AI · 星弦',
    grid: 0.0625,
    maxPoly: settings.maxPoly,
    transpose: settings.autoTranspose ? 'auto' : 'none',
    root: 60,
    pitchLevel: 0,
    bpm: 120,
    encoding: 'utf-16',
  };
}

export type AdaptResult = {
  notes: SkyNote[];
  info: ScoreInfo;
};

/**
 * Turn real Basic Pitch note events into a 15-key Sky score. This does not
 * invent notes: the conversion core only transposes, folds, snaps, merges and
 * optionally drops notes from the supplied events, and reports every decision.
 */
export async function adaptRawNotes(
  rawNotes: RawNote[],
  title: string,
  author: string,
  settings: ScoreSettings,
): Promise<AdaptResult> {
  if (!rawNotes.length) throw new Error('没有可适配的音符。');
  const core = await loadSkyCore();
  let midiBytes: Uint8Array;
  try {
    midiBytes = rawNotesToMidi(rawNotes);
  } catch {
    throw new Error('把识别结果整理成 MIDI 时失败，请重试。');
  }

  let result: SkyConvertResult;
  try {
    result = core.convert(midiBytes, skyOptions(title, author, settings));
  } catch (error) {
    throw new Error(
      `适配光遇 15 键时失败：${error instanceof Error ? error.message : '未知错误'}`,
    );
  }

  if (!result.notes.length) {
    throw new Error('适配后没有留下可弹奏的音符。请尝试把复音上限调高，或换一段更清晰的音频。');
  }
  // The 15-key keyboard is always written in C-major shape. `pitchLevel`
  // declares the sounding key relative to that shape. Setting it to the
  // inverse of the conversion transposition restores the recognized original
  // key without changing a single key index. Older settings without the flag
  // default to preserving the original key.
  const info: ScoreInfo = {
    ...result.info,
    pitchLevel: effectivePitchLevel(result.info.transpose, settings.preserveKey !== false),
  };
  return { notes: result.notes, info };
}

/**
 * Produce a SkyStudio-compatible text file (UTF-16LE with BOM) for the current
 * metadata. This is the same bytes a later "download .txt" uses.
 */
export async function buildSkyStudioBytes(score: {
  notes: SkyNote[];
  info: ScoreInfo;
  title: string;
  author: string;
}): Promise<Uint8Array> {
  if (!score.notes.length) throw new Error('这份乐谱里还没有音符。');
  const core = await loadSkyCore();
  return core.writeSky(
    score.notes,
    {
      name: (score.title.trim() || '未命名乐谱').slice(0, 60),
      author: score.author.trim().slice(0, 40),
      transcribed: 'Basic Pitch AI · 星弦',
      pitchLevel: score.info.pitchLevel ?? 0,
      encoding: 'utf-16',
    },
    score.info,
  ).bytes;
}

export async function getSkyCoreVersion(): Promise<string> {
  const core = await loadSkyCore();
  return core.VERSION;
}
