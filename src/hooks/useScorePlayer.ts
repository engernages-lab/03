import { useCallback, useEffect, useRef, useState } from 'react';
import { KEY_MIDI } from '../lib/constants';
import { midiAtPitchLevel } from '../lib/pitch';
import type { NoteColumn, ScoreGroups } from '../lib/scoreLayout';
import type { SkyNote } from '../lib/types';
import {
  AUDIO_PROFILES,
  loadAudioSettings,
  normalizeAudioSettings,
  saveAudioSettings,
  type AudioPlayerSettings,
  type InstrumentProfile,
} from '../lib/audioProfiles';

type AudioGraph = {
  context: AudioContext;
  masterGain: GainNode;
  compressor: DynamicsCompressorNode;
  reverbSend: GainNode;
  wetGain: GainNode;
  convolver: ConvolverNode;
};

type RunningPlayback = {
  context: AudioContext;
  graph: AudioGraph;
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
  settings: AudioPlayerSettings;
};

const SCHEDULE_AHEAD_MS = 1300;
const LOOKAHEAD_TICK_MS = 180;
const END_PADDING_MS = 900;
const START_DELAY_SECONDS = 0.2;
const SAMPLE_BASE_PATH = 'sounds/sky-instruments/';

function midiToFrequency(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

function clampVolume(volume: number): number {
  return Math.max(0, Math.min(1, volume)) * 0.9;
}

function createImpulse(context: AudioContext, seconds = 2.4, decay = 2.4): AudioBuffer {
  const length = Math.max(1, Math.floor(context.sampleRate * seconds));
  const impulse = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = impulse.getChannelData(channel);
    for (let index = 0; index < length; index += 1) {
      const envelope = (1 - index / length) ** decay;
      data[index] = (Math.random() * 2 - 1) * envelope;
    }
  }
  return impulse;
}

function buildGraph(context: AudioContext, settings: AudioPlayerSettings): AudioGraph {
  const masterGain = context.createGain();
  masterGain.gain.value = clampVolume(settings.volume);
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -18;
  compressor.knee.value = 12;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.25;
  masterGain.connect(compressor);
  compressor.connect(context.destination);

  const convolver = context.createConvolver();
  convolver.normalize = true;
  convolver.buffer = createImpulse(context);
  const wetGain = context.createGain();
  wetGain.gain.value = Math.max(0, Math.min(0.4, settings.reverb));
  const reverbSend = context.createGain();
  reverbSend.gain.value = 1;
  reverbSend.connect(convolver);
  convolver.connect(wetGain);
  wetGain.connect(masterGain);
  return { context, masterGain, compressor, reverbSend, wetGain, convolver };
}

function updateGraph(graph: AudioGraph, settings: AudioPlayerSettings): void {
  const now = graph.context.currentTime;
  graph.masterGain.gain.setTargetAtTime(clampVolume(settings.volume), now, 0.02);
  graph.wetGain.gain.setTargetAtTime(Math.max(0, Math.min(0.4, settings.reverb)), now, 0.02);
}

const sampleBytesCache = new Map<string, Promise<ArrayBuffer | null>>();

type LoadedSample = {
  buffer: AudioBuffer;
  /** Per-sample loudness compensation so quiet recordings sit in the mix. */
  gain: number;
};

function sampleUrl(profileId: string, key: number): string {
  return new URL(`${SAMPLE_BASE_PATH}${profileId}/key-${key}.mp3`, document.baseURI).href;
}

function fetchSampleBytes(profileId: string, key: number): Promise<ArrayBuffer | null> {
  const cacheKey = `${profileId}:${key}`;
  const cached = sampleBytesCache.get(cacheKey);
  if (cached) return cached;
  const promise = (async () => {
    if (typeof fetch !== 'function') return null;
    try {
      const response = await fetch(sampleUrl(profileId, key));
      if (!response.ok) return null;
      return await response.arrayBuffer();
    } catch {
      return null;
    }
  })();
  sampleBytesCache.set(cacheKey, promise);
  return promise;
}

