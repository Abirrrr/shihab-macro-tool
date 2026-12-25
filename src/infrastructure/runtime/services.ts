import { MacroService } from '../../application/macro-service';
import { ProfileService } from '../../application/profile-service';
import type { CatalogRefreshRequestMessage } from '../../domain/delivery/protocol';
import {
  BrowserMacroClipboardWriter,
  type MacroClipboardWriter,
} from '../clipboard/browser-copy';
import { BrowserPngNormalizer } from '../clipboard/png-normalizer';
import { createDatabase } from '../persistence/database';
import { DexieMacroRepository } from '../persistence/macro-repository';
import { DexieProfileRepository } from '../persistence/profile-repository';

export interface AppServices {
  readonly macroService: MacroService;
  readonly profileService: ProfileService;
  readonly clipboardWriter: MacroClipboardWriter;
}

async function notifyBackgroundCatalogRefresh(): Promise<void> {
  const runtime = (
    globalThis as typeof globalThis & {
      chrome?: {
        runtime?: {
          sendMessage?: (
            message: CatalogRefreshRequestMessage,
          ) => Promise<unknown> | void;
        };
      };
    }
  ).chrome?.runtime;

  if (typeof runtime?.sendMessage !== 'function') return;

  try {
    await runtime.sendMessage({
      type: 'catalog:refresh-request',
    });
  } catch {
    // Ignore when background worker is unavailable (e.g., unit tests).
  }
}

let cachedServices: AppServices | undefined;

export function getAppServices(): AppServices {
  if (cachedServices === undefined) {
    const db = createDatabase();
    cachedServices = {
      macroService: new MacroService(
        new DexieMacroRepository(db),
        new BrowserPngNormalizer(),
        { onCatalogChanged: notifyBackgroundCatalogRefresh },
      ),
      profileService: new ProfileService(new DexieProfileRepository(db)),
      clipboardWriter: new BrowserMacroClipboardWriter(),
    };
  }
  return cachedServices;
}
