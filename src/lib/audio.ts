import {
  MAX_DURATION_SECONDS,
  MAX_FILE_MB,
} from './constants';
import { encryptedMusicLabel, formatFileSize, isProbablySupportedAudio } from './format';

export type DecodedAudio = {
  /** Mono, 22.05 kHz samples ready for Basic Pitch. */
  samples: Float32Array;
  durationSeconds: number;
  originalSampleRate: number;
  channels: number;
  waveform: number[];
};

const MODEL_SAMPLE_RATE = 22050;
const WAVEFORM_BUCKETS = 160;

/**
 * Mix decoded channels to mono while avoiding phase-cancellation damage.
 *
 * A plain average is ideal for correlated stereo, but an anti-phase pair
 * (common with some dual-mono / phase-inverted recordings) can cancel almost
 * completely. In that case keep the louder channel instead, so Basic Pitch
 * still receives a usable signal. This is a pure function so it is testable
 * without a browser AudioContext.
 */
export function mixChannelsToMono(channels: Float32Array[]): Float32Array {
  if (!channels.length) return new Float32Array(0);
  if (channels.length === 1) return channels[0].slice();
  const length = Math.min(...channels.map((channel) => channel.length));
  const mixed = new Float32Array(length);
  let monoEnergy = 0;
  let leftEnergy = 0;
  let rightEnergy = 0;
  let dot = 0;
  for (let index = 0; index < length; index += 1) {
    let sum = 0;
    for (const channel of channels) sum += channel[index];
    const value = sum / channels.length;
    mixed[index] = value;
    monoEnergy += value * value;
    if (channels.length >= 2) {
      const left = channels[0][index];
      const right = channels[1][index];
      leftEnergy += left * left;
      rightEnergy += right * right;
      dot += left * right;
    }
  }
  if (channels.length >= 2 && leftEnergy > 0 && rightEnergy > 0) {
    const correlation = dot / Math.sqrt(leftEnergy * rightEnergy);
    const bestChannelEnergy = Math.max(leftEnergy, rightEnergy) / length;
    const mixedEnergy = monoEnergy / length;
    // Negative correlation + a large energy loss means the average cancelled
    // real content; retain the stronger channel instead of losing notes.
    if (correlation < -0.35 && mixedEnergy < bestChannelEnergy * 0.6) {
      const loudIndex = leftEnergy >= rightEnergy ? 0 : 1;
      return channels[loudIndex].slice(0, length);
    }
  }
  return mixed;
}

function makeWaveform(mono: Float32Array, buckets: number): number[] {
  const result = new Array<number>(buckets).fill(0);
  if (!mono.length) return result;
  const bucketSize = mono.length / buckets;
  for (let bucket = 0; bucket < buckets; bucket += 1) {
    const start = Math.floor(bucket * bucketSize);
    const end = Math.min(mono.length, Math.ceil((bucket + 1) * bucketSize));
    let peak = 0;
    // Sampling every few samples is enough for a visual waveform and keeps
    // long recordings fast to draw.
    const stride = Math.max(1, Math.floor((end - start) / 96));
    for (let index = start; index < end; index += stride) {
      const value = Math.abs(mono[index]);
      if (value > peak) peak = value;
    }
    result[bucket] = peak;
  }
  const loudest = Math.max(...result, 1e-6);
  return result.map((peak) => Math.round((peak / loudest) * 100) / 100);
}

/**
 * Decode any container/codec the browser supports, mix to mono, and resample
 * to the 22.05 kHz input expected by Basic Pitch. Everything stays in this
 * browser tab; no audio bytes leave the device.
 */
