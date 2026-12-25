export interface LifecycleRecoveryChromeApi {
  readonly runtime?: {
    getManifest(): {
      readonly content_scripts?: readonly {
        readonly js?: readonly string[];
      }[];
    };
    readonly onInstalled?: {
      addListener(listener: () => void): void;
    };
    readonly onStartup?: {
      addListener(listener: () => void): void;
    };
  };
  readonly tabs?: {
    query(queryInfo: { url: string[] }): Promise<
      readonly {
        readonly id?: number;
        readonly discarded?: boolean;
      }[]
    >;
  };
  readonly scripting?: {
    executeScript(injection: {
      target: { tabId: number; allFrames: boolean };
      files: string[];
    }): Promise<unknown>;
  };
}

export function resolveStaticContentScriptFiles(
  chromeApi: LifecycleRecoveryChromeApi,
): string[] {
  const manifest = chromeApi.runtime?.getManifest();
  const scripts = manifest?.content_scripts ?? [];
  const files: string[] = [];
  for (const entry of scripts) {
    for (const file of entry.js ?? []) {
      if (file.length > 0 && !files.includes(file)) {
        files.push(file);
      }
    }
  }
  return files;
}

export async function recoverOpenHttpTabs(
  chromeApi: LifecycleRecoveryChromeApi,
): Promise<number> {
  const files = resolveStaticContentScriptFiles(chromeApi);
  const tabsApi = chromeApi.tabs;
  const scriptingApi = chromeApi.scripting;
  if (
    files.length === 0 ||
    tabsApi === undefined ||
    scriptingApi === undefined
  ) {
    return 0;
  }

  let tabs: readonly { readonly id?: number; readonly discarded?: boolean }[];
  try {
    tabs = await tabsApi.query({ url: ['http://*/*', 'https://*/*'] });
  } catch {
    return 0;
  }

  let recovered = 0;
  await Promise.all(
    tabs.map(async (tab) => {
      if (tab.id === undefined || tab.discarded === true) return;
      try {
        await scriptingApi.executeScript({
          target: { tabId: tab.id, allFrames: true },
          files,
        });
        recovered += 1;
      } catch {
        // Ignore Chrome-restricted pages or closed tabs.
      }
    }),
  );

  return recovered;
}

export function registerContentScriptLifecycleRecovery(
  chromeApi: LifecycleRecoveryChromeApi,
): void {
  const triggerRecovery = () => {
    void recoverOpenHttpTabs(chromeApi);
  };

  chromeApi.runtime?.onInstalled?.addListener(triggerRecovery);
  chromeApi.runtime?.onStartup?.addListener(triggerRecovery);
}
