import {
  parseWorkspaceV7Backup,
  type ParsedWorkspaceBackup,
} from '../domain/backup/workspace-v7';
import {
  MAX_ASSET_BYTES,
  MAX_PROFILE_ASSETS_BYTES,
} from '../domain/macro/image-guards';
import {
  DomainValidationError,
  type MacroAsset,
  type MacroEntry,
} from '../domain/macro/types';
import type { MacroRepository } from '../infrastructure/persistence/macro-repository';
import type { RestoreMode } from './backup-io-service';
import type { PngNormalizer } from './macro-service';

export interface WorkspaceMigrationPreview {
  readonly formatVersion: number;
  readonly exportedAt: string;
  readonly textCount: number;
  readonly imageCount: number;
  readonly ignoredKnowledgeCount: number;
  readonly ignoredUsageStatsCount: number;
  readonly ignoredGeneratedMetadataCount: number;
  readonly warnings: readonly string[];
}

export interface WorkspaceMigrationResult {
  readonly mode: RestoreMode;
  readonly importedTextCount: number;
  readonly importedImageCount: number;
  readonly skippedDuplicateTriggers: readonly string[];
  readonly warnings: readonly string[];
}

export class WorkspaceV7MigrationService {
  private readonly macroRepo: MacroRepository;
  private readonly pngNormalizer: PngNormalizer;
  private readonly onCatalogChanged?: () => void | Promise<void>;

  constructor(deps: {
    readonly macroRepo: MacroRepository;
    readonly pngNormalizer: PngNormalizer;
    readonly onCatalogChanged?: () => void | Promise<void>;
  }) {
    this.macroRepo = deps.macroRepo;
    this.pngNormalizer = deps.pngNormalizer;
    this.onCatalogChanged = deps.onCatalogChanged;
  }

  previewMigration(jsonText: string): WorkspaceMigrationPreview {
    const parsed: ParsedWorkspaceBackup = parseWorkspaceV7Backup(jsonText);
    return {
      formatVersion: parsed.formatVersion,
      exportedAt: parsed.exportedAt,
      textCount: parsed.textCount,
      imageCount: parsed.imageCount,
      ignoredKnowledgeCount: parsed.ignoredKnowledgeCount,
      ignoredUsageStatsCount: parsed.ignoredUsageStatsCount,
      ignoredGeneratedMetadataCount: parsed.ignoredGeneratedMetadataCount,
      warnings: parsed.warnings,
    };
  }

  async runMigration(
    jsonText: string,
    mode: RestoreMode,
  ): Promise<WorkspaceMigrationResult> {
    const parsed = parseWorkspaceV7Backup(jsonText);
    const warnings = [...parsed.warnings];
    const macros: MacroEntry[] = [];
    const assets: MacroAsset[] = [];

    let totalNewImageBytes = 0;

    for (const item of parsed.items) {
      if (item.kind === 'text') {
        macros.push({
          id: item.id,
          title: item.title,
          kind: 'text',
          trigger: item.trigger,
          tags: [],
          content: item.content,
          compiled: item.compiled,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
        });
        continue;
      }

      let pngBlob: Blob;
      let byteSize: number;
      let width = item.width;
      let height = item.height;

      if (item.mimeType === 'image/png') {
        pngBlob = new Blob([item.rawBytes], { type: 'image/png' });
        byteSize = item.rawBytes.byteLength;
      } else {
        try {
          const normalized = await this.pngNormalizer.normalizeToPng({
            bytes: item.rawBytes,
            mimeType: item.mimeType,
            width: item.width,
            height: item.height,
          });
          pngBlob = normalized.blob;
          byteSize = normalized.byteSize;
          width = normalized.width;
          height = normalized.height;
        } catch {
          warnings.push(
            `Skipped image macro "${item.title}" (could not normalize ${item.mimeType} to PNG).`,
          );
          continue;
        }
      }

      if (byteSize > MAX_ASSET_BYTES) {
        warnings.push(
          `Skipped image macro "${item.title}" (normalized PNG exceeds 5 MiB limit).`,
        );
        continue;
      }

      totalNewImageBytes += byteSize;
      if (totalNewImageBytes > MAX_PROFILE_ASSETS_BYTES) {
        throw new DomainValidationError(
          'profile-asset-quota-exceeded',
          `Migrated images exceed the ${MAX_PROFILE_ASSETS_BYTES / (1024 * 1024)} MiB profile image budget.`,
        );
      }

      const assetId = crypto.randomUUID();
      macros.push({
        id: item.id,
        title: item.title,
        kind: 'image',
        trigger: item.trigger,
        tags: [],
        content: { kind: 'image', assetId },
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      });
      assets.push({
        id: assetId,
        macroId: item.id,
        mimeType: 'image/png',
        blob: pngBlob,
        byteSize,
        width,
        height,
        originalFilename: item.originalFilename,
        createdAt: item.createdAt,
      });
    }

    let result: WorkspaceMigrationResult;
    if (mode === 'replace') {
      await this.macroRepo.replaceAll({ macros, assets });
      result = {
        mode: 'replace',
        importedTextCount: macros.filter((m) => m.kind === 'text').length,
        importedImageCount: macros.filter((m) => m.kind === 'image').length,
        skippedDuplicateTriggers: [],
        warnings,
      };
    } else {
      const merged = await this.macroRepo.mergeImport({ macros, assets });
      result = {
        mode: 'merge',
        importedTextCount: merged.importedTextCount,
        importedImageCount: merged.importedImageCount,
        skippedDuplicateTriggers: merged.skippedDuplicateTriggers,
        warnings,
      };
    }

    if (this.onCatalogChanged !== undefined) {
      try {
        await this.onCatalogChanged();
      } catch {
        // Best-effort catalog broadcast.
      }
    }

    return result;
  }
}
