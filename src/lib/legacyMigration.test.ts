import { describe, it, expect, beforeEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  getAllDocuments,
  listQuarantine,
  listBackups,
  migrateV1ToV2,
  persistLibraryToStorage,
} from './musicStorage';

function makeV1Record(id: string) {
  return {
    id,
    title: `T-${id}`,
    author: 'A',
    sourceName: 'a.mp3',
    createdAt: '2026-01-01T00:00:00.000Z',
    durationMs: 1000,
    rawCount: 2,
    notes: [{ time: 100, key: 3, layer: 1, srcPitch: 64, how: 'exact' }],
    info: { bpm: 120, transpose: 0, pitchLevel: 0, stat: { exact: 1, octave: 0, snapped: 0, merged: 0, dropped: 0 } },
    settings: { maxPoly: 3, autoTranspose: true, preserveKey: true },
    rawNotes: [{ startTimeSeconds: 0.1, durationSeconds: 0.2, pitchMidi: 64, amplitude: 0.5 }],
  };
}

describe('legacy v1 -> v2 migration', () => {
  beforeEach(() => {
    (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    localStorage.clear();
  });

  it('migrates a valid v1 library and keeps the legacy key untouched', async () => {
    localStorage.setItem('starlight-score.library.v1', JSON.stringify([makeV1Record('s1')]));
    const report = await migrateV1ToV2();
    expect(report.migratedCount).toBe(1);
    expect(report.quarantinedCount).toBe(0);
    // 旧 key 只读来源，迁移不删除也不改写
    expect(localStorage.getItem('starlight-score.library.v1')).toBeTruthy();
    const docs = await getAllDocuments();
    expect(docs).toHaveLength(1);
    expect(docs[0].documentId).toBe('s1');
    expect(docs[0].storageRevision).toBe(0);
    const backups = await listBackups();
    expect(backups.length).toBeGreaterThanOrEqual(1);
  });

  it('is idempotent: second run on same fingerprint skips without duplicates', async () => {
    localStorage.setItem('starlight-score.library.v1', JSON.stringify([makeV1Record('s2')]));
    const r1 = await migrateV1ToV2();
    expect(r1.migratedCount).toBe(1);
    const r2 = await migrateV1ToV2();
    expect(r2.skipped).toBe(true);
    expect(r2.reason).toBe('already-attempted');
    expect((await getAllDocuments()).filter((d) => d.documentId === 's2')).toHaveLength(1);
  });

  it('does not re-quarantine on repeat attempts of the same fingerprint', async () => {
    localStorage.setItem('starlight-score.library.v1', '{bad json');
    const r1 = await migrateV1ToV2();
    expect(r1.quarantinedCount).toBe(1);
    await migrateV1ToV2();
    expect(await listQuarantine()).toHaveLength(1);
  });

  it('quarantines invalid JSON without overwriting', async () => {
    localStorage.setItem('starlight-score.library.v1', '{bad json');
    const report = await migrateV1ToV2();
    expect(report.migratedCount).toBe(0);
    expect(report.quarantinedCount).toBe(1);
    expect(report.reason).toBe('json-parse-failed');
    expect(localStorage.getItem('starlight-score.library.v1')).toBe('{bad json');
  });

  it('quarantines non-array values', async () => {
    localStorage.setItem('starlight-score.library.v1', JSON.stringify({ foo: 1 }));
    const report = await migrateV1ToV2();
    expect(report.quarantinedCount).toBe(1);
  });

  it('handles empty array and missing key without quarantining', async () => {
    localStorage.setItem('starlight-score.library.v1', JSON.stringify([]));
    const r1 = await migrateV1ToV2();
    expect(r1.migratedCount).toBe(0);
    expect(r1.quarantinedCount).toBe(0);
    // 清掉 key 再测
    localStorage.removeItem('starlight-score.library.v1');
    const fresh = await migrateV1ToV2();
    expect(fresh.skipped).toBe(true);
    expect(fresh.reason).toBe('no-v1-data');
  });

  it('skips already-migrated documents when a record appears again with a new fingerprint', async () => {
    localStorage.setItem('starlight-score.library.v1', JSON.stringify([makeV1Record('s3')]));
    await migrateV1ToV2();
    // 改变内容 → 新指纹 → 重跑；相同 id 的记录跳过而不是重复写/隔离
    const rec = makeV1Record('s3');
    rec.title = 'changed';
    localStorage.setItem('starlight-score.library.v1', JSON.stringify([rec]));
    const r2 = await migrateV1ToV2();
    expect(r2.skipped).toBe(false);
    expect(r2.quarantinedCount).toBe(0);
    expect((await getAllDocuments()).filter((d) => d.documentId === 's3')).toHaveLength(1);
  });

  it('persist with allowLegacyMirror=false never overwrites the raw legacy key', async () => {
    localStorage.setItem('starlight-score.library.v1', '{broken');
    await migrateV1ToV2();
    await persistLibraryToStorage([], { allowLegacyMirror: false });
    expect(localStorage.getItem('starlight-score.library.v1')).toBe('{broken');
  });
});