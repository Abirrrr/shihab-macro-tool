import {
  inspectAndValidateImageBytes,
  MAX_PROFILE_ASSETS_BYTES,
} from '../macro/image-guards';
import { compileRichContent } from '../macro/rich-compiler';
import { normalizeTrigger, validateMacroTitle } from '../macro/trigger';
import {
  DomainValidationError,
  type ImageMacroContent,
  type MacroEntry,
  type MacroKind,
  type RichBlock,
  type RichInlineNode,
  type RichMacroContent,
} from '../macro/types';
import { slugifyProfileName } from '../profile/types';
import { decodeBase64ToBytes } from './base64';

export const NATIVE_BACKUP_FORMAT = 'shihab-macro-tool-backup' as const;
export const NATIVE_BACKUP_VERSION = 1 as const;
export const MAX_BACKUP_JSON_BYTES = 70 * 1024 * 1024; // 70 MiB JSON ceiling (covers 40 MiB base64 PNGs)

export interface BackupTextMacroRecordV1 {
  readonly id: string;
  readonly title: string;
  readonly kind: 'text';
  readonly trigger: string | null;
  readonly content: RichMacroContent;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BackupImageMacroRecordV1 {
  readonly id: string;
  readonly title: string;
  readonly kind: 'image';
  readonly trigger: string | null;
  readonly content: ImageMacroContent;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type BackupMacroRecordV1 =
  BackupTextMacroRecordV1 | BackupImageMacroRecordV1;

export interface BackupAssetRecordV1 {
  readonly id: string;
  readonly macroId: string;
  readonly mimeType: 'image/png';
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
  readonly originalFilename: string | null;
  readonly createdAt: string;
  readonly encoding: 'base64';
  readonly data: string;
}

export interface BackupFileV1 {
  readonly format: typeof NATIVE_BACKUP_FORMAT;
  readonly formatVersion: typeof NATIVE_BACKUP_VERSION;
  readonly profileName: string;
  readonly exportedAt: string;
  readonly data: {
    readonly macros: readonly BackupMacroRecordV1[];
    readonly assets: readonly BackupAssetRecordV1[];
  };
}

export interface ValidatedNativeAsset {
  readonly id: string;
  readonly macroId: string;
  readonly mimeType: 'image/png';
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
  readonly originalFilename: string | null;
  readonly createdAt: string;
}

export interface ParsedNativeBackupV1 {
  readonly profileName: string;
  readonly exportedAt: string;
  readonly macros: readonly MacroEntry[];
  readonly assets: readonly ValidatedNativeAsset[];
  readonly totalAssetBytes: number;
}

const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

function hasDangerousKeys(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some(hasDangerousKeys);
  }
  for (const key of Object.keys(value)) {
    if (DANGEROUS_KEYS.has(key)) return true;
    if (hasDangerousKeys((value as Record<string, unknown>)[key])) return true;
  }
  return false;
}

function normalizeIsoTimestamp(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : fallback;
}

function parseRichInlineNode(raw: unknown): RichInlineNode {
  if (!isPlainObject(raw) || typeof raw.type !== 'string') {
    throw new DomainValidationError(
      'backup-invalid-rich',
      'Backup contains an invalid rich text inline node.',
    );
  }

  if (raw.type === 'hardBreak') {
    return { type: 'hardBreak' };
  }

  const rawMarks = isPlainObject(raw.marks) ? raw.marks : {};
  const marks = {
    bold: rawMarks.bold === true,
    italic: rawMarks.italic === true,
  };

  if (raw.type === 'text' && typeof raw.text === 'string') {
    return { type: 'text', text: raw.text, marks };
  }

  if (
    raw.type === 'link' &&
    typeof raw.text === 'string' &&
    typeof raw.href === 'string'
  ) {
    return { type: 'link', text: raw.text, href: raw.href, marks };
  }

  throw new DomainValidationError(
    'backup-invalid-rich',
    'Backup contains an unsupported rich text node.',
  );
}

function parseRichContent(raw: unknown): RichMacroContent {
  if (
    !isPlainObject(raw) ||
    raw.kind !== 'rich' ||
    !Array.isArray(raw.blocks)
  ) {
    throw new DomainValidationError(
      'backup-invalid-rich',
      'Text macro content in backup is malformed.',
    );
  }

  const blocks: RichBlock[] = raw.blocks.map((block): RichBlock => {
    if (!isPlainObject(block) || typeof block.type !== 'string') {
      throw new DomainValidationError(
        'backup-invalid-rich',
        'Invalid block inside text macro backup.',
      );
    }

    if (block.type === 'paragraph' && Array.isArray(block.content)) {
      return {
        type: 'paragraph',
        content: block.content.map(parseRichInlineNode),
      };
    }

    if (
      block.type === 'list' &&
      (block.listType === 'unordered' || block.listType === 'ordered') &&
      Array.isArray(block.items)
    ) {
      return {
        type: 'list',
        listType: block.listType,
        items: block.items.map((item) => {
          if (!isPlainObject(item) || !Array.isArray(item.content)) {
            throw new DomainValidationError(
              'backup-invalid-rich',
              'Invalid list item inside backup.',
            );
          }
          return { content: item.content.map(parseRichInlineNode) };
        }),
      };
    }

    throw new DomainValidationError(
      'backup-invalid-rich',
      'Unsupported rich text block type in backup.',
    );
  });

  return { kind: 'rich', blocks };
}

export function createNativeBackupFilename(
  profileName: string,
  exportedAtIso: string,
): string {
  const slug = slugifyProfileName(profileName || 'profile');
  const safeStamp = exportedAtIso
    .replaceAll(':', '-')
    .replace(/\.\d{3}Z$/, 'Z');
  return `${slug}-macros-${safeStamp}.json`;
}

export function parseNativeBackupV1(jsonText: string): ParsedNativeBackupV1 {
  const byteLength = new TextEncoder().encode(jsonText).byteLength;
  if (byteLength > MAX_BACKUP_JSON_BYTES) {
    throw new DomainValidationError(
      'backup-too-large',
      'Backup file exceeds the maximum supported size.',
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new DomainValidationError(
      'backup-invalid-json',
      'Selected file is not valid JSON.',
    );
  }

  if (!isPlainObject(parsed) || hasDangerousKeys(parsed)) {
    throw new DomainValidationError(
      'backup-invalid-format',
      'Backup file structure is invalid.',
    );
  }

  if (
    parsed.format !== NATIVE_BACKUP_FORMAT ||
    parsed.formatVersion !== NATIVE_BACKUP_VERSION
  ) {
    throw new DomainValidationError(
      'backup-unsupported-format',
      'Expected a Shihab Macro Tool v1 backup file.',
    );
  }

  if (
    !isPlainObject(parsed.data) ||
    !Array.isArray(parsed.data.macros) ||
    !Array.isArray(parsed.data.assets)
  ) {
    throw new DomainValidationError(
      'backup-invalid-format',
      'Backup data payload is missing macros or assets.',
    );
  }

  const nowFallback = new Date().toISOString();
  const profileName =
    typeof parsed.profileName === 'string' ? parsed.profileName.trim() : '';
  const exportedAt = normalizeIsoTimestamp(parsed.exportedAt, nowFallback);

  const rawAssetsById = new Map<string, ValidatedNativeAsset>();
  let totalAssetBytes = 0;

  for (const rawAsset of parsed.data.assets) {
    if (
      !isPlainObject(rawAsset) ||
      typeof rawAsset.id !== 'string' ||
      rawAsset.id.trim().length === 0 ||
      typeof rawAsset.macroId !== 'string' ||
      rawAsset.macroId.trim().length === 0 ||
      rawAsset.mimeType !== 'image/png' ||
      rawAsset.encoding !== 'base64' ||
      typeof rawAsset.data !== 'string'
    ) {
      throw new DomainValidationError(
        'backup-invalid-asset',
        'Backup contains a malformed image asset record.',
      );
    }

    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = decodeBase64ToBytes(rawAsset.data);
    } catch {
      throw new DomainValidationError(
        'backup-invalid-asset',
        `Image asset "${rawAsset.id}" contains invalid base64 data.`,
      );
    }

    const inspected = inspectAndValidateImageBytes(bytes);
    if (inspected.mimeType !== 'image/png') {
      throw new DomainValidationError(
        'backup-invalid-asset',
        `Image asset "${rawAsset.id}" is not a valid lossless PNG.`,
      );
    }

    totalAssetBytes += bytes.byteLength;
    if (totalAssetBytes > MAX_PROFILE_ASSETS_BYTES) {
      throw new DomainValidationError(
        'profile-asset-quota-exceeded',
        `Backup image assets exceed the ${MAX_PROFILE_ASSETS_BYTES / (1024 * 1024)} MiB profile limit.`,
      );
    }

    rawAssetsById.set(rawAsset.id, {
      id: rawAsset.id,
      macroId: rawAsset.macroId,
      mimeType: 'image/png',
      bytes,
      byteSize: bytes.byteLength,
      width: inspected.width,
      height: inspected.height,
      originalFilename:
        typeof rawAsset.originalFilename === 'string'
          ? rawAsset.originalFilename
          : null,
      createdAt: normalizeIsoTimestamp(rawAsset.createdAt, exportedAt),
    });
  }

  const seenIds = new Set<string>();
  const seenTriggers = new Set<string>();
  const macros: MacroEntry[] = [];
  const usedAssets: ValidatedNativeAsset[] = [];

  for (const rawMacro of parsed.data.macros) {
    if (
      !isPlainObject(rawMacro) ||
      typeof rawMacro.id !== 'string' ||
      rawMacro.id.trim().length === 0 ||
      typeof rawMacro.title !== 'string' ||
      (rawMacro.kind !== 'text' && rawMacro.kind !== 'image')
    ) {
      throw new DomainValidationError(
        'backup-invalid-macro',
        'Backup contains a malformed macro record.',
      );
    }

    if (seenIds.has(rawMacro.id)) {
      throw new DomainValidationError(
        'backup-duplicate-id',
        `Backup contains duplicate macro ID "${rawMacro.id}".`,
      );
    }
    seenIds.add(rawMacro.id);

    const title = validateMacroTitle(rawMacro.title);
    const trigger = normalizeTrigger(
      typeof rawMacro.trigger === 'string' ? rawMacro.trigger : null,
    );
    if (trigger !== null) {
      if (seenTriggers.has(trigger)) {
        throw new DomainValidationError(
          'backup-duplicate-trigger',
          `Backup contains duplicate trigger "${trigger}".`,
        );
      }
      seenTriggers.add(trigger);
    }

    const createdAt = normalizeIsoTimestamp(rawMacro.createdAt, exportedAt);
    const updatedAt = normalizeIsoTimestamp(rawMacro.updatedAt, createdAt);
    const kind: MacroKind = rawMacro.kind;

    if (kind === 'text') {
      const content = parseRichContent(rawMacro.content);
      const compiled = compileRichContent(content);
      macros.push({
        id: rawMacro.id,
        title,
        kind: 'text',
        trigger,
        tags: [],
        content,
        compiled,
        createdAt,
        updatedAt,
      });
    } else {
      if (
        !isPlainObject(rawMacro.content) ||
        rawMacro.content.kind !== 'image' ||
        typeof rawMacro.content.assetId !== 'string'
      ) {
        throw new DomainValidationError(
          'backup-invalid-macro',
          `Image macro "${title}" is missing its asset reference.`,
        );
      }

      const asset = rawAssetsById.get(rawMacro.content.assetId);
      if (asset === undefined || asset.macroId !== rawMacro.id) {
        throw new DomainValidationError(
          'backup-missing-asset',
          `Image macro "${title}" references a missing or mismatched asset.`,
        );
      }

      usedAssets.push(asset);
      macros.push({
        id: rawMacro.id,
        title,
        kind: 'image',
        trigger,
        tags: [],
        content: { kind: 'image', assetId: asset.id },
        createdAt,
        updatedAt,
      });
    }
  }

  return {
    profileName,
    exportedAt,
    macros,
    assets: usedAssets,
    totalAssetBytes,
  };
}
