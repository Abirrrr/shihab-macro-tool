import {
  NATIVE_PROTOCOL_VERSION,
  type NativePasteContext,
} from '../../domain/delivery/protocol';
import { hasNativeMessagingPermission } from './permissions';

export interface NativeCapabilitiesResult {
  readonly ok: boolean;
  readonly protocolVersion?: number;
  readonly hostVersion?: string;
  readonly persistent?: boolean;
  readonly error?: string;
}

export interface NativeWriteImageResult {
  readonly ok: boolean;
  readonly context?: NativePasteContext;
  readonly error?: string;
}

export interface NativeCaptureContextResult {
  readonly ok: boolean;
  readonly context?: NativePasteContext;
  readonly error?: string;
}

export interface NativePasteResult {
  readonly ok: boolean;
  readonly pasted?: boolean;
  readonly error?: string;
}

export interface NativeCompanionTransport {
  hasPermission(): Promise<boolean>;
  getCapabilities(requestId: string): Promise<NativeCapabilitiesResult>;
  writeImagePng(
    requestId: string,
    pngBytes: Uint8Array,
  ): Promise<NativeWriteImageResult>;
  capturePasteContext(requestId: string): Promise<NativeCaptureContextResult>;
  pasteClipboard(
    requestId: string,
    context: NativePasteContext,
  ): Promise<NativePasteResult>;
  disconnect(): void;
}

export interface NativePortLike {
  postMessage(message: unknown): void;
  disconnect(): void;
  readonly onMessage: {
    addListener(listener: (message: unknown) => void): void;
  };
  readonly onDisconnect: {
    addListener(listener: () => void): void;
  };
}

export interface NativeMessagingChromeApi {
  readonly runtime?: {
    readonly id?: string;
    readonly lastError?: { readonly message?: string };
    connectNative?(hostName: string): NativePortLike;
  };
}

