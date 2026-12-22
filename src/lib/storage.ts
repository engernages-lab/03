import { LIBRARY_LIMIT } from './constants';
import type { ScoreRecord } from './types';

export const LIBRARY_STORAGE_KEY = 'starlight-score.library.v1';

function isScoreRecord(value: unknown): value is ScoreRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<ScoreRecord>;
  return (
    typeof record.id === 'string' &&
    typeof record.title === 'string' &&
    Array.isArray(record.notes) &&
    Array.isArray(record.rawNotes) &&
    !!record.info &&
    typeof record.info === 'object' &&
    !!record.settings &&
    typeof record.settings === 'object'
  );
}

export function loadLibrary(storage: Pick<Storage, 'getItem'> = window.localStorage): ScoreRecord[] {
  try {
    const raw = storage.getItem(LIBRARY_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isScoreRecord).slice(0, LIBRARY_LIMIT);
  } catch {
    return [];
  }
}

export function saveLibrary(
  scores: ScoreRecord[],
  storage: Pick<Storage, 'setItem'> = window.localStorage,
): boolean {
  try {
    storage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(scores.slice(0, LIBRARY_LIMIT)));
    return true;
  } catch {
    // QuotaExceededError or a privacy mode that disables storage. The current
    // score still works in memory; only persistence is unavailable.
    return false;
  }
}
