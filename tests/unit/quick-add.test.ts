import { describe, expect, it } from 'vitest';
import {
  captureSingleClipboardSnapshot,
  suggestTitleFromText,
  type ClipboardReaderLike,
} from '../../src/application/quick-add-service';

function makeMinimalPngBytes(
  width = 120,
  height = 80,
): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(24));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes[11] = 13;
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

describe('Milestone 5 — Quick-Add Clipboard Snapshot Classification', () => {
  it('enforces Image-over-Text precedence when clipboard has both image and text', async () => {
    const pngBytes = makeMinimalPngBytes(320, 200);
    const reader: ClipboardReaderLike = {
      async read() {
        return [
          {
            types: ['text/plain', 'image/png'],
            async getType(type) {
              if (type === 'image/png') {
                return new Blob([pngBytes], { type: 'image/png' });
              }
              return new Blob(['Fallback text'], { type: 'text/plain' });
            },
          },
        ];
      },
    };

    const snapshot = await captureSingleClipboardSnapshot(reader);
    expect(snapshot.kind).toBe('image');
    if (snapshot.kind === 'image') {
      expect(snapshot.metadata.width).toBe(320);
      expect(snapshot.metadata.height).toBe(200);
      expect(snapshot.bytes).toEqual(pngBytes);
    }
  });

  it('converts multiline clipboard text into structured rich paragraphs', async () => {
    const reader: ClipboardReaderLike = {
      async read() {
        return [
          {
            types: ['text/plain'],
            async getType() {
              return new Blob(['Hello merchant\n\nYour order is ready.'], {
                type: 'text/plain',
              });
            },
          },
        ];
      },
    };

    const snapshot = await captureSingleClipboardSnapshot(reader);
    expect(snapshot.kind).toBe('text');
    if (snapshot.kind === 'text') {
      expect(snapshot.suggestedTitle).toBe('Hello merchant');
      expect(snapshot.richContent.blocks).toHaveLength(2);
    }
  });

  it('suggests concise titles from long first lines', () => {
    const longLine =
      'This is a very long greeting line that should be truncated cleanly for title suggestion';
    expect(suggestTitleFromText(longLine).length).toBeLessThanOrEqual(48);
  });
});
