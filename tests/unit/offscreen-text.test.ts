// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { copyTextRepresentations } from '../../src/infrastructure/clipboard/offscreen-text';

describe('offscreen copyTextRepresentations', () => {
  it('writes exact text/plain and text/html via offscreen copy handler', () => {
    const written = new Map<string, string>();
    const originalExecCommand = document.execCommand;
    document.execCommand = (commandId: string) => {
      if (commandId !== 'copy') return false;
      const ev = new Event('copy', { cancelable: true }) as Event & {
        clipboardData: { setData: (type: string, data: string) => void };
      };
      ev.clipboardData = {
        setData(type: string, data: string) {
          written.set(type, data);
        },
      };
      document.dispatchEvent(ev);
      return true;
    };

    try {
      const failure = copyTextRepresentations(document, {
        plainText: 'Hello',
        safeHtml: '<p><strong>Hello</strong></p>',
      });
      expect(failure).toBeUndefined();
      expect(written.get('text/plain')).toBe('Hello');
      expect(written.get('text/html')).toBe('<p><strong>Hello</strong></p>');
    } finally {
      document.execCommand = originalExecCommand;
    }
  });
});
