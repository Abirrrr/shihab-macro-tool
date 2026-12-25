import {
  inspectAndValidateImageBytes,
  type InspectedImageMetadata,
} from '../domain/macro/image-guards';
import { plainTextToRichContent } from '../domain/macro/rich-compiler';
import {
  DomainValidationError,
  type RichMacroContent,
} from '../domain/macro/types';

export interface QuickAddImageSnapshot {
  readonly kind: 'image';
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly metadata: InspectedImageMetadata;
  readonly suggestedTitle: string;
}

export interface QuickAddTextSnapshot {
  readonly kind: 'text';
  readonly richContent: RichMacroContent;
  readonly rawText: string;
  readonly suggestedTitle: string;
}

export interface QuickAddEmptySnapshot {
  readonly kind: 'empty';
  readonly reason: string;
}

export type QuickAddClipboardSnapshot =
  QuickAddImageSnapshot | QuickAddTextSnapshot | QuickAddEmptySnapshot;

export interface ClipboardItemLike {
  readonly types: readonly string[];
  getType(type: string): Promise<Blob>;
}

export interface ClipboardReaderLike {
  read?(): Promise<readonly ClipboardItemLike[]>;
  readText?(): Promise<string>;
}

const IMAGE_MIME_PREFERENCE = [
  'image/png',
  'image/webp',
  'image/jpeg',
] as const;

export function suggestTitleFromText(rawText: string): string {
  const firstLine =
    rawText
      .replaceAll('\r\n', '\n')
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? '';
  if (firstLine.length === 0) return '';
  return firstLine.length > 48
    ? `${firstLine.slice(0, 45).trimEnd()}...`
    : firstLine;
}

/**
 * Captures one clipboard snapshot with strict Image-over-Text precedence:
 * 1. If a supported image MIME is on the clipboard, validates its bytes and
 *    returns an Image Macro draft (lossless PNG kept bit-for-bit untouched).
 * 2. Otherwise converts plain text into structured RichMacroContent paragraphs.
 */
export async function captureSingleClipboardSnapshot(
  clipboard: ClipboardReaderLike | undefined,
): Promise<QuickAddClipboardSnapshot> {
  if (clipboard === undefined) {
    return {
      kind: 'empty',
      reason: 'Clipboard API is unavailable in this window.',
    };
  }

  if (typeof clipboard.read === 'function') {
    const items = await clipboard.read();

    // Pass 1: Image-over-Text precedence
    for (const item of items) {
      for (const mime of IMAGE_MIME_PREFERENCE) {
        if (!item.types.includes(mime)) continue;
        const blob = await item.getType(mime);
        const buffer = await blob.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        const metadata = inspectAndValidateImageBytes(bytes);
        return {
          kind: 'image',
          bytes,
          metadata,
          suggestedTitle: 'Screenshot Macro',
        };
      }
    }

    // Pass 2: Plain text fallback
    for (const item of items) {
      if (!item.types.includes('text/plain')) continue;
      const blob = await item.getType('text/plain');
      const rawText = await blob.text();
      if (rawText.trim().length > 0) {
        return {
          kind: 'text',
          rawText,
          richContent: plainTextToRichContent(rawText),
          suggestedTitle: suggestTitleFromText(rawText),
        };
      }
    }
  }

  if (typeof clipboard.readText === 'function') {
    const rawText = await clipboard.readText();
    if (rawText.trim().length > 0) {
      return {
        kind: 'text',
        rawText,
        richContent: plainTextToRichContent(rawText),
        suggestedTitle: suggestTitleFromText(rawText),
      };
    }
  }

  return {
    kind: 'empty',
    reason: 'Clipboard is empty or contains an unsupported format.',
  };
}

export function classifyPastedClipboardFallback(
  imageBytes: Uint8Array<ArrayBuffer> | null,
  plainText: string | null,
): QuickAddClipboardSnapshot {
  if (imageBytes !== null && imageBytes.byteLength > 0) {
    const metadata = inspectAndValidateImageBytes(imageBytes);
    return {
      kind: 'image',
      bytes: imageBytes,
      metadata,
      suggestedTitle: 'Screenshot Macro',
    };
  }

  if (plainText !== null && plainText.trim().length > 0) {
    return {
      kind: 'text',
      rawText: plainText,
      richContent: plainTextToRichContent(plainText),
      suggestedTitle: suggestTitleFromText(plainText),
    };
  }

  throw new DomainValidationError(
    'clipboard-empty',
    'Nothing supported was found in your paste. Copy text or a screenshot and try again.',
  );
}
