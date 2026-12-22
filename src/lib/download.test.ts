import { describe, expect, it } from 'vitest';
import { bytesToArrayBuffer, hasUtf16LeBom } from './download';

describe('download helpers', () => {
  it('recognises the UTF-16LE BOM used by SkyStudio files', () => {
    expect(hasUtf16LeBom(new Uint8Array([0xff, 0xfe, 0x61, 0x00]))).toBe(true);
    expect(hasUtf16LeBom(new Uint8Array([0xfe, 0xff, 0x00, 0x61]))).toBe(false);
    expect(hasUtf16LeBom(new Uint8Array([0xff]))).toBe(false);
  });

  it('copies only the visible window of a Uint8Array', () => {
    const bytes = new Uint8Array([9, 9, 1, 2, 3, 9]);
    const view = bytes.subarray(2, 5);
    const buffer = bytesToArrayBuffer(view);
    expect(Array.from(new Uint8Array(buffer))).toEqual([1, 2, 3]);
    expect(buffer.byteLength).toBe(3);
  });
});
