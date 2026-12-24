export type RawNote = {
  startTimeSeconds: number;
  durationSeconds: number;
  pitchMidi: number;
  amplitude: number;
};

export type SkyNote = {
  /** SkyStudio timing, in milliseconds from the start of the song. */
  time: number;
  /** 0-14, in the 5 x 3 keyboard layout. */
  key: number;
  layer: number;
  srcPitch: number;
  how: string;
};

export type MappingStat = {
  exact: number;
  octave: number;
  snapped: number;
  merged: number;
  dropped: number;
  virtual?: number;
};

export type ScoreInfo = {
  bpm: number;
  tempo: {
    initial: number;
    min: number;
    max: number;
    forced: boolean;
  };
  transpose: number;
  unitMs: number;
  timeUnitBeats: number;
  range: [number, number];
  stat: MappingStat;
  drums: number;
  src: number;
  playability: number;
  melody: { total: number; kept: number; rate: number };
  pitchLevel: number;
  gridOk: boolean;
};

export type ScoreSettings = {
  maxPoly: number;
  autoTranspose: boolean;
  /**
   * Restore the recognized original key in the exported file's `pitchLevel`
   * declaration (and in audition). Missing on older saved scores means true.
   */
  preserveKey?: boolean;
};

export type ViewMode = 'grid' | 'numbers';

/** Color emphasis for the notes themselves. */
export type ScorePaletteName = 'pink' | 'blue';

/** One printed page of a score: how many notation columns and rows fit. */
export type ModePageLayout = {
  columns: number;
  rows: number;
};

export type PageLayouts = {
  grid: ModePageLayout;
  numbers: ModePageLayout;
};

export type PipelineStage = 0 | 1 | 2 | 3;

export type ProcessingState = {
  fileName: string;
  fileSize: number;
  title: string;
  stage: PipelineStage;
  percent: number;
};

export type ScoreRecord = {
  id: string;
  title: string;
  author: string;
  sourceName: string;
  createdAt: string;
  /** Original audio duration in milliseconds. */
  durationMs: number;
  rawCount: number;
  notes: SkyNote[];
  info: ScoreInfo;
  settings: ScoreSettings;
  rawNotes: RawNote[];
};
