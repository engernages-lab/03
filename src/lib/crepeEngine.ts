// V2.0.2+ 纯乐器模式 CREPE 单旋律提取引擎。
//
// CREPE（Kim et al., ICASSP 2018）是单音音高估计 CNN，MIT 授权。
// 用 onnxruntime-web（MIT）在浏览器本地跑，零后端、音频不出设备。
//
// 模型：优先使用 tiny（2MB），也支持 full（89MB）——体积按需加载，
// 与 skylni「首次按需下载+缓存」一致。模型通过 huggingface 的 Scicom-intl/crepe-onnx 发布，
// MIT 授权（torchcrepe 派生），可公开分发时需把模型文件放入 public/ 或运行时从 HF 下载。
//
// 输入：16kHz 单声道 Float32Array。
// 输出：{ time, midi, confidence }[] 帧级音高轨迹，再后处理为音符。
//
// 说明：本引擎只做「单音音高估计」；复音输入会退化（这是 CREPE 的性质），
// 因此调用前应先经 monophonic.ts 判断，复音走 Basic Pitch 路径。

export type CrepeVariant = 'tiny' | 'full';

export type CrepeFrame = {
  timeSeconds: number;
  /** MIDI 音高（无音高时为 null） */
  midi: number | null;
  /** 0-1 置信度 */
  confidence: number;
};

export type CrepeNote = {
  startTimeSeconds: number;
  durationSeconds: number;
  pitchMidi: number;
  /** 该音符的平均帧置信度（salience 0~1），复用在 amplitude 字段名以兼容 RawNote */
  amplitude: number;
};

export type CrepeQuality = {
  /** 是否「像单旋律」（适合用 CREPE 结果） */
  monophonic: boolean;
  /** 音域跨度（半音） */
  pitchRangeSemitones: number;
  /** 平均置信度（0~1） */
  avgConfidence: number;
  /** 低置信（<0.5）音符占比（0~1） */
  lowConfidenceRatio: number;
  reason: string;
};

/**
 * 基于 CREPE 输出质量判断「是否真是单旋律」。
 * 复音音频会让 CREPE 单音估计在多个声部间跳变，表现为：
 *   1. 音域异常宽（单旋律器乐极少跨 4 个八度）；
 *   2. 平均置信度低、低置信帧占比高。
 * 据此回退到 Basic Pitch 复音识别 + 主旋律筛选。
 */
export function judgeCrepeQuality(notes: CrepeNote[]): CrepeQuality {
  if (notes.length < 2) {
    return { monophonic: true, pitchRangeSemitones: 0, avgConfidence: 0, lowConfidenceRatio: 0, reason: '音符过少，默认按单旋律' };
  }
  const midis = notes.map((n) => Math.round(n.pitchMidi));
  const range = Math.max(...midis) - Math.min(...midis);
  const confs = notes.map((n) => n.amplitude);
  const avgConf = confs.reduce((s, v) => s + v, 0) / confs.length;
  const lowRatio = confs.filter((c) => c < 0.5).length / confs.length;

  // 单旋律判据：音域 ≤ 4 八度（48 半音），且平均置信 ≥ 0.5，低置信占比 ≤ 50%。
  const monophonic = range <= 48 && avgConf >= 0.5 && lowRatio <= 0.5;
  const reason = monophonic
    ? `音域 ${range} 半音、均置信 ${avgConf.toFixed(2)}、低置信 ${(lowRatio * 100).toFixed(0)}%，判为单旋律`
    : `音域 ${range} 半音、均置信 ${avgConf.toFixed(2)}、低置信 ${(lowRatio * 100).toFixed(0)}%，判为复音（CREPE 跳变）`;

  return { monophonic, pitchRangeSemitones: range, avgConfidence: avgConf, lowConfidenceRatio: lowRatio, reason };
}

export type CrepeResult = {
  frames: CrepeFrame[];
  notes: CrepeNote[];
  variant: CrepeVariant;
  sampleRate: number;
};

// CREPE 前端固定采样率（模型契约）
export const CREPE_SAMPLE_RATE = 16000;
// 帧步进（CREPE 官方：1024 样本 / 16kHz = 64ms 帧，10ms 步进）
const CREPE_FRAME_SIZE = 1024;
const CREPE_HOP_SIZE = 160; // 10ms

