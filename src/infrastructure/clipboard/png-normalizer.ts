import type {
  NormalizedPngResult,
  PngNormalizer,
} from '../../application/macro-service';
import type { SupportedInputImageMime } from '../../domain/macro/image-guards';
import { DomainValidationError } from '../../domain/macro/types';

async function decodeAndEncodeViaCanvas(
  sourceBlob: Blob,
  expectedWidth: number,
  expectedHeight: number,
): Promise<NormalizedPngResult> {
  if (
    typeof createImageBitmap === 'function' &&
    typeof OffscreenCanvas !== 'undefined'
  ) {
    const bitmap = await createImageBitmap(sourceBlob, {
      premultiplyAlpha: 'none',
    });
    try {
      const width = bitmap.width || expectedWidth;
      const height = bitmap.height || expectedHeight;
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d', { alpha: true });
      if (ctx === null) {
        throw new DomainValidationError(
          'image-decode-failed',
          'Could not initialize 2D canvas context for PNG normalization.',
        );
      }
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(bitmap, 0, 0, width, height);
      const pngBlob = await canvas.convertToBlob({ type: 'image/png' });
      return {
        blob: pngBlob,
        byteSize: pngBlob.size,
        width,
        height,
      };
    } finally {
      bitmap.close();
    }
  }

  if (typeof document !== 'undefined') {
    const objectUrl = URL.createObjectURL(sourceBlob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () =>
          reject(
            new DomainValidationError(
              'image-decode-failed',
              'Browser failed to decode the selected image.',
            ),
          );
        element.src = objectUrl;
      });

      const width = img.naturalWidth || expectedWidth;
      const height = img.naturalHeight || expectedHeight;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { alpha: true });
      if (ctx === null) {
        throw new DomainValidationError(
          'image-decode-failed',
          'Could not initialize canvas context for PNG normalization.',
        );
      }
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0, width, height);

      const pngBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob === null) {
            reject(
              new DomainValidationError(
                'image-decode-failed',
                'Failed to encode normalized PNG image.',
              ),
            );
            return;
          }
          resolve(blob);
        }, 'image/png');
      });

      return {
        blob: pngBlob,
        byteSize: pngBlob.size,
        width,
        height,
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  throw new DomainValidationError(
    'image-decode-failed',
    'Image normalization is unavailable in this environment.',
  );
}

/**
 * Normalizes JPEG and static WebP bytes into 1:1 full-resolution lossless PNG
 * at save time (PNG inputs bypass this entirely and preserve exact original bytes).
 */
export class BrowserPngNormalizer implements PngNormalizer {
  async normalizeToPng(input: {
    readonly bytes: Uint8Array;
    readonly mimeType: SupportedInputImageMime;
    readonly width: number;
    readonly height: number;
  }): Promise<NormalizedPngResult> {
    const safeBytes = new Uint8Array(input.bytes);
    const sourceBlob = new Blob([safeBytes], { type: input.mimeType });
    return decodeAndEncodeViaCanvas(sourceBlob, input.width, input.height);
  }
}