interface PendingNativeRequest {
  readonly resolve: (value: Record<string, unknown>) => void;
  readonly reject: (reason: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

const BASE64_CHUNK_BYTES = 0x6000; // 24 KiB (multiple of 3) avoids call-stack limits

export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return '';
  const chunks: string[] = [];
  for (
    let offset = 0;
    offset < bytes.byteLength;
    offset += BASE64_CHUNK_BYTES
  ) {
    const slice = bytes.subarray(
      offset,
      Math.min(bytes.byteLength, offset + BASE64_CHUNK_BYTES),
    );
    let binary = '';
    for (let i = 0; i < slice.length; i++) {
      binary += String.fromCharCode(slice[i] ?? 0);
    }
    chunks.push(binary);
  }
  return btoa(chunks.join(''));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parsePasteContext(raw: unknown): NativePasteContext | undefined {
  if (!isRecord(raw)) return undefined;
  if (
    typeof raw.foregroundHwnd !== 'string' ||
    typeof raw.rootHwnd !== 'string' ||
    typeof raw.processId !== 'number' ||
    typeof raw.clipboardSequenceNumber !== 'number'
  ) {
    return undefined;
  }
  return {
    foregroundHwnd: raw.foregroundHwnd,
    rootHwnd: raw.rootHwnd,
    processId: raw.processId,
    clipboardSequenceNumber: raw.clipboardSequenceNumber,
  };
}

/**
 * Maintains a warm persistent chrome.runtime.connectNative() port to the
 * Windows Native Companion so subsequent Image writes & Auto-Paste commands
 * run in single-digit milliseconds without spawning a fresh OS process.
 */
export class WarmNativeCompanionClient implements NativeCompanionTransport {
  private readonly hostName: string;
  private readonly chromeApi: NativeMessagingChromeApi;
  private readonly permissionCheck: () => Promise<boolean>;
  private port: NativePortLike | null = null;
  private readonly pending = new Map<string, PendingNativeRequest>();

  constructor(
    hostName: string,
    chromeApi: NativeMessagingChromeApi,
    permissionCheck: () => Promise<boolean> = hasNativeMessagingPermission,
  ) {
    this.hostName = hostName;
    this.chromeApi = chromeApi;
    this.permissionCheck = permissionCheck;
  }

  async hasPermission(): Promise<boolean> {
    return this.permissionCheck();
  }

  async getCapabilities(requestId: string): Promise<NativeCapabilitiesResult> {
    try {
      const res = await this.sendRequest(
        requestId,
        {
          protocolVersion: NATIVE_PROTOCOL_VERSION,
          requestId,
          command: 'get-capabilities',
        },
        2500,
      );
      if (res.ok === true) {
        return {
          ok: true,
          protocolVersion:
            typeof res.protocolVersion === 'number'
              ? res.protocolVersion
              : undefined,
          hostVersion:
            typeof res.hostVersion === 'string' ? res.hostVersion : undefined,
          persistent: res.persistent === true,
        };
      }
      return {
        ok: false,
        error: typeof res.error === 'string' ? res.error : 'host-error',
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'companion-unavailable',
      };
    }
  }

  async writeImagePng(
    requestId: string,
    pngBytes: Uint8Array,
  ): Promise<NativeWriteImageResult> {
    try {
      const res = await this.sendRequest(
        requestId,
        {
          protocolVersion: NATIVE_PROTOCOL_VERSION,
          requestId,
          command: 'write-image-png',
          pngBase64: bytesToBase64(pngBytes),
        },
        6000,
      );
      if (res.ok === true) {
        return {
          ok: true,
          context: parsePasteContext(res.context),
        };
      }
      return {
        ok: false,
        error:
          typeof res.error === 'string' ? res.error : 'native-clipboard-failed',
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'companion-unavailable',
      };
    }
  }

  async capturePasteContext(
    requestId: string,
  ): Promise<NativeCaptureContextResult> {
    try {
      const res = await this.sendRequest(
        requestId,
        {
          protocolVersion: NATIVE_PROTOCOL_VERSION,
          requestId,
          command: 'capture-paste-context',
        },
        2000,
      );
      if (res.ok === true) {
        const context = parsePasteContext(res.context);
        if (context !== undefined) {
          return { ok: true, context };
        }
      }
      return {
        ok: false,
        error:
          typeof res.error === 'string' ? res.error : 'foreground-unavailable',
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'companion-unavailable',
      };
    }
  }

  async pasteClipboard(
    requestId: string,
    context: NativePasteContext,
  ): Promise<NativePasteResult> {
    try {
      const res = await this.sendRequest(
        requestId,
        {
          protocolVersion: NATIVE_PROTOCOL_VERSION,
          requestId,
          command: 'paste-clipboard',
          expectedForegroundHwnd: context.foregroundHwnd,
          expectedRootHwnd: context.rootHwnd,
          expectedProcessId: context.processId,
          expectedClipboardSequenceNumber: context.clipboardSequenceNumber,
        },
        2500,
      );
      if (res.ok === true) {
        return { ok: true, pasted: res.pasted === true };
      }
      return {
        ok: false,
        pasted: false,
        error: typeof res.error === 'string' ? res.error : 'paste-declined',
      };
    } catch (err) {
      return {
        ok: false,
        pasted: false,
        error: err instanceof Error ? err.message : 'companion-unavailable',
      };
    }
  }

  disconnect(): void {
    const active = this.port;
    this.port = null;
    this.rejectAllPending('companion-disconnected');
    try {
      active?.disconnect();
    } catch {
      // Ignore disconnect errors.
    }
  }

  private ensurePort(): NativePortLike {
    if (this.port !== null) {
      return this.port;
    }

    const runtime = this.chromeApi.runtime;
    if (runtime === undefined || typeof runtime.connectNative !== 'function') {
      throw new Error('native-messaging-unavailable');
    }

    // Must be called as a method on runtime to avoid Chrome "Illegal invocation"
    const port = runtime.connectNative(this.hostName);
    this.port = port;

    port.onMessage.addListener((raw: unknown) => {
      if (!isRecord(raw) || typeof raw.requestId !== 'string') return;
      const entry = this.pending.get(raw.requestId);
      if (entry === undefined) return;
      clearTimeout(entry.timer);
      this.pending.delete(raw.requestId);
      entry.resolve(raw);
    });

    port.onDisconnect.addListener(() => {
      const lastError =
        this.chromeApi.runtime?.lastError?.message ?? 'companion-disconnected';
      if (this.port === port) {
        this.port = null;
      }
      this.rejectAllPending(lastError);
    });

    return port;
  }

  private sendRequest(
    requestId: string,
    payload: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      let port: NativePortLike;
      try {
        port = this.ensurePort();
      } catch (err) {
        reject(err instanceof Error ? err : new Error('companion-unavailable'));
        return;
      }

      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error('companion-timeout'));
      }, timeoutMs);

      this.pending.set(requestId, { resolve, reject, timer });

      try {
        port.postMessage(payload);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        this.disconnect();
        reject(err instanceof Error ? err : new Error('companion-post-failed'));
      }
    });
  }

  private rejectAllPending(reason: string): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      this.pending.delete(id);
    }
  }
}
