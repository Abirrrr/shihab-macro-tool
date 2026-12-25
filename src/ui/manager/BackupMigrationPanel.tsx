import { useRef, useState } from 'react';
import extensionIdentity from '../../../config/extension-identity.json';
import type {
  NativeBackupPreview,
  RestoreMode,
} from '../../application/backup-io-service';
import type { WorkspaceMigrationPreview } from '../../application/workspace-migration';
import type {
  DriveBackupActionResponse,
  DriveBackupRunNowMessage,
  DriveBackupSetEnabledMessage,
} from '../../domain/delivery/protocol';
import {
  slugifyProfileName,
  type ProfileConfig,
} from '../../domain/profile/types';
import type { AppServices } from '../../infrastructure/runtime/services';
import { formatBytes } from '../utils/search';

interface BackupMigrationPanelProps {
  readonly services: AppServices;
  readonly profile: ProfileConfig;
  readonly onDataChanged: () => Promise<void>;
  readonly onToast: (message: string) => void;
}

function formatTimestamp(iso: string | null): string {
  if (iso === null) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.valueOf())) return 'Never';
  return date.toLocaleString();
}

function triggerFileDownload(filename: string, jsonText: string): void {
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function BackupMigrationPanel({
  services,
  profile,
  onDataChanged,
  onToast,
}: BackupMigrationPanelProps) {
  const isOAuthConfigured =
    extensionIdentity.googleOAuthClientId.trim().length > 0;

  // Google Drive auto-backup state
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveMessage, setDriveMessage] = useState<string | null>(null);

  // Manual JSON Export / Restore state
  const nativeFileInputRef = useRef<HTMLInputElement>(null);
  const [exporting, setExporting] = useState(false);
  const [nativeImportText, setNativeImportText] = useState<string | null>(null);
  const [nativePreview, setNativePreview] =
    useState<NativeBackupPreview | null>(null);
  const [nativeError, setNativeError] = useState<string | null>(null);
  const [restoringNative, setRestoringNative] = useState(false);

  // AI-Support-Workspace v7 migration state
  const workspaceFileInputRef = useRef<HTMLInputElement>(null);
  const [workspaceJsonText, setWorkspaceJsonText] = useState<string | null>(
    null,
  );
  const [workspacePreview, setWorkspacePreview] =
    useState<WorkspaceMigrationPreview | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [migratingWorkspace, setMigratingWorkspace] = useState(false);

  async function sendDriveMessage(
    msg: DriveBackupRunNowMessage | DriveBackupSetEnabledMessage,
  ): Promise<DriveBackupActionResponse> {
    const runtime = (
      globalThis as typeof globalThis & {
        chrome?: {
          runtime?: {
            sendMessage?: (
              payload: DriveBackupRunNowMessage | DriveBackupSetEnabledMessage,
            ) => Promise<DriveBackupActionResponse>;
          };
        };
      }
    ).chrome?.runtime;

    if (typeof runtime?.sendMessage !== 'function') {
      return {
        ok: false,
        message: 'Background service worker is unavailable in this view.',
      };
    }
    return runtime.sendMessage(msg);
  }

  async function handleToggleDriveEnabled(nextEnabled: boolean) {
    setDriveBusy(true);
    setDriveMessage(null);
    try {
      const res = await sendDriveMessage({
        type: 'backup:drive-set-enabled',
        enabled: nextEnabled,
      });
      setDriveMessage(res.message);
      await onDataChanged();
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleRunDriveBackupNow() {
    setDriveBusy(true);
    setDriveMessage(null);
    try {
      const res = await sendDriveMessage({
        type: 'backup:drive-run-now',
        interactive: true,
      });
      setDriveMessage(res.message);
      if (res.ok) {
        onToast(res.message);
      }
      await onDataChanged();
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleExportManualJson() {
    setExporting(true);
    setNativeError(null);
    try {
      const result = await services.backupIoService.buildBackupJson(true);
      triggerFileDownload(result.filename, result.jsonText);
      await onDataChanged();
      onToast(`Exported ${result.macroCount} macro(s) to ${result.filename}.`);
    } catch (err) {
      setNativeError(
        err instanceof Error ? err.message : 'Could not export backup JSON.',
      );
    } finally {
      setExporting(false);
    }
  }

  async function handleSelectNativeBackupFile(file: File | undefined) {
    if (file === undefined) return;
    setNativeError(null);
    setNativePreview(null);
    setNativeImportText(null);
    try {
      const text = await file.text();
      const preview = services.backupIoService.previewBackup(text);
      setNativeImportText(text);
      setNativePreview(preview);
    } catch (err) {
      setNativeError(
        err instanceof Error ? err.message : 'Invalid backup JSON file.',
      );
    } finally {
      if (nativeFileInputRef.current !== null) {
        nativeFileInputRef.current.value = '';
      }
    }
  }

  async function handleExecuteNativeRestore(mode: RestoreMode) {
    if (nativeImportText === null) return;
    setRestoringNative(true);
    setNativeError(null);
    try {
      const summary = await services.backupIoService.restoreBackup(
        nativeImportText,
        mode,
      );
      setNativeImportText(null);
      setNativePreview(null);
      await onDataChanged();
      const skippedNote =
        summary.skippedDuplicateTriggers.length > 0
          ? ` (${summary.skippedDuplicateTriggers.length} duplicate trigger(s) skipped)`
          : '';
      onToast(
        `Restored ${summary.importedTextCount} Text + ${summary.importedImageCount} Image macro(s)${skippedNote}.`,
      );
    } catch (err) {
      setNativeError(
        err instanceof Error ? err.message : 'Could not restore backup.',
      );
    } finally {
      setRestoringNative(false);
    }
  }

  async function handleSelectWorkspaceBackupFile(file: File | undefined) {
    if (file === undefined) return;
    setWorkspaceError(null);
    setWorkspacePreview(null);
    setWorkspaceJsonText(null);
    try {
      const text = await file.text();
      const preview = services.workspaceMigrator.previewMigration(text);
      setWorkspaceJsonText(text);
      setWorkspacePreview(preview);
    } catch (err) {
      setWorkspaceError(
        err instanceof Error
          ? err.message
          : 'Could not read AI-Support-Workspace backup file.',
      );
    } finally {
      if (workspaceFileInputRef.current !== null) {
        workspaceFileInputRef.current.value = '';
      }
    }
  }

  async function handleExecuteWorkspaceMigration(mode: RestoreMode) {
    if (workspaceJsonText === null) return;
    setMigratingWorkspace(true);
    setWorkspaceError(null);
    try {
      const summary = await services.workspaceMigrator.runMigration(
        workspaceJsonText,
        mode,
      );
      setWorkspaceJsonText(null);
      setWorkspacePreview(null);
      await onDataChanged();
      const skippedNote =
        summary.skippedDuplicateTriggers.length > 0
          ? ` (${summary.skippedDuplicateTriggers.length} duplicate trigger(s) skipped)`
          : '';
      onToast(
        `Migrated ${summary.importedTextCount} Text + ${summary.importedImageCount} Image macro(s) from AI-Support-Workspace${skippedNote}.`,
      );
    } catch (err) {
      setWorkspaceError(
        err instanceof Error
          ? err.message
          : 'Migration from AI-Support-Workspace failed.',
      );
    } finally {
      setMigratingWorkspace(false);
    }
  }

  const profileLabel = profile.profileName.trim() || 'Default';

  return (
    <section className="mx-auto max-w-2xl space-y-5">
      {/* 1. Weekly Google Drive Auto-Backup */}
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Weekly Google Drive Auto-Backup
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Each Chrome profile backs up automatically every 7 days to its own
              Google Drive with rolling {profile.driveBackup.retentionCount}
              -week retention and missed-run catch-up.
            </p>
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
              profile.driveBackup.lastStatus === 'success'
                ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : profile.driveBackup.lastStatus === 'error'
                  ? 'border border-rose-500/40 bg-rose-500/15 text-rose-300'
                  : 'border border-slate-700 bg-slate-800 text-slate-300'
            }`}
          >
            {profile.driveBackup.lastStatus === 'success'
              ? 'Up to date'
              : profile.driveBackup.lastStatus === 'error'
                ? 'Attention needed'
                : profile.driveBackup.enabled
                  ? 'Scheduled'
                  : 'Paused'}
          </span>
        </div>

        <div className="mt-3 space-y-1 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">
          <div>
            <span className="text-slate-500">Drive folder:</span>{' '}
            <code>
              My Drive / {extensionIdentity.driveRootFolderName} /{' '}
              {profileLabel} /
            </code>
          </div>
          <div>
            <span className="text-slate-500">Snapshot prefix:</span>{' '}
            <code>{slugifyProfileName(profileLabel)}-macros-</code>
          </div>
          <div>
            <span className="text-slate-500">Last Drive backup:</span>{' '}
            {formatTimestamp(profile.driveBackup.lastSuccessAt)}
          </div>
          {profile.driveBackup.lastError !== null && (
            <p className="text-rose-400">{profile.driveBackup.lastError}</p>
          )}
        </div>

        {!isOAuthConfigured && (
          <div className="mt-3 space-y-1 rounded-lg border border-amber-500/30 bg-amber-950/25 p-3 text-xs text-amber-200">
            <p className="font-semibold">
              One-time Google Cloud OAuth setup (covers all Chrome profiles):
            </p>
            <p className="text-amber-200/90">
              Create one Chrome Extension OAuth Client ID in Google Cloud
              Console using Extension ID{' '}
              <code className="rounded bg-slate-950 px-1 py-0.5 text-indigo-300">
                {extensionIdentity.extensionId}
              </code>{' '}
              (enable Drive API + <code>drive.file</code> scope), paste it into{' '}
              <code>config/extension-identity.json</code> under{' '}
              <code>googleOAuthClientId</code>, and run <code>pnpm build</code>.
            </p>
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={driveBusy}
            onClick={() => void handleRunDriveBackupNow()}
            className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {driveBusy ? 'Backing up...' : 'Back Up to Google Drive Now'}
          </button>
          <button
            type="button"
            disabled={driveBusy}
            onClick={() =>
              void handleToggleDriveEnabled(!profile.driveBackup.enabled)
            }
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            {profile.driveBackup.enabled
              ? 'Pause Weekly Schedule'
              : 'Enable Weekly Schedule'}
          </button>
        </div>

        {driveMessage !== null && (
          <p role="status" className="mt-2 text-xs text-indigo-300">
            {driveMessage}
          </p>
        )}
      </div>

      {/* 2. Manual JSON Export & Restore */}
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Manual JSON Backup &amp; Restore
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Portable <code>shihab-macro-tool-backup</code> v1 file containing
              all Text &amp; lossless PNG Image macros for this profile.
            </p>
          </div>
          <span className="text-[11px] text-slate-500">
            Last export: {formatTimestamp(profile.lastManualExportAt)}
          </span>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportManualJson()}
            className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {exporting ? 'Exporting...' : 'Export Backup JSON'}
          </button>

          <input
            ref={nativeFileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) =>
              void handleSelectNativeBackupFile(e.target.files?.[0])
            }
            className="hidden"
            aria-label="Choose Shihab Macro Tool backup JSON"
          />
          <button
            type="button"
            disabled={restoringNative}
            onClick={() => nativeFileInputRef.current?.click()}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            Import Backup JSON...
          </button>
        </div>

        {nativePreview !== null && (
          <div className="mt-3 rounded-lg border border-indigo-500/40 bg-indigo-950/30 p-3 text-xs">
            <p className="font-semibold text-indigo-200">
              Ready to import backup from &quot;
              {nativePreview.profileName || 'Unnamed'}&quot;
            </p>
            <p className="mt-1 text-slate-300">
              {nativePreview.textMacroCount} Text macro(s) •{' '}
              {nativePreview.imageMacroCount} Image macro(s) (
              {formatBytes(nativePreview.totalAssetBytes)}) • Exported{' '}
              {formatTimestamp(nativePreview.exportedAt)}
            </p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={restoringNative}
                onClick={() => void handleExecuteNativeRestore('merge')}
                className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {restoringNative
                  ? 'Importing...'
                  : 'Merge (Skip Duplicate Triggers)'}
              </button>
              <button
                type="button"
                disabled={restoringNative}
                onClick={() => void handleExecuteNativeRestore('replace')}
                className="rounded-md border border-rose-500/40 bg-rose-950/40 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-900/50 disabled:opacity-50"
              >
                Replace All Macros in Profile
              </button>
              <button
                type="button"
                disabled={restoringNative}
                onClick={() => {
                  setNativePreview(null);
                  setNativeImportText(null);
                }}
                className="rounded-md px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {nativeError !== null && (
          <p role="alert" className="mt-2 text-xs text-rose-400">
            {nativeError}
          </p>
        )}
      </div>

      {/* 3. One-Time AI-Support-Workspace Backup v7 Migrator */}
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Migrate from AI-Support-Workspace (Backup v7)
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              One-time migrator that imports all Text &amp; Image snippets and
              assets while cleanly ignoring Knowledge, AI/Ollama settings, usage
              counters, and tags.
            </p>
          </div>
        </div>

        <div className="mt-3">
          <input
            ref={workspaceFileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) =>
              void handleSelectWorkspaceBackupFile(e.target.files?.[0])
            }
            className="hidden"
            aria-label="Choose AI-Support-Workspace Backup v7 JSON"
          />
          <button
            type="button"
            disabled={migratingWorkspace}
            onClick={() => workspaceFileInputRef.current?.click()}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-800 disabled:opacity-50"
          >
            Select AI-Support-Workspace Backup File...
          </button>
        </div>

        {workspacePreview !== null && (
          <div className="mt-3 rounded-lg border border-emerald-500/40 bg-emerald-950/25 p-3 text-xs">
            <p className="font-semibold text-emerald-200">
              AI-Support-Workspace Backup v{workspacePreview.formatVersion}{' '}
              Ready
            </p>
            <p className="mt-1 text-slate-300">
              Will import: <strong>{workspacePreview.textCount}</strong> Text
              macro(s) and <strong>{workspacePreview.imageCount}</strong> Image
              macro(s).
            </p>
            <p className="mt-0.5 text-slate-400">
              Cleanly skipped: {workspacePreview.ignoredKnowledgeCount}{' '}
              Knowledge entries, {workspacePreview.ignoredUsageStatsCount} usage
              stats, {workspacePreview.ignoredGeneratedMetadataCount} generated
              tag records.
            </p>
            {workspacePreview.warnings.length > 0 && (
              <ul className="mt-2 list-disc pl-4 text-amber-300">
                {workspacePreview.warnings.slice(0, 5).map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            )}
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={migratingWorkspace}
                onClick={() => void handleExecuteWorkspaceMigration('merge')}
                className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {migratingWorkspace
                  ? 'Migrating...'
                  : 'Import & Merge (Keep Existing)'}
              </button>
              <button
                type="button"
                disabled={migratingWorkspace}
                onClick={() => void handleExecuteWorkspaceMigration('replace')}
                className="rounded-md border border-rose-500/40 bg-rose-950/40 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-900/50 disabled:opacity-50"
              >
                Replace All Macros in Profile
              </button>
              <button
                type="button"
                disabled={migratingWorkspace}
                onClick={() => {
                  setWorkspacePreview(null);
                  setWorkspaceJsonText(null);
                }}
                className="rounded-md px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {workspaceError !== null && (
          <p role="alert" className="mt-2 text-xs text-rose-400">
            {workspaceError}
          </p>
        )}
      </div>
    </section>
  );
}
