import { DomainValidationError } from './types';

export type SupportedInputImageMime =
  | 'image/png'
  | 'image/jpeg'
  | 'image/webp';

export const MAX_ASSET_BYTES = 5 * 1024 * 1024; // 5 MiB
export const MAX_PROFILE_ASSETS_BYTES = 40 * 1024 * 1024; // 40 MiB
export const MAX_IMAGE_DIMENSION = 8192;
export const MAX_IMAGE_PIXELS = 16_777_216; // 16.77M pixels (64 MiB RGBA)

export interface InspectedImageMetadata {
  readonly mimeType: SupportedInputImageMime;
  readonly width: number;
  readonly height: number;
  readonly byteSize: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function hasPrefix(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] ?? 0) |
    ((bytes[offset + 1] ?? 0) << 8) |
    ((bytes[offset + 2] ?? 0) << 16)
  );
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) >>> 0) +
    ((bytes[offset + 1] ?? 0) << 16) +
    ((bytes[offset + 2] ?? 0) << 8) +
    (bytes[offset + 3] ?? 0)
  );
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i] ?? 0);
  }
  return out;
}

function parsePngDimensions(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 24 || readAscii(bytes, 12, 4) !== 'IHDR') {
    throw new DomainValidationError(
      'image-invalid',
      'PNG image is missing a valid IHDR header.',
    );
  }
  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);
  return { width, height };
}

function parseJpegDimensions(
  bytes: Uint8Array,
): { width: number; height: number } {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      throw new DomainValidationError(
        'image-invalid',
        'JPEG image contains an invalid marker stream.',
      );
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= bytes.length) break;

    const marker = bytes[offset] ?? 0;
    offset++;

    // Standalone markers without length
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (offset + 2 > bytes.length) break;

    const segmentLength = readUint16BE(bytes, offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.length) {
      throw new DomainValidationError(
        'image-invalid',
        'JPEG image segment is truncated.',
      );
    }

    const isSofMarker =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);

    if (isSofMarker) {
      if (segmentLength < 7) {
        throw new DomainValidationError(
          'image-invalid',
          'JPEG SOF header is truncated.',
        );
      }
      const height = readUint16BE(bytes, offset + 3);
      const width = readUint16BE(bytes, offset + 5);
      return { width, height };
    }

    offset += segmentLength;
  }

  throw new DomainValidationError(
    'image-invalid',
    'JPEG image is missing a Start-of-Frame dimension header.',
  );
}

function parseWebpDimensions(
  bytes: Uint8Array,
): { width: number; height: number } {
  if (bytes.length < 30 || readAscii(bytes, 8, 4) !== 'WEBP') {
    throw new DomainValidationError(
      'image-invalid',
      'WebP image header is invalid or truncated.',
    );
  }

  const chunkType = readAscii(bytes, 12, 4);

  if (chunkType === 'VP8X') {
    const flags = bytes[20] ?? 0;
    const isAnimated = (flags & 0x02) !== 0;
    if (isAnimated) {
      throw new DomainValidationError(
        'animated-webp',
        'Animated WebP images are not supported. Use a static image instead.',
      );
    }
    const width = readUint24LE(bytes, 24) + 1;
    const height = readUint24LE(bytes, 27) + 1;
    return { width, height };
  }

  if (chunkType === 'VP8 ') {
    if (
      bytes[23] !== 0x9d ||
      bytes[24] !== 0x01 ||
      bytes[25] !== 0x2a
    ) {
      throw new DomainValidationError(
        'image-invalid',
        'WebP VP8 keyframe signature is invalid.',
      );
    }
    const width = readUint16LE(bytes, 26) & 0x3fff;
    const height = readUint16LE(bytes, 28) & 0x3fff;
    return { width, height };
  }

  if (chunkType === 'VP8L') {
    if (bytes[20] !== 0x2f) {
      throw new DomainValidationError(
        'image-invalid',
        'WebP VP8L lossless signature is invalid.',
      );
    }
    const b0 = bytes[21] ?? 0;
    const b1 = bytes[22] ?? 0;
    const b2 = bytes[23] ?? 0;
    const b3 = bytes[24] ?? 0;
    const width = (b0 | ((b1 & 0x3f) << 8)) + 1;
    const height =
      (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10)) + 1;
    return { width, height };
  }

  throw new DomainValidationError(
    'image-invalid',
    `Unsupported WebP chunk format "${chunkType}".`,
  );
}

/**
 * Inspects raw image bytes before decoding to enforce format allowlist,
 * non-animated WebP, byte caps, dimension caps, and decoded pixel budget.
 */
export function inspectAndValidateImageBytes(
  bytes: Uint8Array,
): InspectedImageMetadata {
  if (bytes.byteLength === 0) {
    throw new DomainValidationError('image-invalid', 'Image data is empty.');
  }

  if (bytes.byteLength > MAX_ASSET_BYTES) {
    throw new DomainValidationError(
      'image-too-large',
      `Image exceeds the ${MAX_ASSET_BYTES / (1024 * 1024)} MiB per-macro limit.`,
    );
  }

  let mimeType: SupportedInputImageMime;
  let dimensions: { width: number; height: number };

  if (hasPrefix(bytes, PNG_SIGNATURE)) {
    mimeType = 'image/png';
    dimensions = parsePngDimensions(bytes);
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    mimeType = 'image/jpeg';
    dimensions = parseJpegDimensions(bytes);
  } else if (
    bytes.length >= 12 &&
    readAscii(bytes, 0, 4) === 'RIFF' &&
    readAscii(bytes, 8, 4) === 'WEBP'
  ) {
    mimeType = 'image/webp';
    dimensions = parseWebpDimensions(bytes);
  } else {
    throw new DomainValidationError(
      'image-unsupported-format',
      'Only PNG, JPEG, and static WebP images are supported.',
    );
  }

  const { width, height } = dimensions;
  if (width <= 0 || height <= 0) {
    throw new DomainValidationError(
      'image-invalid',
      'Image dimensions must be positive.',
    );
  }

  if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
    throw new DomainValidationError(
      'image-too-large',
      `Image dimensions (${width}x${height}) exceed the ${MAX_IMAGE_DIMENSION}x${MAX_IMAGE_DIMENSION} maximum.`,
    );
  }

  if (width * height > MAX_IMAGE_PIXELS) {
    throw new DomainValidationError(
      'image-too-large',
      `Image pixel count (${width * height}) exceeds the safe decode budget.`,
    );
  }

  return {
    mimeType,
    width,
    height,
    byteSize: bytes.byteLength,
  };
}
