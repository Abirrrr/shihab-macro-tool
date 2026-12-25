import { defineBackground } from 'wxt/utils/define-background';
import extensionIdentity from '../../config/extension-identity.json';
import { BackupIoService } from '../application/backup-io-service';
import {
  DeliveryCoordinator,
  type BrowserSenderSafetyChecker,
  type TriggerSenderIdentity,
} from '../application/delivery-coordinator';
import {
  DRIVE_BACKUP_ALARM_NAME,
  DriveBackupService,
} from '../application/drive-backup-service';
import {
  TriggerCatalogCoordinator,
  TriggerCatalogService,
  type CatalogSubscriberPort,
} from '../application/trigger-catalog';
import {
  isCatalogRefreshRequestMessage,
  isCommitAutoPasteRequestMessage,
  isDriveBackupRunNowMessage,
  isDriveBackupSetEnabledMessage,
  isExecuteTriggerRequestMessage,
  isGetCompanionStatusRequestMessage,
  TRIGGER_CATALOG_PORT_NAME,
} from '../domain/delivery/protocol';
import {
  WarmNativeCompanionClient,
  type NativeMessagingChromeApi,
} from '../infrastructure/clipboard/native-client';
import {
  OffscreenTextClipboardTransport,
  type OffscreenChromeApi,
} from '../infrastructure/clipboard/offscreen-text';
import { GoogleDriveBackupClient } from '../infrastructure/drive/drive-client';
import { ChromeIdentityTokenProvider } from '../infrastructure/drive/oauth-token';
import { createDatabase } from '../infrastructure/persistence/database';
import { DexieMacroRepository } from '../infrastructure/persistence/macro-repository';
import { DexieProfileRepository } from '../infrastructure/persistence/profile-repository';
import {
  recoverOpenHttpTabs,
  registerContentScriptLifecycleRecovery,
  type LifecycleRecoveryChromeApi,
} from './trigger/lifecycle-recovery';

const QUICK_ADD_COMMAND = 'quick-add-macro-from-clipboard';
const BACKUP_CHECK_PERIOD_MINUTES = 360; // Check every 6 hours for weekly schedule + missed-run catch-up

interface ChromeMessageSenderLike {
  readonly tab?: { readonly id?: number; readonly windowId?: number };
  readonly frameId?: number;
}

interface BackgroundChromeApi
  extends
    OffscreenChromeApi,
    LifecycleRecoveryChromeApi,
    NativeMessagingChromeApi {
  readonly tabs?: LifecycleRecoveryChromeApi['tabs'] & {
    get?(tabId: number): Promise<{
      readonly active?: boolean;
      readonly windowId?: number;
    }>;
  };
  readonly windows?: {
    get?(windowId: number): Promise<{ readonly focused?: boolean }>;
    create?(props: {
      url: string;
      type: 'popup';
      width: number;
      height: number;
      focused?: boolean;
    }): Promise<{ readonly id?: number }>;
    update?(windowId: number, info: { focused?: boolean }): Promise<unknown>;
    readonly onRemoved?: {
      addListener(listener: (windowId: number) => void): void;
    };
  };
  readonly commands?: {
    readonly onCommand?: {
      addListener(listener: (command: string) => void): void;
    };
  };
  readonly alarms?: {
    create(name: string, info: { periodInMinutes: number }): void;
    readonly onAlarm?: {
      addListener(listener: (alarm: { readonly name: string }) => void): void;
    };
  };
  readonly runtime?: OffscreenChromeApi['runtime'] &
    LifecycleRecoveryChromeApi['runtime'] &
    NativeMessagingChromeApi['runtime'] & {
      readonly onConnect?: {
        addListener(
          listener: (port: CatalogSubscriberPort & { name: string }) => void,
        ): void;
      };
      readonly onMessage?: {
        addListener(
          listener: (
            message: unknown,
            sender: ChromeMessageSenderLike,
            sendResponse: (response: unknown) => void,
          ) => boolean | void,
        ): void;
      };
    };
}

function toSenderIdentity(
  sender: ChromeMessageSenderLike | undefined,
): TriggerSenderIdentity {
  return {
    ...(sender?.tab?.id !== undefined ? { tabId: sender.tab.id } : {}),
    ...(sender?.tab?.windowId !== undefined
      ? { windowId: sender.tab.windowId }
      : {}),
    ...(sender?.frameId !== undefined ? { frameId: sender.frameId } : {}),
  };
}

function createBrowserSafetyChecker(
  chromeApi: BackgroundChromeApi,
): BrowserSenderSafetyChecker {
  return {
    async isSenderActiveAndFocused(sender: TriggerSenderIdentity) {
      if (sender.tabId === undefined || sender.windowId === undefined) {
        return false;
      }
      if (
        typeof chromeApi.tabs?.get !== 'function' ||
        typeof chromeApi.windows?.get !== 'function'
      ) {
        return false;
      }
      try {
        const [tab, win] = await Promise.all([
          chromeApi.tabs.get(sender.tabId),
          chromeApi.windows.get(sender.windowId),
        ]);
        return (
          tab.active === true &&
          tab.windowId === sender.windowId &&
          win.focused === true
        );
      } catch {
        return false;
      }
    },
  };
}

