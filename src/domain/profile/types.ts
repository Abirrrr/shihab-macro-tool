import { DomainValidationError } from '../macro/types';

export type PasteMode = 'clipboard-only' | 'automatic';

export type DriveBackupStatus = 'idle' | 'success' | 'error';

export interface DriveBackupConfig {
  readonly enabled: boolean;
  readonly cadence: 'weekly';
  readonly retentionCount: number;
  readonly folderId: string | null;
  readonly lastSuccessAt: string | null;
  readonly lastAttemptAt: string | null;
  readonly lastStatus: DriveBackupStatus;
  readonly lastError: string | null;
}

export interface ProfileConfig {
  readonly profileName: string;
  readonly pasteMode: PasteMode;
  readonly driveBackup: DriveBackupConfig;
  readonly lastManualExportAt: string | null;
}

export const DEFAULT_PROFILE_CONFIG: ProfileConfig = {
  profileName: '',
  pasteMode: 'clipboard-only',
  driveBackup: {
    enabled: false,
    cadence: 'weekly',
    retentionCount: 4,
    folderId: null,
    lastSuccessAt: null,
    lastAttemptAt: null,
    lastStatus: 'idle',
    lastError: null,
  },
  lastManualExportAt: null,
};

export const MAX_PROFILE_NAME_LENGTH = 48;

export function validateProfileName(rawName: string): string {
  const trimmed = rawName.trim();
  if (trimmed.length === 0) {
    throw new DomainValidationError(
      'empty-profile-name',
      'Profile name cannot be empty (e.g., Artos or LimeSpot).',
    );
  }
  if (trimmed.length > MAX_PROFILE_NAME_LENGTH) {
    throw new DomainValidationError(
      'profile-name-too-long',
      `Profile name must be ${MAX_PROFILE_NAME_LENGTH} characters or fewer.`,
    );
  }
  return trimmed;
}

export function slugifyProfileName(profileName: string): string {
  const slug = profileName
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');
  return slug.length > 0 ? slug : 'profile';
}
