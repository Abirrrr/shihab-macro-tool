import {
  createNativeBackupFilename,
  NATIVE_BACKUP_FORMAT,
  NATIVE_BACKUP_VERSION,
  parseNativeBackupV1,
  type BackupAssetRecordV1,
  type BackupFileV1,
  type BackupMacroRecordV1,
} from '../domain/backup/backup-v1';
import { encodeBytesToBase64 } from '../domain/backup/base64';
import type { MacroAsset } from '../domain/macro/types';
import type {
  MacroRepository,
  MergeImportResult,
} from '../infrastructure/persistence/macro-repository';
import type { ProfileRepository } from '../infrastructure/persistence/profile-repository';

export interface NativeBackupExportResult {
  readonly filename: string;
  readonly jsonText: string;
  readonly exportedAt: string;
  readonly macroCount: number;
  readonly assetCount: number;
}

export interface NativeBackupPreview {
  readonly profileName: string;
  readonly exportedAt: string;
  readonly textMacroCount: number;
  readonly imageMacroCount: number;
  readonly totalAssetBytes: number;
}

export type RestoreMode = 'replace' | 'merge';

export interface NativeBackupRestoreSummary {
  readonly mode: RestoreMode;
  readonly importedTextCount: number;
  readonly importedImageCount: number;
  readonly skippedDuplicateTriggers: readonly string[];
}

export class BackupIoService {
  private readonly macroRepo: MacroRepository;
  private readonly profileRepo: ProfileRepository;
  private readonly onCatalogChanged?: () => void | Promise<void>;
  private readonly clock: () => Date;

  constructor(deps: {
    readonly macroRepo: MacroRepository;
    readonly profileRepo: ProfileRepository;
    readonly onCatalogChanged?: () => void | Promise<void>;
    readonly clock?: () => Date;
  }) {
    this.macroRepo = deps.macroRepo;
    this.profileRepo = deps.profileRepo;
    this.onCatalogChanged = deps.onCatalogChanged;
    this.clock = deps.clock ?? (() => new Date());
  }

  async buildBackupJson(
    recordManualTimestamp = false,
  ): Promise<NativeBackupExportResult> {
    const [profile, macros, assets] = await Promise.all([
      this.profileRepo.load(),
      this.macroRepo.list(),
      this.macroRepo.listAllAssets(),
    ]);

    const exportedAt = this.clock().toISOString();
    const profileName = profile.profileName || 'Default';

    const backupMacros: BackupMacroRecordV1[] = macros.map((macro) =>
      macro.kind === 'text'
        ? {
            id: macro.id,
            title: macro.title,
            kind: 'text',
            trigger: macro.trigger,
            content: macro.content,
            createdAt: macro.createdAt,
            updatedAt: macro.updatedAt,
          }
        : {
            id: macro.id,
            title: macro.title,
            kind: 'image',
            trigger: macro.trigger,
            content: macro.content,
            createdAt: macro.createdAt,
            updatedAt: macro.updatedAt,
          },
    );

    const backupAssets: BackupAssetRecordV1[] = await Promise.all(
      assets.map(async (asset) => {
        const bytes = new Uint8Array(await asset.blob.arrayBuffer());
        return {
          id: asset.id,
          macroId: asset.macroId,
          mimeType: 'image/png',
          byteSize: bytes.byteLength,
          width: asset.width,
          height: asset.height,
          originalFilename: asset.originalFilename,
          createdAt: asset.createdAt,
          encoding: 'base64',
          data: encodeBytesToBase64(bytes),
        };
      }),
    );

    const envelope: BackupFileV1 = {
      format: NATIVE_BACKUP_FORMAT,
      formatVersion: NATIVE_BACKUP_VERSION,
      profileName,
      exportedAt,
      data: {
        macros: backupMacros,
        assets: backupAssets,
      },
    };

    const jsonText = JSON.stringify(envelope, null, 2);
    const filename = createNativeBackupFilename(profileName, exportedAt);

    if (recordManualTimestamp) {
      await this.profileRepo.save({
        ...profile,
        lastManualExportAt: exportedAt,
      });
    }

    return {
      filename,
      jsonText,
      exportedAt,
      macroCount: backupMacros.length,
      assetCount: backupAssets.length,
    };
  }

  previewBackup(jsonText: string): NativeBackupPreview {
    const parsed = parseNativeBackupV1(jsonText);
    const textMacroCount = parsed.macros.filter(
      (m) => m.kind === 'text',
    ).length;
    const imageMacroCount = parsed.macros.filter(
      (m) => m.kind === 'image',
    ).length;

    return {
      profileName: parsed.profileName,
      exportedAt: parsed.exportedAt,
      textMacroCount,
      imageMacroCount,
      totalAssetBytes: parsed.totalAssetBytes,
    };
  }

  async restoreBackup(
    jsonText: string,
    mode: RestoreMode,
  ): Promise<NativeBackupRestoreSummary> {
    const parsed = parseNativeBackupV1(jsonText);
    const domainAssets: MacroAsset[] = parsed.assets.map((asset) => ({
      id: asset.id,
      macroId: asset.macroId,
      mimeType: 'image/png',
      blob: new Blob([asset.bytes], { type: 'image/png' }),
      byteSize: asset.byteSize,
      width: asset.width,
      height: asset.height,
      originalFilename: asset.originalFilename,
      createdAt: asset.createdAt,
    }));

    let summary: NativeBackupRestoreSummary;

    if (mode === 'replace') {
      await this.macroRepo.replaceAll({
        macros: parsed.macros,
        assets: domainAssets,
      });
      summary = {
        mode: 'replace',
        importedTextCount: parsed.macros.filter((m) => m.kind === 'text')
          .length,
        importedImageCount: parsed.macros.filter((m) => m.kind === 'image')
          .length,
        skippedDuplicateTriggers: [],
      };
    } else {
      const merged: MergeImportResult = await this.macroRepo.mergeImport({
        macros: parsed.macros,
        assets: domainAssets,
      });
      summary = {
        mode: 'merge',
        importedTextCount: merged.importedTextCount,
        importedImageCount: merged.importedImageCount,
        skippedDuplicateTriggers: merged.skippedDuplicateTriggers,
      };
    }

    await this.notifyCatalogChanged();
    return summary;
  }

  private async notifyCatalogChanged(): Promise<void> {
    if (this.onCatalogChanged === undefined) return;
    try {
      await this.onCatalogChanged();
    } catch {
      // Best-effort refresh.
    }
  }
}
