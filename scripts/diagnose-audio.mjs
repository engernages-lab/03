// V2.0.2 真实音频诊断：解码 mp3/mp4 → Basic Pitch 识别 → 主旋律筛选 → 客观对比输出。
// 只读，不修改任何项目源码/用户数据/曲库。结果打印到 stdout 供定位「漏旋律/混伴奏/音高错」。
// 用法：node scripts/diagnose-audio.mjs "<音频路径>"

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const filePath = process.argv[2];
if (!filePath) {
  console.error('用法: node scripts/diagnose-audio.mjs "<音频路径>"');
  process.exit(1);
}

const { default: audioDecode } = await import('audio-decode');

// ---- 解码音频 → mono 22.05kHz Float32Array ----
const buffer = readFileSync(filePath);
const decoded = await audioDecode(buffer);
// audio-decode 返回 { channelData: Float32Array[], sampleRate }
const channelData = decoded.channelData;
const sampleRate = decoded.sampleRate;
const numChannels = channelData.length;
const numFrames = channelData[0].length;
const durationSec = numFrames / sampleRate;
console.log('=== 音频解码 ===');
console.log(`文件: ${filePath}`);
console.log(`采样率: ${sampleRate}Hz, 声道: ${numChannels}, 时长: ${durationSec.toFixed(2)}s, 帧: ${numFrames}`);

// 混单声道（简单平均；诊断用途足够）
const ch0 = channelData[0];
let mono = ch0;
if (numChannels > 1) {
  const ch1 = channelData[1];
  const n = Math.min(ch0.length, ch1.length);
  mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = (ch0[i] + ch1[i]) / 2;
}

// 重采样到 22.05kHz（线性插值，诊断用途）
const TARGET = 22050;
const ratio = TARGET / sampleRate;
const resampled = new Float32Array(Math.floor(mono.length * ratio));
for (let i = 0; i < resampled.length; i++) {
  const src = i / ratio;
  const i0 = Math.floor(src);
  const i1 = Math.min(mono.length - 1, i0 + 1);
  const frac = src - i0;
  resampled[i] = mono[i0] * (1 - frac) + mono[i1] * frac;
}

console.log(`重采样后: ${resampled.length} 样本 @ ${TARGET}Hz (${(resampled.length / TARGET).toFixed(2)}s)`);

// ---- 跑 Basic Pitch 实际识别（真实模型）----
console.log('\n=== Basic Pitch 识别中（CPU，约 16s/2s 音频，可能较慢）===');
const modelDir = resolve(ROOT, 'public', 'basic-pitch');
globalThis.fetch = async (url) => {
  const u = String(url).replace(/^file:\/\//, '');
  const p = resolve(modelDir, u.replace(/^\//, ''));
  const body = readFileSync(p);
  return new Response(body, { status: 200, headers: { 'content-type': p.endsWith('.json') ? 'application/json' : 'application/octet-stream' } });
};
const tf = await import('@tensorflow/tfjs');
await tf.ready();
const bp = await import('@spotify/basic-pitch');
const modelUrl = 'file://' + resolve(modelDir, 'model.json').replace(/\\/g, '/');
const instance = new bp.BasicPitch(modelUrl);

const frames = [];
const onsets = [];
const contours = [];
const t0 = performance.now();
await instance.evaluateModel(
  resampled,
  (f, o, c) => { frames.push(...f); onsets.push(...o); contours.push(...c); },
  () => {},
);
const inferMs = Math.round(performance.now() - t0);

const extract = (onsetThreshold, frameThreshold, minimumFrames, minimumAmplitude) => {
  const events = bp.outputToNotesPoly(frames, onsets, onsetThreshold, frameThreshold, minimumFrames, true, null, null, true);
  const withBends = bp.addPitchBendsToNoteEvents(contours, events);
  const timed = bp.noteFramesToTime(withBends);
  return timed
    .filter((n) => Number.isFinite(n.startTimeSeconds) && Number.isFinite(n.durationSeconds) && n.startTimeSeconds >= 0 && n.durationSeconds >= 0.05 && n.pitchMidi >= 33 && n.pitchMidi <= 98 && n.amplitude >= minimumAmplitude)
    .map((n) => ({ startTimeSeconds: n.startTimeSeconds, durationSeconds: n.durationSeconds, pitchMidi: n.pitchMidi, amplitude: Math.min(1, Math.max(0, n.amplitude)) }));
};

const strict = extract(0.5, 0.3, 5, 0.18);
const sensitive = extract(0.42, 0.26, 4, 0.15);

console.log(`\n=== 识别耗时 ${inferMs}ms，strict ${strict.length}，sensitive ${sensitive.length} ===`);

// 合并（与生产一致：dedupe + mergeSensitive）
function dedupe(notes) {
  const sorted = [...notes].sort((a, b) => a.startTimeSeconds - b.startTimeSeconds || a.pitchMidi - b.pitchMidi);
  const kept = [];
  for (const n of sorted) {
    const prev = [...kept].reverse().find((c) => Math.round(c.pitchMidi) === Math.round(n.pitchMidi) && Math.abs(c.startTimeSeconds - n.startTimeSeconds) < 0.045);
    if (prev) { if (n.amplitude > prev.amplitude) kept[kept.indexOf(prev)] = n; }
    else kept.push(n);
  }
  return kept;
}
function mergeSensitive(primary, sensitiveNotes, minAmp) {
  const merged = dedupe(primary);
  const acc = [...merged];
  for (const cand of dedupe(sensitiveNotes)) {
    if (cand.amplitude < minAmp) continue;
    const covered = acc.some((n) => Math.round(n.pitchMidi) === Math.round(cand.pitchMidi) && Math.abs(n.startTimeSeconds - cand.startTimeSeconds) < 0.07);
    if (!covered) acc.push(cand);
  }
  return acc.sort((a, b) => a.startTimeSeconds - b.startTimeSeconds || a.pitchMidi - b.pitchMidi);
}

const merged = mergeSensitive(strict, sensitive, 0.17);
console.log(`\n=== 合并后音符 ${merged.length} 个（时间ms | 音高 | 时值 | 幅度）===`);
const pitchName = (p) => { const n=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B']; const m=Math.round(p); return `${n[((m%12)+12)%12]}${Math.floor(m/12)-1}`; };
merged.forEach((n) => console.log(`${Math.round(n.startTimeSeconds*1000)}ms\t${pitchName(n.pitchMidi)}\t${n.durationSeconds.toFixed(2)}\t${n.amplitude.toFixed(2)}`));

// 音域/幅度统计
const pitches = merged.map((n) => Math.round(n.pitchMidi));
const amps = merged.map((n) => n.amplitude);
console.log(`\n=== 音域 ${Math.min(...pitches)}(${pitchName(Math.min(...pitches))}) ~ ${Math.max(...pitches)}(${pitchName(Math.max(...pitches))})，幅度 ${Math.min(...amps).toFixed(2)}~${Math.max(...amps).toFixed(2)} ===`);
console.log(`峰值内存 ${Math.round(process.memoryUsage().rss/1024/1024)}MB`);
process.exit(0);