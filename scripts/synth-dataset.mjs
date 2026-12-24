// V2.0.1 合成段生成器：生成 D01–D12 评估音频（22.05kHz 16-bit PCM WAV）+ GT JSON + manifest。
// 纯 Node 脚本，零第三方音频素材（自研振荡器合成），随机种子固定可复现。
// 产物：datasets/synth/wav/<id>.wav、datasets/synth/gt/<id>.json、datasets/synth/manifest.json
// 用法：node scripts/synth-dataset.mjs

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SYNTH_DIR = join(ROOT, 'datasets', 'synth');
const WAV_DIR = join(SYNTH_DIR, 'wav');
const GT_DIR = join(SYNTH_DIR, 'gt');
const SAMPLE_RATE = 22050;

// 可复现随机源
function makeRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const midiFreq = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

// 合成一个音符（基频 + 少量泛音 + 指数衰减包络），叠加到缓冲
function addNote(buffer, midi, startSeconds, durationSeconds, amplitude, rng) {
  const freq = midiFreq(midi);
  const start = Math.floor(startSeconds * SAMPLE_RATE);
  const durSamples = Math.floor(durationSeconds * SAMPLE_RATE);
  const end = Math.min(buffer.length, start + durSamples);
  const attack = SAMPLE_RATE * 0.008;
  // 泛音（前 5 个，给模型更多帧证据）
  const partials = [1.0, 0.42, 0.2, 0.09, 0.05];
  for (let i = start; i < end; i += 1) {
    const t = (i - start) / SAMPLE_RATE;
    const attackEnv = Math.min(1, (i - start) / attack);
    const decayEnv = Math.exp(-t * 3.2);
    const env = attackEnv * decayEnv;
    let sample = 0;
    for (let p = 0; p < partials.length; p += 1) {
      const f = freq * (p + 1);
      const phase = 2 * Math.PI * f * t + rng() * 0.3;
      sample += partials[p] * Math.sin(phase);
    }
    buffer[i] += sample * amplitude * env * 0.28;
  }
}

function writeWav(path, samples) {
  const buffer = Buffer.alloc(44 + samples.length * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples.length * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // fmt chunk size
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28); // byte rate
  buffer.writeUInt16LE(2, 32); // block align
  buffer.writeUInt16LE(16, 34); // bits per sample
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i += 1) {
    let v = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  writeFileSync(path, buffer);
}

function render(notes, options = {}) {
  const { lengthSeconds = 8, noiseLevel = 0 } = options;
  const samples = new Float32Array(Math.floor(lengthSeconds * SAMPLE_RATE));
  const rng = makeRng(options.seed ?? 42);
  const adds = notes.map((n) => {
    const amp = n.velocity ?? 0.7;
    addNote(samples, n.pitchMidi, n.start, n.duration, amp, rng);
    return { ...n, velocity: amp };
  });
  if (noiseLevel > 0) {
    for (let i = 0; i < samples.length; i += 1) {
      samples[i] += (rng() * 2 - 1) * noiseLevel;
    }
  }
  // 轻归一化，避免削波
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) peak = Math.max(peak, Math.abs(samples[i]));
  if (peak > 0.98) {
    const gain = 0.98 / peak;
    for (let i = 0; i < samples.length; i += 1) samples[i] *= gain;
    for (const n of adds) n.velocity = Math.min(1, n.velocity * gain);
  }
  return { samples, notes: adds };
}

function scale(baseMidi, degree, octaveShift = 0) {
  // C 大调音阶度数 → MIDI，支持负数度数（向下八度/七度循环）
  const steps = [0, 2, 4, 5, 7, 9, 11];
  let idx = degree;
  let oct = octaveShift;
  while (idx < 0) {
    idx += 7;
    oct -= 1;
  }
  while (idx >= 7) {
    idx -= 7;
    oct += 1;
  }
  return baseMidi + oct * 12 + steps[idx];
}

// ---------- 12 段定义 ----------

