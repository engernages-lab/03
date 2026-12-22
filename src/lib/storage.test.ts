import { describe, expect, it } from 'vitest';
import { LIBRARY_LIMIT } from './constants';
import {
  LIBRARY_STORAGE_KEY,
  loadLibrary,
  saveLibrary,
} from './storage';
import { makeScore } from '../test/fixtures';

function memoryStorage(seed?: string) {
  let value = seed ?? null;
  return {
    getItem: (key: string) => (key === LIBRARY_STORAGE_KEY ? value : null),
    setItem: (key: string, next: string) => {
      if (key === LIBRARY_STORAGE_KEY) value = next;
    },
    read: () => value,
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
