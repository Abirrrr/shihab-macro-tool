import {
  validateProfileName,
  type DriveBackupConfig,
  type PasteMode,
  type ProfileConfig,
} from '../domain/profile/types';
import type { ProfileRepository } from '../infrastructure/persistence/profile-repository';

export class ProfileService {
  private readonly repo: ProfileRepository;

  constructor(repo: ProfileRepository) {
    this.repo = repo;
  }

  async getProfileConfig(): Promise<ProfileConfig> {
    return this.repo.load();
  }

  async setProfileName(rawName: string): Promise<ProfileConfig> {
    const profileName = validateProfileName(rawName);
    const current = await this.repo.load();
    const renamed = current.profileName !== profileName;
    return this.repo.save({
      ...current,
      profileName,
      driveBackup: renamed
        ? { ...current.driveBackup, folderId: null }
        : current.driveBackup,
    });
  }

  async setPasteMode(pasteMode: PasteMode): Promise<ProfileConfig> {
    const current = await this.repo.load();
    return this.repo.save({
      ...current,
      pasteMode,
    });
  }

  async recordManualExport(exportedAtIso: string): Promise<ProfileConfig> {
    const current = await this.repo.load();
    return this.repo.save({
      ...current,
      lastManualExportAt: exportedAtIso,
    });
  }

  async updateDriveBackupConfig(
    patch: Partial<DriveBackupConfig>,
  ): Promise<ProfileConfig> {
    const current = await this.repo.load();
    return this.repo.save({
      ...current,
      driveBackup: {
        ...current.driveBackup,
        ...patch,
      },
    });
  }
}