const segments = [
  {
    id: 'D01',
    description: 'C 大调单音旋律（中速，跨度一个八度）',
    bpm: 100,
    build: () => {
      const beat = 60 / 100;
      const melody = [0, 2, 4, 5, 4, 2, 0, -1, 2, 4, 6, 5, 4, 2, 1, 0];
      const notes = [];
      melody.forEach((deg, i) => {
        notes.push({ pitchMidi: scale(72, deg), start: i * beat, duration: beat * 0.9, velocity: 0.7 });
      });
      return { notes, lengthSeconds: melody.length * beat + 0.5 };
    },
  },
  {
    id: 'D02',
    description: '带休止的旋律（四分+八分，间奏停顿）',
    bpm: 90,
    build: () => {
      const beat = 60 / 90;
      const seq = [0, 2, 4, null, 5, 4, 2, null, 1, 0, 2, null, 4, 5, 4, null];
      const notes = [];
      seq.forEach((deg, i) => {
        if (deg === null) return;
        notes.push({ pitchMidi: scale(72, deg), start: i * beat, duration: beat * 0.8, velocity: 0.7 });
      });
      return { notes, lengthSeconds: seq.length * beat + 0.5 };
    },
  },
  {
    id: 'D03',
    description: '二声部复调（旋律 + 低音）',
    bpm: 100,
    build: () => {
      const beat = 60 / 100;
      const melody = [0, 2, 4, 5, 4, 2, 0, 1, 2, 4, 6, 8, 6, 4, 2, 1];
      const bass = [0, 0, -2, 0, 2, 1, 0, -1, 0, 0, -2, 0, 2, 1, 0, -1];
      const notes = [];
      melody.forEach((deg, i) => {
        notes.push({ pitchMidi: scale(76, deg), start: i * beat, duration: beat * 0.9, velocity: 0.65 });
        notes.push({ pitchMidi: scale(55, bass[i]), start: i * beat, duration: beat * 1.8, velocity: 0.5 });
      });
      return { notes, lengthSeconds: melody.length * beat + 0.5 };
    },
  },
  {
    id: 'D04',
    description: '三声部（旋律 + 中音 + 低音）',
    bpm: 90,
    build: () => {
      const beat = 60 / 90;
      const melody = [0, 2, 4, 5, 4, 2, 1, 0];
      const mid = [2, 4, 6, 7, 6, 4, 3, 2];
      const bass = [-4, -4, -2, 0, -2, -4, -5, -4];
      const notes = [];
      melody.forEach((deg, i) => {
        const t = i * beat * 2;
        notes.push({ pitchMidi: scale(79, deg), start: t, duration: beat * 1.8, velocity: 0.6 });
        notes.push({ pitchMidi: scale(72, mid[i]), start: t + beat, duration: beat * 1.8, velocity: 0.55 });
        notes.push({ pitchMidi: scale(48, normalize(bass[i])), start: t, duration: beat * 3.6, velocity: 0.5 });
      });
      return { notes, lengthSeconds: melody.length * beat * 2 + 0.5 };
    },
  },
  {
    id: 'D05',
    description: '柱式和弦（三和弦 + 七和弦）',
    bpm: 80,
    build: () => {
      const beat = 60 / 80;
      const chords = [
        [0, 2, 4],
        [-2, 0, 2],
        [1, 3, 5],
        [-4, -2, 0],
        [0, 2, 4, 6],
      ];
      const notes = [];
      chords.forEach((chord, i) => {
        const t = i * beat * 2;
        chord.forEach((deg) => {
          notes.push({ pitchMidi: scale(67, deg), start: t, duration: beat * 1.9, velocity: 0.6 });
        });
      });
      return { notes, lengthSeconds: chords.length * beat * 2 + 0.5 };
    },
  },
  {
    id: 'D06',
    description: '力度变化（渐强再渐弱）',
    bpm: 100,
    build: () => {
      const beat = 60 / 100;
      const dynamics = [0.25, 0.35, 0.5, 0.65, 0.8, 0.65, 0.5, 0.35];
      const notes = [];
      dynamics.forEach((vel, i) => {
        notes.push({ pitchMidi: scale(74, i % 7), start: i * beat, duration: beat * 0.9, velocity: vel });
      });
      return { notes, lengthSeconds: dynamics.length * beat + 0.5 };
    },
  },
  {
    id: 'D07',
    description: '快速音阶（十六分音符，考验 onset 精度）',
    bpm: 120,
    build: () => {
      const beat = 60 / 120;
      const sixteenth = beat / 4;
      const notes = [];
      for (let i = 0; i < 48; i += 1) {
        notes.push({
          pitchMidi: scale(72, i % 14),
          start: i * sixteenth,
          duration: sixteenth * 0.8,
          velocity: 0.6,
        });
      }
      return { notes, lengthSeconds: 48 * sixteenth + 0.5 };
    },
  },
  {
    id: 'D08',
    description: '慢长音连奏（考 duration 精度）',
    bpm: 60,
    build: () => {
      const beat = 60 / 60;
      const notes = [];
      for (let i = 0; i < 6; i += 1) {
        notes.push({ pitchMidi: scale(72, [0, 2, 4, 5, 7, 4][i]), start: i * beat * 2, duration: beat * 1.9, velocity: 0.7 });
      }
      return { notes, lengthSeconds: 6 * beat * 2 + 0.5 };
    },
  },
  {
    id: 'D09',
    description: '断奏短音（16 分音符短音）',
    bpm: 100,
    build: () => {
      const beat = 60 / 100;
      const sixteenth = beat / 4;
      const notes = [];
      for (let i = 0; i < 40; i += 1) {
        notes.push({ pitchMidi: scale(71, i % 12), start: i * sixteenth, duration: sixteenth * 0.5, velocity: 0.6 });
      }
      return { notes, lengthSeconds: 40 * sixteenth + 0.5 };
    },
  },
  {
    id: 'D10',
    description: '带均匀噪声的旋律（SNR≈20dB，考验抗噪）',
    bpm: 100,
    build: () => {
      const beat = 60 / 100;
      const melody = [0, 2, 4, 5, 4, 2, 0, 1, 2, 4, 6, 5];
      const notes = [];
      melody.forEach((deg, i) => {
        notes.push({ pitchMidi: scale(72, deg), start: i * beat, duration: beat * 0.9, velocity: 0.8 });
      });
      return { notes, lengthSeconds: melody.length * beat + 0.5, noiseLevel: 0.02 };
    },
  },
  {
    id: 'D11',
    description: '八度/五度和声叠置（考验谐波抑制不误删）',
    bpm: 90,
    build: () => {
      const beat = 60 / 90;
      const melody = [0, 2, 4, 5];
      const notes = [];
      melody.forEach((deg, i) => {
        const t = i * beat * 2;
        const root = scale(60, deg);
        notes.push({ pitchMidi: root, start: t, duration: beat * 1.9, velocity: 0.6 });
        notes.push({ pitchMidi: root + 12, start: t, duration: beat * 1.9, velocity: 0.45 }); // 八度
        notes.push({ pitchMidi: root + 7, start: t + beat, duration: beat * 1.9, velocity: 0.5 }); // 五度
      });
      return { notes, lengthSeconds: melody.length * beat * 2 + 0.5 };
    },
  },
  {
    id: 'D12',
    description: '弱音量旋律（接近模型灵敏度下限）',
    bpm: 90,
    build: () => {
      const beat = 60 / 90;
      const melody = [0, 2, 4, 5, 4, 2, 1, 0];
      const notes = [];
      melody.forEach((deg, i) => {
        notes.push({ pitchMidi: scale(74, deg), start: i * beat, duration: beat * 0.9, velocity: 0.22 });
      });
      return { notes, lengthSeconds: melody.length * beat + 0.5 };
    },
  },
  // ---- M 系列：旋律 + 伴奏并存，GT 带 isMelody 标注，用于主旋律提取评估 ----
  {
    id: 'M01',
    description: '主旋律 + 柱式和弦伴奏（旋律高、伴奏中音区）',
    bpm: 100,
    melodyIds: [],
    build: () => {
      const beat = 60 / 100;
      const melodyDegs = [0, 2, 4, 5, 4, 2, 1, 0, 2, 4, 6, 5];
      const chords = [[0, 2, 4], [2, 4, 6], [1, 3, 5], [-2, 0, 2]];
      const notes = [];
      const melodyIds = [];
      melodyDegs.forEach((deg, i) => {
        const t = i * beat;
        const midi = scale(76, deg);
        melodyIds.push(midi);
        notes.push({ pitchMidi: midi, start: t, duration: beat * 0.85, velocity: 0.7, isMelody: true });
        // 每两拍一个柱式和弦（中音区，弱于旋律）
        if (i % 2 === 0) {
          chords[(i / 2) % chords.length].forEach((cd, k) => {
            notes.push({ pitchMidi: scale(67, cd) + k * 12, start: t, duration: beat * 1.6, velocity: 0.35, isMelody: false });
          });
        }
      });
      return { notes, lengthSeconds: melodyDegs.length * beat + 0.5 };
    },
  },
  {
    id: 'M02',
    description: '主旋律 + 持续低音（旋律中高、低音长音）',
    bpm: 90,
    build: () => {
      const beat = 60 / 90;
      const melodyDegs = [0, 1, 2, 4, 5, 7, 6, 4, 2, 1, 0];
      const notes = [];
      melodyDegs.forEach((deg, i) => {
        const t = i * beat;
        notes.push({ pitchMidi: scale(72, deg), start: t, duration: beat * 0.9, velocity: 0.7, isMelody: true });
        // 每 4 拍一个低音长音
        if (i % 4 === 0) {
          notes.push({ pitchMidi: 41 + ((i / 4) % 4) * 2, start: t, duration: beat * 3.5, velocity: 0.4, isMelody: false });
        }
      });
      return { notes, lengthSeconds: melodyDegs.length * beat + 0.5 };
    },
  },
  {
    id: 'M03',
    description: '低音区主旋律（旋律在低音，伴奏在高音）——验证不按音高判定',
    bpm: 100,
    build: () => {
      const beat = 60 / 100;
      const melodyDegs = [0, 2, 4, 5, 4, 2, 0, -1, 2, 4, 5, 4];
      const notes = [];
      melodyDegs.forEach((deg, i) => {
        const t = i * beat;
        notes.push({ pitchMidi: scale(55, deg), start: t, duration: beat * 0.9, velocity: 0.65, isMelody: true });
        // 高音区装饰伴奏（弱、短）
        if (i % 2 === 0) {
          notes.push({ pitchMidi: scale(84, (deg + 4) % 7), start: t, duration: beat * 0.3, velocity: 0.3, isMelody: false });
        }
      });
      return { notes, lengthSeconds: melodyDegs.length * beat + 0.5 };
    },
  },
  {
    id: 'M04',
    description: '主旋律 + 密集和弦 + 弱低音（多声部、含休止旋律）',
    bpm: 100,
    build: () => {
      const beat = 60 / 100;
      const melodyDegs = [0, 2, null, 4, 5, null, 7, 6, 4, null, 2, 1];
      const chords = [[0, 2, 4], [1, 3, 5], [-2, 0, 2], [2, 4, 6]];
      const notes = [];
      melodyDegs.forEach((deg, i) => {
        const t = i * beat;
        if (deg !== null) {
          notes.push({ pitchMidi: scale(74, deg), start: t, duration: beat * 0.9, velocity: 0.7, isMelody: true });
        }
        // 密集伴奏（每拍和弦 + 弱低音）
        chords[i % chords.length].forEach((cd) => {
          notes.push({ pitchMidi: scale(64, cd), start: t, duration: beat * 0.9, velocity: 0.3, isMelody: false });
        });
        notes.push({ pitchMidi: 43, start: t, duration: beat * 0.9, velocity: 0.25, isMelody: false });
      });
      return { notes, lengthSeconds: melodyDegs.length * beat + 0.5 };
    },
  },
];

