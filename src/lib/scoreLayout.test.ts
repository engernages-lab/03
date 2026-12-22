import { describe, expect, it } from 'vitest';
import { note } from '../test/fixtures';
import { buildScoreGroups, mappingParts } from './scoreLayout';

describe('buildScoreGroups', () => {
  it('groups simultaneous notes and removes duplicate keys in one group', () => {
    const groups = buildScoreGroups([
      note(0, 4),
      note(0, 0),
      note(0, 0),
      note(0, 2),
      note(500, 7),
    ]);
    expect(groups.columns).toHaveLength(2);
    expect(groups.noteColumns).toHaveLength(2);
    expect(groups.noteColumns[0].notes.map((item) => item.key)).toEqual([0, 2, 4]);
    expect(groups.noteColumns[1].time).toBe(500);
    expect(groups.noteCount).toBe(4);
    expect(groups.columns.map((column) => column.columnIndex)).toEqual([0, 1]);
  });

  it('inserts a readable number of rest columns for long gaps', () => {
    const groups = buildScoreGroups([note(0, 0), note(2000, 2)]);
    expect(groups.columns.map((column) => column.kind)).toEqual([
      'notes',
      'rest',
      'rest',
      'notes',
    ]);
    expect(groups.restCount).toBe(2);
  });

  it('does not add rests for short gaps', () => {
    const groups = buildScoreGroups([note(0, 0), note(400, 2), note(900, 4)]);
    expect(groups.columns).toHaveLength(3);
    expect(groups.restCount).toBe(0);
  });

  it('adds one leading rest when the first note starts late', () => {
    const groups = buildScoreGroups([note(1400, 0), note(1500, 2)]);
    expect(groups.columns[0].kind).toBe('rest');
    expect(groups.noteColumns).toHaveLength(2);
  });

  it('returns an empty, safe result for no notes', () => {
    const groups = buildScoreGroups([]);
    expect(groups.columns).toEqual([]);
    expect(groups.noteCount).toBe(0);
    expect(groups.lastNoteTime).toBe(0);
  });
});

describe('mappingParts', () => {
  it('keeps the mapping metrics in a stable order with labels', () => {
    const parts = mappingParts({ stat: { exact: 5, octave: 2, snapped: 1, merged: 3, dropped: 4 } });
    expect(parts.map((part) => part.key)).toEqual([
      'exact',
      'octave',
      'snapped',
      'merged',
      'dropped',
    ]);
    expect(parts.map((part) => part.count)).toEqual([5, 2, 1, 3, 4]);
    expect(parts.every((part) => part.description.length > 0)).toBe(true);
  });
});
