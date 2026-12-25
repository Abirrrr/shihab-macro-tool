import type { MacroAsset, MacroEntry } from '../../domain/macro/types';

export interface MacroClipboardWriter {
  copyMacro(
    macro: MacroEntry,
    loadAsset: (macroId: string) => Promise<MacroAsset | undefined>,
  ): Promise<void>;
}

export class BrowserMacroClipboardWriter implements MacroClipboardWriter {
  async copyMacro(
    macro: MacroEntry,
    loadAsset: (macroId: string) => Promise<MacroAsset | undefined>,
  ): Promise<void> {
    const clipboard = globalThis.navigator?.clipboard;
    if (clipboard === undefined) {
      throw new Error('Clipboard API is unavailable in this browser context.');
    }

    if (macro.kind === 'text') {
      const { plainText, safeHtml } = macro.compiled;
      if (
        typeof clipboard.write === 'function' &&
        typeof ClipboardItem !== 'undefined'
      ) {
        try {
          const item = new ClipboardItem({
            'text/plain': new Blob([plainText], { type: 'text/plain' }),
            'text/html': new Blob([safeHtml], { type: 'text/html' }),
          });
          await clipboard.write([item]);
          return;
        } catch {
          // Fall back to plain text if rich ClipboardItem write is rejected.
        }
      }

      if (typeof clipboard.writeText === 'function') {
        await clipboard.writeText(plainText);
        return;
      }

      throw new Error('Could not write text macro to clipboard.');
    }

    const asset = await loadAsset(macro.id);
    if (asset === undefined) {
      throw new Error('Image asset for this macro could not be found.');
    }

    if (
      typeof clipboard.write !== 'function' ||
      typeof ClipboardItem === 'undefined'
    ) {
      throw new Error(
        'Image clipboard write is unavailable in this browser context.',
      );
    }

    const pngBlob =
      asset.blob.type === 'image/png'
        ? asset.blob
        : new Blob([asset.blob], { type: 'image/png' });

    await clipboard.write([
      new ClipboardItem({
        'image/png': pngBlob,
      }),
    ]);
  }
}
