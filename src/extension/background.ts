import { defineBackground } from 'wxt/utils/define-background';
import { DeliveryCoordinator } from '../application/delivery-coordinator';
import {
  TriggerCatalogCoordinator,
  TriggerCatalogService,
  type CatalogSubscriberPort,
} from '../application/trigger-catalog';
import {
  isCatalogRefreshRequestMessage,
  isExecuteTriggerRequestMessage,
  TRIGGER_CATALOG_PORT_NAME,
} from '../domain/delivery/protocol';
import {
  OffscreenTextClipboardTransport,
  type OffscreenChromeApi,
} from '../infrastructure/clipboard/offscreen-text';
import { createDatabase } from '../infrastructure/persistence/database';
import { DexieMacroRepository } from '../infrastructure/persistence/macro-repository';
import {
  registerContentScriptLifecycleRecovery,
  type LifecycleRecoveryChromeApi,
} from './trigger/lifecycle-recovery';

interface BackgroundChromeApi
  extends OffscreenChromeApi, LifecycleRecoveryChromeApi {
  readonly runtime?: OffscreenChromeApi['runtime'] &
    LifecycleRecoveryChromeApi['runtime'] & {
      readonly onConnect?: {
        addListener(
          listener: (port: CatalogSubscriberPort & { name: string }) => void,
        ): void;
      };
      readonly onMessage?: {
        addListener(
          listener: (
            message: unknown,
            sender: unknown,
            sendResponse: (response: unknown) => void,
          ) => boolean | void,
        ): void;
      };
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
  const catalogService = new TriggerCatalogService(macroRepo);
  const catalogCoordinator = new TriggerCatalogCoordinator(catalogService);

  const textClipboard = new OffscreenTextClipboardTransport(chromeApi);
  const deliveryCoordinator = new DeliveryCoordinator({
    repo: macroRepo,
    textClipboard,
    getCurrentEpoch: () => catalogCoordinator.getEpoch(),
  });

  // Always-on lifecycle recovery for open HTTP/HTTPS tabs on install/reload/startup
  registerContentScriptLifecycleRecovery(chromeApi);

  // Metadata-only Port subscriptions for every content-script frame
  runtime.onConnect?.addListener((port) => {
    if (port.name !== TRIGGER_CATALOG_PORT_NAME) return;
    void catalogCoordinator.connectPort(port);
  });

  // Runtime message routing using native sendResponse + return true for MV3 reliability
  runtime.onMessage?.addListener((message, _sender, sendResponse) => {
    if (isCatalogRefreshRequestMessage(message)) {
      void catalogCoordinator
        .invalidateAndRepublish()
        .then((snapshot) =>
          sendResponse({ ok: true, revision: snapshot.revision }),
        )
        .catch(() => sendResponse({ ok: false }));
      return true;
    }

    if (isExecuteTriggerRequestMessage(message)) {
      void deliveryCoordinator
        .executeTrigger(message)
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

    return undefined;
  });
});
