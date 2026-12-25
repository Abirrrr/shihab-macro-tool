import type { MacroKind } from '../macro/types';

export const TRIGGER_CATALOG_PORT_NAME = 'shihab-macro-trigger-catalog';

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

export type DeliveryFailureCode =
  | 'stale-catalog'
  | 'stale-trigger'
  | 'macro-unavailable'
  | 'delivery-busy'
  | 'permission-required'
  | 'offscreen-create-failed'
  | 'offscreen-message-failed'
  | 'clipboard-copy-event-unavailable'
  | 'clipboard-copy-command-failed'
  | 'clipboard-copy-data-failed'
  | 'image-companion-required'
  | 'unexpected-delivery-failure';

export interface ExecuteTriggerSuccessResponse {
  readonly ok: true;
  readonly kind: MacroKind;
  readonly mode: 'clipboard-only';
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
