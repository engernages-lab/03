// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { adaptRawNotes, buildSkyStudioBytes } from './sky';
import type { RawNote, ScoreInfo, ScoreSettings, SkyNote } from './types';

const D_MAJOR: RawNote[] = [
  { startTimeSeconds: 0, durationSeconds: 0.4, pitchMidi: 62, amplitude: 0.8 },
  { startTimeSeconds: 0.5, durationSeconds: 0.4, pitchMidi: 66, amplitude: 0.8 },
  { startTimeSeconds: 1, durationSeconds: 0.4, pitchMidi: 69, amplitude: 0.8 },
  { startTimeSeconds: 1.5, durationSeconds: 0.4, pitchMidi: 74, amplitude: 0.8 },
];

const BASE: ScoreSettings = { maxPoly: 3, autoTranspose: true, preserveKey: true };

beforeAll(() => {
  // Lightweight contract fake for the WASM core: we are testing our pitchLevel
  // translation, not re-testing child core conversion (covered in skyCore.test).
  (window as unknown as { SkyCore: unknown }).SkyCore = {
    VERSION: 'test-fake',
    convert(_bytes: Uint8Array, options: Record<string, unknown>) {
      const auto = options.transpose === 'auto';
      const notes: SkyNote[] = auto
        ? [
            { time: 0, key: 0, layer: 1, srcPitch: 62, how: 'exact' },
            { time: 500, key: 2, layer: 1, srcPitch: 66, how: 'exact' },
            { time: 1000, key: 4, layer: 1, srcPitch: 69, how: 'exact' },
            { time: 1500, key: 7, layer: 1, srcPitch: 74, how: 'exact' },
          ]
        : D_MAJOR.map((note, index) => ({
            time: index * 500,
            key: 0,
            layer: 1,
            srcPitch: note.pitchMidi,
            how: 'snapped',
          }));
      const info = {
        bpm: 120,
        tempo: { initial: 120, min: 120, max: 120, forced: false },
        transpose: auto ? -2 : 0,
        unitMs: 500,
        timeUnitBeats: 1,
        range: [60, 84],
        stat: { exact: auto ? 4 : 0, octave: 0, snapped: auto ? 0 : 4, merged: 0, dropped: 0 },
        drums: 0,
        src: 4,
        playability: 100,
        melody: { total: 4, kept: 4, rate: 100 },
        pitchLevel: 0,
        gridOk: true,
      } satisfies ScoreInfo;
      return { notes, info, bytes: new Uint8Array(), text: '' };
    },
    writeSky(
      _notes: SkyNote[],
      options: Record<string, unknown>,
      _info: ScoreInfo,
    ) {
      const text = JSON.stringify({ pitchLevel: options.pitchLevel });
      const bytes = new Uint8Array(Buffer.from(text, 'utf16le'));
      return { bytes, text };
    },
  };
});

describe('Sky adaptation pitch restoration', () => {
  it('declares the original key through pitchLevel without changing key indices', async () => {
    const restored = await adaptRawNotes(D_MAJOR, 'D major', '', BASE);
    expect(restored.info).toMatchObject({ transpose: -2, pitchLevel: 2 });
    expect(restored.notes.map((note) => [note.time, note.key])).toEqual([
      [0, 0],
      [500, 2],
      [1000, 4],
      [1500, 7],
    ]);

    const bytes = await buildSkyStudioBytes({
      notes: restored.notes,
      info: restored.info,
      title: 'D major',
      author: '',
    });
    expect(new TextDecoder('utf-16le').decode(bytes)).toContain('"pitchLevel":2');

    const cShape = await adaptRawNotes(D_MAJOR, 'D major', '', { ...BASE, preserveKey: false });
    expect(cShape.info.pitchLevel).toBe(0);
    expect(cShape.notes.map((note) => note.key)).toEqual(restored.notes.map((note) => note.key));
  });

  it('keeps the original-key declaration inactive when auto transposition is off', async () => {
    const result = await adaptRawNotes(D_MAJOR, 'D major', '', {
      ...BASE,
      autoTranspose: false,
    });
    expect(result.info.transpose).toBe(0);
    expect(result.info.pitchLevel).toBe(0);
  });
});
