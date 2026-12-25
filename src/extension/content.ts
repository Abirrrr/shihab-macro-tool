import { defineContentScript } from 'wxt/utils/define-content-script';
import {
  bootstrapTriggerContentRuntime,
  TriggerContentRuntime,
  type ContentRuntimeChromeApi,
} from './trigger/content-runtime';

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  allFrames: true,
  main() {
    const runtimeApi = (
      globalThis as typeof globalThis & {
        chrome?: { runtime?: ContentRuntimeChromeApi };
      }
    ).chrome?.runtime;

    if (runtimeApi === undefined) return;

    bootstrapTriggerContentRuntime(
      globalThis as unknown as Record<string, unknown>,
      () => new TriggerContentRuntime(runtimeApi, document, window),
    );
  },
});