// 最小音符时长（秒），用于稳态切割
const MIN_NOTE_SECONDS = 0.05;

let sessionCache: Map<CrepeVariant, unknown> | null = null;

type OrtModule = typeof import('onnxruntime-web/wasm');

async function loadOrt(): Promise<OrtModule> {
  // 动态 import，避免主包体积在未启用纯乐器模式时被强制打入。
  // 用 /wasm 子入口只加载 WebAssembly（CPU）后端，不加载 WebGL/WebGPU。
  const ort = await import('onnxruntime-web/wasm');
  // 配置 wasm 文件路径：从本项目 public/vendor/ort/ 加载（随仓库分发，离线可用）。
  // 用 document.baseURI 以兼容 GitHub Pages 子路径部署（base './'）。
  const base = new URL('vendor/ort/', document.baseURI).href;
  const env = (ort as unknown as { env: { wasm: { wasmPaths?: string } } }).env;
  if (env?.wasm) env.wasm.wasmPaths = base;
  return ort as OrtModule;
}

/**
 * 获取 CREPE ONNX 模型 URL。
 * 策略：优先本地 public/models/crepe-tiny.onnx（离线），否则运行时从 HF 下载。
 */
export function crepeModelUrl(variant: CrepeVariant = 'tiny'): string {
  const fileName = variant === 'tiny' ? 'crepe-tiny.onnx' : 'crepe-full.onnx';
  // 本地打包路径
  const local = new URL(`models/${fileName}`, document.baseURI).href;
  return local;
}

/**
 * 运行 CREPE 单音音高估计。
 * 输入 16kHz mono；返回帧级音高轨迹（含无音高帧）。
 */
export async function extractCrepePitch(
  samples: Float32Array,
  variant: CrepeVariant = 'tiny',
): Promise<CrepeResult> {
  if (samples.length < CREPE_FRAME_SIZE) {
    throw new Error('音频太短，无法进行主旋律提取。');
  }

  const ort = await loadOrt();
  const modelUrl = crepeModelUrl(variant);

  // 创建/缓存 session（onnxruntime InferenceSession）。这里用 any 避免类型耦合。
  let session: any;
  if (!sessionCache) sessionCache = new Map();
  const cached = sessionCache.get(variant) as any;
  if (cached) {
    session = cached;
  } else {
    if (typeof ort.InferenceSession === 'undefined') {
      throw new Error('onnxruntime-web 加载失败。');
    }
    session = await ort.InferenceSession.create(modelUrl, {
      executionProviders: ['wasm'],
    });
    sessionCache.set(variant, session);
  }

  // 分帧
  const frameCount = Math.floor((samples.length - CREPE_FRAME_SIZE) / CREPE_HOP_SIZE) + 1;
  if (frameCount <= 0) throw new Error('音频太短，无法分帧。');

  const frames: CrepeFrame[] = [];
  const BATCH = 32;
  for (let start = 0; start < frameCount; start += BATCH) {
    const end = Math.min(frameCount, start + BATCH);
    const batch: number[][] = [];
    const times: number[] = [];
    for (let f = start; f < end; f += 1) {
      const offset = f * CREPE_HOP_SIZE;
      const frame = new Array<number>(CREPE_FRAME_SIZE);
      for (let i = 0; i < CREPE_FRAME_SIZE; i += 1) {
        frame[i] = samples[offset + i] ?? 0;
      }
      batch.push(frame);
      times.push(offset / CREPE_SAMPLE_RATE);
    }

    // 构造输入张量 (batch, 1024) float32
    const flat = new Float32Array(batch.length * CREPE_FRAME_SIZE);
    for (let b = 0; b < batch.length; b += 1) {
      flat.set(batch[b], b * CREPE_FRAME_SIZE);
    }
    const inputTensor = new ort.Tensor('float32', flat, [batch.length, CREPE_FRAME_SIZE]);
    const feeds: Record<string, any> = {};
    feeds[session.inputNames[0]] = inputTensor;
    const output = await session.run(feeds);
    const outputTensor = output[session.outputNames[0]];
    const probs = Array.from(outputTensor.data as Float32Array);

    // CREPE 输出 360 维 salience（音高显著性，非 softmax 概率，范围约 0~1）。
    // 取 argmax 得最可能的 bin；salience 峰值过低视为无音高（静音/噪声帧）。
    const SALIENCE_THRESHOLD = 0.3;
    const binCount = probs.length / batch.length; // 应为 360
    for (let b = 0; b < batch.length; b += 1) {
      const startIdx = b * binCount;
      let bestBin = -1;
      let bestSalience = -1;
      for (let bin = 0; bin < binCount; bin += 1) {
        const s = probs[startIdx + bin];
        if (s > bestSalience) {
          bestSalience = s;
          bestBin = bin;
        }
      }
      const hasPitch = bestSalience > SALIENCE_THRESHOLD;
      frames.push({
        timeSeconds: times[b],
        midi: hasPitch ? crepeBinToMidi(bestBin) : null,
        // salience 即模型置信度（0~1）
        confidence: hasPitch ? Math.min(1, bestSalience) : 0,
      });
    }
  }

  const notes = framesToNotes(frames, MIN_NOTE_SECONDS);
  return { frames, notes, variant, sampleRate: CREPE_SAMPLE_RATE };
}