function measurePlaybackGain(buffer: AudioBuffer): number {
  let peak = 0;
  let sumSquares = 0;
  let count = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let index = 0; index < data.length; index += 1) {
      const value = data[index];
      const abs = Math.abs(value);
      if (abs > peak) peak = abs;
      sumSquares += value * value;
    }
    count += data.length;
  }
  if (!count || peak < 1e-5) return 1;
  const rms = Math.sqrt(sumSquares / count);
  // Bring each real recording to a comparable loudness, without clipping.
  const rmsGain = Math.min(8, 0.12 / Math.max(rms, 1e-6));
  const peakGain = 0.92 / peak;
  return Math.max(0.5, Math.min(rmsGain, peakGain));
}

async function loadSampleBuffers(
  context: AudioContext,
  profileId: string,
  keys: Iterable<number>,
): Promise<Map<number, LoadedSample>> {
  const unique = [...new Set(keys)];
  const loaded = new Map<number, LoadedSample>();
  await Promise.all(
    unique.map(async (key) => {
      const bytes = await fetchSampleBytes(profileId, key);
      if (!bytes) return;
      try {
        const buffer = await context.decodeAudioData(bytes.slice(0));
        loaded.set(key, { buffer, gain: measurePlaybackGain(buffer) });
      } catch {
        /* a corrupt/unreadable sample falls back to the oscillator voice */
      }
    }),
  );
  return loaded;
}

function createVoiceOutput(
  context: AudioContext,
  graph: AudioGraph,
  note: SkyNote,
  profile: InstrumentProfile,
): AudioNode {
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = profile.lowpassHz;
  filter.Q.value = 0.55;
  let output: AudioNode = filter;
  if (typeof context.createStereoPanner === 'function') {
    const panner = context.createStereoPanner();
    panner.pan.value = ((note.key % 5) - 2) * 0.1;
    filter.connect(panner);
    output = panner;
  }
  output.connect(graph.masterGain);
  output.connect(graph.reverbSend);
  return filter;
}

function scheduleNote(
  context: AudioContext,
  graph: AudioGraph,
  profile: InstrumentProfile,
  settings: AudioPlayerSettings,
  samples: Map<number, LoadedSample>,
  note: SkyNote,
  when: number,
  pitchShift: number,
): void {
  const midi = midiAtPitchLevel(KEY_MIDI[note.key] ?? 60, pitchShift);
  const layer = Math.max(1, note.layer || 1);
  const velocity = Math.max(0.35, 1 - Math.min(0.3, (layer - 1) * 0.08));
  const sample = samples.get(note.key);
  const peak = 0.2 * profile.gain * velocity ** profile.velocityExponent * (sample?.gain ?? 1);
  const attack = sample ? Math.min(profile.attack, 0.006) : Math.max(0.003, profile.attack);
  const release = Math.max(0.08, profile.release * (settings.sustain ? 1.35 : 1));
  const sampleRing = sample
    ? Math.min(profile.ringSeconds, Math.max(0.35, sample.buffer.duration - 0.08))
    : profile.ringSeconds;
  const ringSeconds = sampleRing + (settings.sustain ? 0.4 : 0);
  const voiceGain = context.createGain();
  const voiceInput = createVoiceOutput(context, graph, note, profile);
  voiceGain.connect(voiceInput);

  if (sample) {
    const source = context.createBufferSource();
    source.buffer = sample.buffer;
    // The imported key sample is the instrument's real note at its native
    // octave. Only the score's declared pitchLevel shifts it.
    source.playbackRate.value = 2 ** (pitchShift / 12);
    source.connect(voiceGain);
    const gain = voiceGain.gain;
    gain.setValueAtTime(0.0001, when);
    gain.linearRampToValueAtTime(peak, when + attack);
    gain.setValueAtTime(peak, when + ringSeconds);
    gain.exponentialRampToValueAtTime(0.0001, when + ringSeconds + release);
    source.start(when);
    source.stop(when + ringSeconds + release + 0.05);
    return;
  }

  // Oscillator fallback: additive partials shaped by the profile envelope.
  const decayEnd = when + Math.min(ringSeconds, attack + profile.decay);
  const sustainGain = Math.max(0.0001, peak * Math.max(0.08, profile.sustainLevel));
  const gain = voiceGain.gain;
  gain.setValueAtTime(0.0001, when);
  gain.linearRampToValueAtTime(peak, when + attack);
  gain.exponentialRampToValueAtTime(sustainGain, decayEnd);
  const endAt = when + ringSeconds;
  if (endAt > decayEnd + 0.01) gain.setValueAtTime(sustainGain, endAt);
  gain.exponentialRampToValueAtTime(0.0001, endAt + release);

  const baseFrequency = midiToFrequency(midi + profile.synthOctave * 12);
  for (const [multiple, level] of profile.partials) {
    const oscillator = context.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.value = baseFrequency * multiple;
    const partialGain = context.createGain();
    partialGain.gain.value = level;
    oscillator.connect(partialGain);
    partialGain.connect(voiceGain);
    oscillator.start(when);
    oscillator.stop(endAt + release + 0.04);
  }
}

