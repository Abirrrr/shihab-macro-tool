import type { MacroEntry, MacroKind } from '../../domain/macro/types';

export type MacroFilterKind = 'all' | MacroKind;

function computeRelevanceScore(macro: MacroEntry, needle: string): number {
  const trigger = macro.trigger?.toLowerCase() ?? '';
  const title = macro.title.toLowerCase();
  const plainText =
    macro.kind === 'text' ? macro.compiled.plainText.toLowerCase() : '';

  if (trigger === needle) return 100;
  if (trigger.length > 0 && trigger.startsWith(needle)) return 80;
  if (title === needle) return 75;
  if (title.startsWith(needle)) return 60;
  if (trigger.includes(needle)) return 50;
  if (title.includes(needle)) return 40;
  if (plainText.includes(needle)) return 15;
  return 0;
}

export function filterMacros(
  macros: readonly MacroEntry[],
  rawQuery: string,
  kindFilter: MacroFilterKind = 'all',
): MacroEntry[] {
  const needle = rawQuery.trim().toLowerCase();

  const candidates = macros.filter((macro) => {
    if (kindFilter !== 'all' && macro.kind !== kindFilter) {
      return false;
    }
    return true;
  });

  if (needle.length === 0) {
    return candidates;
  }

  return candidates
    .map((macro) => ({
      macro,
      score: computeRelevanceScore(macro, needle),
    }))
    .filter((item) => item.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.macro.updatedAt !== b.macro.updatedAt) {
        return a.macro.updatedAt < b.macro.updatedAt ? 1 : -1;
      }
      return a.macro.id.localeCompare(b.macro.id);
    })
    .map((item) => item.macro);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
