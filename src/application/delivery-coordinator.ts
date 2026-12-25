import {
  NATIVE_PROTOCOL_VERSION,
  type CommitAutoPasteRequestMessage,
  type CommitAutoPasteResponse,
  type CompanionStatusResponse,
  type DeliveryFailureCode,
  type ExecuteTriggerRequestMessage,
  type ExecuteTriggerResponse,
  type NativePasteContext,
} from '../domain/delivery/protocol';
import type { CompiledTextProjection, MacroKind } from '../domain/macro/types';
import type { NativeCompanionTransport } from '../infrastructure/clipboard/native-client';
import type { MacroRepository } from '../infrastructure/persistence/macro-repository';
import type { ProfileRepository } from '../infrastructure/persistence/profile-repository';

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

export interface TriggerSenderIdentity {
  readonly tabId?: number;
  readonly windowId?: number;
  readonly frameId?: number;
}

export interface BrowserSenderSafetyChecker {
  isSenderActiveAndFocused(sender: TriggerSenderIdentity): Promise<boolean>;
}

interface PendingPasteAuthorization {
  readonly requestId: string;
  readonly kind: MacroKind;
  readonly sender: TriggerSenderIdentity;
  readonly context: NativePasteContext;
  readonly expiresAtMs: number;
}

const PASTE_AUTH_TTL_MS = 5_000;

function fallbackCopiedMessage(kind: MacroKind): string {
  return kind === 'image'
    ? 'Image copied — press Ctrl+V'
    : 'Snippet copied — press Ctrl+V';
}

function mapNativeWriteError(rawError?: string): {
  code: DeliveryFailureCode;
  message: string;
} {
  const normalized = (rawError ?? '').toLowerCase();
  if (normalized.includes('clipboard_busy')) {
    return {
      code: 'native-clipboard-busy',
      message: 'Windows clipboard is busy — try again in a moment.',
    };
  }
  if (
    normalized.includes('invalid_png') ||
    normalized.includes('image_too_large')
  ) {
    return {
      code: 'native-invalid-png',
      message: 'Image macro failed PNG safety check. Trigger preserved.',
    };
  }
  if (normalized.includes('forbidden')) {
    return {
      code: 'companion-unavailable',
      message:
        'Extension ID does not match Companion. Remove & Load unpacked .output\chrome-mv3 once.',
    };
  }
  if (normalized.includes('not found')) {
    return {
      code: 'companion-unavailable',
      message:
        'Windows Companion not installed. Open Profile & Settings to set it up.',
    };
  }
  return {
    code: 'native-clipboard-failed',
    message: 'Could not write image to Windows clipboard. Trigger preserved.',
  };
}

export class DeliveryCoordinator {
  private readonly repo: MacroRepository;
  private readonly profileRepo: ProfileRepository;
  private readonly textClipboard: TextClipboardTransport;
  private readonly nativeCompanion: NativeCompanionTransport;
  private readonly browserSafety?: BrowserSenderSafetyChecker;
  private readonly getCurrentEpoch: () => number;
  private readonly getRuntimeId?: () => string | undefined;
  private readonly expectedExtensionId?: string;
  private readonly clock: () => number;
  private readonly tokenGenerator: () => string;

  private inFlight = false;
  private pendingPasteAuth: PendingPasteAuthorization | null = null;

  constructor(deps: {
    readonly repo: MacroRepository;
    readonly profileRepo: ProfileRepository;
    readonly textClipboard: TextClipboardTransport;
    readonly nativeCompanion: NativeCompanionTransport;
    readonly browserSafety?: BrowserSenderSafetyChecker;
    readonly getCurrentEpoch: () => number;
    readonly getRuntimeId?: () => string | undefined;
    readonly expectedExtensionId?: string;
    readonly clock?: () => number;
    readonly tokenGenerator?: () => string;
  }) {
    this.repo = deps.repo;
    this.profileRepo = deps.profileRepo;
    this.textClipboard = deps.textClipboard;
    this.nativeCompanion = deps.nativeCompanion;
    this.browserSafety = deps.browserSafety;
    this.getCurrentEpoch = deps.getCurrentEpoch;
    this.getRuntimeId = deps.getRuntimeId;
    this.expectedExtensionId = deps.expectedExtensionId;
    this.clock = deps.clock ?? (() => Date.now());
    this.tokenGenerator = deps.tokenGenerator ?? (() => crypto.randomUUID());
  }

