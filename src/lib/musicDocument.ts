// MusicDocument V2 — V2.0.0 数据安全与架构基础
// 单一权威曲谱数据模型。所有视图/播放/导出从该模型派生，不得在别处保存副本。

export type RawNoteV2 = {
  /** 稳定唯一 ID（识别/迁移生成；迁移时 deterministic） */
  id: string;
  /** 识别输出的 MIDI 音高 */
  pitch: number;
  /** 原始开始时间（秒），永不量化/修改 */
  start: number;
  /** 原始时值（秒） */
  duration: number;
  /** 速度/力度（0–1），可为 null（旧数据无） */
  velocity: number | null;
  /** 识别置信度（0–1），可为 null（V2.0.1 未实施前） */
  confidence: number | null;
  /** 原始 amplitude（模型帧分数），仅诊断 */
  amplitude: number;
  /** 识别运行 ID（用于来源追踪） */
  sourceRunId: string;
};

export type AdaptedNoteV2 = {
  /** 稳定唯一 ID */
  id: string;
  /** 主来源 RawNote id；无法证明唯一映射时为 null（迁移时全部 null） */
  sourceRawId: string | null;
  /** 全部贡献来源 RawNote id（合并时） */
  sourceRawIds: string[];
  /** 15 键索引 0–14 */
  keyIndex: number;
  /** 有效开始时间（秒）；默认 preserve_seconds（不量化） */
  start: number;
  /** 有效时值（秒）；可为 null（旧数据无） */
  duration: number | null;
  /** 速度/力度（0–1）；可为 null（旧数据无） */
  velocity: number | null;
  /** SkyStudio 导出字段（兼容） */
  layer: number;
  srcPitch: number;
  how: string;
  /** 来源追踪状态 */
  provenance: 'linked' | 'merged' | 'ambiguous' | 'unlinked' | 'manual' | 'copied';
  /** 编辑覆盖（用户修改不改 adapted 基线） */
  editing: {
    edited: boolean;
    overridePatch?: Record<string, unknown>;
  };
};

export type BeatGrid = {
  /** BPM，null 表示未检测/未设置 */
  bpm: number | null;
  numerator: number;
  denominator: number;
  /** 拍点 0 的时间（秒） */
  originSeconds: number;
  quantization: {
    enabled: boolean;
    unit: '1/4' | '1/8' | '1/16' | '1/32';
  };
  manualOverride: boolean;
};

export type ExportSettings = {
  viewMode: 'grid' | 'numbers';
  layouts: { grid: { columns: number; rows: number }; numbers: { columns: number; rows: number } };
  palette: 'pink' | 'blue';
};

export type MigrationMeta = {
  fromVersion: number;
  migratedAt: string;
  migrationVersion: number;
  sourceFingerprint: string;
  warnings: string[];
};

export type MusicDocumentV2 = {
  documentId: string;
  schemaVersion: 2;
  metadata: {
    title: string;
    author: string;
    sourceName: string;
    rawCount: number;
    createdAt: string;
    tags?: string[];
  };
  timestamps: {
    createdAt: string;
    updatedAt: string;
    migratedAt?: string;
  };
  sourceAudio: {
    durationMs: number;
    durationSeconds: number;
  };
  rawNotes: RawNoteV2[];
  rawRuns: { runId: string; createdAt: string; source: string }[];
  adaptedNotes: AdaptedNoteV2[];
  adaptation: {
    settings: { maxPoly: number; autoTranspose: boolean; preserveKey: boolean };
    info: Record<string, unknown>;
    pitchLevel: number;
    policy?: Record<string, unknown>;
    coreVersion?: string;
  };
  instrumentProfile: string;
  beatGrid: BeatGrid;
  editingState: {
    revision: number;
    overrides: Record<string, Record<string, unknown>>;
    addedNotes: AdaptedNoteV2[];
    removedNoteIds: string[];
    conflicts: { noteId: string; reason: string; original: unknown; incoming: unknown }[];
  };
  exportSettings: ExportSettings;
  migration?: MigrationMeta;
};

// ---------- 校验 ----------

export function validateRawNoteV2(n: unknown): n is RawNoteV2 {
  if (!n || typeof n !== 'object') return false;
  const r = n as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    typeof r.pitch === 'number' && Number.isFinite(r.pitch) &&
    typeof r.start === 'number' && Number.isFinite(r.start) && r.start >= 0 &&
    typeof r.duration === 'number' && Number.isFinite(r.duration) && r.duration > 0 &&
    (r.velocity === null || (typeof r.velocity === 'number' && r.velocity >= 0 && r.velocity <= 1)) &&
    (r.confidence === null || (typeof r.confidence === 'number' && r.confidence >= 0 && r.confidence <= 1)) &&
    typeof r.amplitude === 'number' && Number.isFinite(r.amplitude) &&
    typeof r.sourceRunId === 'string'
  );
}

