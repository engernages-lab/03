// IndexedDB 主存储 — V2.0.0 数据安全与架构基础
// DB: starlight-score, stores: documents, backups, quarantine, meta
// 旧 localStorage key 仅作为迁移来源/兼容镜像，不作为主存储。
// 核心安全规则：损坏数据绝不静默覆盖；写入失败保留原始数据。

import { validateMusicDocumentV2 } from './musicDocument';
import { musicDocumentToScoreRecord, scoreRecordToMusicDocument } from './scoreConversion';
import { LIBRARY_LIMIT } from './constants';
import { LIBRARY_STORAGE_KEY, saveLibrary } from './storage';
import type { ScoreRecord } from './types';

export const DB_NAME = 'starlight-score';
export const DB_VERSION = 1;

export const STORE_DOCUMENTS = 'documents';
export const STORE_BACKUPS = 'backups';
export const STORE_QUARANTINE = 'quarantine';
export const STORE_META = 'meta';

export type StoredDocument = {
  documentId: string;
  schemaVersion: number;
  storageRevision: number;
  savedAt: string;
  document: unknown;
};

export type BackupRecord = {
  id: string;
  createdAt: string;
  source: 'migration' | 'delete' | 'manual' | 'pre-migration';
  fingerprint: string;
  payload: string;
};

export type QuarantineRecord = {
  id: string;
  createdAt: string;
  reason: string;
  raw: string;
};

function getMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_DOCUMENTS)) {
        const s = db.createObjectStore(STORE_DOCUMENTS, { keyPath: 'documentId' });
        s.createIndex('savedAt', 'savedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_BACKUPS)) {
        const s = db.createObjectStore(STORE_BACKUPS, { keyPath: 'id' });
        s.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_QUARANTINE)) {
        db.createObjectStore(STORE_QUARANTINE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('open failed'));
    req.onblocked = () => reject(new Error('open blocked'));
  });
}

function completeTx(t: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error ?? new Error('tx failed'));
    t.onabort = () => reject(new Error('tx aborted'));
  });
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('request failed'));
  });
}

export async function getAllDocuments(): Promise<StoredDocument[]> {
  const db = await openDb();
  try {
    const t = db.transaction([STORE_DOCUMENTS], 'readonly');
    const store = t.objectStore(STORE_DOCUMENTS);
    const all = await reqToPromise(store.getAll());
    return (all ?? []) as StoredDocument[];
  } finally {
    db.close();
  }
}

export async function getDocument(documentId: string): Promise<StoredDocument | null> {
  const db = await openDb();
  try {
    const t = db.transaction([STORE_DOCUMENTS], 'readonly');
    const store = t.objectStore(STORE_DOCUMENTS);
    const r = await reqToPromise(store.get(documentId));
    return (r ?? null) as StoredDocument | null;
  } finally {
    db.close();
  }
}

/**
 * 写入一个文档。expectedRevision 用于 CAS：当前 storageRevision 必须匹配，
 * 否则不写入并返回 false（调用方决定是否隔离/提示冲突）。
 */
export async function putDocument(
  doc: StoredDocument,
  expectedRevision: number,
): Promise<boolean> {
  const db = await openDb();
  try {
    const t = db.transaction([STORE_DOCUMENTS], 'readwrite');
    const store = t.objectStore(STORE_DOCUMENTS);
    const existing = await reqToPromise(store.get(doc.documentId));
    const current = (existing as StoredDocument | undefined)?.storageRevision ?? 0;
    if (current !== expectedRevision) {
      t.abort();
      return false;
    }
    await reqToPromise(store.put(doc));
    await completeTx(t);
    return true;
  } finally {
    db.close();
  }
}

export async function deleteDocument(documentId: string): Promise<void> {
  const db = await openDb();
  try {
    const t = db.transaction([STORE_DOCUMENTS], 'readwrite');
    const store = t.objectStore(STORE_DOCUMENTS);
    await reqToPromise(store.delete(documentId));
    await completeTx(t);
  } finally {
    db.close();
  }
}

export async function putBackup(b: BackupRecord): Promise<void> {
  const db = await openDb();
  try {
    const t = db.transaction([STORE_BACKUPS], 'readwrite');
    const store = t.objectStore(STORE_BACKUPS);
    await reqToPromise(store.put(b));
    await completeTx(t);
  } finally {
    db.close();
  }
}

export async function listBackups(): Promise<BackupRecord[]> {
  const db = await openDb();
  try {
    const t = db.transaction([STORE_BACKUPS], 'readonly');
    const store = t.objectStore(STORE_BACKUPS);
    const all = await reqToPromise(store.getAll());
    return (all ?? []) as BackupRecord[];
  } finally {
    db.close();
  }
}

