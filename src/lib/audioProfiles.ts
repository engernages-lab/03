/**
 * R6-AUDIO v2 instrument profiles and playback settings.
 *
 * These are the real Sky: Children of the Light instrument recordings (15-key
 * melodic instruments, imported from thoseSkyModders/SkyMusic) rather than
 * synthesized lookalikes. Each profile maps to `public/sounds/sky-instruments/
 * <id>/key-0.mp3 .. key-14.mp3`. Profiles only describe playback/effects and
 * an oscillator fallback; they never modify a note's pitch or timing, and the
 * score data (SkyNote[]) is always the single source.
 */
export type InstrumentProfileId =
  | 'piano'
  | 'harp'
  | 'guitar'
  | 'kalimba'
  | 'flute'
  | 'ocarina'
  | 'xylophone'
  | 'pipa'
  | 'ukulele'
  | 'winter-piano'
  | 'trumpet'
  | 'horn'
  | 'contrabass';

export interface InstrumentProfile {
  id: InstrumentProfileId;
  label: string;
  description: string;
  /** Additive partials for the oscillator fallback if a sample fails to load. */
  partials: Array<[multiple: number, level: number]>;
  /** Octave offset for the fallback oscillator relative to key 0 = C4. */
  synthOctave: number;
  attack: number;
  decay: number;
  sustainLevel: number;
  release: number;
  /** Approximate natural ring time of the recorded instrument (seconds). */
  ringSeconds: number;
  lowpassHz: number;
  reverbDefault: number;
  gain: number;
  velocityExponent: number;
}

const SAMPLE_LOWPASS = 16000;

