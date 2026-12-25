import type { MacroKind } from '../macro/types';
import type { DriveBackupConfig } from '../profile/types';

export const TRIGGER_CATALOG_PORT_NAME = 'shihab-macro-trigger-catalog';
export const NATIVE_PROTOCOL_VERSION = 1;

export interface TriggerCatalogEntry {
  readonly id: string;
  readonly trigger: string;
  readonly kind: MacroKind;
}

export interface TriggerCatalogSnapshot {
  readonly epoch: number;
  readonly revision: number;
  readonly entries: readonly TriggerCatalogEntry[];
}

export interface CatalogInvalidatePortMessage {
  readonly type: 'catalog:invalidate';
  readonly epoch: number;
}

export interface CatalogSnapshotPortMessage {
  readonly type: 'catalog:snapshot';
  readonly snapshot: TriggerCatalogSnapshot;
}

export type CatalogPortMessage =
  CatalogInvalidatePortMessage | CatalogSnapshotPortMessage;

export interface CatalogRefreshRequestMessage {
  readonly type: 'catalog:refresh-request';
}

export interface ExecuteTriggerRequestMessage {
  readonly type: 'delivery:execute-trigger';
  readonly requestId: string;
  readonly epoch: number;
  readonly macroId: string;
  readonly trigger: string;
  readonly kind: MacroKind;
}

export interface CommitAutoPasteRequestMessage {
  readonly type: 'delivery:commit-auto-paste';
  readonly requestId: string;
  readonly pasteToken: string;
}

export interface CommitAutoPasteResponse {
  readonly ok: boolean;
  readonly pasted: boolean;
  readonly message: string;
}

export interface GetCompanionStatusRequestMessage {
  readonly type: 'companion:get-status';
}

export type CompanionConnectionStatus =
  'ready' | 'permission-required' | 'not-installed' | 'incompatible' | 'error';

export interface CompanionStatusResponse {
  readonly status: CompanionConnectionStatus;
  readonly hostVersion?: string;
  readonly persistent?: boolean;
  readonly message: string;
}

export interface NativePasteContext {
  readonly foregroundHwnd: string;
  readonly rootHwnd: string;
  readonly processId: number;
  readonly clipboardSequenceNumber: number;
}

export type DeliveryFailureCode =
  | 'stale-catalog'
  | 'stale-trigger'
  | 'macro-unavailable'
  | 'asset-unavailable'
  | 'delivery-busy'
  | 'permission-required'
  | 'native-permission-required'
  | 'companion-unavailable'
  | 'companion-incompatible'
  | 'native-clipboard-busy'
  | 'native-clipboard-failed'
  | 'native-invalid-png'
  | 'offscreen-create-failed'
  | 'offscreen-message-failed'
  | 'clipboard-copy-event-unavailable'
  | 'clipboard-copy-command-failed'
  | 'clipboard-copy-data-failed'
  | 'unexpected-delivery-failure';

export interface ExecuteTriggerSuccessResponse {
  readonly ok: true;
  readonly kind: MacroKind;
  readonly mode: 'clipboard-only' | 'automatic-ready';
  readonly pasteToken?: string;
  readonly message: string;
}

export interface ExecuteTriggerFailureResponse {
  readonly ok: false;
  readonly code: DeliveryFailureCode;
  readonly message: string;
}

export type ExecuteTriggerResponse =
  ExecuteTriggerSuccessResponse | ExecuteTriggerFailureResponse;

export interface OffscreenWriteTextMessage {
  readonly target: 'offscreen';
  readonly type: 'offscreen:write-text-clipboard';
  readonly requestId: string;
  readonly plainText: string;
  readonly safeHtml: string;
}

export interface OffscreenWriteTextResponse {
  readonly ok: boolean;
  readonly requestId: string;
  readonly error?: DeliveryFailureCode;
}

// Drive Backup runtime messages
export interface DriveBackupRunNowMessage {
  readonly type: 'backup:drive-run-now';
  readonly interactive: boolean;
}

export interface DriveBackupSetEnabledMessage {
  readonly type: 'backup:drive-set-enabled';
  readonly enabled: boolean;
}

export interface DriveBackupActionResponse {
  readonly ok: boolean;
  readonly message: string;
  readonly driveBackup?: DriveBackupConfig;
  readonly uploadedFilename?: string;
  readonly prunedCount?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isCatalogPortMessage(
  value: unknown,
): value is CatalogPortMessage {
  if (!isRecord(value) || typeof value.type !== 'string') {
    return false;
  }
  if (value.type === 'catalog:invalidate') {
    return typeof value.epoch === 'number';
  }
  if (value.type === 'catalog:snapshot') {
    const snap = value.snapshot;
    return (
      isRecord(snap) &&
      typeof snap.epoch === 'number' &&
      typeof snap.revision === 'number' &&
      Array.isArray(snap.entries)
    );
  }
  return false;
}

export function isCatalogRefreshRequestMessage(
  value: unknown,
): value is CatalogRefreshRequestMessage {
  return isRecord(value) && value.type === 'catalog:refresh-request';
}

export function isExecuteTriggerRequestMessage(
  value: unknown,
): value is ExecuteTriggerRequestMessage {
  return (
    isRecord(value) &&
    value.type === 'delivery:execute-trigger' &&
    typeof value.requestId === 'string' &&
    typeof value.epoch === 'number' &&
    typeof value.macroId === 'string' &&
    typeof value.trigger === 'string' &&
    (value.kind === 'text' || value.kind === 'image')
  );
}

export function isCommitAutoPasteRequestMessage(
  value: unknown,
): value is CommitAutoPasteRequestMessage {
  return (
    isRecord(value) &&
    value.type === 'delivery:commit-auto-paste' &&
    typeof value.requestId === 'string' &&
    typeof value.pasteToken === 'string'
  );
}

export function isGetCompanionStatusRequestMessage(
  value: unknown,
): value is GetCompanionStatusRequestMessage {
  return isRecord(value) && value.type === 'companion:get-status';
}

export function isOffscreenWriteTextMessage(
  value: unknown,
): value is OffscreenWriteTextMessage {
  return (
    isRecord(value) &&
    value.target === 'offscreen' &&
    value.type === 'offscreen:write-text-clipboard' &&
    typeof value.requestId === 'string' &&
    typeof value.plainText === 'string' &&
    typeof value.safeHtml === 'string'
  );
}

export function isDriveBackupRunNowMessage(
  value: unknown,
): value is DriveBackupRunNowMessage {
  return (
    isRecord(value) &&
    value.type === 'backup:drive-run-now' &&
    typeof value.interactive === 'boolean'
  );
}

export function isDriveBackupSetEnabledMessage(
  value: unknown,
): value is DriveBackupSetEnabledMessage {
  return (
    isRecord(value) &&
    value.type === 'backup:drive-set-enabled' &&
    typeof value.enabled === 'boolean'
  );
}
