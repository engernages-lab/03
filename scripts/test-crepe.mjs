// 纯乐器模式实测：CREPE 对真实音频的单旋律提取。
// 解码 mp3 → 16kHz mono → CREPE tiny 推理 → 输出音高轨迹/音符。
// 只读诊断，不修改项目。

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

const filePath = process.argv[2];
if (!filePath) {
  console.error('用法: node scripts/test-crepe.mjs "<音频路径>"');
  process.exit(1);
}

const { default: audioDecode } = await import('audio-decode');
const ort = await import('onnxruntime-web');

// 解码
const buf = readFileSync(filePath);
const dec = await audioDecode(buf);
const sr = dec.sampleRate;
const ch = dec.channelData;
let mono = ch[0];
if (ch.length > 1) {
  const n = Math.min(ch[0].length, ch[1].length);
  mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = (ch[0][i] + ch[1][i]) / 2;
}

// 重采样到 16kHz
const TARGET = 16000;
const ratio = TARGET / sr;
const resampled = new Float32Array(Math.floor(mono.length * ratio));
for (let i = 0; i < resampled.length; i++) {
  const s = i / ratio;
  const i0 = Math.floor(s);
  const i1 = Math.min(mono.length - 1, i0 + 1);
  const frac = s - i0;
  resampled[i] = mono[i0] * (1 - frac) + mono[i1] * frac;
}
console.log(`解码: ${sr}Hz ${ch.length}声道 ${(mono.length / sr).toFixed(1)}s → 16kHz ${resampled.length} 样本`);

// 加载 CREPE
const modelPath = resolve(process.cwd(), 'public', 'models', 'crepe-tiny.onnx');
const session = await ort.InferenceSession.create(modelPath, { executionProviders: ['wasm'] });
console.log('CREPE 模型已加载, input:', session.inputNames, 'output:', session.outputNames);

// 分帧推理
const FRAME = 1024, HOP = 160;
const frameCount = Math.floor((resampled.length - FRAME) / HOP) + 1;
const t0 = performance.now();
const pitchName = (m) => { const n = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B']; const k = Math.round(m); return `${n[((k%12)+12)%12]}${Math.floor(k/12)-1}`; };
const crepeBinToMidi = (bin) => Math.round(24 + bin / 5);

const frames = [];
const BATCH = 64;
for (let start = 0; start < frameCount; start += BATCH) {
  const end = Math.min(frameCount, start + BATCH);
  const batch = [];
  const times = [];
  for (let f = start; f < end; f++) {
    const offset = f * HOP;
    const fr = new Float32Array(FRAME);
    for (let i = 0; i < FRAME; i++) fr[i] = resampled[offset + i] ?? 0;
    batch.push(fr);
    times.push(offset / TARGET);
  }
  const flat = new Float32Array(batch.length * FRAME);
  batch.forEach((fr, b) => flat.set(fr, b * FRAME));
  const input = new ort.Tensor('float32', flat, [batch.length, FRAME]);
  const out = await session.run({ frames: input });
  const sal = out.salience.data;
  const binCount = sal.length / batch.length;
  for (let b = 0; b < batch.length; b++) {
    let bestBin = -1, bestSal = -1;
    for (let bin = 0; bin < binCount; bin++) {
      const s = sal[b * binCount + bin];
      if (s > bestSal) { bestSal = s; bestBin = bin; }
    }
    frames.push({ t: times[b], midi: bestSal > 0.3 ? crepeBinToMidi(bestBin) : null, conf: bestSal });
  }
}
const inferMs = Math.round(performance.now() - t0);
console.log(`\n推理耗时 ${inferMs}ms，共 ${frames.length} 帧`);

// 音符合并（稳态）
const notes = [];
let cur = null;
const flush = () => { if (cur && cur.dur >= 0.05) notes.push(cur); cur = null; };
let gap = 0;
for (const fr of frames) {
  if (fr.midi === null) { gap += HOP / TARGET; if (gap > 0.08) flush(); continue; }
  gap = 0;
  if (cur && cur.midi === fr.midi) { cur.dur = fr.t + HOP / TARGET - cur.start; cur.confSum += fr.conf; cur.n++; }
  else { flush(); cur = { midi: fr.midi, start: fr.t, dur: HOP / TARGET, confSum: fr.conf, n: 1 }; }
}
flush();

console.log(`\n=== CREPE 提取到 ${notes.length} 个音符（纯乐器单旋律）===`);
notes.forEach((n) => {
  console.log(`${(n.start * 1000 | 0)}ms\t${pitchName(n.midi)}\t${n.dur.toFixed(2)}s\tconf ${(n.confSum / n.n).toFixed(2)}`);
});

// 音域统计
if (notes.length) {
  const ms = notes.map((n) => n.midi);
  console.log(`\n音域: ${pitchName(Math.min(...ms))} ~ ${pitchName(Math.max(...ms))}，共 ${notes.length} 音`);
}
process.exit(0);