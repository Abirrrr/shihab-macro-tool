interface ChromeLike {
  runtime?: {
    openOptionsPage?: () => Promise<void> | void;
    getURL?: (path: string) => string;
  };
  tabs?: {
    create?: (props: { url: string }) => Promise<unknown> | void;
  };
  windows?: {
    create?: (props: {
      url: string;
      type: 'popup';
      width: number;
      height: number;
      focused?: boolean;
    }) => Promise<unknown> | void;
  };
}

function getChromeLike(): ChromeLike | undefined {
  return (globalThis as typeof globalThis & { chrome?: ChromeLike }).chrome;
}

export async function openManagerTab(hash?: string): Promise<void> {
  const chromeApi = getChromeLike();
  const normalizedHash =
    hash !== undefined && hash.length > 0
      ? hash.startsWith('#')
        ? hash
        : `#${hash}`
      : '';

  if (
    normalizedHash.length > 0 &&
    typeof chromeApi?.runtime?.getURL === 'function' &&
    typeof chromeApi?.tabs?.create === 'function'
  ) {
    const url = chromeApi.runtime.getURL(`options.html${normalizedHash}`);
    await chromeApi.tabs.create({ url });
    return;
  }

  if (typeof chromeApi?.runtime?.openOptionsPage === 'function') {
    await chromeApi.runtime.openOptionsPage();
    return;
  }

  if (typeof window !== 'undefined') {
    window.open(`options.html${normalizedHash}`, '_blank', 'noopener');
  }
}

export async function openQuickAddWindow(): Promise<void> {
  const chromeApi = getChromeLike();
  const path = 'quick-add.html?source=popup';

  if (
    typeof chromeApi?.runtime?.getURL === 'function' &&
    typeof chromeApi?.windows?.create === 'function'
  ) {
    const url = chromeApi.runtime.getURL(path);
    await chromeApi.windows.create({
      url,
      type: 'popup',
      width: 560,
      height: 660,
      focused: true,
    });
    return;
  }

  if (typeof window !== 'undefined') {
    window.open(path, '_blank', 'width=560,height=660');
  }
}
