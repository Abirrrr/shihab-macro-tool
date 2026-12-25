import type {
  DeliveryFailureCode,
  ExecuteTriggerRequestMessage,
  ExecuteTriggerResponse,
} from '../domain/delivery/protocol';
import type { CompiledTextProjection } from '../domain/macro/types';
import type { MacroRepository } from '../infrastructure/persistence/macro-repository';

export interface TextClipboardWriteResult {
  readonly ok: boolean;
  readonly error?: DeliveryFailureCode;
}

export interface TextClipboardTransport {
  hasPermission(): Promise<boolean>;
  writeText(
    requestId: string,
    projection: CompiledTextProjection,
  ): Promise<TextClipboardWriteResult>;
}

export class DeliveryCoordinator {
  private readonly repo: MacroRepository;
  private readonly textClipboard: TextClipboardTransport;
  private readonly getCurrentEpoch: () => number;
  private inFlight = false;

  constructor(deps: {
    readonly repo: MacroRepository;
    readonly textClipboard: TextClipboardTransport;
    readonly getCurrentEpoch: () => number;
  }) {
    this.repo = deps.repo;
    this.textClipboard = deps.textClipboard;
    this.getCurrentEpoch = deps.getCurrentEpoch;
  }

  async executeTrigger(
    request: ExecuteTriggerRequestMessage,
  ): Promise<ExecuteTriggerResponse> {
    if (request.epoch !== this.getCurrentEpoch()) {
      return {
        ok: false,
        code: 'stale-catalog',
        message: 'Macro catalog refreshed — try the trigger again.',
      };
    }

    if (this.inFlight) {
      return {
        ok: false,
        code: 'delivery-busy',
        message: 'Another macro is finishing — try again in a moment.',
      };
    }

    this.inFlight = true;
    try {
      const macro = await this.repo.get(request.macroId);
      if (macro === undefined) {
        return {
          ok: false,
          code: 'macro-unavailable',
          message: 'Macro no longer exists.',
        };
      }

      if (macro.trigger !== request.trigger || macro.kind !== request.kind) {
        return {
          ok: false,
          code: 'stale-trigger',
          message: 'Macro trigger was updated — try again.',
        };
      }

      if (macro.kind === 'image') {
        return {
          ok: false,
          code: 'image-companion-required',
          message:
            'Image triggers unlock in Milestone 4 (Windows Companion). Use Popup/Manager Copy for now.',
        };
      }

      const permitted = await this.textClipboard.hasPermission();
      if (!permitted) {
        return {
          ok: false,
          code: 'permission-required',
          message:
            'Enable Trigger Clipboard Delivery in Profile & Settings first.',
        };
      }

      // Uses save-time pre-compiled plainText + safeHtml directly (zero runtime AST walking)
      const writeResult = await this.textClipboard.writeText(
        request.requestId,
        macro.compiled,
      );

      if (!writeResult.ok) {
        return {
          ok: false,
          code: writeResult.error ?? 'unexpected-delivery-failure',
          message: 'Could not write macro to clipboard. Trigger preserved.',
        };
      }

      return {
        ok: true,
        kind: 'text',
        mode: 'clipboard-only',
        message: 'Snippet copied — press Ctrl+V',
      };
    } catch {
      return {
        ok: false,
        code: 'unexpected-delivery-failure',
        message: 'Unexpected error while preparing macro. Trigger preserved.',
      };
    } finally {
      this.inFlight = false;
    }
  }
}
