import { useCallback, useEffect, useRef, useState } from 'react';
import { KEY_MIDI } from '../lib/constants';
import type { NoteColumn, ScoreGroups } from '../lib/scoreLayout';
import type { SkyNote } from '../lib/types';

type RunningPlayback = {
  context: AudioContext;
  startAt: number;
  firstTime: number;
  lastTime: number;
  columns: NoteColumn[];
  schedulePointer: number;
  activePointer: number;
  lastActiveColumn: number | null;
  lastProgress: number;
  timer: number;
  raf: number;
  stopped: boolean;
};

const SCHEDULE_AHEAD_MS = 1300;
const LOOKAHEAD_TICK_MS = 180;
const END_PADDING_MS = 900;

function midiToFrequency(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

function scheduleTone(
  context: AudioContext,
  destination: AudioNode,
  note: SkyNote,
  when: number,
): void {
  const frequency = midiToFrequency(KEY_MIDI[note.key] ?? 60);
  const noteGain = context.createGain();
  noteGain.gain.value = 0.17 * (1 - Math.min(0.25, Math.max(0, note.layer - 1) * 0.06));

  if (typeof context.createStereoPanner === 'function') {
    const panner = context.createStereoPanner();
    panner.pan.value = ((note.key % 5) - 2) * 0.1;
    noteGain.connect(panner);
    panner.connect(destination);
  } else {
    noteGain.connect(destination);
  }

  // A soft celesta-like stack: triangle fundamental, sine octave, and a quiet
  // twelfth. Short attack and exponential decay keep long scores light.
  const partials: Array<[multiple: number, type: OscillatorType, level: number]> = [
    [1, 'triangle', 0.74],
    [2, 'sine', 0.2],
    [3, 'sine', 0.06],
  ];
  const decaySeconds = 1.15;
  for (const [multiple, type, level] of partials) {
    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.value = frequency * multiple;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0, when);
    envelope.gain.linearRampToValueAtTime(level, when + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.0001, when + decaySeconds);
    oscillator.connect(envelope);
    envelope.connect(noteGain);
    oscillator.start(when);
    oscillator.stop(when + decaySeconds + 0.04);
  }
}

function closeContext(context: AudioContext): void {
  context.close().catch(() => {
    // The context may already be closed during unmount/navigation.
  });
}

export type ScorePlayer = {
  playing: boolean;
  activeColumn: number | null;
  progress: number;
  toggle: () => void;
  stop: () => void;
  /** Remove the playback cursor (used when manually browsing pages). */
  clearCursor: () => void;
};

/**
 * Play whatever is on the sheet with a small Web Audio instrument. The timing
 * comes straight from SkyStudio note milliseconds, so what you hear matches the
 * exported .txt rather than the visual rest shorthand.
 */
export function useScorePlayer(
  groups: ScoreGroups | null,
  onError?: (message: string) => void,
): ScorePlayer {
  const [playing, setPlaying] = useState(false);
  const [activeColumn, setActiveColumn] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);
  const runRef = useRef<RunningPlayback | null>(null);

  const finish = useCallback(
    (run: RunningPlayback, completed: boolean, keepCursor = false) => {
      if (run.stopped) return;
      run.stopped = true;
      window.clearInterval(run.timer);
      cancelAnimationFrame(run.raf);
      closeContext(run.context);
      if (runRef.current === run) runRef.current = null;
      setPlaying(false);
      if (!keepCursor) setActiveColumn(null);
      setProgress(completed ? 1 : 0);
    },
    [],
  );

  const stop = useCallback(() => {
    const run = runRef.current;
    if (run) finish(run, false);
    else {
      setPlaying(false);
      setActiveColumn(null);
      setProgress(0);
    }
  }, [finish]);

  const clearCursor = useCallback(() => {
    setActiveColumn(null);
  }, []);

  useEffect(() => {
    stop();
  }, [groups, stop]);

  useEffect(() => () => {
    const run = runRef.current;
    if (run) finish(run, false);
  }, [finish]);

  const toggle = useCallback(() => {
    if (runRef.current) {
      // Stopping from the play button leaves the cursor on the last note so
      // the preview stays on that page for orientation.
      finish(runRef.current, false, true);
      return;
    }
    const columns = groups?.noteColumns ?? [];
    if (!columns.length) return;

    const AudioContextClass: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) {
      onError?.('当前浏览器不支持 Web Audio，无法试听乐谱。请换用最新版 Chrome、Edge 或 Safari。');
      return;
    }

    let context: AudioContext;
    try {
      context = new AudioContextClass();
    } catch {
      onError?.('无法启动音频播放，请检查浏览器的音频权限后重试。');
      return;
    }

    const master = context.createGain();
    master.gain.value = 0.78;
    master.connect(context.destination);

    const firstTime = columns[0].time;
    const lastTime = columns[columns.length - 1].time;
    const startAt = context.currentTime + 0.18;
    const run: RunningPlayback = {
      context,
      startAt,
      firstTime,
      lastTime,
      columns,
      schedulePointer: 0,
      activePointer: 0,
      lastActiveColumn: null,
      lastProgress: 0,
      timer: 0,
      raf: 0,
      stopped: false,
    };
    runRef.current = run;

    const elapsedMs = () => (context.currentTime - startAt) * 1000;

    const scheduleAhead = () => {
      if (run.stopped) return;
      while (run.schedulePointer < columns.length) {
        const column = columns[run.schedulePointer];
        const offset = column.time - firstTime;
        if (offset > elapsedMs() + SCHEDULE_AHEAD_MS) break;
        const when = startAt + Math.max(0, offset) / 1000;
        for (const note of column.notes) scheduleTone(context, master, note, when);
        run.schedulePointer += 1;
      }
    };

    const tick = () => {
      if (run.stopped || runRef.current !== run) return;
      const elapsed = elapsedMs();
      scheduleAhead();

      if (elapsed >= 0) {
        while (
          run.activePointer + 1 < columns.length &&
          columns[run.activePointer + 1].time - firstTime <= elapsed + 12
        ) {
          run.activePointer += 1;
        }
        const activeColumn = columns[run.activePointer].columnIndex;
        if (activeColumn !== run.lastActiveColumn) {
          run.lastActiveColumn = activeColumn;
          setActiveColumn(activeColumn);
        }

        const total = Math.max(1, lastTime - firstTime);
        const nextProgress = Math.min(1, Math.max(0, elapsed / total));
        if (nextProgress - run.lastProgress >= 0.004 || nextProgress === 1) {
          run.lastProgress = nextProgress;
          setProgress(nextProgress);
        }

        if (elapsed >= total + END_PADDING_MS) {
          finish(run, true, true);
          return;
        }
      }
      run.raf = requestAnimationFrame(tick);
    };

    setPlaying(true);
    setProgress(0);
    setActiveColumn(null);

    try {
      void context.resume().catch(() => {
        // The scheduler still works once the context is resumed by the click
        // handler; a later tick will pick up newly available time.
      });
    } catch {
      // Resume failures surface as no audio; the UI remains responsive.
    }
    scheduleAhead();
    run.timer = window.setInterval(scheduleAhead, LOOKAHEAD_TICK_MS);
    run.raf = requestAnimationFrame(tick);
  }, [finish, groups, onError]);

  return { playing, activeColumn, progress, toggle, stop, clearCursor };
}