export default defineBackground(() => {
  const chromeApi = (
    globalThis as typeof globalThis & { chrome?: BackgroundChromeApi }
  ).chrome;
  const runtime = chromeApi?.runtime;
  if (chromeApi === undefined || runtime === undefined) return;

  const db = createDatabase();
  const macroRepo = new DexieMacroRepository(db);
  const profileRepo = new DexieProfileRepository(db);
  const catalogService = new TriggerCatalogService(macroRepo);
  const catalogCoordinator = new TriggerCatalogCoordinator(catalogService);

  const textClipboard = new OffscreenTextClipboardTransport(chromeApi);
  const nativeCompanion = new WarmNativeCompanionClient(
    extensionIdentity.nativeHostName,
    chromeApi,
  );
  const deliveryCoordinator = new DeliveryCoordinator({
    repo: macroRepo,
    profileRepo,
    textClipboard,
    nativeCompanion,
    browserSafety: createBrowserSafetyChecker(chromeApi),
    getCurrentEpoch: () => catalogCoordinator.getEpoch(),
    getRuntimeId: () => chromeApi.runtime?.id,
    expectedExtensionId: extensionIdentity.extensionId,
  });

  const backupIo = new BackupIoService({
    macroRepo,
    profileRepo,
    onCatalogChanged: async () => {
      await catalogCoordinator.invalidateAndRepublish();
    },
  });

  const driveBackupService = new DriveBackupService({
    backupIo,
    profileRepo,
    tokenProvider: new ChromeIdentityTokenProvider(),
    driveClient: new GoogleDriveBackupClient(),
    rootFolderName: extensionIdentity.driveRootFolderName,
  });

  // 1. Always-on lifecycle recovery for open HTTP/HTTPS tabs
  registerContentScriptLifecycleRecovery(chromeApi);

  // 2. Weekly Google Drive backup alarm + startup missed-run catch-up
  const ensureWeeklyBackupAlarm = () => {
    chromeApi.alarms?.create(DRIVE_BACKUP_ALARM_NAME, {
      periodInMinutes: BACKUP_CHECK_PERIOD_MINUTES,
    });
  };
  ensureWeeklyBackupAlarm();

  chromeApi.runtime?.onInstalled?.addListener(() => {
    ensureWeeklyBackupAlarm();
  });

  chromeApi.runtime?.onStartup?.addListener(() => {
    ensureWeeklyBackupAlarm();
    void driveBackupService.runScheduledCheckIfDue();
  });

  chromeApi.alarms?.onAlarm?.addListener((alarm) => {
    if (alarm.name === DRIVE_BACKUP_ALARM_NAME) {
      void driveBackupService.runScheduledCheckIfDue();
    }
  });

  // 3. Instant Clipboard Quick-Add Hotkey (Ctrl+Shift+S) with open-draft protection
  let quickAddWindowId: number | null = null;
  chromeApi.windows?.onRemoved?.addListener((closedId) => {
    if (closedId === quickAddWindowId) {
      quickAddWindowId = null;
    }
  });

  chromeApi.commands?.onCommand?.addListener((command) => {
    if (command !== QUICK_ADD_COMMAND) return;
    void (async () => {
      if (
        quickAddWindowId !== null &&
        typeof chromeApi.windows?.update === 'function'
      ) {
        try {
          await chromeApi.windows.update(quickAddWindowId, { focused: true });
          return;
        } catch {
          quickAddWindowId = null;
        }
      }

      if (
        typeof runtime.getURL === 'function' &&
        typeof chromeApi.windows?.create === 'function'
      ) {
        const created = await chromeApi.windows.create({
          url: runtime.getURL('quick-add.html?source=hotkey'),
          type: 'popup',
          width: 560,
          height: 660,
          focused: true,
        });
        quickAddWindowId = created?.id ?? null;
      }
    })();
  });

  // 4. Metadata-only Port subscriptions for every content-script frame
  runtime.onConnect?.addListener((port) => {
    if (port.name !== TRIGGER_CATALOG_PORT_NAME) return;
    void catalogCoordinator.connectPort(port);
  });

  // 5. Runtime message routing
  runtime.onMessage?.addListener((message, sender, sendResponse) => {
    if (isCatalogRefreshRequestMessage(message)) {
      void (async () => {
        const snapshot = await catalogCoordinator.invalidateAndRepublish();
        if (catalogCoordinator.getConnectedPortCount() === 0) {
          await recoverOpenHttpTabs(chromeApi);
        }
        sendResponse({ ok: true, revision: snapshot.revision });
      })().catch(() => sendResponse({ ok: false }));
      return true;
    }

    if (isGetCompanionStatusRequestMessage(message)) {
      void deliveryCoordinator
        .getCompanionStatus()
        .then((status) => sendResponse(status))
        .catch(() =>
          sendResponse({
            status: 'error',
            message: 'Could not check Windows Companion status.',
          }),
        );
      return true;
    }

    if (isExecuteTriggerRequestMessage(message)) {
      void deliveryCoordinator
        .executeTrigger(message, toSenderIdentity(sender))
        .then((response) => sendResponse(response))
        .catch(() =>
          sendResponse({
            ok: false,
            code: 'unexpected-delivery-failure',
            message: 'Macro delivery failed unexpectedly. Trigger preserved.',
          }),
        );
      return true;
    }

    if (isCommitAutoPasteRequestMessage(message)) {
      void deliveryCoordinator
        .commitAutoPaste(message, toSenderIdentity(sender))
        .then((response) => sendResponse(response))
        .catch(() =>
          sendResponse({
            ok: true,
            pasted: false,
            message: 'Copied — press Ctrl+V',
          }),
        );
      return true;
    }

    if (isDriveBackupRunNowMessage(message)) {
      void driveBackupService
        .runBackupNow(message.interactive)
        .then((result) => sendResponse(result))
        .catch(() =>
          sendResponse({
            ok: false,
            message: 'Google Drive backup failed unexpectedly.',
          }),
        );
      return true;
    }

    if (isDriveBackupSetEnabledMessage(message)) {
      void driveBackupService
        .setEnabled(message.enabled)
        .then((result) => sendResponse(result))
        .catch(() =>
          sendResponse({
            ok: false,
            message: 'Could not update Google Drive backup setting.',
          }),
        );
      return true;
    }

    return undefined;
  });
});
