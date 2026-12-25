import {
  DEFAULT_PROFILE_CONFIG,
  type ProfileConfig,
} from '../../domain/profile/types';
import type {
  ProfileConfigPhysicalRecord,
  ShihabMacroDatabase,
} from './database';

export interface ProfileRepository {
  load(): Promise<ProfileConfig>;
  save(config: ProfileConfig): Promise<ProfileConfig>;
}

export class DexieProfileRepository implements ProfileRepository {
  private readonly db: ShihabMacroDatabase;

  constructor(db: ShihabMacroDatabase) {
    this.db = db;
  }

  async load(): Promise<ProfileConfig> {
    const record = await this.db.profileConfig.get('global');
    if (record === undefined) {
      return structuredClone(DEFAULT_PROFILE_CONFIG);
    }

    return {
      profileName: record.profileName,
      pasteMode: record.pasteMode,
      driveBackup: { ...record.driveBackup },
      lastManualExportAt: record.lastManualExportAt,
    };
  }

  async save(config: ProfileConfig): Promise<ProfileConfig> {
    const physical: ProfileConfigPhysicalRecord = {
      id: 'global',
      profileName: config.profileName,
      pasteMode: config.pasteMode,
      driveBackup: { ...config.driveBackup },
      lastManualExportAt: config.lastManualExportAt,
    };

    await this.db.profileConfig.put(physical);
    return this.load();
  }
}