  async getCompanionStatus(): Promise<CompanionStatusResponse> {
    const permitted = await this.nativeCompanion.hasPermission();
    if (!permitted) {
      return {
        status: 'permission-required',
        message:
          'Grant optional Native Messaging permission to enable instant Image triggers and automatic paste.',
      };
    }

    const caps = await this.nativeCompanion.getCapabilities(
      `caps-${this.tokenGenerator()}`,
    );
    if (!caps.ok) {
      const rawError = caps.error ?? 'unknown error';
      const err = rawError.toLowerCase();

      if (err.includes('forbidden')) {
        const currentId = this.getRuntimeId?.();
        const expected = this.expectedExtensionId;
        return {
          status: 'error',
          message:
            currentId !== undefined &&
            expected !== undefined &&
            currentId !== expected
              ? `Extension ID mismatch (loaded: ${currentId}, expected: ${expected}). Remove & Load unpacked .output\chrome-mv3 once.`
              : `Chrome blocked companion access (${rawError}). Reload .output\chrome-mv3 and re-run install-companion.ps1.`,
        };
      }

      if (err.includes('native-messaging-unavailable')) {
        return {
          status: 'error',
          message:
            'Native Messaging permission was just granted — click Reload once on Shihab Macro Tool in chrome://extensions, then click Check Status.',
        };
      }

      if (err.includes('not found')) {
        return {
          status: 'not-installed',
          message:
            'Windows Companion is not registered yet. Run install-companion.ps1 once for all Chrome profiles.',
        };
      }

      return {
        status: 'error',
        message: `Companion check failed: ${rawError}`,
      };
    }

    if (caps.protocolVersion !== NATIVE_PROTOCOL_VERSION) {
      return {
        status: 'incompatible',
        hostVersion: caps.hostVersion,
        message:
          'Installed Windows Companion version is incompatible. Re-run install-companion.ps1.',
      };
    }

    return {
      status: 'ready',
      hostVersion: caps.hostVersion ?? '1.0.0',
      persistent: caps.persistent === true,
      message: `Ready (v${caps.hostVersion ?? '1.0.0'}${caps.persistent ? ' • Warm Port' : ''})`,
    };
  }