function normalize(idx) {
  return ((idx % 7) + 7) % 7;
}

// ---------- 写出 ----------

mkdirSync(WAV_DIR, { recursive: true });
mkdirSync(GT_DIR, { recursive: true });

const manifest = {
  version: 1,
  description: '星弦 V2.0.1 合成评估段（纯程序生成，无第三方素材，可自由分发）',
  license: 'self-generated synthetic audio; no third-party samples',
  annotationVersion: 'A1',
  sampleRate: SAMPLE_RATE,
  source: 'synthetic (oscillator synthesis via scripts/synth-dataset.mjs)',
  segments: [],
};

for (const seg of segments) {
  const built = seg.build();
  const options = {
    lengthSeconds: built.lengthSeconds,
    noiseLevel: built.noiseLevel ?? 0,
    seed: 1000 + parseInt(seg.id.slice(1), 10),
  };
  const { samples, notes } = render(built.notes, options);
  const wavPath = join(WAV_DIR, `${seg.id}.wav`);
  const gtPath = join(GT_DIR, `${seg.id}.json`);
  writeWav(wavPath, samples);
  const gt = {
    id: seg.id,
    annotationVersion: 'A1',
    sampleRate: SAMPLE_RATE,
    license: 'self-generated synthetic audio; no third-party samples',
    notes: notes.map((n) => ({
      pitchMidi: n.pitchMidi,
      startTimeSeconds: Math.round(n.start * 1000) / 1000,
      durationSeconds: Math.round(n.duration * 1000) / 1000,
      velocity: Math.round(n.velocity * 100) / 100,
      ...(n.isMelody !== undefined ? { isMelody: n.isMelody } : {}),
    })),
  };
  writeFileSync(gtPath, JSON.stringify(gt, null, 2) + '\n');
  manifest.segments.push({
    id: seg.id,
    description: seg.description,
    bpm: seg.bpm,
    noteCount: notes.length,
    durationSeconds: Math.round(built.lengthSeconds * 100) / 100,
    wav: `wav/${seg.id}.wav`,
    gt: `gt/${seg.id}.json`,
  });
  console.log(`✓ ${seg.id}: ${notes.length} notes, ${built.lengthSeconds.toFixed(1)}s`);
}

writeFileSync(join(SYNTH_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('manifest written to datasets/synth/manifest.json');