export async function decodeAudioFile(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<DecodedAudio> {
  if (!file.size) throw new Error('这个文件是空的，请重新选择。');
  if (file.size > MAX_FILE_MB * 1024 * 1024) {
    throw new Error(`文件有 ${formatFileSize(file.size)}，超过 ${MAX_FILE_MB} MB 上限。请先压缩或截取要扒谱的片段。`);
  }
  const encrypted = encryptedMusicLabel(file.name);
  if (encrypted) {
    throw new Error(
      `检测到 ${encrypted}，浏览器无法解码这种受保护的缓存。请先在音乐 App 内把你有权使用的歌曲导出为普通 MP3 / WAV / M4A，再回到这里选择；本工具不支持绕过版权保护。`,
    );
  }
  if (!isProbablySupportedAudio(file)) {
    throw new Error('这不是受支持的音频格式。请选择 MP3 / WAV / M4A / AAC / OGG / OPUS / FLAC / MP4 文件。');
  }

  onProgress?.(4);
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    throw new Error('读取文件失败，请确认文件仍然存在并且可读。');
  }

  const AudioContextClass: typeof AudioContext | undefined =
    window.AudioContext ??
    (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) {
    throw new Error('当前浏览器不支持 Web Audio，无法在本机解码音频。请使用最新版 Chrome、Edge 或 Safari。');
  }

  let context: AudioContext | null = null;
  try {
    onProgress?.(12);
    context = new AudioContextClass();
    let buffer: AudioBuffer;
    try {
      // decodeAudioData detaches the input buffer in some browsers, so pass a
      // fresh copy and keep our own bytes untouched.
      buffer = await context.decodeAudioData(bytes.slice(0));
    } catch {
      throw new Error('浏览器无法解码这个文件：它可能使用了不支持的编码，或文件已损坏。请转成 MP3 / WAV 后重试。');
    }

    const durationSeconds = buffer.duration;
    if (!Number.isFinite(durationSeconds) || durationSeconds < 0.2) {
      throw new Error('音频太短了（不到 0.2 秒），无法扒出乐谱。');
    }
    if (durationSeconds > MAX_DURATION_SECONDS) {
      const minutes = Math.max(1, Math.floor(durationSeconds / 60));
      throw new Error(`音频有 ${minutes} 分钟，超过目前 ${Math.round(MAX_DURATION_SECONDS / 60)} 分钟的上限。请截取要扒谱的片段再上传。`);
    }

    onProgress?.(22);
    const channelData: Float32Array[] = [];
    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
      channelData.push(buffer.getChannelData(channel));
    }
    const mono = new Float32Array(mixChannelsToMono(channelData));

    let energy = 0;
    let peak = 0;
    for (let index = 0; index < mono.length; index += 1) {
      const value = mono[index];
      energy += value * value;
      const absolute = Math.abs(value);
      if (absolute > peak) peak = absolute;
    }
    const rms = Math.sqrt(energy / Math.max(1, mono.length));
    if (rms < 0.0006 || peak < 0.01) {
      throw new Error('这段音频几乎是静音的，听不到可识别的旋律。请换一段声音更清晰的音频。');
    }

    const waveform = makeWaveform(mono, WAVEFORM_BUCKETS);
    onProgress?.(32);

    try {
      const sourceBuffer = context.createBuffer(1, mono.length, buffer.sampleRate);
      sourceBuffer.copyToChannel(mono, 0);
      const targetLength = Math.max(1, Math.ceil(durationSeconds * MODEL_SAMPLE_RATE));
      const offline = new OfflineAudioContext(1, targetLength, MODEL_SAMPLE_RATE);
      const source = offline.createBufferSource();
      source.buffer = sourceBuffer;
      source.connect(offline.destination);
      source.start(0);
      const rendered = await offline.startRendering();
      onProgress?.(100);
      return {
        samples: rendered.getChannelData(0).slice(),
        durationSeconds,
        originalSampleRate: buffer.sampleRate,
        channels: buffer.numberOfChannels,
        waveform,
      };
    } catch {
      throw new Error('音频重采样失败，可能是设备内存不足。请截短音频后重试。');
    }
  } finally {
    if (context) {
      context.close().catch(() => {
        // Closing an already-closed context is harmless.
      });
    }
  }
}
