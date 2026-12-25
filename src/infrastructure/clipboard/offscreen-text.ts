import type {
  TextClipboardTransport,
  TextClipboardWriteResult,
} from '../../application/delivery-coordinator';
import type {
  DeliveryFailureCode,
  OffscreenWriteTextMessage,
  OffscreenWriteTextResponse,
} from '../../domain/delivery/protocol';
import type { CompiledTextProjection } from '../../domain/macro/types';
import { hasTextClipboardPermission } from './permissions';

export const OFFSCREEN_DOCUMENT_PATH = 'offscreen.html';

/**
 * Writes exact deterministic text/plain + sanitized text/html representations
 * inside a Chrome MV3 offscreen document using a temporary copy handler.
 * Works reliably without document focus (unlike navigator.clipboard.write).
 */
export function copyTextRepresentations(
  doc: Document,
  projection: CompiledTextProjection,
): DeliveryFailureCode | undefined {
  let handlerExecuted = false;
  let representationsWritten = false;
  let dataWriteFailed = false;

  const copyListener = (event: Event) => {
    handlerExecuted = true;
    const clipboardEvent = event as ClipboardEvent & {
      readonly clipboardData?: DataTransfer | null;
    };
    const clipboardData = clipboardEvent.clipboardData;
    if (clipboardData === null || clipboardData === undefined) return;
    try {
      clipboardData.setData('text/plain', projection.plainText);
      clipboardData.setData('text/html', projection.safeHtml);
      clipboardEvent.preventDefault();
      representationsWritten = true;
    } catch {
      dataWriteFailed = true;
    }
  };

  try {
    doc.addEventListener('copy', copyListener);
  } catch {
    return 'clipboard-copy-event-unavailable';
  }

  let commandSucceeded = false;
  let commandFailed = false;
  let cleanupFailed = false;
  try {
    commandSucceeded = doc.execCommand('copy');
  } catch {
    commandFailed = true;
  } finally {
    try {
      doc.removeEventListener('copy', copyListener);
    } catch {
      cleanupFailed = true;
    }
  }

  if (commandFailed || !commandSucceeded) {
    return 'clipboard-copy-command-failed';
  }
  if (cleanupFailed || !handlerExecuted) {
    return 'clipboard-copy-event-unavailable';
  }
  if (dataWriteFailed) {
    return 'clipboard-copy-data-failed';
  }
  if (!representationsWritten) {
    return 'clipboard-copy-event-unavailable';
  }
  return undefined;
}

export interface OffscreenChromeApi {
  readonly offscreen?: {
    createDocument(parameters: {
      url: string;
      reasons: string[];
      justification: string;
    }): Promise<void>;
  };
  readonly runtime?: {
    getURL(path: string): string;
    getContexts?(filter: {
      contextTypes: string[];
      documentUrls?: string[];
    }): Promise<readonly unknown[]>;
    sendMessage(message: unknown): Promise<unknown>;
  };
}

export class OffscreenTextClipboardTransport implements TextClipboardTransport {
  private readonly chromeApi: OffscreenChromeApi;
  private readonly permissionCheck: () => Promise<boolean>;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(
    chromeApi: OffscreenChromeApi,
    permissionCheck: () => Promise<boolean> = hasTextClipboardPermission,
  ) {
    this.chromeApi = chromeApi;
    this.permissionCheck = permissionCheck;
  }

  async hasPermission(): Promise<boolean> {
    return this.permissionCheck();
  }

  async writeText(
    requestId: string,
    projection: CompiledTextProjection,
  ): Promise<TextClipboardWriteResult> {
    const run = async (): Promise<TextClipboardWriteResult> => {
      const created = await this.ensureOffscreenDocument();
      if (!created) {
        return { ok: false, error: 'offscreen-create-failed' };
      }

      const runtime = this.chromeApi.runtime;
      if (runtime === undefined) {
        return { ok: false, error: 'offscreen-message-failed' };
      }

      const message: OffscreenWriteTextMessage = {
        target: 'offscreen',
        type: 'offscreen:write-text-clipboard',
        requestId,
        plainText: projection.plainText,
        safeHtml: projection.safeHtml,
      };

      try {
        const raw = (await runtime.sendMessage(message)) as
          OffscreenWriteTextResponse | undefined;
        if (
          raw === undefined ||
          typeof raw !== 'object' ||
          raw.requestId !== requestId
        ) {
          return { ok: false, error: 'offscreen-message-failed' };
        }
        if (raw.ok) {
          return { ok: true };
        }
        return {
          ok: false,
          error: raw.error ?? 'clipboard-copy-command-failed',
        };
      } catch {
        return { ok: false, error: 'offscreen-message-failed' };
      }
    };

    const resultPromise = this.writeQueue.then(run, run);
    this.writeQueue = resultPromise.then(
      () => undefined,
      () => undefined,
    );
    return resultPromise;
  }

  private async ensureOffscreenDocument(): Promise<boolean> {
    const offscreen = this.chromeApi.offscreen;
    const runtime = this.chromeApi.runtime;
    if (offscreen === undefined || runtime === undefined) {
      return false;
    }

    const offscreenUrl = runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
    if (typeof runtime.getContexts === 'function') {
      try {
        const existing = await runtime.getContexts({
          contextTypes: ['OFFSCREEN_DOCUMENT'],
          documentUrls: [offscreenUrl],
        });
        if (existing.length > 0) {
          return true;
        }
      } catch {
        // Proceed to createDocument below.
      }
    }

    try {
      await offscreen.createDocument({
        url: OFFSCREEN_DOCUMENT_PATH,
        reasons: ['CLIPBOARD'],
        justification:
          'Write pre-compiled rich text and plain text macro representations to the clipboard after a user-typed trigger.',
      });
      return true;
    } catch (err) {
      if (
        err instanceof Error &&
        err.message.toLowerCase().includes('single offscreen document')
      ) {
        return true;
      }
      return false;
    }
  }
}
