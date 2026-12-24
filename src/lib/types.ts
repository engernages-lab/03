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
  /**
   * 主旋律模式（V2.0.2）：'melody' 主旋律优先 / 'full' 完整识别。
   * 缺省（旧数据）按 'full' 处理，保持既有行为。
   */
  melodyMode?: 'melody' | 'full';
  /**
   * 扒谱模式（V2.0.2+）：'instrumental' 纯乐器 / 'vocal' 人声歌曲 / 'auto' 自动。
   * 'auto' 与缺省（旧数据）等价，保持既有 Basic Pitch 全量识别行为。
   * 'instrumental' 走 CREPE 单旋律提取（纯乐器模式）。
   * 'vocal' 为占位，后续接声源分离。
   */
  instrumentMode?: 'instrumental' | 'vocal' | 'auto';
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
  /**
   * 主旋律候选信息（V2.0.2）：仅当启用「主旋律优先」时写入。
   * selectedNoteTimes 为相对 rawNotes 的旋律命中时间（ms）集合，
   * 用于在重新适配/切换模式时恢复主旋律选择。
   */
  melody?: {
    algorithm: string;
    selectedNoteTimes: number[];
  };
};
