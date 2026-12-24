// ScoreRecord（旧 UI 形状）<-> MusicDocumentV2（新权威模型）双向转换。
// 迁移与实时保存共用同一转换逻辑，避免两处实现漂移。
// 注意：旧数据没有稳定 raw/adapted id，也没有来源映射，因此
// sourceRawId 一律为 null、provenance 为 'unlinked'（不猜测映射）。

import {
  createMusicDocumentV2,
  synthesizeEffectiveNotes,
  type AdaptedNoteV2,
  type MusicDocumentV2,
  type RawNoteV2,
} from './musicDocument';
import type { ScoreRecord } from './types';

function clampVelocity(amplitude: number): number {
  return Math.min(1, Math.max(0.1, amplitude));
}

export type ScoreRecordToDocumentOptions = {
  /** 来自 v1 迁移（写入 migration 元数据、用 legacy sourceRunId） */
  fromLegacy?: boolean;
  /** 迁移源数据指纹（用于审计/幂等） */
  fingerprint?: string;
  /** 自定义 sourceRunId（默认为 'transcribe-main' / 'legacy-v1'） */
  sourceRunId?: string;
  migrationWarnings?: string[];
};

export function scoreRecordToMusicDocument(
  rec: ScoreRecord,
  opts: ScoreRecordToDocumentOptions = {},
): MusicDocumentV2 {
  const now = new Date().toISOString();
  const sourceRunId = opts.sourceRunId ?? (opts.fromLegacy ? 'legacy-v1' : 'transcribe-main');

  const rawNotes: RawNoteV2[] = (rec.rawNotes ?? []).map((rn, index) => ({
    id: `raw_${rec.id}_${index}`,
    pitch: rn.pitchMidi,
    start: rn.startTimeSeconds,
    duration: rn.durationSeconds,
    velocity: clampVelocity(rn.amplitude),
    confidence: null, // V2.0.1 识别评估落地前不伪造置信度
    amplitude: rn.amplitude,
    sourceRunId,
  }));

  const adaptedNotes: AdaptedNoteV2[] = (rec.notes ?? []).map((sn, index) => ({
    id: `apt_${rec.id}_${index}`,
    sourceRawId: null,
    sourceRawIds: [],
    keyIndex: sn.key,
    start: sn.time / 1000,
    duration: null, // 旧数据无时值，不伪造
    velocity: null, // 旧数据无力度，不伪造
    layer: sn.layer,
    srcPitch: sn.srcPitch,
    how: sn.how,
    provenance: 'unlinked',
    editing: { edited: false },
  }));

  const preserveKey = rec.settings?.preserveKey !== false;

  const doc = createMusicDocumentV2({
    documentId: rec.id,
    title: rec.title ?? '',
    author: rec.author ?? '',
    sourceName: rec.sourceName ?? '',
    durationMs: rec.durationMs ?? 0,
    rawNotes,
    adaptedNotes,
    settings: {
      maxPoly: rec.settings?.maxPoly ?? 3,
      autoTranspose: rec.settings?.autoTranspose ?? true,
      preserveKey,
    },
    info: (rec.info ?? {}) as Record<string, unknown>,
    pitchLevel: rec.info?.pitchLevel ?? 0,
    rawRuns: opts.fromLegacy ? undefined : [{ runId: sourceRunId, createdAt: now, source: 'transcription' }],
  });

  doc.metadata.rawCount = rec.rawCount ?? rawNotes.length;
  if (rec.createdAt) doc.metadata.createdAt = rec.createdAt;

  if (opts.fromLegacy) {
    doc.timestamps.migratedAt = now;
    doc.migration = {
      fromVersion: 1,
      migratedAt: now,
      migrationVersion: 1,
      sourceFingerprint: opts.fingerprint ?? 'unknown',
      warnings: opts.migrationWarnings ?? [],
    };
  }

  return doc;
}

/** 从权威 MusicDocument 派生旧 UI 形状（只读兼容视图，不保存）。 */
export function musicDocumentToScoreRecord(doc: MusicDocumentV2): ScoreRecord {
  const effective = synthesizeEffectiveNotes(doc);
  return {
    id: doc.documentId,
    title: doc.metadata.title ?? '',
    author: doc.metadata.author ?? '',
    sourceName: doc.metadata.sourceName ?? '',
    createdAt: doc.metadata.createdAt ?? doc.timestamps.createdAt,
    durationMs: doc.sourceAudio.durationMs ?? 0,
    rawCount: doc.metadata.rawCount ?? doc.rawNotes.length,
    notes: effective.map((n) => ({
      time: Math.round(n.start * 1000),
      key: n.keyIndex,
      layer: n.layer,
      srcPitch: n.srcPitch,
      how: n.how,
    })),
    info: doc.adaptation.info as ScoreRecord['info'],
    settings: {
      maxPoly: doc.adaptation.settings.maxPoly,
      autoTranspose: doc.adaptation.settings.autoTranspose,
      preserveKey: doc.adaptation.settings.preserveKey,
    },
    rawNotes: doc.rawNotes.map((r) => ({
      startTimeSeconds: r.start,
      durationSeconds: r.duration,
      pitchMidi: r.pitch,
      amplitude: r.amplitude,
    })),
  };
}