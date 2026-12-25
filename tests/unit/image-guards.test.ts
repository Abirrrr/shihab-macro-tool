import { describe, expect, it } from 'vitest';
import {
  inspectAndValidateImageBytes,
  MAX_ASSET_BYTES,
} from '../../src/domain/macro/image-guards';
import { DomainValidationError } from '../../src/domain/macro/types';

function makeMinimalPng(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  // IHDR length = 13
  bytes[11] = 13;
  // IHDR chunk type
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function makeMinimalWebpVp8x(
  width: number,
  height: number,
  animated: boolean,
): Uint8Array {
  const bytes = new Uint8Array(30);
  // RIFF....WEBP
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  bytes.set([0x57, 0x45, 0x42, 0x50], 8);
  // VP8X
  bytes.set([0x56, 0x50, 0x38, 0x58], 12);
  bytes[20] = animated ? 0x02 : 0x00;
  const w = width - 1;
  const h = height - 1;
  bytes[24] = w & 0xff;
  bytes[25] = (w >> 8) & 0xff;
  bytes[26] = (w >> 16) & 0xff;
  bytes[27] = h & 0xff;
  bytes[28] = (h >> 8) & 0xff;
  bytes[29] = (h >> 16) & 0xff;
  return bytes;
}

describe('inspectAndValidateImageBytes', () => {
  it('accepts a valid PNG and parses dimensions', () => {
    const png = makeMinimalPng(640, 480);
    expect(inspectAndValidateImageBytes(png)).toEqual({
      mimeType: 'image/png',
      width: 640,
      height: 480,
      byteSize: 24,
    });
  });

  it('accepts static VP8X WebP and rejects animated WebP', () => {
    const staticWebp = makeMinimalWebpVp8x(320, 200, false);
    expect(inspectAndValidateImageBytes(staticWebp)).toEqual({
      mimeType: 'image/webp',
      width: 320,
      height: 200,
      byteSize: 30,
    });

    const animatedWebp = makeMinimalWebpVp8x(320, 200, true);
    expect(() => inspectAndValidateImageBytes(animatedWebp)).toThrow(
      DomainValidationError,
    );
  });

  it('rejects oversized dimensions, oversized bytes, and unknown formats', () => {
    expect(() =>
      inspectAndValidateImageBytes(makeMinimalPng(9000, 100)),
    ).toThrow(DomainValidationError);

    const tooManyPixels = makeMinimalPng(5000, 5000); // 25M > 16.77M
    expect(() => inspectAndValidateImageBytes(tooManyPixels)).toThrow(
      DomainValidationError,
    );

    const huge = new Uint8Array(MAX_ASSET_BYTES + 1);
    expect(() => inspectAndValidateImageBytes(huge)).toThrow(
      DomainValidationError,
    );

    expect(() =>
      inspectAndValidateImageBytes(new Uint8Array([1, 2, 3, 4])),
    ).toThrow(DomainValidationError);
  });
});
