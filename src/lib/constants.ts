export const KEY_COUNT = 15;

export const GRID_ROWS = 3;
export const GRID_COLS = 5;

/**
 * Sky's 15-key instrument is a 3 x 5 keyboard. The numbering follows the
 * SkyStudio convention: 1-7, then 1'-7', then 1''.
 */
export const KEY_LABELS: string[] = [
  ...Array.from({ length: 7 }, (_, index) => String(index + 1)),
  ...Array.from({ length: 7 }, (_, index) => `${index + 1}'`),
  "1''",
];

/**
 * MIDI note for each key of the C-major 15-key Sky keyboard (C4..C6).
 * Key indices follow scale degrees (do re mi fa sol la ti), not chromatic
 * semitones: key 1 is D4, key 2 is E4, key 7 is C5, key 14 is C6.
 */
const C_MAJOR_INTERVALS = [0, 2, 4, 5, 7, 9, 11] as const;
export const KEY_MIDI: number[] = Array.from(
  { length: KEY_COUNT },
  (_, key) => 60 + 12 * Math.floor(key / 7) + C_MAJOR_INTERVALS[key % 7],
);

export const KEY_NAMES: string[] = [
  'C4',
  'D4',
  'E4',
  'F4',
  'G4',
  'A4',
  'B4',
  'C5',
  'D5',
  'E5',
  'F5',
  'G5',
  'A5',
  'B5',
  'C6',
];

export const MAX_FILE_MB = 50;
export const MAX_DURATION_SECONDS = 300;
export const MAX_RAW_NOTES = 6000;
export const LIBRARY_LIMIT = 12;

export const ACCEPTED_AUDIO =
  '.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac,.webm,.mp4,.mov,.3gp,audio/*,video/mp4,video/webm,video/quicktime';

export const ACCEPTED_AUDIO_LABEL = 'MP3 / WAV / M4A / AAC / OGG / FLAC / MP4';

export const DEFAULT_SETTINGS = {
  maxPoly: 3,
  autoTranspose: true,
  preserveKey: true,
} as const;

/**
 * Page layout options. The 6 x 12 key-grid preset mirrors a single portrait
 * sheet that stays readable on a phone; every option is also used to validate
 * persisted preferences and imported layout values.
 */
export const GRID_COLUMN_OPTIONS = [4, 5, 6, 7, 8, 9, 10];
export const GRID_ROW_OPTIONS = [6, 8, 10, 12, 14, 16];
export const NUMBER_COLUMN_OPTIONS = [3, 4, 5, 6, 7];
export const NUMBER_ROW_OPTIONS = [8, 10, 12, 14, 16, 18, 20];

export const DEFAULT_LAYOUTS = {
  grid: { columns: 6, rows: 12 },
  numbers: { columns: 5, rows: 14 },
} as const;

