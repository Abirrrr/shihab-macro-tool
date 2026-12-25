import { DomainValidationError } from './types';

export const MIN_TRIGGER_LENGTH = 2;
export const MAX_TRIGGER_LENGTH = 32;
export const CANONICAL_TRIGGER_REGEX = /^;[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Validates and canonicalizes a macro trigger.
 * - `null` or empty string (`""`) maps to `null` (macro has no trigger).
 * - Non-empty input is NOT trimmed; leading/trailing whitespace is rejected.
 * - Uppercase ASCII letters are lowercased before pattern matching.
 */
export function normalizeTrigger(
  raw: string | null | undefined,
): string | null {
  if (raw === null || raw === undefined || raw === '') {
    return null;
  }

  if (raw.length < MIN_TRIGGER_LENGTH || raw.length > MAX_TRIGGER_LENGTH) {
    throw new DomainValidationError(
      'invalid-trigger-length',
      `Trigger must be between ${MIN_TRIGGER_LENGTH} and ${MAX_TRIGGER_LENGTH} characters including the leading semicolon.`,
    );
  }

  const canonical = raw.toLowerCase();
  if (!CANONICAL_TRIGGER_REGEX.test(canonical)) {
    throw new DomainValidationError(
      'invalid-trigger-format',
      'Trigger must start with ";" followed by letters, numbers, or single hyphens (no spaces or underscores).',
    );
  }

  return canonical;
}

export function normalizeTags(rawTags: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const tag of rawTags) {
    const trimmed = tag.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      normalized.push(trimmed);
    }
  }

  return normalized;
}

export function validateMacroTitle(rawTitle: string): string {
  const trimmed = rawTitle.trim();
  if (trimmed.length === 0) {
    throw new DomainValidationError(
      'empty-title',
      'Macro title cannot be empty.',
    );
  }
  return trimmed;
}