export async function putQuarantine(q: QuarantineRecord): Promise<void> {
  const db = await openDb();
  try {
    const t = db.transaction([STORE_QUARANTINE], 'readwrite');
    const store = t.objectStore(STORE_QUARANTINE);
    await reqToPromise(store.put(q));
    await completeTx(t);
  } finally {
    db.close();
  }
}

export async function listQuarantine(): Promise<QuarantineRecord[]> {
  const db = await openDb();
  try {
    const t = db.transaction([STORE_QUARANTINE], 'readonly');
    const store = t.objectStore(STORE_QUARANTINE);
    const all = await reqToPromise(store.getAll());
    return (all ?? []) as QuarantineRecord[];
  } finally {
    db.close();
  }
}

export async function getMeta(key: string): Promise<unknown> {
  const db = await openDb();
  try {
    const t = db.transaction([STORE_META], 'readonly');
    const store = t.objectStore(STORE_META);
    const r = await reqToPromise(store.get(key));
    return (r as { value: unknown } | undefined)?.value ?? null;
  } finally {
    db.close();
  }
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  try {
    const t = db.transaction([STORE_META], 'readwrite');
    const store = t.objectStore(STORE_META);
    await reqToPromise(store.put({ key, value }));
    await completeTx(t);
  } finally {
    db.close();
  }
}

// ---------- v1 localStorage → v2 MusicDocument 迁移 ----------

function fingerprint(s: string): string {
  // 稳定指纹（非加密），仅用于幂等/审计。
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return `fp-${h.toString(16)}`;
}

export type MigrationReport = {
  fromVersion: number;
  migratedCount: number;
  quarantinedCount: number;
  skipped: boolean;
  reason?: string;
  warnings: string[];
};

function recordShapeOk(rec: unknown): rec is ScoreRecord {
  if (!rec || typeof rec !== 'object') return false;
  const r = rec as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    Array.isArray(r.notes) &&
    Array.isArray(r.rawNotes)
  );
}

export async function migrateV1ToV2(
  storage: Pick<Storage, 'getItem' | 'setItem'> = window.localStorage,
): Promise<MigrationReport> {
  const warnings: string[] = [];
  const raw = storage.getItem(LIBRARY_STORAGE_KEY);
  if (!raw) {
    await setMeta('migration.v1.complete', true);
    await setMeta('migration.v1.attemptedFp', 'no-v1-data');
    return { fromVersion: 1, migratedCount: 0, quarantinedCount: 0, skipped: true, reason: 'no-v1-data', warnings };
  }

  // 同一指纹只尝试一次（成功与失败都已定型），避免重复备份/重复隔离。
  const fp = fingerprint(raw);
  const attempted = await getMeta('migration.v1.attemptedFp');
  if (attempted === fp) {
    return { fromVersion: 1, migratedCount: 0, quarantinedCount: 0, skipped: true, reason: 'already-attempted', warnings };
  }

  // 迁移前先备份原始字符串（幂等：同 id 覆盖同 payload）。
  await putBackup({ id: `backup-v1-${fp}`, createdAt: new Date().toISOString(), source: 'pre-migration', fingerprint: fp, payload: raw });

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    await putQuarantine({ id: `q-v1-parse-${Date.now()}`, createdAt: new Date().toISOString(), reason: 'json-parse-failed', raw });
    await setMeta('migration.v1.attemptedFp', fp);
    await setMeta('migration.v1.complete', false);
    return { fromVersion: 1, migratedCount: 0, quarantinedCount: 1, skipped: false, reason: 'json-parse-failed', warnings: ['v1 JSON 解析失败，已隔离，原数据未覆盖'] };
  }
  if (!Array.isArray(parsed)) {
    await putQuarantine({ id: `q-v1-nonarray-${Date.now()}`, createdAt: new Date().toISOString(), reason: 'not-array', raw });
    await setMeta('migration.v1.attemptedFp', fp);
    await setMeta('migration.v1.complete', false);
    return { fromVersion: 1, migratedCount: 0, quarantinedCount: 1, skipped: false, reason: 'not-array', warnings: ['v1 数据不是数组，已隔离，原数据未覆盖'] };
  }

  const records = parsed as unknown[];
  let migrated = 0;
  let quarantined = 0;

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (!recordShapeOk(rec)) {
      await putQuarantine({ id: `q-v1-record-${i}-${Date.now()}`, createdAt: new Date().toISOString(), reason: 'invalid-record-shape', raw: JSON.stringify(rec) });
      quarantined++;
      warnings.push(`记录 ${i} 结构无效，已隔离`);
      continue;
    }

    // 已存在该文档（上次部分成功）→ 跳过，不重复写、不隔离。
    if (await getDocument(rec.id)) {
      migrated++;
      continue;
    }

    const doc = scoreRecordToMusicDocument(rec, { fromLegacy: true, fingerprint: fp });
    if (!validateMusicDocumentV2(doc)) {
      await putQuarantine({ id: `q-v1-validate-${rec.id}-${Date.now()}`, createdAt: new Date().toISOString(), reason: 'validation-failed', raw: JSON.stringify(rec) });
      quarantined++;
      warnings.push(`记录 ${rec.id} 验证失败，已隔离`);
      continue;
    }

    const stored: StoredDocument = {
      documentId: doc.documentId,
      schemaVersion: 2,
      storageRevision: 0,
      savedAt: new Date().toISOString(),
      document: doc,
    };
    const ok = await putDocument(stored, 0);
    if (!ok) {
      await putQuarantine({ id: `q-v1-cas-${rec.id}-${Date.now()}`, createdAt: new Date().toISOString(), reason: 'cas-conflict', raw: JSON.stringify(rec) });
      quarantined++;
      warnings.push(`记录 ${rec.id} CAS 冲突，已隔离`);
      continue;
    }
    migrated++;
  }

  // 回读验证：数量不一致时记录警告（不覆盖已写入数据）。
  try {
    const all = await getAllDocuments();
    if (all.length < migrated) warnings.push('迁移后回读文档数量不一致');
  } catch {
    warnings.push('迁移后回读验证失败');
  }

  await setMeta('migration.v1.attemptedFp', fp);
  await setMeta('migration.v1.complete', quarantined === 0);
  await setMeta('migration.v1.migratedCount', migrated);
  await setMeta('migration.v1.quarantinedCount', quarantined);

  return { fromVersion: 1, migratedCount: migrated, quarantinedCount: quarantined, skipped: false, warnings };
}

