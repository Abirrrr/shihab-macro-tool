import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BackupIoService } from '../../src/application/backup-io-service';
import {
  DriveBackupService,
  isWeeklyBackupDue,
  WEEKLY_BACKUP_INTERVAL_MS,
} from '../../src/application/drive-backup-service';
import {
  MacroService,
  type PngNormalizer,
} from '../../src/application/macro-service';
import { ProfileService } from '../../src/application/profile-service';
import { WorkspaceV7MigrationService } from '../../src/application/workspace-migration';
import { encodeBytesToBase64 } from '../../src/domain/backup/base64';
import { plainTextToRichContent } from '../../src/domain/macro/rich-compiler';
import { DEFAULT_PROFILE_CONFIG } from '../../src/domain/profile/types';
import type {
  DriveBackupStorageClient,
  DriveSnapshotFileInfo,
} from '../../src/infrastructure/drive/drive-client';
import type { DriveAuthTokenProvider } from '../../src/infrastructure/drive/oauth-token';
import {
  createDatabase,
  type ShihabMacroDatabase,
} from '../../src/infrastructure/persistence/database';
import { DexieMacroRepository } from '../../src/infrastructure/persistence/macro-repository';
import { DexieProfileRepository } from '../../src/infrastructure/persistence/profile-repository';

function makeMinimalPngBytes(width = 64, height = 64): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(24));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes[11] = 13;
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

