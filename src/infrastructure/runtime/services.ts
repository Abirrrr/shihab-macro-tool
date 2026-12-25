import { MacroService } from '../../application/macro-service';
import { ProfileService } from '../../application/profile-service';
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

let cachedServices: AppServices | undefined;

export function getAppServices(): AppServices {
  if (cachedServices === undefined) {
    const db = createDatabase();
    cachedServices = {
      macroService: new MacroService(
        new DexieMacroRepository(db),
        new BrowserPngNormalizer(),
      ),
      profileService: new ProfileService(new DexieProfileRepository(db)),
      clipboardWriter: new BrowserMacroClipboardWriter(),
    };
  }
  return cachedServices;
}