// ---------- 应用引导与持久化协调 ----------

export type LibraryStorageMode = 'idb' | 'legacy';

export type BootstrapResult = {
  mode: LibraryStorageMode;
  migratedCount: number;
  error?: string;
};

export async function bootstrapLibraryStorage(): Promise<BootstrapResult> {
  try {
    const db = await openDb();
    db.close();
  } catch (error) {
    return { mode: 'legacy', migratedCount: 0, error: getMessage(error) };
  }
  try {
    const already = await getMeta('migration.v1.attemptedFp');
    if (already) return { mode: 'idb', migratedCount: 0 };
    const report = await migrateV1ToV2();
    return { mode: 'idb', migratedCount: report.migratedCount, error: report.warnings.length ? report.warnings.join('; ') : undefined };
  } catch (error) {
    return { mode: 'idb', migratedCount: 0, error: getMessage(error) };
  }
}

/** 从 IDB 主存储加载曲库（按创建时间倒序，限制数量）。 */
export async function loadLibraryFromIdb(limit = LIBRARY_LIMIT): Promise<ScoreRecord[]> {
  const docs = await getAllDocuments();
  return docs
    .map((d) => (validateMusicDocumentV2(d.document) ? musicDocumentToScoreRecord(d.document) : null))
    .filter((r): r is ScoreRecord => r !== null)
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
    .slice(0, limit);
}

export type PersistResult = {
  idbOk: boolean;
  legacyOk: boolean;
  idbError?: string;
};

/**
 * 持久化整份曲库：IDB 主存储（按 id 同步 upsert/删除）+ 可选 localStorage 兼容镜像。
 * allowLegacyMirror=false 时（初始旧数据损坏等场景）不写旧 key，避免用空数组覆盖损坏原数据。
 */
export async function persistLibraryToStorage(
  records: ScoreRecord[],
  opts: { allowLegacyMirror: boolean },
): Promise<PersistResult> {
  let idbError: string | undefined;
  try {
    await openDb();
    const existing = await getAllDocuments();
    const existingIds = new Set(existing.map((d) => d.documentId));
    const wantIds = new Set(records.map((r) => r.id));
    for (const rec of records) {
      const doc = scoreRecordToMusicDocument(rec);
      if (!validateMusicDocumentV2(doc)) continue;
      const cur = existing.find((d) => d.documentId === rec.id);
      const base = cur?.storageRevision ?? 0;
      const stored: StoredDocument = {
        documentId: doc.documentId,
        schemaVersion: 2,
        storageRevision: base + 1,
        savedAt: new Date().toISOString(),
        document: doc,
      };
      await putDocument(stored, base);
    }
    for (const id of existingIds) {
      if (!wantIds.has(id)) await deleteDocument(id);
    }
  } catch (error) {
    idbError = getMessage(error);
  }

  let legacyOk = false;
  if (opts.allowLegacyMirror) {
    legacyOk = saveLibrary(records);
  }
  return { idbOk: idbError === undefined, legacyOk, idbError };
}