import {
  DEFAULT_LAYOUTS,
  GRID_COLUMN_OPTIONS,
  GRID_ROW_OPTIONS,
  LIBRARY_LIMIT,
  NUMBER_COLUMN_OPTIONS,
  NUMBER_ROW_OPTIONS,
} from './constants';
import type {
  ModePageLayout,
  PageLayouts,
  ScorePaletteName,
  ScoreRecord,
} from './types';

export const LIBRARY_STORAGE_KEY = 'starlight-score.library.v1';
export const LAYOUT_STORAGE_KEY = 'starlight-score.layout.v1';
export const PALETTE_STORAGE_KEY = 'starlight-score.palette.v1';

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

function validModeLayout(
  value: unknown,
  columnOptions: readonly number[],
  rowOptions: readonly number[],
  fallback: { readonly columns: number; readonly rows: number },
): ModePageLayout {
  const candidate = (value && typeof value === 'object' ? value : {}) as Partial<ModePageLayout>;
  const columns = columnOptions.includes(Number(candidate.columns))
    ? Number(candidate.columns)
    : fallback.columns;
  const rows = rowOptions.includes(Number(candidate.rows))
    ? Number(candidate.rows)
    : fallback.rows;
  return { columns, rows };
}

export function normalizeLayouts(value: unknown): PageLayouts {
  const candidate = (value && typeof value === 'object' ? value : {}) as Partial<PageLayouts>;
  return {
    grid: validModeLayout(
      candidate.grid,
      GRID_COLUMN_OPTIONS,
      GRID_ROW_OPTIONS,
      DEFAULT_LAYOUTS.grid,
    ),
    numbers: validModeLayout(
      candidate.numbers,
      NUMBER_COLUMN_OPTIONS,
      NUMBER_ROW_OPTIONS,
      DEFAULT_LAYOUTS.numbers,
    ),
  };
}

export function loadLayouts(
  storage: Pick<Storage, 'getItem'> = window.localStorage,
): PageLayouts {
  try {
    const raw = storage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return normalizeLayouts(DEFAULT_LAYOUTS);
    return normalizeLayouts(JSON.parse(raw));
  } catch {
    return normalizeLayouts(DEFAULT_LAYOUTS);
  }
}

export function saveLayouts(
  layouts: PageLayouts,
  storage: Pick<Storage, 'setItem'> = window.localStorage,
): boolean {
  try {
    storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(normalizeLayouts(layouts)));
    return true;
  } catch {
    return false;
  }
}

export function normalizePalette(value: unknown): ScorePaletteName {
  return value === 'blue' ? 'blue' : 'pink';
}

export function loadPalette(
  storage: Pick<Storage, 'getItem'> = window.localStorage,
): ScorePaletteName {
  try {
    const raw = storage.getItem(PALETTE_STORAGE_KEY);
    if (!raw) return 'pink';
    return normalizePalette(JSON.parse(raw));
  } catch {
    return 'pink';
  }
}

export function savePalette(
  palette: ScorePaletteName,
  storage: Pick<Storage, 'setItem'> = window.localStorage,
): boolean {
  try {
    storage.setItem(PALETTE_STORAGE_KEY, JSON.stringify(normalizePalette(palette)));
    return true;
  } catch {
    return false;
  }
}