describe('Milestone 6 — Backup v1, Workspace v7 Migration & Weekly Google Drive Backup', () => {
  let db: ShihabMacroDatabase;
  let macroRepo: DexieMacroRepository;
  let profileRepo: DexieProfileRepository;
  let macroService: MacroService;
  let profileService: ProfileService;
  let backupIo: BackupIoService;
  let workspaceMigrator: WorkspaceV7MigrationService;

  beforeEach(() => {
    db = createDatabase({
      name: `shihab-m6-test-${crypto.randomUUID()}`,
      indexedDB,
      IDBKeyRange,
    });
    macroRepo = new DexieMacroRepository(db);
    profileRepo = new DexieProfileRepository(db);

    const mockNormalizer: PngNormalizer = {
      async normalizeToPng({ width, height }) {
        const bytes = makeMinimalPngBytes(width, height);
        return {
          blob: new Blob([bytes], { type: 'image/png' }),
          byteSize: bytes.byteLength,
          width,
          height,
        };
      },
    };

    macroService = new MacroService(macroRepo, mockNormalizer);
    profileService = new ProfileService(profileRepo);
    backupIo = new BackupIoService({
      macroRepo,
      profileRepo,
      clock: () => new Date('2026-12-25T12:00:00.000Z'),
    });
    workspaceMigrator = new WorkspaceV7MigrationService({
      macroRepo,
      pngNormalizer: mockNormalizer,
    });
  });

  afterEach(async () => {
    db.close();
    await db.delete();
  });

  it('round-trips Text & lossless PNG Image macros through shihab-macro-tool-backup v1', async () => {
    await profileService.setProfileName('Artos');
    const pngBytes = makeMinimalPngBytes(128, 96);

    await macroService.createTextMacro({
      title: 'Greeting',
      trigger: ';hi',
      tags: [],
      content: plainTextToRichContent('Hello Artos merchant!'),
    });
    await macroService.createImageMacro({
      title: 'Settings Screenshot',
      trigger: ';shot',
      tags: [],
      image: { bytes: pngBytes, originalFilename: 'settings.png' },
    });

    const exported = await backupIo.buildBackupJson(true);
    expect(exported.filename).toBe('artos-macros-2026-12-25T12-00-00Z.json');
    expect(exported.macroCount).toBe(2);
    expect(exported.assetCount).toBe(1);
    expect(exported.jsonText).not.toContain('safeHtml');

    // Clear DB and restore cleanly
    await macroRepo.replaceAll({ macros: [], assets: [] });
    expect(await macroService.listMacros()).toHaveLength(0);

    const summary = await backupIo.restoreBackup(exported.jsonText, 'replace');
    expect(summary).toEqual({
      mode: 'replace',
      importedTextCount: 1,
      importedImageCount: 1,
      skippedDuplicateTriggers: [],
    });

    const restored = await macroService.listMacros();
    expect(restored).toHaveLength(2);
    const restoredImg = restored.find((m) => m.kind === 'image');
    expect(restoredImg?.trigger).toBe(';shot');
    const restoredAsset = await macroService.getMacroAsset(restoredImg!.id);
    expect(new Uint8Array(await restoredAsset!.blob.arrayBuffer())).toEqual(
      pngBytes,
    );

    // Merging the same backup skips duplicate triggers cleanly
    const mergeSummary = await backupIo.restoreBackup(
      exported.jsonText,
      'merge',
    );
    expect(mergeSummary.importedTextCount).toBe(0);
    expect(mergeSummary.importedImageCount).toBe(0);
    expect([...mergeSummary.skippedDuplicateTriggers].sort()).toEqual([
      ';hi',
      ';shot',
    ]);
  });

  it('migrates AI-Support-Workspace Backup v7 Text & Image snippets while ignoring Knowledge, usage & tags', async () => {
    const pngBytes = makeMinimalPngBytes(200, 100);
    const v7Backup = JSON.stringify({
      format: 'ai-support-workspace-backup',
      formatVersion: 7,
      backupId: '223e4567-e89b-42d3-a456-426614174000',
      creationMode: 'manual',
      exportedAt: '2026-10-01T10:00:00.000Z',
      data: {
        knowledge: [
          {
            id: 'k1',
            title: 'Ignore Me',
            body: 'Knowledge entry',
            tags: ['kb'],
          },
        ],
        snippets: [
          {
            id: 's1',
            title: 'Plain Reply',
            content: { kind: 'plain', text: 'Line 1\nLine 2' },
            tags: ['legacy-tag'],
            trigger: ';plain',
            createdAt: '2026-09-01T00:00:00.000Z',
            updatedAt: '2026-09-02T00:00:00.000Z',
          },
          {
            id: 's2',
            title: 'Rich Steps',
            content: {
              kind: 'rich',
              blocks: [
                {
                  type: 'paragraph',
                  children: [
                    { type: 'text', text: 'Visit ', bold: true, italic: false },
                    {
                      type: 'link',
                      text: 'Portal',
                      url: 'https://example.com',
                      bold: false,
                      italic: false,
                    },
                  ],
                },
                {
                  type: 'list',
                  listType: 'ordered',
                  items: [
                    {
                      children: [
                        {
                          type: 'text',
                          text: 'Click Save',
                          bold: false,
                          italic: false,
                        },
                      ],
                    },
                  ],
                },
              ],
            },
            tags: ['steps'],
            trigger: ';steps',
            createdAt: '2026-09-03T00:00:00.000Z',
            updatedAt: '2026-09-04T00:00:00.000Z',
          },
          {
            id: 's3',
            title: 'Billing Screenshot',
            content: { kind: 'image', assetId: 'a1' },
            tags: ['img'],
            trigger: ';bill-img',
            createdAt: '2026-09-05T00:00:00.000Z',
            updatedAt: '2026-09-06T00:00:00.000Z',
          },
        ],
        snippetAssets: [
          {
            id: 'a1',
            snippetId: 's3',
            mimeType: 'image/png',
            byteSize: pngBytes.byteLength,
            originalFilename: 'billing.png',
            createdAt: '2026-09-05T00:00:00.000Z',
            encoding: 'base64',
            data: encodeBytesToBase64(pngBytes),
          },
        ],
        snippetUsageStats: [{ snippetId: 's1', usageCount: 42 }],
        snippetGeneratedMetadata: [{ snippetId: 's1', generatedTags: ['ai'] }],
        settings: { defaultModel: 'qwen2.5:7b' },
      },
    });

    const preview = workspaceMigrator.previewMigration(v7Backup);
    expect(preview.textCount).toBe(2);
    expect(preview.imageCount).toBe(1);
    expect(preview.ignoredKnowledgeCount).toBe(1);
    expect(preview.ignoredUsageStatsCount).toBe(1);
    expect(preview.ignoredGeneratedMetadataCount).toBe(1);

    const migrated = await workspaceMigrator.runMigration(v7Backup, 'replace');
    expect(migrated.importedTextCount).toBe(2);
    expect(migrated.importedImageCount).toBe(1);

    const all = await macroService.listMacros();
    expect(all).toHaveLength(3);
    expect(all.every((m) => m.tags.length === 0)).toBe(true);

    const richMacro = all.find((m) => m.trigger === ';steps');
    expect(richMacro?.kind).toBe('text');
    if (richMacro?.kind === 'text') {
      expect(richMacro.compiled.safeHtml).toContain(
        '<a href="https://example.com">Portal</a>',
      );
      expect(richMacro.compiled.safeHtml).toContain(
        '<ol><li>Click Save</li></ol>',
      );
    }
  });

  it('runs weekly Google Drive backup with missed-run catch-up and 4-snapshot retention pruning', async () => {
    await profileService.setProfileName('LimeSpot');
    await macroService.createTextMacro({
      title: 'Intro',
      trigger: ';intro',
      tags: [],
      content: plainTextToRichContent('Hello from LimeSpot!'),
    });

    const existingSnapshots: DriveSnapshotFileInfo[] = [
      {
        id: 'f5',
        name: 'limespot-macros-5.json',
        createdTime: '2026-12-25T12:00:00.000Z',
      },
      {
        id: 'f4',
        name: 'limespot-macros-4.json',
        createdTime: '2026-12-18T12:00:00.000Z',
      },
      {
        id: 'f3',
        name: 'limespot-macros-3.json',
        createdTime: '2026-12-11T12:00:00.000Z',
      },
      {
        id: 'f2',
        name: 'limespot-macros-2.json',
        createdTime: '2026-12-04T12:00:00.000Z',
      },
      {
        id: 'f1',
        name: 'limespot-macros-1.json',
        createdTime: '2026-11-27T12:00:00.000Z',
      },
    ];
    const deletedIds: string[] = [];
    let uploadedFilename = '';

    const mockTokenProvider: DriveAuthTokenProvider = {
      isConfigured: () => true,
      getToken: async () => 'mock-access-token',
      invalidateToken: async () => undefined,
    };

    const mockDriveClient: DriveBackupStorageClient = {
      async ensureProfileFolder(_token, rootName, profileName) {
        expect(rootName).toBe('Shihab Macro Tool Backups');
        expect(profileName).toBe('LimeSpot');
        return 'folder-limespot-123';
      },
      async uploadJsonSnapshot(_token, _folderId, filename) {
        uploadedFilename = filename;
        return {
          id: 'f5',
          name: filename,
          createdTime: '2026-12-25T12:00:00.000Z',
        };
      },
      async listSnapshots() {
        return existingSnapshots;
      },
      async deleteFile(_token, fileId) {
        deletedIds.push(fileId);
      },
    };

    let currentTime = new Date('2026-12-25T12:00:00.000Z');
    const driveService = new DriveBackupService({
      backupIo,
      profileRepo,
      tokenProvider: mockTokenProvider,
      driveClient: mockDriveClient,
      rootFolderName: 'Shihab Macro Tool Backups',
      clock: () => currentTime,
    });

    await driveService.setEnabled(true);
    expect(
      isWeeklyBackupDue(
        { ...DEFAULT_PROFILE_CONFIG.driveBackup, enabled: true },
        currentTime.valueOf(),
      ),
    ).toBe(true);

    const res = await driveService.runScheduledCheckIfDue();
    expect(res?.ok).toBe(true);
    expect(uploadedFilename).toBe('limespot-macros-2026-12-25T12-00-00Z.json');
    expect(deletedIds).toEqual(['f1']);

    // Immediately after success, scheduled check should be a no-op
    expect(await driveService.runScheduledCheckIfDue()).toBeNull();

    // 7 days later, weekly backup becomes due again
    currentTime = new Date(currentTime.valueOf() + WEEKLY_BACKUP_INTERVAL_MS);
    const updatedConfig = (await profileService.getProfileConfig()).driveBackup;
    expect(isWeeklyBackupDue(updatedConfig, currentTime.valueOf())).toBe(true);
  });
});
