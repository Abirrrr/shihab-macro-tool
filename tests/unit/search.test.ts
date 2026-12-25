import { describe, expect, it } from 'vitest';
import {
  compileRichContent,
  plainTextToRichContent,
} from '../../src/domain/macro/rich-compiler';
import type {
  ImageMacroEntry,
  TextMacroEntry,
} from '../../src/domain/macro/types';
import { collectUniqueTags, filterMacros } from '../../src/ui/utils/search';

function makeTextMacro(
  id: string,
  title: string,
  trigger: string | null,
  text: string,
  tags: string[] = [],
): TextMacroEntry {
  const content = plainTextToRichContent(text);
  return {
    id,
    title,
    kind: 'text',
    trigger,
    tags,
    content,
    compiled: compileRichContent(content),
    createdAt: '2026-12-25T00:00:00.000Z',
    updatedAt: '2026-12-25T00:00:00.000Z',
  };
}

function makeImageMacro(
  id: string,
  title: string,
  trigger: string | null,
  tags: string[] = [],
): ImageMacroEntry {
  return {
    id,
    title,
    kind: 'image',
    trigger,
    tags,
    content: { kind: 'image', assetId: `asset-${id}` },
    createdAt: '2026-12-25T00:00:00.000Z',
    updatedAt: '2026-12-25T00:00:00.000Z',
  };
}

describe('filterMacros & collectUniqueTags', () => {
  const fixtures = [
    makeTextMacro(
      '1',
      'Refund Policy',
      ';refund',
      'We process refunds in 5 days.',
      ['billing', 'Artos'],
    ),
    makeTextMacro('2', 'Welcome Greeting', ';hi', 'Hello from support!', [
      'intro',
    ]),
    makeImageMacro('3', 'Refund Button Screenshot', ';img-refund', ['billing']),
  ];

  it('ranks exact trigger matches above title and body matches', () => {
    const results = filterMacros(fixtures, ';refund');
    expect(results.map((m) => m.id)).toEqual(['1']);
  });

  it('filters by kind and tag cleanly', () => {
    expect(filterMacros(fixtures, '', 'image').map((m) => m.id)).toEqual(['3']);
    expect(
      filterMacros(fixtures, '', 'all', 'billing').map((m) => m.id),
    ).toEqual(['1', '3']);
  });

  it('collects unique sorted tags', () => {
    expect(collectUniqueTags(fixtures)).toEqual(['Artos', 'billing', 'intro']);
  });
});