export function validateAdaptedNoteV2(n: unknown): n is AdaptedNoteV2 {
  if (!n || typeof n !== 'object') return false;
  const r = n as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    (r.sourceRawId === null || typeof r.sourceRawId === 'string') &&
    Array.isArray(r.sourceRawIds) &&
    typeof r.keyIndex === 'number' && Number.isInteger(r.keyIndex) && r.keyIndex >= 0 && r.keyIndex <= 14 &&
    typeof r.start === 'number' && Number.isFinite(r.start) && r.start >= 0 &&
    (r.duration === null || (typeof r.duration === 'number' && r.duration > 0)) &&
    (r.velocity === null || (typeof r.velocity === 'number' && r.velocity >= 0 && r.velocity <= 1)) &&
    typeof r.layer === 'number' &&
    typeof r.srcPitch === 'number' &&
    typeof r.how === 'string' &&
    ['linked', 'merged', 'ambiguous', 'unlinked', 'manual', 'copied'].includes(r.provenance as string) &&
    !!r.editing && typeof r.editing === 'object'
  );
}

export function validateMusicDocumentV2(doc: unknown): doc is MusicDocumentV2 {
  if (!doc || typeof doc !== 'object') return false;
  const d = doc as Record<string, unknown>;
  if (d.schemaVersion !== 2) return false;
  if (typeof d.documentId !== 'string') return false;
  if (!d.metadata || typeof d.metadata !== 'object') return false;
  const m = d.metadata as Record<string, unknown>;
  if (typeof m.title !== 'string' || typeof m.sourceName !== 'string') return false;
  if (typeof m.rawCount !== 'number') return false;
  if (!d.timestamps || typeof d.timestamps !== 'object') return false;
  if (!d.sourceAudio || typeof d.sourceAudio !== 'object') return false;
  if (!Array.isArray(d.rawNotes) || !d.rawNotes.every(validateRawNoteV2)) return false;
  if (!Array.isArray(d.rawRuns)) return false;
  if (!Array.isArray(d.adaptedNotes) || !d.adaptedNotes.every(validateAdaptedNoteV2)) return false;
  if (!d.adaptation || typeof d.adaptation !== 'object') return false;
  if (typeof d.instrumentProfile !== 'string') return false;
  if (!d.beatGrid || typeof d.beatGrid !== 'object') return false;
  const bg = d.beatGrid as Record<string, unknown>;
  if (typeof bg.numerator !== 'number' || typeof bg.denominator !== 'number') return false;
  if (!bg.quantization || typeof bg.quantization !== 'object') return false;
  if (!d.editingState || typeof d.editingState !== 'object') return false;
  const es = d.editingState as Record<string, unknown>;
  if (typeof es.revision !== 'number') return false;
  if (!Array.isArray(es.addedNotes) || !es.addedNotes.every(validateAdaptedNoteV2)) return false;
  if (!Array.isArray(es.removedNoteIds)) return false;
  if (!Array.isArray(es.conflicts)) return false;
  if (!d.exportSettings || typeof d.exportSettings !== 'object') return false;
  return true;
}

// ---------- Factory ----------

export function createEmptyBeatGrid(): BeatGrid {
  return {
    bpm: null,
    numerator: 4,
    denominator: 4,
    originSeconds: 0,
    quantization: { enabled: false, unit: '1/16' },
    manualOverride: false,
  };
}

export function createMusicDocumentV2(params: {
  documentId: string;
  title: string;
  author?: string;
  sourceName: string;
  durationMs: number;
  rawNotes: RawNoteV2[];
  adaptedNotes: AdaptedNoteV2[];
  settings: { maxPoly: number; autoTranspose: boolean; preserveKey: boolean };
  info: Record<string, unknown>;
  pitchLevel: number;
  instrumentProfile?: string;
  exportSettings?: ExportSettings;
  rawRuns?: { runId: string; createdAt: string; source: string }[];
}): MusicDocumentV2 {
  const now = new Date().toISOString();
  return {
    documentId: params.documentId,
    schemaVersion: 2,
    metadata: {
      title: params.title,
      author: params.author ?? '',
      sourceName: params.sourceName,
      rawCount: params.rawNotes.length,
      createdAt: now,
    },
    timestamps: { createdAt: now, updatedAt: now },
    sourceAudio: { durationMs: params.durationMs, durationSeconds: params.durationMs / 1000 },
    rawNotes: params.rawNotes,
    rawRuns: params.rawRuns ?? [{ runId: 'run-1', createdAt: now, source: 'transcription' }],
    adaptedNotes: params.adaptedNotes,
    adaptation: {
      settings: params.settings,
      info: params.info,
      pitchLevel: params.pitchLevel,
    },
    instrumentProfile: params.instrumentProfile ?? 'piano',
    beatGrid: createEmptyBeatGrid(),
    editingState: { revision: 0, overrides: {}, addedNotes: [], removedNoteIds: [], conflicts: [] },
    exportSettings: params.exportSettings ?? {
      viewMode: 'grid',
      layouts: { grid: { columns: 6, rows: 12 }, numbers: { columns: 5, rows: 14 } },
      palette: 'pink',
    },
  };
}

// ---------- Effective notes (synthesis) ----------

export type EffectiveNote = AdaptedNoteV2 & { _removed?: boolean };

export function synthesizeEffectiveNotes(doc: MusicDocumentV2): AdaptedNoteV2[] {
  const removed = new Set(doc.editingState.removedNoteIds);
  const overrides = doc.editingState.overrides;
  const base = doc.adaptedNotes.map((n) => {
    const ov = overrides[n.id];
    if (!ov) return n;
    return { ...n, ...ov, editing: { edited: true, overridePatch: ov } } as AdaptedNoteV2;
  });
  const added = doc.editingState.addedNotes.map((n) => ({ ...n, editing: { edited: true } }));
  const all = [...base, ...added];
  return all.filter((n) => !removed.has(n.id));
}
