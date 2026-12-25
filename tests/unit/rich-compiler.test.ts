import { describe, expect, it } from 'vitest';
import {
  compileRichContent,
  plainTextToRichContent,
} from '../../src/domain/macro/rich-compiler';
import {
  DomainValidationError,
  type RichMacroContent,
} from '../../src/domain/macro/types';

describe('compileRichContent', () => {
  it('compiles paragraphs, marks, safe links, and lists deterministically', () => {
    const content: RichMacroContent = {
      kind: 'rich',
      blocks: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Hi there,',
              marks: { bold: true, italic: false },
            },
            { type: 'hardBreak' },
            {
              type: 'text',
              text: 'Check our ',
              marks: { bold: false, italic: false },
            },
            {
              type: 'link',
              text: 'Help Center',
              href: 'https://example.com/help',
              marks: { bold: false, italic: true },
            },
          ],
        },
        {
          type: 'list',
          listType: 'ordered',
          items: [
            {
              content: [
                {
                  type: 'text',
                  text: 'Open Settings',
                  marks: { bold: false, italic: false },
                },
              ],
            },
            {
              content: [
                {
                  type: 'text',
                  text: 'Click Save',
                  marks: { bold: true, italic: false },
                },
              ],
            },
          ],
        },
      ],
    };

    const result = compileRichContent(content);

    expect(result.plainText).toBe(
      'Hi there,\nCheck our Help Center (https://example.com/help)\n\n1. Open Settings\n2. Click Save',
    );
    expect(result.safeHtml).toBe(
      '<p><strong>Hi there,</strong><br>Check our <em><a href="https://example.com/help">Help Center</a></em></p><ol><li>Open Settings</li><li><strong>Click Save</strong></li></ol>',
    );
  });

  it('escapes HTML characters and rejects unsafe javascript: links', () => {
    const xssText = plainTextToRichContent('<script>alert("xss")</script>');
    const compiled = compileRichContent(xssText);
    expect(compiled.safeHtml).toBe(
      '<p>&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;</p>',
    );

    const badLink: RichMacroContent = {
      kind: 'rich',
      blocks: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'link',
              text: 'Click',
              href: 'javascript:alert(1)',
              marks: { bold: false, italic: false },
            },
          ],
        },
      ],
    };

    expect(() => compileRichContent(badLink)).toThrow(DomainValidationError);
  });

  it('rejects empty rich content', () => {
    expect(() => compileRichContent({ kind: 'rich', blocks: [] })).toThrow(
      DomainValidationError,
    );
  });
});
