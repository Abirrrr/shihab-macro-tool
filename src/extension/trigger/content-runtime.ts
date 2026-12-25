import {
  isCatalogPortMessage,
  TRIGGER_CATALOG_PORT_NAME,
  type CommitAutoPasteRequestMessage,
  type CommitAutoPasteResponse,
  type ExecuteTriggerRequestMessage,
  type ExecuteTriggerResponse,
  type TriggerCatalogEntry,
} from '../../domain/delivery/protocol';
import {
  executeCompareAndSwapCleanup,
  findTriggerCandidate,
  isPendingCleanupStillFocused,
  resolveFocusedEditable,
} from './editor-adapter';
import { showDeliveryToast } from './toast';

export interface ContentPortLike {
  disconnect(): void;
  readonly onMessage: {
    addListener(listener: (message: unknown) => void): void;
  };
  readonly onDisconnect: {
    addListener(listener: () => void): void;
  };
}

export interface ContentRuntimeChromeApi {
  connect(connectInfo: { name: string }): ContentPortLike;
  sendMessage(
    message: ExecuteTriggerRequestMessage | CommitAutoPasteRequestMessage,
  ): Promise<unknown>;
}

const RUNTIME_INSTANCE_KEY = '__shihabMacroToolTriggerRuntime__';
const RECONNECT_DELAYS_MS = [250, 1000, 3000, 6000] as const;

export class TriggerContentRuntime {
  private readonly runtimeApi: ContentRuntimeChromeApi;
  private readonly doc: Document;
  private readonly win: Window & typeof globalThis;

  private port: ContentPortLike | null = null;
  private activeEpoch: number | null = null;
  private catalog = new Map<string, TriggerCatalogEntry>();
  private disposed = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlight = false;

  private readonly boundKeydown = (event: KeyboardEvent) => {
    this.handleKeydown(event);
  };

  private readonly boundWakeReconnect = () => {
    if (this.disposed) return;
    if (this.doc.visibilityState === 'hidden') return;
    if (this.port === null || this.activeEpoch === null) {
      if (this.reconnectTimer !== null) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      this.reconnectAttempt = 0;
      this.connectCatalogPort();
    }
  };

  constructor(
    runtimeApi: ContentRuntimeChromeApi,
    doc: Document,
    win: Window & typeof globalThis,
  ) {
    this.runtimeApi = runtimeApi;
    this.doc = doc;
    this.win = win;
  }

  start(): void {
    if (this.disposed) return;
    this.doc.addEventListener('keydown', this.boundKeydown, true);
    this.doc.addEventListener('visibilitychange', this.boundWakeReconnect);
    this.win.addEventListener('focus', this.boundWakeReconnect);
    this.connectCatalogPort();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.doc.removeEventListener('keydown', this.boundKeydown, true);
    this.doc.removeEventListener('visibilitychange', this.boundWakeReconnect);
    this.win.removeEventListener('focus', this.boundWakeReconnect);
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.clearCatalog();
    try {
      this.port?.disconnect();
    } catch {
      // Ignore disconnect errors when context is already torn down.
    }
    this.port = null;
  }

  private clearCatalog(): void {
    this.activeEpoch = null;
    this.catalog.clear();
  }

