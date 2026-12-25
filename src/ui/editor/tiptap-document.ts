import { validateSafeHref } from '../../domain/macro/rich-compiler';
import {
  DomainValidationError,
  type RichBlock,
  type RichInlineNode,
  type RichMacroContent,
} from '../../domain/macro/types';

export interface TiptapMark {
  readonly type: string;
  readonly attrs?: Readonly<Record<string, unknown>>;
}

export interface TiptapNode {
  readonly type?: string;
  readonly text?: string;
  readonly marks?: readonly TiptapMark[];
  readonly content?: readonly TiptapNode[];
}

export function createEmptyRichContent(): RichMacroContent {
  return {
    kind: 'rich',
    blocks: [{ type: 'paragraph', content: [] }],
  };
}

function inlineNodeToTiptap(node: RichInlineNode): TiptapNode[] {
  if (node.type === 'hardBreak') {
    return [{ type: 'hardBreak' }];
  }

  const marks: TiptapMark[] = [];
  if (node.marks.bold) marks.push({ type: 'bold' });
  if (node.marks.italic) marks.push({ type: 'italic' });
  if (node.type === 'link') {
    marks.push({ type: 'link', attrs: { href: node.href } });
  }

  const segments = node.text.split('\n');
  const output: TiptapNode[] = [];
  segments.forEach((segment, index) => {
    if (segment.length > 0) {
      output.push({
        type: 'text',
        text: segment,
        ...(marks.length > 0 ? { marks } : {}),
      });
    }
    if (index < segments.length - 1) {
      output.push({ type: 'hardBreak' });
    }
  });
  return output;
}

export function richContentToTiptapDocument(
  content: RichMacroContent,
): TiptapNode {
  return {
    type: 'doc',
    content: content.blocks.map((block): TiptapNode => {
      if (block.type === 'paragraph') {
        const inlineNodes = block.content.flatMap(inlineNodeToTiptap);
        return {
          type: 'paragraph',
          ...(inlineNodes.length > 0 ? { content: inlineNodes } : {}),
        };
      }

      return {
        type: block.listType === 'ordered' ? 'orderedList' : 'bulletList',
        content: block.items.map((item) => {
          const inlineNodes = item.content.flatMap(inlineNodeToTiptap);
          return {
            type: 'listItem',
            content: [
              {
                type: 'paragraph',
                ...(inlineNodes.length > 0 ? { content: inlineNodes } : {}),
              },
            ],
          };
        }),
      };
    }),
  };
}

function tiptapInlinesToDomain(
  nodes: readonly TiptapNode[] = [],
): RichInlineNode[] {
  const result: RichInlineNode[] = [];

  for (const node of nodes) {
    if (node.type === 'hardBreak') {
      result.push({ type: 'hardBreak' });
      continue;
    }

    if (node.type !== 'text' || typeof node.text !== 'string') {
      continue;
    }

    const marks = node.marks ?? [];
    const bold = marks.some((m) => m.type === 'bold');
    const italic = marks.some((m) => m.type === 'italic');
    const linkMark = marks.find((m) => m.type === 'link');

    if (linkMark !== undefined) {
      const rawHref = linkMark.attrs?.href;
      if (typeof rawHref !== 'string') {
        throw new DomainValidationError(
          'invalid-link-url',
          'Link is missing a valid URL.',
        );
      }
      const safeHref = validateSafeHref(rawHref);
      result.push({
        type: 'link',
        text: node.text,
        href: safeHref,
        marks: { bold, italic },
      });
    } else {
      result.push({
        type: 'text',
        text: node.text,
        marks: { bold, italic },
      });
    }
  }

  return result;
}

function tiptapListItemToInlines(item: TiptapNode): RichInlineNode[] {
  const children = item.content ?? [];
  const combined: RichInlineNode[] = [];

  children.forEach((child, index) => {
    if (child.type === 'paragraph') {
      if (index > 0 && combined.length > 0) {
        combined.push({ type: 'hardBreak' });
      }
      combined.push(...tiptapInlinesToDomain(child.content));
    } else if (child.type === 'bulletList' || child.type === 'orderedList') {
      throw new DomainValidationError(
        'nested-list-unsupported',
        'Nested lists are not supported in macros. Keep lists flat for clean pasting in support editors.',
      );
    }
  });

  return combined;
}

export function tiptapDocumentToRichContent(doc: TiptapNode): RichMacroContent {
  if (doc.type !== 'doc') {
    throw new DomainValidationError(
      'invalid-rich-content',
      'Unexpected rich editor document structure.',
    );
  }

  const blocks: RichBlock[] = [];

  for (const node of doc.content ?? []) {
    if (node.type === 'paragraph') {
      blocks.push({
        type: 'paragraph',
        content: tiptapInlinesToDomain(node.content),
      });
      continue;
    }

    if (node.type === 'bulletList' || node.type === 'orderedList') {
      const items = (node.content ?? [])
        .filter((child) => child.type === 'listItem')
        .map((item) => ({
          content: tiptapListItemToInlines(item),
        }));

      if (items.length > 0) {
        blocks.push({
          type: 'list',
          listType: node.type === 'orderedList' ? 'ordered' : 'unordered',
          items,
        });
      }
      continue;
    }

    // Fallback: flatten any unexpected block's text content safely as a paragraph
    if (node.content !== undefined && node.content.length > 0) {
      blocks.push({
        type: 'paragraph',
        content: tiptapInlinesToDomain(node.content),
      });
    }
  }

  return {
    kind: 'rich',
    blocks,
  };
}
