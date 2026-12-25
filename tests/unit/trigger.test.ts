import { describe, expect, it } from 'vitest';
import {
  normalizeTags,
  normalizeTrigger,
  validateMacroTitle,
} from '../../src/domain/macro/trigger';
import { DomainValidationError } from '../../src/domain/macro/types';

describe('trigger normalization & validation', () => {
  it('maps null, undefined, and empty string to null', () => {
    expect(normalizeTrigger(null)).toBeNull();
    expect(normalizeTrigger(undefined)).toBeNull();
    expect(normalizeTrigger('')).toBeNull();
  });

  it('lowercases valid canonical triggers', () => {
    expect(normalizeTrigger(';Hello')).toBe(';hello');
    expect(normalizeTrigger(';Order-Status-2')).toBe(';order-status-2');
    expect(normalizeTrigger(';a')).toBe(';a');
  });

  it('rejects whitespace, missing semicolon, underscores, and double hyphens', () => {
    const invalid = [
      ';',
      'hello',
      ' ;hello',
      ';hello ',
      ';hello_world',
      ';hello--world',
      ';-hello',
      ';hello-',
      `;${'a'.repeat(32)}`,
    ];

    for (const candidate of invalid) {
      expect(() => normalizeTrigger(candidate)).toThrow(DomainValidationError);
    }
  });

  it('deduplicates tags case-insensitively while preserving order', () => {
    expect(normalizeTags(['  Artos ', 'billing', 'ARTOS', '', '  '])).toEqual([
      'Artos',
      'billing',
    ]);
  });

  it('validates non-empty titles', () => {
    expect(validateMacroTitle('  Refund steps  ')).toBe('Refund steps');
    expect(() => validateMacroTitle('   ')).toThrow(DomainValidationError);
  });
});