  async executeTrigger(
    request: ExecuteTriggerRequestMessage,
    sender: TriggerSenderIdentity = {},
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
    this.pendingPasteAuth = null;

    try {
      const [macro, profile] = await Promise.all([
        this.repo.get(request.macroId),
        this.profileRepo.load(),
      ]);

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

      const wantsAutoPaste = profile.pasteMode === 'automatic';

      if (macro.kind === 'image') {
        const nativePermitted = await this.nativeCompanion.hasPermission();
        if (!nativePermitted) {
          return {
            ok: false,
            code: 'native-permission-required',
            message:
              'Enable Windows Companion in Profile & Settings for Image triggers.',
          };
        }

        const asset = await this.repo.getAssetByMacroId(macro.id);
        if (asset === undefined) {
          return {
            ok: false,
            code: 'asset-unavailable',
            message: 'Image asset could not be found. Re-save this macro.',
          };
        }

        const pngBytes = new Uint8Array(await asset.blob.arrayBuffer());
        const writeResult = await this.nativeCompanion.writeImagePng(
          request.requestId,
          pngBytes,
        );

        if (!writeResult.ok) {
          const mapped = mapNativeWriteError(writeResult.error);
          return {
            ok: false,
            code: mapped.code,
            message: mapped.message,
          };
        }

        if (wantsAutoPaste && writeResult.context !== undefined) {
          const senderSafe = await this.checkSenderSafety(sender);
          if (senderSafe) {
            const pasteToken = this.tokenGenerator();
            this.pendingPasteAuth = {
              requestId: request.requestId,
              kind: 'image',
              sender,
              context: writeResult.context,
              expiresAtMs: this.clock() + PASTE_AUTH_TTL_MS,
            };
            return {
              ok: true,
              kind: 'image',
              mode: 'automatic-ready',
              pasteToken,
              message: fallbackCopiedMessage('image'),
            };
          }
        }

        return {
          ok: true,
          kind: 'image',
          mode: 'clipboard-only',
          message: fallbackCopiedMessage('image'),
        };
      }

      // Text Macro path (pre-compiled plainText + safeHtml)
      const permitted = await this.textClipboard.hasPermission();
      if (!permitted) {
        return {
          ok: false,
          code: 'permission-required',
          message:
            'Enable Trigger Clipboard Delivery in Profile & Settings first.',
        };
      }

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

      if (wantsAutoPaste) {
        const [nativePermitted, senderSafe] = await Promise.all([
          this.nativeCompanion.hasPermission(),
          this.checkSenderSafety(sender),
        ]);

        if (nativePermitted && senderSafe) {
          const captured = await this.nativeCompanion.capturePasteContext(
            `${request.requestId}:ctx`,
          );
          if (captured.ok && captured.context !== undefined) {
            const pasteToken = this.tokenGenerator();
            this.pendingPasteAuth = {
              requestId: request.requestId,
              kind: 'text',
              sender,
              context: captured.context,
              expiresAtMs: this.clock() + PASTE_AUTH_TTL_MS,
            };
            return {
              ok: true,
              kind: 'text',
              mode: 'automatic-ready',
              pasteToken,
              message: fallbackCopiedMessage('text'),
            };
          }
        }
      }

      return {
        ok: true,
        kind: 'text',
        mode: 'clipboard-only',
        message: fallbackCopiedMessage('text'),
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

  /**
   * Consumes the one-use paste authorization after compare-and-swap cleanup
   * succeeds and issues at most one guarded Win32 Ctrl+V via the warm companion.
   * Never retries and never clears the clipboard on decline.
   */
  async commitAutoPaste(
    request: CommitAutoPasteRequestMessage,
    sender: TriggerSenderIdentity = {},
  ): Promise<CommitAutoPasteResponse> {
    const auth = this.pendingPasteAuth;
    this.pendingPasteAuth = null;

    if (
      auth === null ||
      auth.requestId !== request.requestId ||
      this.clock() > auth.expiresAtMs ||
      !this.sendersMatch(auth.sender, sender)
    ) {
      return {
        ok: true,
        pasted: false,
        message: fallbackCopiedMessage(auth?.kind ?? 'text'),
      };
    }

    const senderSafe = await this.checkSenderSafety(sender);
    if (!senderSafe) {
      return {
        ok: true,
        pasted: false,
        message: fallbackCopiedMessage(auth.kind),
      };
    }

    const pasteResult = await this.nativeCompanion.pasteClipboard(
      `${request.requestId}:paste`,
      auth.context,
    );

    if (pasteResult.ok && pasteResult.pasted === true) {
      return {
        ok: true,
        pasted: true,
        message: 'Paste sent',
      };
    }

    return {
      ok: true,
      pasted: false,
      message: fallbackCopiedMessage(auth.kind),
    };
  }

  private async checkSenderSafety(
    sender: TriggerSenderIdentity,
  ): Promise<boolean> {
    if (this.browserSafety === undefined) return true;
    try {
      return await this.browserSafety.isSenderActiveAndFocused(sender);
    } catch {
      return false;
    }
  }

  private sendersMatch(
    expected: TriggerSenderIdentity,
    actual: TriggerSenderIdentity,
  ): boolean {
    if (expected.tabId !== undefined && actual.tabId !== expected.tabId) {
      return false;
    }
    if (
      expected.windowId !== undefined &&
      actual.windowId !== expected.windowId
    ) {
      return false;
    }
    if (expected.frameId !== undefined && actual.frameId !== expected.frameId) {
      return false;
    }
    return true;
  }
}