export const AUDIO_PROFILES: Record<InstrumentProfileId, InstrumentProfile> = {
  piano: {
    id: 'piano',
    label: '光遇钢琴',
    description: '光遇游戏内钢琴实录：柔和清透、自然衰减，默认音色',
    partials: [
      [1, 0.82],
      [2, 0.42],
      [3, 0.2],
      [4, 0.1],
      [5, 0.045],
    ],
    synthOctave: 0,
    attack: 0.004,
    decay: 1.7,
    sustainLevel: 0.4,
    release: 0.45,
    ringSeconds: 1.8,
    lowpassHz: SAMPLE_LOWPASS,
    reverbDefault: 0.24,
    gain: 0.96,
    velocityExponent: 1.15,
  },
  harp: {
    id: 'harp',
    label: '光遇竖琴',
    description: '光遇游戏内竖琴实录：轻亮拨弦、短促余韵',
    partials: [
      [1, 0.78],
      [2, 0.36],
      [3, 0.18],
      [4, 0.08],
      [5, 0.03],
    ],
    synthOctave: -1,
    attack: 0.003,
    decay: 1.45,
    sustainLevel: 0.3,
    release: 0.35,
    ringSeconds: 1.0,
    lowpassHz: SAMPLE_LOWPASS,
    reverbDefault: 0.24,
    gain: 0.96,
    velocityExponent: 1.15,
  },
  guitar: {
    id: 'guitar',
    label: '光遇吉他',
    description: '光遇游戏内吉他实录：温暖木质拨弦',
    partials: [
      [1, 0.8],
      [2, 0.4],
      [3, 0.22],
      [4, 0.12],
      [5, 0.055],
    ],
    synthOctave: -1,
    attack: 0.003,
    decay: 1.35,
    sustainLevel: 0.3,
    release: 0.32,
    ringSeconds: 1.05,
    lowpassHz: SAMPLE_LOWPASS,
    reverbDefault: 0.2,
    gain: 0.96,
    velocityExponent: 1.15,
  },
  kalimba: {
    id: 'kalimba',
    label: '光遇卡林巴',
    description: '光遇游戏内卡林巴实录：清脆金属拨片与短促泛音',
    partials: [
      [1, 0.8],
      [2.02, 0.18],
      [3.01, 0.08],
      [5.41, 0.12],
    ],
    synthOctave: 0,
    attack: 0.002,
    decay: 1.1,
    sustainLevel: 0.18,
    release: 0.3,
    ringSeconds: 1.35,
    lowpassHz: SAMPLE_LOWPASS,
    reverbDefault: 0.2,
    gain: 0.94,
    velocityExponent: 1.1,
  },
  flute: {
    id: 'flute',
    label: '光遇长笛',
    description: '光遇游戏内长笛实录：柔和气息与连贯延音',
    partials: [
      [1, 0.9],
      [2, 0.22],
      [3, 0.07],
    ],
    synthOctave: 0,
    attack: 0.02,
    decay: 1.2,
    sustainLevel: 0.6,
    release: 0.35,
    ringSeconds: 1.05,
    lowpassHz: SAMPLE_LOWPASS,
    reverbDefault: 0.3,
    gain: 0.94,
    velocityExponent: 1.1,
  },
  ocarina: {
    id: 'ocarina',
    label: '光遇陶笛',
    description: '光遇游戏内陶笛实录：圆润空灵的吹奏音色',
    partials: [
      [1, 0.88],
      [2, 0.2],
      [3, 0.08],
    ],
    synthOctave: 0,
    attack: 0.02,
    decay: 1.3,
    sustainLevel: 0.58,
    release: 0.4,
    ringSeconds: 1.5,
    lowpassHz: SAMPLE_LOWPASS,
    reverbDefault: 0.28,
    gain: 0.94,
    velocityExponent: 1.12,
  },
  xylophone: {
    id: 'xylophone',
    label: '光遇木琴',
    description: '光遇游戏内木琴实录：明亮清脆的短促敲击',
    partials: [
      [1, 0.8],
      [3, 0.25],
      [6.1, 0.12],
      [9.2, 0.05],
    ],
    synthOctave: 0,
    attack: 0.002,
    decay: 0.7,
    sustainLevel: 0.15,
    release: 0.25,
    ringSeconds: 0.7,
    lowpassHz: SAMPLE_LOWPASS,
    reverbDefault: 0.18,
    gain: 0.94,
    velocityExponent: 1.1,
  },
  pipa: {
    id: 'pipa',
    label: '光遇琵琶',
    description: '光遇游戏内琵琶实录：清亮弹拨与快速衰减',
    partials: [
      [1, 0.8],
      [2, 0.36],
      [3, 0.22],
      [4, 0.12],
      [5, 0.06],
    ],
    synthOctave: 0,
    attack: 0.002,
    decay: 1.2,
    sustainLevel: 0.24,
    release: 0.3,
    ringSeconds: 1.12,
    lowpassHz: SAMPLE_LOWPASS,
    reverbDefault: 0.2,
    gain: 0.94,
    velocityExponent: 1.15,
  },
  ukulele: {
    id: 'ukulele',
    label: '光遇尤克里里',
    description: '光遇游戏内尤克里里实录：轻快明亮的小琴音色',
    partials: [
      [1, 0.8],
      [2, 0.35],
      [3, 0.15],
      [4, 0.07],
    ],
    synthOctave: -1,
    attack: 0.003,
    decay: 1.5,
    sustainLevel: 0.32,
    release: 0.4,
    ringSeconds: 2.35,
    lowpassHz: SAMPLE_LOWPASS,
    reverbDefault: 0.22,
    gain: 0.95,
    velocityExponent: 1.12,
  },
  'winter-piano': {
    id: 'winter-piano',
    label: '光遇冬钢琴',
    description: '光遇游戏内冬钢琴实录：清冷明亮的音色',
    partials: [
      [1, 0.8],
      [2, 0.38],
      [3, 0.18],
      [4, 0.09],
    ],
    synthOctave: 1,
    attack: 0.004,
    decay: 1.5,
    sustainLevel: 0.35,
    release: 0.4,
    ringSeconds: 1.42,
    lowpassHz: SAMPLE_LOWPASS,
    reverbDefault: 0.3,
    gain: 0.94,
    velocityExponent: 1.12,
  },
  trumpet: {
    id: 'trumpet',
    label: '光遇小号',
    description: '光遇游戏内小号实录：明亮上扬的铜管音色',
    partials: [
      [1, 0.7],
      [2, 0.42],
      [3, 0.24],
      [4, 0.14],
      [5, 0.08],
    ],
    synthOctave: 0,
    attack: 0.018,
    decay: 1.0,
    sustainLevel: 0.5,
    release: 0.3,
    ringSeconds: 0.82,
    lowpassHz: SAMPLE_LOWPASS,
    reverbDefault: 0.22,
    gain: 0.94,
    velocityExponent: 1.1,
  },
  horn: {
    id: 'horn',
    label: '光遇号角',
    description: '光遇游戏内号角实录：低沉宽广的铜管音色',
    partials: [
      [1, 0.78],
      [2, 0.42],
      [3, 0.24],
      [4, 0.12],
      [5, 0.06],
    ],
    synthOctave: -2,
    attack: 0.025,
    decay: 1.5,
    sustainLevel: 0.55,
    release: 0.35,
    ringSeconds: 1.4,
    lowpassHz: SAMPLE_LOWPASS,
    reverbDefault: 0.26,
    gain: 0.94,
    velocityExponent: 1.15,
  },
  contrabass: {
    id: 'contrabass',
    label: '光遇低音提琴',
    description: '光遇游戏内低音提琴实录：低沉厚实的弦乐拨奏',
    partials: [
      [1, 0.8],
      [2, 0.4],
      [3, 0.22],
      [4, 0.12],
    ],
    synthOctave: -2,
    attack: 0.02,
    decay: 1.6,
    sustainLevel: 0.42,
    release: 0.35,
    ringSeconds: 1.55,
    lowpassHz: SAMPLE_LOWPASS,
    reverbDefault: 0.22,
    gain: 0.94,
    velocityExponent: 1.18,
  },
};

