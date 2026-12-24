import { describe, it, expect } from 'vitest';
import { crepeModelUrl, CREPE_SAMPLE_RATE, judgeCrepeQuality, resampleTo16k } from './crepeEngine';

// 只测纯函数/常量，不实际加载 onnxruntime（体积/网络，留给真实浏览器验证）。
describe('crepeEngine (pure parts)', () => {
  it('exposes the 16kHz CREPE sample rate', () => {
    expect(CREPE_SAMPLE_RATE).toBe(16000);
  });

  it('builds a local model URL for both variants', () => {
    // 在 jsdom 环境 document.baseURI 存在
    const tiny = crepeModelUrl('tiny');
    const full = crepeModelUrl('full');
    expect(tiny).toContain('crepe-tiny.onnx');
    expect(full).toContain('crepe-full.onnx');
  });

  it('resamples to 16kHz with correct length', () => {
    const src = new Float32Array(22050); // 1s @ 22.05kHz
    const out = resampleTo16k(src, 22050);
    expect(out.length).toBe(16000); // 1s @ 16kHz
  });

  it('resampleTo16k is passthrough at 16kHz', () => {
    const src = new Float32Array(16000);
    const out = resampleTo16k(src, 16000);
    expect(out.length).toBe(16000);
    expect(out).not.toBe(src); // 返回副本
  });
});

describe('judgeCrepeQuality', () => {
  const note = (pitch: number, conf: number) => ({
    startTimeSeconds: 0,
    durationSeconds: 0.1,
    pitchMidi: pitch,
    amplitude: conf,
  });

  it('judges a narrow-range, high-confidence result as monophonic', () => {
    const notes = [note(60, 0.8), note(62, 0.85), note(64, 0.9), note(65, 0.82)];
    const q = judgeCrepeQuality(notes);
    expect(q.monophonic).toBe(true);
    expect(q.pitchRangeSemitones).toBeLessThanOrEqual(5);
  });

  it('judges a wide-range (polyphonic jump) result as not monophonic', () => {
    // CREPE 在复音上会在多个八度间跳变，音域异常宽
    const notes = [note(24, 0.8), note(60, 0.7), note(87, 0.6), note(36, 0.5)];
    const q = judgeCrepeQuality(notes);
    expect(q.monophonic).toBe(false);
    expect(q.pitchRangeSemitones).toBeGreaterThan(48);
  });

  it('judges a low-confidence result as not monophonic', () => {
    const notes = [note(60, 0.4), note(62, 0.45), note(64, 0.42), note(65, 0.3)];
    const q = judgeCrepeQuality(notes);
    expect(q.monophonic).toBe(false);
    expect(q.lowConfidenceRatio).toBeGreaterThan(0.5);
  });
});