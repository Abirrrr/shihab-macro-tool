import {
  DomainValidationError,
  type CompiledTextProjection,
  type RichBlock,
  type RichInlineNode,
  type RichMacroContent,
  type RichTextMarks,
} from './types';

const ALLOWED_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

export function validateSafeHref(rawHref: string): string {
  const trimmed = rawHref.trim();
  if (trimmed.length === 0) {
    throw new DomainValidationError(
      'invalid-link-url',
      'Link URL cannot be empty.',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new DomainValidationError(
      'invalid-link-url',
      `Invalid link URL: "${trimmed}".`,
    );
  }

  if (!ALLOWED_LINK_PROTOCOLS.has(parsed.protocol)) {
    throw new DomainValidationError(
      'unsafe-link-protocol',
      `Unsupported link protocol "${parsed.protocol}". Only http, https, and mailto are allowed.`,
    );
  }

  return trimmed;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function wrapMarksHtml(innerHtml: string, marks: RichTextMarks): string {
  let result = innerHtml;
  if (marks.italic) {
    result = `<em>${result}</em>`;
  }
  if (marks.bold) {
    result = `<strong>${result}</strong>`;
  }
  return result;
}

function compileInlinePlain(node: RichInlineNode): string {
  switch (node.type) {
    case 'text':
      return node.text;
    case 'hardBreak':
      return '\n';
    case 'link': {
      const safeHref = validateSafeHref(node.href);
      const label = node.text.trim();
      if (label.length === 0 || label === safeHref) {
        return safeHref;
      }
      return `${node.text} (${safeHref})`;
    }
  }
}

function compileInlineHtml(node: RichInlineNode): string {
  switch (node.type) {
    case 'text': {
      const escaped = escapeHtml(node.text).replaceAll('\n', '<br>');
      return wrapMarksHtml(escaped, node.marks);
    }
    case 'hardBreak':
      return '<br>';
    case 'link': {
      const safeHref = validateSafeHref(node.href);
      const escapedHref = escapeHtml(safeHref);
      const escapedText = escapeHtml(
        node.text.length > 0 ? node.text : safeHref,
      );
      const anchor = `<a href="${escapedHref}">${escapedText}</a>`;
      return wrapMarksHtml(anchor, node.marks);
    }
  }
}

function compileBlock(block: RichBlock): { plain: string; html: string } {
  if (block.type === 'paragraph') {
    const plain = block.content.map(compileInlinePlain).join('');
    const innerHtml = block.content.map(compileInlineHtml).join('');
    return {
      plain,
      html: `<p>${innerHtml.length > 0 ? innerHtml : '<br>'}</p>`,
    };
  }

  if (block.items.length === 0) {
    throw new DomainValidationError(
      'empty-list-block',
      'List block must contain at least one item.',
    );
  }

  const tag = block.listType === 'ordered' ? 'ol' : 'ul';
  const plainItems: string[] = [];
  const htmlItems: string[] = [];

  block.items.forEach((item, index) => {
    const itemPlain = item.content.map(compileInlinePlain).join('');
    const prefix = block.listType === 'ordered' ? `${index + 1}. ` : '- ';
    plainItems.push(`${prefix}${itemPlain}`);

    const itemHtml = item.content.map(compileInlineHtml).join('');
    htmlItems.push(`<li>${itemHtml}</li>`);
  });

  return {
    plain: plainItems.join('\n'),
    html: `<${tag}>${htmlItems.join('')}</${tag}>`,
  };
}

/**
 * Validates structured RichMacroContent and compiles deterministic
 * plainText + sanitized safeHtml projections at save time.
 */
export function compileRichContent(
  content: RichMacroContent,
): CompiledTextProjection {
  if (content.kind !== 'rich') {
    throw new DomainValidationError(
      'invalid-rich-content',
      'Expected structured rich content.',
    );
  }

  if (content.blocks.length === 0) {
    throw new DomainValidationError(
      'empty-rich-content',
      'Text macro content cannot be empty.',
    );
  }

  const compiledBlocks = content.blocks.map(compileBlock);
  const plainText = compiledBlocks.map((b) => b.plain).join('\n\n');

  if (plainText.trim().length === 0) {
    throw new DomainValidationError(
      'empty-rich-content',
      'Text macro must contain visible text.',
    );
  }

  const safeHtml = compiledBlocks.map((b) => b.html).join('');

  return {
    plainText,
    safeHtml,
  };
}

/**
 * Converts plain multiline text (e.g., clipboard Quick-Add or legacy plain snippets)
 * into canonical RichMacroContent paragraphs.
 */
export function plainTextToRichContent(rawText: string): RichMacroContent {
  const normalized = rawText.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  const paragraphStrings = normalized.split('\n\n');

  const blocks = paragraphStrings.map((paragraph) => {
    const lines = paragraph.split('\n');
    const nodes: RichInlineNode[] = [];

    lines.forEach((line, index) => {
      if (index > 0) {
        nodes.push({ type: 'hardBreak' });
      }
      if (line.length > 0) {
        nodes.push({
          type: 'text',
          text: line,
          marks: { bold: false, italic: false },
        });
      }
    });

    return {
      type: 'paragraph' as const,
      content: nodes,
    };
  });

  return {
    kind: 'rich',
    blocks,
  };
}
