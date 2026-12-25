import { describe, expect, it } from 'vitest';
import { compileRichContent } from '../../src/domain/macro/rich-compiler';
import {
  DomainValidationError,
  type RichMacroContent,
} from '../../src/domain/macro/types';
import {
  richContentToTiptapDocument,
  tiptapDocumentToRichContent,
} from '../../src/ui/editor/tiptap-document';

describe('Tiptap document <-> RichMacroContent adapter', () => {
  it('round-trips paragraphs, marks, safe links, and lists cleanly', () => {
    const source: RichMacroContent = {
      kind: 'rich',
      blocks: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Hello ',
              marks: { bold: true, italic: false },
            },
            {
              type: 'link',
              text: 'Docs',
              href: 'https://example.com/docs',
              marks: { bold: false, italic: true },
            },
          ],
        },
        {
          type: 'list',
          listType: 'unordered',
          items: [
            {
              content: [
                {
                  type: 'text',
                  text: 'First step',
                  marks: { bold: false, italic: false },
                },
              ],
            },
          ],
        },
      ],
    };

    const tiptapDoc = richContentToTiptapDocument(source);
    const roundTripped = tiptapDocumentToRichContent(tiptapDoc);

    expect(compileRichContent(roundTripped)).toEqual(
      compileRichContent(source),
    );
  });

  it('rejects nested lists and unsafe link URLs', () => {
    expect(() =>
      tiptapDocumentToRichContent({
        type: 'doc',
        content: [
          {
            type: 'bulletList',
            content: [
              {
                type: 'listItem',
                content: [
                  { type: 'paragraph', content: [{ type: 'text', text: 'A' }] },
                  {
                    type: 'bulletList',
                    content: [
                      {
                        type: 'listItem',
                        content: [
                          {
                            type: 'paragraph',
                            content: [{ type: 'text', text: 'Nested' }],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      }),
    ).toThrow(DomainValidationError);

    expect(() =>
      tiptapDocumentToRichContent({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'Bad link',
                marks: [
                  { type: 'link', attrs: { href: 'javascript:alert(1)' } },
                ],
              },
            ],
          },
        ],
      }),
    ).toThrow(DomainValidationError);
  });
});