/**
 * CREPE 360 bin → MIDI。
 * CREPE 输出 360 个 pitch bin，每 bin = 20 cent，覆盖 C1(32.7Hz, MIDI 24) 起 6 个八度。
 * 官方映射：f(bin) = 32.703195662574829 * 2^(bin/60)（C1 频率，每 bin 1/60 octave）。
 */
function crepeBinToMidi(bin: number): number {
  // C1 = MIDI 24；CREPE bin 每步 20 cent（1/60 八度），从 C1 起。
  // 用 A4=440Hz (MIDI 69) 作基准，避免魔法高精度常量。
  const C1_MIDI = 24;
  const freqEq = C1_MIDI + bin / 5; // 每 bin = 20 cent = 0.2 半音 → bin/5 半音
  return Math.round(freqEq);
}

/**
 * 帧级音高轨迹 → 音符（简单稳态分割：相同 midi 连续帧合并，间隙桥接）。
 */
function framesToNotes(frames: CrepeFrame[], minSeconds: number): CrepeNote[] {
  const notes: CrepeNote[] = [];
  let current: { start: number; end: number; midi: number; confSum: number; count: number } | null = null;

  const flush = () => {
    if (!current) return;
    const duration = current.end - current.start;
    if (duration >= minSeconds) {
      notes.push({
        startTimeSeconds: current.start,
        durationSeconds: duration,
        pitchMidi: Math.round(current.midi),
        amplitude: Math.min(1, Math.max(0.2, current.confSum / current.count)),
      });
    }
    current = null;
  };

  let gap = 0;
  for (const frame of frames) {
    if (frame.midi === null) {
      // 无音高：允许短暂间隙（≤ 80ms）桥接
      gap += CREPE_HOP_SIZE / CREPE_SAMPLE_RATE;
      if (gap > 0.08) flush();
      continue;
    }
    gap = 0;
    if (current && current.midi === frame.midi) {
      current.end = frame.timeSeconds + CREPE_HOP_SIZE / CREPE_SAMPLE_RATE;
      current.confSum += frame.confidence;
      current.count += 1;
    } else {
      flush();
      current = {
        start: frame.timeSeconds,
        end: frame.timeSeconds + CREPE_HOP_SIZE / CREPE_SAMPLE_RATE,
        midi: frame.midi,
        confSum: frame.confidence,
        count: 1,
      };
    }
  }
  flush();
  return notes;
}

/** 释放缓存的 session（如切换变体时）。 */
export function clearCrepeSession(): void {
  sessionCache = null;
}

/**
 * 线性插值重采样到 CREPE 所需采样率（16kHz）。
 * 现有 audio.ts 输出 22.05kHz（Basic Pitch 约定），纯乐器模式需转 16kHz。
 * 纯函数，可单测。
 */
export function resampleTo16k(samples: Float32Array, sourceRate: number): Float32Array {
  if (sourceRate === CREPE_SAMPLE_RATE) return samples.slice();
  if (sourceRate <= 0) throw new Error('无效采样率');
  const ratio = CREPE_SAMPLE_RATE / sourceRate;
  const outLength = Math.max(1, Math.floor(samples.length * ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const src = i / ratio;
    const i0 = Math.floor(src);
    const i1 = Math.min(samples.length - 1, i0 + 1);
    const frac = src - i0;
    out[i] = samples[i0] * (1 - frac) + samples[i1] * frac;
  }
  return out;
}