  private connectCatalogPort(): void {
    if (this.disposed || this.port !== null) return;

    let port: ContentPortLike;
    try {
      port = this.runtimeApi.connect({ name: TRIGGER_CATALOG_PORT_NAME });
    } catch (err) {
      this.clearCatalog();
      if (
        err instanceof Error &&
        err.message.toLowerCase().includes('context invalidated')
      ) {
        this.dispose();
        return;
      }
      this.scheduleReconnect();
      return;
    }

    this.port = port;
    this.reconnectAttempt = 0;

    port.onMessage.addListener((message: unknown) => {
      if (this.disposed || this.port !== port) return;
      if (!isCatalogPortMessage(message)) return;

      if (message.type === 'catalog:invalidate') {
        this.clearCatalog();
        return;
      }

      const nextMap = new Map<string, TriggerCatalogEntry>();
      for (const entry of message.snapshot.entries) {
        nextMap.set(entry.trigger, entry);
      }
      this.catalog = nextMap;
      this.activeEpoch = message.snapshot.epoch;
    });

    port.onDisconnect.addListener(() => {
      if (this.port === port) {
        this.port = null;
      }
      this.clearCatalog();
      if (!this.disposed) {
        this.scheduleReconnect();
      }
    });
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer !== null) return;
    const delay =
      RECONNECT_DELAYS_MS[
        Math.min(this.reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)
      ] ?? 6000;
    this.reconnectAttempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectCatalogPort();
    }, delay);
  }

  private handleKeydown(event: KeyboardEvent): void {
    if (
      this.disposed ||
      this.inFlight ||
      this.activeEpoch === null ||
      this.catalog.size === 0
    ) {
      return;
    }

    if (
      event.key !== ' ' ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.isComposing
    ) {
      return;
    }

    const editor = resolveFocusedEditable(event, this.doc);
    if (editor === null) return;

    const matched = findTriggerCandidate(editor, this.catalog);
    if (matched === null) return;

    event.preventDefault();
    event.stopPropagation();

    const capturedEpoch = this.activeEpoch;
    const requestId =
      typeof this.win.crypto?.randomUUID === 'function'
        ? this.win.crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

    this.inFlight = true;

    const request: ExecuteTriggerRequestMessage = {
      type: 'delivery:execute-trigger',
      requestId,
      epoch: capturedEpoch,
      macroId: matched.entry.id,
      trigger: matched.entry.trigger,
      kind: matched.entry.kind,
    };

    void this.runDeliverySequence(
      request,
      capturedEpoch,
      matched.cleanup,
    ).finally(() => {
      this.inFlight = false;
    });
  }

  private async runDeliverySequence(
    request: ExecuteTriggerRequestMessage,
    capturedEpoch: number,
    cleanup: Parameters<typeof executeCompareAndSwapCleanup>[0],
  ): Promise<void> {
    let raw: unknown;
    try {
      raw = await this.runtimeApi.sendMessage(request);
    } catch {
      if (!this.disposed) {
        showDeliveryToast(
          this.doc,
          'Macro delivery interrupted. Trigger preserved.',
          'error',
        );
      }
      return;
    }

    if (this.disposed) return;

    const response = raw as ExecuteTriggerResponse | undefined;
    if (response === undefined || typeof response !== 'object') {
      showDeliveryToast(
        this.doc,
        'Could not reach Shihab Macro Tool. Trigger preserved.',
        'error',
      );
      return;
    }

    if (!response.ok) {
      showDeliveryToast(this.doc, response.message, 'error');
      return;
    }

    if (this.activeEpoch !== capturedEpoch) {
      showDeliveryToast(
        this.doc,
        `${response.message} (trigger unchanged)`,
        'info',
      );
      return;
    }

    const cleanupResult = executeCompareAndSwapCleanup(cleanup);
    if (cleanupResult !== 'cleaned') {
      showDeliveryToast(
        this.doc,
        `${response.message} (trigger unchanged)`,
        'info',
      );
      return;
    }

    // Opt-in Windows guarded automatic Ctrl+V paste
    if (
      response.mode === 'automatic-ready' &&
      response.pasteToken !== undefined &&
      isPendingCleanupStillFocused(cleanup)
    ) {
      try {
        const commitRaw = (await this.runtimeApi.sendMessage({
          type: 'delivery:commit-auto-paste',
          requestId: request.requestId,
          pasteToken: response.pasteToken,
        })) as CommitAutoPasteResponse | undefined;

        if (!this.disposed) {
          if (commitRaw?.pasted === true) {
            showDeliveryToast(this.doc, commitRaw.message, 'success');
          } else {
            showDeliveryToast(
              this.doc,
              commitRaw?.message ?? response.message,
              'success',
            );
          }
        }
        return;
      } catch {
        // Safe fallback: clipboard is already prepared.
      }
    }

    if (!this.disposed) {
      showDeliveryToast(this.doc, response.message, 'success');
    }
  }
}

export function bootstrapTriggerContentRuntime(
  globalObj: Record<string, unknown>,
  createRuntime: () => TriggerContentRuntime,
): TriggerContentRuntime {
  const existing = globalObj[RUNTIME_INSTANCE_KEY] as
    { dispose?: () => void } | undefined;
  if (typeof existing?.dispose === 'function') {
    try {
      existing.dispose();
    } catch {
      // Ignore cleanup errors from stale context.
    }
  }

  const next = createRuntime();
  globalObj[RUNTIME_INSTANCE_KEY] = next;
  next.start();
  return next;
}
