import {
  inspectAndValidateImageBytes,
  type SupportedInputImageMime,
} from '../macro/image-guards';
import {
  compileRichContent,
  plainTextToRichContent,
  validateSafeHref,
} from '../macro/rich-compiler';
import { normalizeTrigger, validateMacroTitle } from '../macro/trigger';
import {
  DomainValidationError,
  type CompiledTextProjection,
  type RichBlock,
  type RichInlineNode,
  type RichMacroContent,
} from '../macro/types';
import { decodeBase64ToBytes } from './base64';

export const WORKSPACE_BACKUP_FORMAT = 'ai-support-workspace-backup' as const;
const SUPPORTED_WORKSPACE_VERSIONS = new Set([4, 5, 6, 7]);
const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

export interface WorkspaceMigratedTextItem {
  readonly kind: 'text';
  readonly id: string;
  readonly title: string;
  readonly trigger: string | null;
  readonly content: RichMacroContent;
  readonly compiled: CompiledTextProjection;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface WorkspaceMigratedImageItem {
  readonly kind: 'image';
  readonly id: string;
  readonly title: string;
  readonly trigger: string | null;
  readonly rawBytes: Uint8Array<ArrayBuffer>;
  readonly mimeType: SupportedInputImageMime;
  readonly width: number;
  readonly height: number;
  readonly originalFilename: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type WorkspaceMigratedItem =
  WorkspaceMigratedTextItem | WorkspaceMigratedImageItem;

export interface ParsedWorkspaceBackup {
  readonly formatVersion: number;
  readonly exportedAt: string;
  readonly items: readonly WorkspaceMigratedItem[];
  readonly textCount: number;
  readonly imageCount: number;
  readonly ignoredKnowledgeCount: number;
  readonly ignoredUsageStatsCount: number;
  readonly ignoredGeneratedMetadataCount: number;
  readonly warnings: readonly string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

function hasDangerousKeys(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(hasDangerousKeys);
  for (const key of Object.keys(value)) {
    if (DANGEROUS_KEYS.has(key)) return true;
    if (hasDangerousKeys((value as Record<string, unknown>)[key])) return true;
  }
  return false;
}

function normalizeIso(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : fallback;
}

function convertWorkspaceInlineChildren(
  rawChildren: readonly unknown[],
): RichInlineNode[] {
  const result: RichInlineNode[] = [];

  for (const child of rawChildren) {
    if (!isPlainObject(child) || typeof child.type !== 'string') continue;
    const bold = child.bold === true;
    const italic = child.italic === true;
    const rawText = typeof child.text === 'string' ? child.text : '';

    if (child.type === 'text') {
      const lines = rawText.replaceAll('\r\n', '\n').split('\n');
      lines.forEach((line, idx) => {
        if (line.length > 0) {
          result.push({ type: 'text', text: line, marks: { bold, italic } });
        }
        if (idx < lines.length - 1) {
          result.push({ type: 'hardBreak' });
        }
      });
    } else if (child.type === 'link' && typeof child.url === 'string') {
      try {
        const safeHref = validateSafeHref(child.url);
        const label = rawText.length > 0 ? rawText : safeHref;
        result.push({
          type: 'link',
          text: label,
          href: safeHref,
          marks: { bold, italic },
        });
      } catch {
        if (rawText.length > 0) {
          result.push({ type: 'text', text: rawText, marks: { bold, italic } });
        }
      }
    }
  }

  return result;
}

function convertWorkspaceRichBlocks(rawBlocks: readonly unknown[]): {
  readonly richContent: RichMacroContent | null;
  readonly standaloneImageAssetId: string | null;
} {
  const blocks: RichBlock[] = [];
  let firstImageAssetId: string | null = null;

  for (const rawBlock of rawBlocks) {
    if (!isPlainObject(rawBlock) || typeof rawBlock.type !== 'string') continue;

    if (rawBlock.type === 'paragraph' && Array.isArray(rawBlock.children)) {
      blocks.push({
        type: 'paragraph',
        content: convertWorkspaceInlineChildren(rawBlock.children),
      });
      continue;
    }

    if (
      rawBlock.type === 'list' &&
      (rawBlock.listType === 'unordered' || rawBlock.listType === 'ordered') &&
      Array.isArray(rawBlock.items)
    ) {
      const items = rawBlock.items
        .filter((item): item is Record<string, unknown> => isPlainObject(item))
        .map((item) => ({
          content: Array.isArray(item.children)
            ? convertWorkspaceInlineChildren(item.children)
            : [],
        }));
      if (items.length > 0) {
        blocks.push({
          type: 'list',
          listType: rawBlock.listType,
          items,
        });
      }
      continue;
    }

    if (rawBlock.type === 'image' && typeof rawBlock.assetId === 'string') {
      if (firstImageAssetId === null) {
        firstImageAssetId = rawBlock.assetId;
      }
      continue;
    }

    if (
      rawBlock.type === 'reference' &&
      typeof rawBlock.url === 'string' &&
      typeof rawBlock.label === 'string'
    ) {
      try {
        const safeHref = validateSafeHref(rawBlock.url);
        blocks.push({
          type: 'paragraph',
          content: [
            {
              type: 'link',
              text: rawBlock.label.trim() || safeHref,
              href: safeHref,
              marks: { bold: false, italic: false },
            },
          ],
        });
      } catch {
        // Ignore unsafe legacy URL references
      }
    }
  }

  if (blocks.length === 0 && firstImageAssetId !== null) {
    return { richContent: null, standaloneImageAssetId: firstImageAssetId };
  }

  return {
    richContent: blocks.length > 0 ? { kind: 'rich', blocks } : null,
    standaloneImageAssetId: firstImageAssetId,
  };
}

/**
 * Parses an AI-Support-Workspace Backup v7 (or v4–v6) JSON export,
 * converting Text & Image snippets while cleanly ignoring Knowledge,
 * AI/Ollama settings, usage counters, generated metadata, and tags.
 */
export function parseWorkspaceV7Backup(
  jsonText: string,
): ParsedWorkspaceBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new DomainValidationError(
      'workspace-invalid-json',
      'Selected file is not valid JSON.',
    );
  }

  if (!isPlainObject(parsed) || hasDangerousKeys(parsed)) {
    throw new DomainValidationError(
      'workspace-invalid-format',
      'Backup file structure is invalid.',
    );
  }

  if (parsed.format !== WORKSPACE_BACKUP_FORMAT) {
    throw new DomainValidationError(
      'workspace-unsupported-format',
      'This is not an AI-Support-Workspace backup file. For Shihab Macro Tool backups, use Manual JSON Restore above.',
    );
  }

  if (
    typeof parsed.formatVersion !== 'number' ||
    !SUPPORTED_WORKSPACE_VERSIONS.has(parsed.formatVersion)
  ) {
    throw new DomainValidationError(
      'workspace-unsupported-version',
      `Unsupported AI-Support-Workspace backup version "${String(parsed.formatVersion)}". Expected version 7 (or 4–6).`,
    );
  }

  if (!isPlainObject(parsed.data) || !Array.isArray(parsed.data.snippets)) {
    throw new DomainValidationError(
      'workspace-invalid-format',
      'AI-Support-Workspace backup is missing data.snippets.',
    );
  }

  const nowIso = new Date().toISOString();
  const exportedAt = normalizeIso(parsed.exportedAt, nowIso);
  const warnings: string[] = [];

  const ignoredKnowledgeCount = Array.isArray(parsed.data.knowledge)
    ? parsed.data.knowledge.length
    : 0;
  const ignoredUsageStatsCount = Array.isArray(parsed.data.snippetUsageStats)
    ? parsed.data.snippetUsageStats.length
    : 0;
  const ignoredGeneratedMetadataCount = Array.isArray(
    parsed.data.snippetGeneratedMetadata,
  )
    ? parsed.data.snippetGeneratedMetadata.length
    : 0;

  interface RawWorkspaceAsset {
    readonly id: string;
    readonly bytes: Uint8Array<ArrayBuffer>;
    readonly mimeType: SupportedInputImageMime;
    readonly width: number;
    readonly height: number;
    readonly originalFilename: string | null;
  }

  const assetMap = new Map<string, RawWorkspaceAsset>();
  if (Array.isArray(parsed.data.snippetAssets)) {
    for (const rawAsset of parsed.data.snippetAssets) {
      if (
        !isPlainObject(rawAsset) ||
        typeof rawAsset.id !== 'string' ||
        typeof rawAsset.data !== 'string'
      ) {
        continue;
      }
      try {
        const bytes = decodeBase64ToBytes(rawAsset.data);
        const inspected = inspectAndValidateImageBytes(bytes);
        assetMap.set(rawAsset.id, {
          id: rawAsset.id,
          bytes,
          mimeType: inspected.mimeType,
          width: inspected.width,
          height: inspected.height,
          originalFilename:
            typeof rawAsset.originalFilename === 'string'
              ? rawAsset.originalFilename
              : null,
        });
      } catch (err) {
        warnings.push(
          `Skipped invalid image asset "${rawAsset.id}": ${err instanceof Error ? err.message : 'invalid image'}`,
        );
      }
    }
  }

  const items: WorkspaceMigratedItem[] = [];
  const seenTriggers = new Set<string>();
  let textCount = 0;
  let imageCount = 0;

  for (const rawSnippet of parsed.data.snippets) {
    if (
      !isPlainObject(rawSnippet) ||
      typeof rawSnippet.title !== 'string' ||
      !isPlainObject(rawSnippet.content)
    ) {
      warnings.push('Skipped a malformed snippet record.');
      continue;
    }

    let title: string;
    try {
      title = validateMacroTitle(rawSnippet.title);
    } catch {
      title = 'Untitled Macro';
    }

    let trigger: string | null = null;
    if (
      typeof rawSnippet.trigger === 'string' &&
      rawSnippet.trigger.length > 0
    ) {
      try {
        const canonical = normalizeTrigger(rawSnippet.trigger);
        if (canonical !== null && !seenTriggers.has(canonical)) {
          seenTriggers.add(canonical);
          trigger = canonical;
        } else if (canonical !== null) {
          warnings.push(
            `Cleared duplicate trigger "${canonical}" on "${title}" inside backup.`,
          );
        }
      } catch {
        warnings.push(
          `Cleared unsupported trigger "${rawSnippet.trigger}" on "${title}".`,
        );
      }
    }

    const id =
      typeof rawSnippet.id === 'string' && rawSnippet.id.trim().length > 0
        ? rawSnippet.id
        : crypto.randomUUID();
    const createdAt = normalizeIso(rawSnippet.createdAt, exportedAt);
    const updatedAt = normalizeIso(rawSnippet.updatedAt, createdAt);
    const content = rawSnippet.content;

    if (content.kind === 'plain' && typeof content.text === 'string') {
      try {
        const rich = plainTextToRichContent(content.text);
        const compiled = compileRichContent(rich);
        items.push({
          kind: 'text',
          id,
          title,
          trigger,
          content: rich,
          compiled,
          createdAt,
          updatedAt,
        });
        textCount += 1;
      } catch {
        warnings.push(`Skipped empty plain snippet "${title}".`);
      }
      continue;
    }

    if (content.kind === 'image' && typeof content.assetId === 'string') {
      const asset = assetMap.get(content.assetId);
      if (asset === undefined) {
        warnings.push(
          `Skipped image snippet "${title}" because its image asset was missing or invalid.`,
        );
        continue;
      }
      items.push({
        kind: 'image',
        id,
        title,
        trigger,
        rawBytes: asset.bytes,
        mimeType: asset.mimeType,
        width: asset.width,
        height: asset.height,
        originalFilename: asset.originalFilename,
        createdAt,
        updatedAt,
      });
      imageCount += 1;
      continue;
    }

    if (content.kind === 'rich' && Array.isArray(content.blocks)) {
      const converted = convertWorkspaceRichBlocks(content.blocks);
      if (
        converted.richContent === null &&
        converted.standaloneImageAssetId !== null
      ) {
        const asset = assetMap.get(converted.standaloneImageAssetId);
        if (asset !== undefined) {
          items.push({
            kind: 'image',
            id,
            title,
            trigger,
            rawBytes: asset.bytes,
            mimeType: asset.mimeType,
            width: asset.width,
            height: asset.height,
            originalFilename: asset.originalFilename,
            createdAt,
            updatedAt,
          });
          imageCount += 1;
          continue;
        }
      }

      if (converted.richContent !== null) {
        try {
          const compiled = compileRichContent(converted.richContent);
          items.push({
            kind: 'text',
            id,
            title,
            trigger,
            content: converted.richContent,
            compiled,
            createdAt,
            updatedAt,
          });
          textCount += 1;
        } catch {
          warnings.push(`Skipped empty rich snippet "${title}".`);
        }
      } else {
        warnings.push(`Skipped unsupported rich snippet "${title}".`);
      }
    }
  }

  return {
    formatVersion: parsed.formatVersion,
    exportedAt,
    items,
    textCount,
    imageCount,
    ignoredKnowledgeCount,
    ignoredUsageStatsCount,
    ignoredGeneratedMetadataCount,
    warnings,
  };
}
