import type { SkyNote } from './types';

export type NoteColumn = {
  kind: 'notes';
  time: number;
  notes: SkyNote[];
  columnIndex: number;
};

export type RestColumn = {
  kind: 'rest';
  time: number;
  columnIndex: number;
};

export type ScoreColumn = NoteColumn | RestColumn;

export type ScoreGroups = {
  columns: ScoreColumn[];
  noteColumns: NoteColumn[];
  firstNoteTime: number;
  lastNoteTime: number;
  noteCount: number;
  restCount: number;
};

/**
 * Group notes that start together into one score column and splice in a few
 * visual rest columns for long silences. Rests are a readable shorthand rather
 * than a timing table: the SkyStudio export always keeps the exact times.
 */
export function buildScoreGroups(notes: SkyNote[]): ScoreGroups {
  if (!notes.length) {
    return {
      columns: [],
      noteColumns: [],
      firstNoteTime: 0,
      lastNoteTime: 0,
      noteCount: 0,
      restCount: 0,
    };
  }

  const byTime = new Map<number, Map<number, SkyNote>>();
  for (const note of notes) {
    if (!Number.isFinite(note.time) || !Number.isFinite(note.key)) continue;
    const roundedTime = Math.max(0, Math.round(note.time));
    const timeBucket = byTime.get(roundedTime) ?? new Map<number, SkyNote>();
    const key = Math.round(note.key);
    if (!timeBucket.has(key)) timeBucket.set(key, note);
    byTime.set(roundedTime, timeBucket);
  }

  const times = [...byTime.keys()].sort((a, b) => a - b);
  if (!times.length) {
    return {
      columns: [],
      noteColumns: [],
      firstNoteTime: 0,
      lastNoteTime: 0,
      noteCount: 0,
      restCount: 0,
    };
  }

  const columns: ScoreColumn[] = [];
  const addRest = (time: number) => {
    columns.push({ kind: 'rest', time, columnIndex: columns.length });
  };
  const addNotes = (time: number) => {
    const bucket = byTime.get(time);
    if (!bucket) return;
    columns.push({
      kind: 'notes',
      time,
      notes: [...bucket.values()].sort((a, b) => a.key - b.key || a.layer - b.layer),
      columnIndex: columns.length,
    });
  };

  const firstTime = times[0];
  if (firstTime >= 1000) addRest(Math.max(0, firstTime - 450));

  let previousTime = firstTime;
  addNotes(firstTime);
  for (let index = 1; index < times.length; index += 1) {
    const time = times[index];
    const gap = time - previousTime;
    if (gap >= 650) {
      const restCount = Math.min(3, Math.max(1, Math.round(gap / 900)));
      for (let rest = 0; rest < restCount; rest += 1) {
        addRest(previousTime + (gap * (rest + 1)) / (restCount + 1));
      }
    }
    addNotes(time);
    previousTime = time;
  }

  const noteColumns = columns.filter(
    (column): column is NoteColumn => column.kind === 'notes',
  );
  return {
    columns,
    noteColumns,
    firstNoteTime: times[0],
    lastNoteTime: times[times.length - 1],
    noteCount: noteColumns.reduce((sum, column) => sum + column.notes.length, 0),
    restCount: columns.length - noteColumns.length,
  };
}

export type MappingPart = {
  key: 'exact' | 'octave' | 'snapped' | 'merged' | 'dropped';
  label: string;
  count: number;
  tone: 'green' | 'blue' | 'amber' | 'violet' | 'red';
  description: string;
};

export function mappingParts(info: { stat: Record<string, number | undefined> }): MappingPart[] {
  return [
    {
      key: 'exact',
      label: '精确',
      count: info.stat.exact ?? 0,
      tone: 'green',
      description: '原音高就在 15 个白键上，直接保留。',
    },
    {
      key: 'octave',
      label: '八度折叠',
      count: info.stat.octave ?? 0,
      tone: 'blue',
      description: '音高超出 C4–C6，移动到最近的可用八度。',
    },
    {
      key: 'snapped',
      label: '半音吸附',
      count: info.stat.snapped ?? 0,
      tone: 'amber',
      description: '黑键不在光遇 15 键上，吸附到相邻白键。',
    },
    {
      key: 'merged',
      label: '同键合并',
      count: info.stat.merged ?? 0,
      tone: 'violet',
      description: '同一时刻落在同一个键上的音符合并。',
    },
    {
      key: 'dropped',
      label: '复音丢弃',
      count: info.stat.dropped ?? 0,
      tone: 'red',
      description: '超过复音上限或同键名额时没有写入谱面。',
    },
  ];
}
