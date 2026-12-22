import { describe, expect, it } from 'vitest';
import { DEFAULT_LAYOUTS, LIBRARY_LIMIT } from './constants';
import {
  LAYOUT_STORAGE_KEY,
  LIBRARY_STORAGE_KEY,
  PALETTE_STORAGE_KEY,
  loadLayouts,
  loadLibrary,
  loadPalette,
  normalizeLayouts,
  saveLayouts,
  saveLibrary,
  savePalette,
} from './storage';
import { makeScore } from '../test/fixtures';

function memoryStorage(seed?: string) {
  const values = new Map<string, string>();
  if (seed !== undefined) values.set(LIBRARY_STORAGE_KEY, seed);
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, next: string) => {
      values.set(key, next);
    },
    read: (key: string = LIBRARY_STORAGE_KEY) => values.get(key) ?? null,
  };
}

describe('score library storage', () => {
  it('round-trips scores and keeps the newest first', () => {
    const storage = memoryStorage();
    const scores = [makeScore({ id: 'a', title: '第一首' }), makeScore({ id: 'b', title: '第二首' })];
    expect(saveLibrary(scores, storage)).toBe(true);
    const loaded = loadLibrary(storage);
    expect(loaded.map((score) => score.id)).toEqual(['a', 'b']);
    expect(loaded[0].title).toBe('第一首');
    expect(loaded[0].notes).toHaveLength(3);
  });

  it(`never stores more than ${LIBRARY_LIMIT} scores`, () => {
    const storage = memoryStorage();
    const scores = Array.from({ length: LIBRARY_LIMIT + 3 }, (_, index) =>
      makeScore({ id: `score-${index}`, title: `曲目 ${index}` }),
    );
    saveLibrary(scores, storage);
    expect(loadLibrary(storage)).toHaveLength(LIBRARY_LIMIT);
  });

  it('ignores corrupt JSON and records with missing core fields', () => {
    expect(loadLibrary(memoryStorage('{not-json'))).toEqual([]);
    const mixed = JSON.stringify([{ id: 'broken' }, makeScore()]);
    const loaded = loadLibrary(memoryStorage(mixed));
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe('score-test');
  });

  it('reports failure instead of throwing when storage is unavailable or full', () => {
    const failing = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(saveLibrary([makeScore()], failing)).toBe(false);
    expect(loadLibrary(failing)).toEqual([]);
  });
});

describe('page layout storage', () => {
  it('uses the 6 x 12 key-grid and 10 x 16 numbered-sheet presets by default', () => {
    expect(loadLayouts(memoryStorage())).toEqual({
      grid: { columns: 6, rows: 12 },
      numbers: { columns: 10, rows: 16 },
    });
    expect(DEFAULT_LAYOUTS.grid).toEqual({ columns: 6, rows: 12 });
  });

  it('round-trips custom page sizes', () => {
    const storage = memoryStorage();
    const custom = {
      grid: { columns: 7, rows: 14 },
      numbers: { columns: 12, rows: 20 },
    };
    expect(saveLayouts(custom, storage)).toBe(true);
    expect(loadLayouts(storage)).toEqual(custom);
    expect(JSON.parse(storage.read(LAYOUT_STORAGE_KEY) ?? 'null')).toEqual(custom);
  });

  it('falls back per field when stored values are invalid or missing', () => {
    const storage = memoryStorage();
    storage.setItem(LAYOUT_STORAGE_KEY, '{bad-json');
    expect(loadLayouts(storage)).toEqual({
      grid: { columns: 6, rows: 12 },
      numbers: { columns: 10, rows: 16 },
    });

    storage.setItem(
      LAYOUT_STORAGE_KEY,
      JSON.stringify({ grid: { columns: 99, rows: 6 }, numbers: { columns: 12, rows: 999 } }),
    );
    expect(loadLayouts(storage)).toEqual({
      grid: { columns: 6, rows: 6 },
      numbers: { columns: 12, rows: 16 },
    });
    expect(normalizeLayouts({ grid: null, numbers: 'nope' })).toEqual(DEFAULT_LAYOUTS);
  });

  it('reports failure instead of throwing when layout storage is unavailable', () => {
    const unavailable = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(saveLayouts(DEFAULT_LAYOUTS, unavailable)).toBe(false);
    expect(loadLayouts(unavailable)).toEqual(DEFAULT_LAYOUTS);
  });
});

describe('score palette storage', () => {
  it('defaults to pink and remembers a switch to blue', () => {
    const storage = memoryStorage();
    expect(loadPalette(storage)).toBe('pink');
    expect(savePalette('blue', storage)).toBe(true);
    expect(JSON.parse(storage.read(PALETTE_STORAGE_KEY) ?? 'null')).toBe('blue');
    expect(loadPalette(storage)).toBe('blue');
  });

  it('normalizes invalid or corrupt palette values to pink', () => {
    const storage = memoryStorage();
    storage.setItem(PALETTE_STORAGE_KEY, '{broken');
    expect(loadPalette(storage)).toBe('pink');
    storage.setItem(PALETTE_STORAGE_KEY, JSON.stringify('purple'));
    expect(loadPalette(storage)).toBe('pink');
    expect(savePalette('pink', storage)).toBe(true);
    expect(loadPalette(storage)).toBe('pink');
    expect(savePalette('blue', { setItem: () => { throw new Error('quota'); } })).toBe(false);
  });
});
