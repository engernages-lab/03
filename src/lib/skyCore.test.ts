// @vitest-environment node
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Midi } from '@tonejs/midi';
import { describe, expect, it } from 'vitest';
import type { ScoreInfo, SkyNote } from './types';
import { KEY_MIDI } from './constants';
import { normalizePitchLevel } from './pitch';

type Core = {
  VERSION: string;
  convert(
    bytes: Uint8Array,
    options: Record<string, unknown>,
  ): { notes: SkyNote[]; info: ScoreInfo; bytes: Uint8Array; text: string };
  writeSky(
    notes: SkyNote[],
    options: Record<string, unknown>,
    info: ScoreInfo,
  ): { bytes: Uint8Array; text: string };
  readSky(bytes: Uint8Array): Array<{ name: string; notes: Array<[number, number, number]> }>;
};

const require = createRequire(import.meta.url);
// The UMD wrapper prefers `self` in a non-CommonJS context; Node has no
// `self`, so provide it before loading the browser-oriented bundle. Vitest
// evaluates it as a browser-like module that attaches to globalThis.
(globalThis as { self?: unknown }).self ??= globalThis;
require(fileURLToPath(new URL('../../public/vendor/sky-core.js', import.meta.url)));
const core = (globalThis as { SkyCore?: Core }).SkyCore as Core;

function makeMidi() {
  const midi = new Midi();
  midi.header.setTempo(120);
  const track = midi.addTrack();
  for (const [time, midiPitch] of [
    [0.0, 60],
    [0.5, 64],
    [1.0, 67],
    [1.5, 72],
  ] as const) {
    track.addNote({ time, duration: 0.4, midi: midiPitch, velocity: 0.8 });
  }
  return midi.toArray();
}

describe('SkyStudio conversion core', () => {
  it('loads the pinned MIT core and reports its version', () => {
    expect(core.VERSION).toBe('2.1.0');
  });

  it('converts a C major phrase to the 15 white keys without inventing notes', () => {
    const result = core.convert(makeMidi(), {
      name: 'C 大调测试',
      author: '星弦',
      grid: 0.0625,
      maxPoly: 3,
      transpose: 'auto',
      root: 60,
      pitchLevel: 0,
      bpm: 120,
    });
    expect(result.notes).toHaveLength(4);
    expect(result.notes.map((note) => note.key)).toEqual([0, 2, 4, 7]);
    expect(result.notes.map((note) => note.time)).toEqual([0, 500, 1000, 1500]);
    expect(result.info.stat.exact).toBe(4);
    expect(result.info.unitMs).toBeGreaterThan(0);
    expect(result.info.gridOk).toBe(true);
  });

  it('auto-transposes into C shape but can declare the original key via pitchLevel', () => {
    const midi = new Midi();
    midi.header.setTempo(120);
    const track = midi.addTrack();
    for (const [time, pitch] of [[0, 62], [0.5, 66], [1, 69], [1.5, 74]] as const) {
      track.addNote({ time, duration: 0.4, midi: pitch, velocity: 0.8 });
    }
    const result = core.convert(midi.toArray(), {
      name: 'D major test',
      grid: 0.0625,
      maxPoly: 3,
      transpose: 'auto',
      root: 60,
      bpm: 120,
      pitchLevel: 0,
    });
    expect(result.info.transpose).toBe(-2);
    const level = normalizePitchLevel(result.info.transpose);
    expect(level).toBe(2);
    for (const resultNote of result.notes) {
      expect(resultNote.how).toBe('exact');
      expect((KEY_MIDI[resultNote.key] + level) % 12).toBe(resultNote.srcPitch % 12);
    }
  });

  it('writes UTF-16LE SkyStudio bytes with the current title and notes', () => {
    const result = core.convert(makeMidi(), {
      name: '旧名字',
      grid: 0.0625,
      maxPoly: 3,
      transpose: 'auto',
      root: 60,
      bpm: 120,
    });
    const output = core.writeSky(
      result.notes,
      { name: '新名字', author: '作者', transcribed: 'Basic Pitch AI', encoding: 'utf-16' },
      result.info,
    );
    expect(Array.from(output.bytes.slice(0, 2))).toEqual([0xff, 0xfe]);
    expect(output.text).toContain('"name":"新名字"');
    expect(output.text).toContain('"author":"作者"');
    const songs = core.readSky(output.bytes);
    expect(songs).toHaveLength(1);
    expect(songs[0].name).toBe('新名字');
    expect(songs[0].notes).toHaveLength(4);
    expect(songs[0].notes.map((item) => item[2])).toEqual([0, 2, 4, 7]);
  });
});
