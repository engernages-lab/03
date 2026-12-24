import { describe, it, expect } from 'vitest';
import {
  validateMusicDocumentV2,
  validateRawNoteV2,
  validateAdaptedNoteV2,
  createMusicDocumentV2,
  synthesizeEffectiveNotes,
  createEmptyBeatGrid,
} from './musicDocument';

describe('musicDocument V2 schema', () => {
  it('validates a well-formed document', () => {
    const doc = createMusicDocumentV2({
      documentId: 'd1',
      title: 'T',
      author: 'A',
      sourceName: 'a.mp3',
      durationMs: 1000,
      rawNotes: [{ id: 'r1', pitch: 60, start: 0.1, duration: 0.2, velocity: 0.5, confidence: 0.8, amplitude: 0.5, sourceRunId: 'run-1' }],
      adaptedNotes: [{ id: 'a1', sourceRawId: 'r1', sourceRawIds: ['r1'], keyIndex: 0, start: 0.1, duration: 0.2, velocity: 0.5, layer: 1, srcPitch: 60, how: 'exact', provenance: 'linked', editing: { edited: false } }],
      settings: { maxPoly: 3, autoTranspose: true, preserveKey: true },
      info: { bpm: 120 },
      pitchLevel: 0,
    });
    expect(validateMusicDocumentV2(doc)).toBe(true);
  });

  it('rejects wrong schemaVersion', () => {
    const doc = createMusicDocumentV2({
      documentId: 'd2', title: 'T', sourceName: 'a.mp3', durationMs: 0,
      rawNotes: [], adaptedNotes: [], settings: { maxPoly: 3, autoTranspose: true, preserveKey: true },
      info: {}, pitchLevel: 0,
    });
    (doc as any).schemaVersion = 1;
    expect(validateMusicDocumentV2(doc)).toBe(false);
  });

  it('rejects invalid keyIndex', () => {
    const n = { id: 'a1', sourceRawId: null, sourceRawIds: [], keyIndex: 15, start: 0, duration: null, velocity: null, layer: 1, srcPitch: 60, how: 'x', provenance: 'unlinked', editing: { edited: false } };
    expect(validateAdaptedNoteV2(n)).toBe(false);
  });

  it('rejects invalid raw note', () => {
    const n = { id: 'r1', pitch: 60, start: -1, duration: 0.2, velocity: 0.5, confidence: 0.8, amplitude: 0.5, sourceRunId: 'run-1' };
    expect(validateRawNoteV2(n)).toBe(false);
  });

  it('synthesizeEffectiveNotes applies overrides and added, removes removed', () => {
    const doc = createMusicDocumentV2({
      documentId: 'd3', title: 'T', sourceName: 'a.mp3', durationMs: 1000,
      rawNotes: [],
      adaptedNotes: [{ id: 'a1', sourceRawId: null, sourceRawIds: [], keyIndex: 0, start: 0.1, duration: 0.2, velocity: 0.5, layer: 1, srcPitch: 60, how: 'x', provenance: 'unlinked', editing: { edited: false } }],
      settings: { maxPoly: 3, autoTranspose: true, preserveKey: true },
      info: {}, pitchLevel: 0,
    });
    doc.editingState.overrides = { a1: { keyIndex: 5 } };
    doc.editingState.addedNotes = [{ id: 'a2', sourceRawId: null, sourceRawIds: [], keyIndex: 2, start: 0.5, duration: 0.1, velocity: 0.3, layer: 1, srcPitch: 62, how: 'manual', provenance: 'manual', editing: { edited: true } }];
    doc.editingState.removedNoteIds = ['a1'];
    const eff = synthesizeEffectiveNotes(doc);
    // a1 removed; a2 added with override applied? a1 removed so only a2
    expect(eff.map((n) => n.id)).toEqual(['a2']);
  });

  it('synthesizeEffectiveNotes applies override to base note', () => {
    const doc = createMusicDocumentV2({
      documentId: 'd4', title: 'T', sourceName: 'a.mp3', durationMs: 1000,
      rawNotes: [],
      adaptedNotes: [{ id: 'a1', sourceRawId: null, sourceRawIds: [], keyIndex: 0, start: 0.1, duration: 0.2, velocity: 0.5, layer: 1, srcPitch: 60, how: 'x', provenance: 'unlinked', editing: { edited: false } }],
      settings: { maxPoly: 3, autoTranspose: true, preserveKey: true },
      info: {}, pitchLevel: 0,
    });
    doc.editingState.overrides = { a1: { keyIndex: 7 } };
    const eff = synthesizeEffectiveNotes(doc);
    expect(eff.length).toBe(1);
    expect(eff[0].keyIndex).toBe(7);
    expect(eff[0].editing.edited).toBe(true);
  });

  it('createEmptyBeatGrid defaults', () => {
    const bg = createEmptyBeatGrid();
    expect(bg.quantization.enabled).toBe(false);
    expect(bg.numerator).toBe(4);
  });
});