export const PROFILE_IDS: InstrumentProfileId[] = [
  'piano',
  'harp',
  'guitar',
  'kalimba',
  'flute',
  'ocarina',
  'xylophone',
  'pipa',
  'ukulele',
  'winter-piano',
  'trumpet',
  'horn',
  'contrabass',
];

export const DEFAULT_AUDIO_SETTINGS: AudioPlayerSettings = {
  profile: 'piano',
  volume: 0.78,
  reverb: AUDIO_PROFILES.piano.reverbDefault,
  sustain: false,
  speed: 1,
};

export interface AudioPlayerSettings {
  profile: InstrumentProfileId;
  volume: number;
  reverb: number;
  sustain: boolean;
  speed: number;
}

/** Clamp arbitrary/persisted values into a safe, serialisable settings object. */
export function normalizeAudioSettings(
  input: Partial<AudioPlayerSettings> | null | undefined,
): AudioPlayerSettings {
  const profile =
    input?.profile && input.profile in AUDIO_PROFILES
      ? (input.profile as InstrumentProfileId)
      : DEFAULT_AUDIO_SETTINGS.profile;
  const volume = Number.isFinite(input?.volume)
    ? Math.max(0, Math.min(1, input!.volume as number))
    : DEFAULT_AUDIO_SETTINGS.volume;
  const reverb = Number.isFinite(input?.reverb)
    ? Math.max(0, Math.min(0.4, input!.reverb as number))
    : AUDIO_PROFILES[profile].reverbDefault;
  const speed = Number.isFinite(input?.speed)
    ? Math.max(0.5, Math.min(2, input!.speed as number))
    : DEFAULT_AUDIO_SETTINGS.speed;
  return {
    profile,
    volume: Math.round(volume * 100) / 100,
    reverb: Math.round(reverb * 100) / 100,
    sustain: Boolean(input?.sustain),
    speed: Math.round(speed * 100) / 100,
  };
}

const STORAGE_KEY = 'starlight-score.audio.v1';

export function loadAudioSettings(): AudioPlayerSettings {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_AUDIO_SETTINGS;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_AUDIO_SETTINGS;
    return normalizeAudioSettings(JSON.parse(raw) as Partial<AudioPlayerSettings>);
  } catch {
    return DEFAULT_AUDIO_SETTINGS;
  }
}

export function saveAudioSettings(settings: AudioPlayerSettings): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* storage can be unavailable in private models; settings stay in memory */
  }
}
