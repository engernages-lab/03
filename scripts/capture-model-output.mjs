// V2.0.1 快照抓取器：用 Basic Pitch（CPU）在 Node 里对合成段跑真实推理，
// 保存与生产完全一致的 strict/sensitive raw 事件 + 每段延迟/峰值内存，供评估 runner 使用。
//
// 关键点：
//   - 复用了与浏览器生产管线相同的模型文件（public/basic-pitch）、相同的
//     outputToNotesPoly 参数（strict 0.5/0.3/5/0.18，sensitive 0.42/0.26/4/0.15）。
//   - 生产代码里 extract() 在模型输出后做 duration>=0.05、pitch 33-98、amplitude>=min 过滤；
//     快照也套用同样过滤（不含 dedupe/merge/postprocess，那些属于 A/B/C 链，由评估核心做）。
//   - 不产生任何音符级后处理：快照 = 原始模型事件（严格/灵敏两遍）。
//
// 用法：node scripts/capture-model-output.mjs [domains...]
// 输出：datasets/model-output/<id>.json

import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SYNTH_MANIFEST = join(ROOT, 'datasets', 'synth', 'manifest.json');
const WAV_DIR = join(ROOT, 'datasets', 'synth', 'wav');
const OUT_DIR = join(ROOT, 'datasets', 'model-output');

const SAMPLE_RATE = 22050;

// 与生产 transcribe.ts 完全一致的统一处理（不重排、不后处理）
function normalizeEvents(events) {
  return events
    .filter(
      (note) =>
        Number.isFinite(note.startTimeSeconds) &&
        Number.isFinite(note.durationSeconds) &&
        note.startTimeSeconds >= 0 &&
        note.durationSeconds >= 0.05 &&
        note.pitchMidi >= 33 &&
        note.pitchMidi <= 98,
    )
    .map((note) => ({
      startTimeSeconds: note.startTimeSeconds,
      durationSeconds: note.durationSeconds,
      pitchMidi: note.pitchMidi,
      amplitude: Math.min(1, Math.max(0, note.amplitude)),
    }));
}

// 读取 16-bit PCM mono WAV（自己生成的文件，格式固定）
function readWavMono(path) {
  const buf = readFileSync(path);
  const channels = buf.readUInt16LE(22);
  if (channels !== 1) throw new Error(`${path}: expected mono, got ${channels}`);
  const sampleRate = buf.readUInt32LE(24);
  if (sampleRate !== SAMPLE_RATE) throw new Error(`${path}: expected ${SAMPLE_RATE}Hz, got ${sampleRate}`);
  // data chunk offset
  let offset = 12;
  let dataOffset = -1;
  let dataLen = 0;
  for (;;) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === 'data') {
      dataOffset = offset + 8;
      dataLen = size;
      break;
    }
    offset += 8 + size + (size % 2);
    if (offset + 8 > buf.length) throw new Error(`${path}: no data chunk`);
  }
  const samples = new Float32Array(dataLen / 2);
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = buf.readInt16LE(dataOffset + i * 2) / 32768;
  }
  return samples;
}

function peakRssMB() {
  return Math.round((process.memoryUsage().rss / 1024 / 1024) * 10) / 10;
}

const manifest = JSON.parse(readFileSync(SYNTH_MANIFEST, 'utf8'));

// ---- 加载模型（Node 下把 file:// fetch 换成本地文件读取）----
const modelDir = resolve(ROOT, 'public', 'basic-pitch');
globalThis.fetch = async (url, ..._rest) => {
  let u = String(url);
  if (u.startsWith('file://')) u = u.slice('file://'.length);
  const resolved = resolve(modelDir, u.replace(/^\//, ''));
  if (!existsSync(resolved)) throw new Error(`missing model file: ${resolved} (from ${String(url)})`);
  const body = readFileSync(resolved);
  const type = resolved.endsWith('.json') ? 'application/json' : 'application/octet-stream';
  return new Response(body, { status: 200, headers: { 'content-type': type } });
};

const tf = await import('@tensorflow/tfjs');
await tf.ready();
const bp = await import('@spotify/basic-pitch');

const modelUrl = 'file://' + join(modelDir, 'model.json').replace(/\\/g, '/');
const instance = new bp.BasicPitch(modelUrl);

mkdirSync(OUT_DIR, { recursive: true });
const ids = process.argv.slice(2);
const targets = ids.length
  ? manifest.segments.filter((s) => ids.includes(s.id))
  : manifest.segments;

let peakMem = peakRssMB();
for (const seg of targets) {
  const samples = readWavMono(join(WAV_DIR, `${seg.id}.wav`));
  const frames = [];
  const onsets = [];
  const contours = [];
  const t0 = performance.now();
  await instance.evaluateModel(
    samples,
    (frameBatch, onsetBatch, contourBatch) => {
      frames.push(...frameBatch);
      onsets.push(...onsetBatch);
      contours.push(...contourBatch);
    },
    () => {},
  );
  const inferenceMs = Math.round(performance.now() - t0);
  peakMem = Math.max(peakMem, peakRssMB());

  // 与生产完全相同的两遍提取（strict/sensitive threshold）
  const extract = (onsetThreshold, frameThreshold, minimumFrames, minimumAmplitude) => {
    const noteEvents = bp.outputToNotesPoly(
      frames,
      onsets,
      onsetThreshold,
      frameThreshold,
      minimumFrames,
      true,
      null,
      null,
      true,
    );
    const withBends = bp.addPitchBendsToNoteEvents(contours, noteEvents);
    const timed = bp.noteFramesToTime(withBends);
    return normalizeEvents(timed).filter((note) => note.amplitude >= minimumAmplitude);
  };

  const strict = extract(0.5, 0.3, 5, 0.18);
  const sensitive = extract(0.42, 0.26, 4, 0.15);

  const snapshot = {
    segmentId: seg.id,
    durationSeconds: seg.durationSeconds,
    sampleRate: SAMPLE_RATE,
    model: 'basic-pitch@' + (bp.VERSION ?? '1.0.1'),
    extractedAt: new Date().toISOString(),
    inferenceMs,
    peakMemMB: peakMem,
    strict,
    sensitive,
  };
  writeFileSync(join(OUT_DIR, `${seg.id}.json`), JSON.stringify(snapshot, null, 2) + '\n');
  console.log(
    `✓ ${seg.id}: ${strict.length} strict / ${sensitive.length} sensitive, ${inferenceMs}ms, peak ${peakMem}MB`,
  );
  await tf.dispose();
}

console.log('snapshots → datasets/model-output/');
process.exit(0);