import { describe, it, expect, beforeEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  bootstrapLibraryStorage,
  deleteDocument,
  getAllDocuments,
  loadLibraryFromIdb,
  persistLibraryToStorage,
  putDocument,
  type StoredDocument,
} from './musicStorage';
import type { ScoreRecord } from './types';

function makeRecord(id: string, title: string, createdAt: string): ScoreRecord {
  return {
    id,
    title,
    author: 'A',
    sourceName: 'a.mp3',
    createdAt,
    durationMs: 1000,
    rawCount: 1,
    notes: [{ time: 200, key: 2, layer: 1, srcPitch: 62, how: 'exact' }],
    info: { bpm: 120, transpose: 0, pitchLevel: 0, stat: { exact: 1, octave: 0, snapped: 0, merged: 0, dropped: 0 } },
    settings: { maxPoly: 3, autoTranspose: true, preserveKey: true },
    rawNotes: [{ startTimeSeconds: 0.2, durationSeconds: 0.3, pitchMidi: 62, amplitude: 0.6 }],
  };
}

describe('musicStorage persistence', () => {
  beforeEach(() => {
    (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    localStorage.clear();
  });

  it('bootstrap falls back to legacy mode when IndexedDB is unavailable', async () => {
    (globalThis as { indexedDB: unknown }).indexedDB = undefined;
    const boot = await bootstrapLibraryStorage();
    expect(boot.mode).toBe('legacy');
  });

  it('bootstrap uses idb mode and persists + reloads the library', async () => {
    const boot = await bootstrapLibraryStorage();
    expect(boot.mode).toBe('idb');
    const rec = makeRecord('d1', 'T1', '2026-01-02T00:00:00.000Z');
    await persistLibraryToStorage([rec], { allowLegacyMirror: true });
    const loaded = await loadLibraryFromIdb();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe('d1');
    expect(loaded[0].title).toBe('T1');
    expect(loaded[0].notes).toEqual([{ time: 200, key: 2, layer: 1, srcPitch: 62, how: 'exact' }]);
    // 旧 key 作为兼容镜像同步
    expect(localStorage.getItem('starlight-score.library.v1')).toBeTruthy();
  });

  it('persist adds, updates, and removes documents to match the library', async () => {
    await bootstrapLibraryStorage();
    const a = makeRecord('a', 'A', '2026-01-01T00:00:00.000Z');
    const b = makeRecord('b', 'B', '2026-01-02T00:00:00.000Z');
    await persistLibraryToStorage([a, b], { allowLegacyMirror: false });
    expect((await getAllDocuments()).map((d) => d.documentId).sort()).toEqual(['a', 'b']);

    // 更新 b、删除 a
    const b2 = { ...b, title: 'B2' };
    await persistLibraryToStorage([b2], { allowLegacyMirror: false });
    const docs = await getAllDocuments();
    expect(docs.map((d) => d.documentId)).toEqual(['b']);
    expect(docs[0].storageRevision).toBe(2);
  });

  it('loadLibraryFromIdb returns newest-first limited list', async () => {
    await bootstrapLibraryStorage();
    const old = makeRecord('old', 'Old', '2026-01-01T00:00:00.000Z');
    const newer = makeRecord('new', 'New', '2026-01-02T00:00:00.000Z');
    await persistLibraryToStorage([old, newer], { allowLegacyMirror: false });
    const loaded = await loadLibraryFromIdb();
    expect(loaded.map((r) => r.id)).toEqual(['new', 'old']);
  });

  it('CAS rejects writes when expected revision mismatches', async () => {
    await bootstrapLibraryStorage();
    const rec = makeRecord('c', 'C', '2026-01-01T00:00:00.000Z');
    const stored: StoredDocument = {
      documentId: 'c',
      schemaVersion: 2,
      storageRevision: 1,
      savedAt: new Date().toISOString(),
      document: rec,
    };
    // 新文档：当前 revision 0 === 期望 0 → 写入成功（revision 记为 1）
    const ok1 = await putDocument({ ...stored, storageRevision: 1 }, 0);
    expect(ok1).toBe(true);
    // 正常续写：当前 1 === 期望 1 → 成功（revision 2）
    const ok2 = await putDocument({ ...stored, storageRevision: 2 }, 1);
    expect(ok2).toBe(true);
    // 过期写入：当前 2 !== 期望 1 → 拒绝，不覆盖
    const stale = await putDocument({ ...stored, storageRevision: 3 }, 1);
    expect(stale).toBe(false);
    expect(await deleteDocument('c')).toBeUndefined();
  });
});