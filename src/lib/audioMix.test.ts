import { describe, expect, it } from 'vitest';
import { mixChannelsToMono } from './audio';

function tone(frequency: number, seconds = 0.1, rate = 8000): Float32Array {
  const length = Math.floor(seconds * rate);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    out[i] = Math.sin(2 * Math.PI * frequency * (i / rate));
  }
  return out;
}

describe('mixChannelsToMono', () => {
  it('keeps the stronger channel when stereo channels cancel by phase', () => {
    const left = tone(440);
    const right = left.map((value) => -value);
    const mixed = mixChannelsToMono([left, right]);
    expect(mixed.length).toBe(left.length);
    let peak = 0;
    for (const value of mixed) peak = Math.max(peak, Math.abs(value));
    expect(peak).toBeGreaterThan(0.9);
    expect(mixed[100]).toBeCloseTo(left[100], 5);
  });

  it('averages normal in-phase stereo channels', () => {
    const left = tone(330);
    const right = tone(330).map((value, index) => value + left[index] * 0.5);
    const mixed = mixChannelsToMono([left, right]);
    expect(mixed[250]).toBeCloseTo((left[250] + right[250]) / 2, 6);
  });

  it('returns a copy for mono input without sharing the source array', () => {
    const mono = tone(220);
    const mixed = mixChannelsToMono([mono]);
    expect(mixed[10]).toBeCloseTo(mono[10], 6);
    expect(mixed).not.toBe(mono);
    expect(mixChannelsToMono([]).length).toBe(0);
  });
});
