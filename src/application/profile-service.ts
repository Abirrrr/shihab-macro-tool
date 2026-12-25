import {
  validateProfileName,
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
    return this.repo.save({
      ...current,
      profileName,
    });
  }

  async setPasteMode(pasteMode: PasteMode): Promise<ProfileConfig> {
    const current = await this.repo.load();
    return this.repo.save({
      ...current,
      pasteMode,
    });
  }
}