function closeContext(context: AudioContext, disposeGraph?: AudioGraph): void {
  if (disposeGraph) {
    for (const node of [
      disposeGraph.reverbSend,
      disposeGraph.convolver,
      disposeGraph.wetGain,
      disposeGraph.masterGain,
      disposeGraph.compressor,
    ]) {
      try {
        node.disconnect();
      } catch {
        /* already disconnected */
      }
    }
  }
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
  /** R6 sound settings (profile/envelope/effects); never alters the score. */
  settings: AudioPlayerSettings;
  setSettings: (patch: Partial<AudioPlayerSettings>) => void;
  /** Which sound path the last playback used (sample set or oscillator fallback). */
  engineLabel: string;
};

/**
 * Play whatever is on the sheet with a self-produced piano sample set and a
 * Web Audio effect chain (or an oscillator fallback). Timing comes straight
 * from SkyStudio note milliseconds, so what you hear matches the exported .txt
 * rather than the visual rest shorthand.
 */
export function useScorePlayer(
  groups: ScoreGroups | null,
  onError?: (message: string) => void,
  pitchLevel = 0,
): ScorePlayer {
  const [playing, setPlaying] = useState(false);
  const [activeColumn, setActiveColumn] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);
  const [settings, setSettingsState] = useState<AudioPlayerSettings>(() => loadAudioSettings());
  const [engineLabel, setEngineLabel] = useState('');
  const runRef = useRef<RunningPlayback | null>(null);
  const startTokenRef = useRef(0);
  const prevSettingsRef = useRef(settings);

  const finish = useCallback(
    (run: RunningPlayback, completed: boolean, keepCursor = false) => {
      if (run.stopped) return;
      run.stopped = true;
      window.clearInterval(run.timer);
      cancelAnimationFrame(run.raf);
      closeContext(run.context, run.graph);
      if (runRef.current === run) runRef.current = null;
      setPlaying(false);
      if (!keepCursor) setActiveColumn(null);
      setProgress(completed ? 1 : 0);
    },
    [],
  );

  const stop = useCallback(() => {
    startTokenRef.current += 1;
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

  const setSettings = useCallback((patch: Partial<AudioPlayerSettings>) => {
    setSettingsState((previous) => normalizeAudioSettings({ ...previous, ...patch }));
  }, []);

  useEffect(() => {
    saveAudioSettings(settings);
    const previous = prevSettingsRef.current;
    prevSettingsRef.current = settings;
    const run = runRef.current;
    if (!run) return;
    if (
      previous.profile !== settings.profile ||
      previous.sustain !== settings.sustain ||
      previous.speed !== settings.speed
    ) {
      // Timbre/envelope/speed are baked into already scheduled voices, so start
      // from a clean transport next time rather than mixing two configurations.
      finish(run, false, true);
      return;
    }
    if (previous.volume !== settings.volume || previous.reverb !== settings.reverb) {
      updateGraph(run.graph, settings);
    }
  }, [settings, finish]);

  useEffect(() => {
    stop();
  }, [groups, pitchLevel, stop]);

  useEffect(() => () => {
    startTokenRef.current += 1;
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

    const token = ++startTokenRef.current;
    const activeSettings = settings;
    const profile = AUDIO_PROFILES[activeSettings.profile];

    void (async () => {
      try {
        if (context.state === 'suspended') {
          await context.resume().catch(() => undefined);
        }
        const keys = new Set<number>();
        for (const column of columns) {
          for (const note of column.notes) keys.add(note.key);
        }
        const samples = await loadSampleBuffers(context, profile.id, keys);
        if (token !== startTokenRef.current) {
          closeContext(context);
          return;
        }

        const graph = buildGraph(context, activeSettings);
        const firstTime = columns[0].time;
        const lastTime = columns[columns.length - 1].time;
        const startAt = context.currentTime + START_DELAY_SECONDS;
        const run: RunningPlayback = {
          context,
          graph,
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
          settings: activeSettings,
        };
        runRef.current = run;
        setEngineLabel(
          samples.size > 0
            ? `${profile.label} · 采样`
            : `${profile.label} · 合成回退`,
        );

        const elapsedMs = () => (context.currentTime - run.startAt) * 1000;
        const scoreElapsedMs = () => elapsedMs() * run.settings.speed;

        const scheduleAhead = () => {
          if (run.stopped) return;
          while (run.schedulePointer < columns.length) {
            const column = columns[run.schedulePointer];
            const offset = column.time - firstTime;
            if (offset > scoreElapsedMs() + SCHEDULE_AHEAD_MS) break;
            const when = run.startAt + Math.max(0, offset) / (1000 * run.settings.speed);
            for (const note of column.notes) {
              scheduleNote(context, graph, profile, run.settings, samples, note, when, pitchLevel);
            }
            run.schedulePointer += 1;
          }
        };

        const tick = () => {
          if (run.stopped || runRef.current !== run) return;
          const scoreElapsed = scoreElapsedMs();
          scheduleAhead();

          if (scoreElapsed >= 0) {
            while (
              run.activePointer + 1 < columns.length &&
              columns[run.activePointer + 1].time - firstTime <= scoreElapsed + 12
            ) {
              run.activePointer += 1;
            }
            const nextActiveColumn = columns[run.activePointer].columnIndex;
            if (nextActiveColumn !== run.lastActiveColumn) {
              run.lastActiveColumn = nextActiveColumn;
              setActiveColumn(nextActiveColumn);
            }

            const total = Math.max(1, lastTime - firstTime);
            const nextProgress = Math.min(1, Math.max(0, scoreElapsed / total));
            if (nextProgress - run.lastProgress >= 0.004 || nextProgress === 1) {
              run.lastProgress = nextProgress;
              setProgress(nextProgress);
            }

            if (scoreElapsed >= total + END_PADDING_MS) {
              finish(run, true, true);
              return;
            }
          }
          run.raf = requestAnimationFrame(tick);
        };

        setPlaying(true);
        setProgress(0);
        setActiveColumn(null);
        scheduleAhead();
        run.timer = window.setInterval(scheduleAhead, LOOKAHEAD_TICK_MS);
        run.raf = requestAnimationFrame(tick);
      } catch {
        if (runRef.current?.context === context) runRef.current = null;
        closeContext(context);
        setPlaying(false);
        onError?.('试听启动失败：无法加载或播放音色，请刷新页面后重试。');
      }
    })();
  }, [finish, groups, onError, settings, pitchLevel]);

  return {
    playing,
    activeColumn,
    progress,
    toggle,
    stop,
    clearCursor,
    settings,
    setSettings,
    engineLabel,
  };
}
