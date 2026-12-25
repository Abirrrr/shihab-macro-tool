import type { DriveBackupActionResponse } from '../domain/delivery/protocol';
import type { DriveBackupConfig } from '../domain/profile/types';
import type { DriveBackupStorageClient } from '../infrastructure/drive/drive-client';
import type { DriveAuthTokenProvider } from '../infrastructure/drive/oauth-token';
import type { ProfileRepository } from '../infrastructure/persistence/profile-repository';
import type { BackupIoService } from './backup-io-service';

export const WEEKLY_BACKUP_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
export const DRIVE_BACKUP_ALARM_NAME = 'shihab-weekly-drive-backup';

export function isWeeklyBackupDue(
  config: DriveBackupConfig,
  nowMs: number,
): boolean {
  if (!config.enabled) return false;
  if (config.lastSuccessAt === null) return true;
  const lastMs = Date.parse(config.lastSuccessAt);
  if (!Number.isFinite(lastMs)) return true;
  return nowMs - lastMs >= WEEKLY_BACKUP_INTERVAL_MS;
}

export class DriveBackupService {
  private readonly backupIo: BackupIoService;
  private readonly profileRepo: ProfileRepository;
  private readonly tokenProvider: DriveAuthTokenProvider;
  private readonly driveClient: DriveBackupStorageClient;
  private readonly rootFolderName: string;
  private readonly clock: () => Date;
  private running = false;

  constructor(deps: {
    readonly backupIo: BackupIoService;
    readonly profileRepo: ProfileRepository;
    readonly tokenProvider: DriveAuthTokenProvider;
    readonly driveClient: DriveBackupStorageClient;
    readonly rootFolderName: string;
    readonly clock?: () => Date;
  }) {
    this.backupIo = deps.backupIo;
    this.profileRepo = deps.profileRepo;
    this.tokenProvider = deps.tokenProvider;
    this.driveClient = deps.driveClient;
    this.rootFolderName = deps.rootFolderName;
    this.clock = deps.clock ?? (() => new Date());
  }

  async setEnabled(enabled: boolean): Promise<DriveBackupActionResponse> {
    const profile = await this.profileRepo.load();
    const updated = await this.profileRepo.save({
      ...profile,
      driveBackup: {
        ...profile.driveBackup,
        enabled,
        ...(enabled ? { lastError: null } : {}),
      },
    });

    return {
      ok: true,
      message: enabled
        ? 'Weekly Google Drive Auto-Backup enabled.'
        : 'Weekly Google Drive Auto-Backup paused.',
      driveBackup: updated.driveBackup,
    };
  }

  async runScheduledCheckIfDue(): Promise<DriveBackupActionResponse | null> {
    const profile = await this.profileRepo.load();
    if (!isWeeklyBackupDue(profile.driveBackup, this.clock().valueOf())) {
      return null;
    }
    return this.runBackupNow(false);
  }

  async runBackupNow(interactive: boolean): Promise<DriveBackupActionResponse> {
    if (this.running) {
      return {
        ok: false,
        message: 'A Google Drive backup is already in progress.',
      };
    }

    this.running = true;
    const attemptIso = this.clock().toISOString();
    const profile = await this.profileRepo.load();

    try {
      if (!this.tokenProvider.isConfigured()) {
        const message =
          'Add your Google Cloud OAuth Client ID to config/extension-identity.json and rebuild once to enable Drive backups.';
        const failed = await this.profileRepo.save({
          ...profile,
          driveBackup: {
            ...profile.driveBackup,
            lastAttemptAt: attemptIso,
            lastStatus: 'error',
            lastError: message,
          },
        });
        return {
          ok: false,
          message,
          driveBackup: failed.driveBackup,
        };
      }

      const token = await this.tokenProvider.getToken(interactive);
      const profileFolderName = profile.profileName.trim() || 'Default';
      const exported = await this.backupIo.buildBackupJson(false);

      let folderId: string;
      try {
        folderId = await this.driveClient.ensureProfileFolder(
          token,
          this.rootFolderName,
          profileFolderName,
          profile.driveBackup.folderId,
        );
      } catch (err) {
        if (err instanceof Error && err.message.includes('HTTP 401')) {
          await this.tokenProvider.invalidateToken(token);
        }
        throw err;
      }

      const uploaded = await this.driveClient.uploadJsonSnapshot(
        token,
        folderId,
        exported.filename,
        exported.jsonText,
      );

      const retentionCount = Math.max(1, profile.driveBackup.retentionCount);
      let prunedCount = 0;
      try {
        const snapshots = await this.driveClient.listSnapshots(token, folderId);
        const toDelete = snapshots.slice(retentionCount);
        for (const stale of toDelete) {
          await this.driveClient.deleteFile(token, stale.id);
          prunedCount += 1;
        }
      } catch {
        // Upload already succeeded; pruning can safely retry next run.
      }

      const successIso = this.clock().toISOString();
      const saved = await this.profileRepo.save({
        ...profile,
        driveBackup: {
          ...profile.driveBackup,
          enabled: interactive ? true : profile.driveBackup.enabled,
          folderId,
          lastAttemptAt: attemptIso,
          lastSuccessAt: successIso,
          lastStatus: 'success',
          lastError: null,
        },
      });

      return {
        ok: true,
        message: `Backed up ${exported.macroCount} macro(s) to Google Drive (${uploaded.name}).`,
        driveBackup: saved.driveBackup,
        uploadedFilename: uploaded.name,
        prunedCount,
      };
    } catch (err) {
      const errorMessage =
        err instanceof Error
          ? err.message
          : 'Google Drive backup failed unexpectedly.';
      const failed = await this.profileRepo.save({
        ...profile,
        driveBackup: {
          ...profile.driveBackup,
          lastAttemptAt: attemptIso,
          lastStatus: 'error',
          lastError: errorMessage,
        },
      });
      return {
        ok: false,
        message: errorMessage,
        driveBackup: failed.driveBackup,
      };
    } finally {
      this.running = false;
    }
  }
}
