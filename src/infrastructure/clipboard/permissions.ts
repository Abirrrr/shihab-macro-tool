export const TEXT_CLIPBOARD_PERMISSIONS = [
  'clipboardWrite',
  'offscreen',
] as const;

export const NATIVE_MESSAGING_PERMISSIONS = ['nativeMessaging'] as const;

export const CLIPBOARD_READ_PERMISSIONS = ['clipboardRead'] as const;

interface ChromePermissionsLike {
  contains(
    details: { permissions: string[] },
    callback?: (result: boolean) => void,
  ): Promise<boolean> | void;
  request(
    details: { permissions: string[] },
    callback?: (granted: boolean) => void,
  ): Promise<boolean> | void;
}

function getChromePermissions(): ChromePermissionsLike | undefined {
  return (
    globalThis as typeof globalThis & {
      chrome?: { permissions?: ChromePermissionsLike };
    }
  ).chrome?.permissions;
}

export function isPermissionsApiAvailable(): boolean {
  return getChromePermissions() !== undefined;
}

async function containsPermissions(
  permissions: readonly string[],
): Promise<boolean> {
  const api = getChromePermissions();
  if (api === undefined) return false;
  try {
    const result = await api.contains({ permissions: [...permissions] });
    return result === true;
  } catch {
    return false;
  }
}

async function requestPermissions(
  permissions: readonly string[],
): Promise<boolean> {
  const api = getChromePermissions();
  if (api === undefined) return false;
  try {
    const granted = await api.request({ permissions: [...permissions] });
    return granted === true;
  } catch {
    return false;
  }
}

export async function hasTextClipboardPermission(): Promise<boolean> {
  return containsPermissions(TEXT_CLIPBOARD_PERMISSIONS);
}

export async function requestTextClipboardPermission(): Promise<boolean> {
  return requestPermissions(TEXT_CLIPBOARD_PERMISSIONS);
}

export async function hasNativeMessagingPermission(): Promise<boolean> {
  return containsPermissions(NATIVE_MESSAGING_PERMISSIONS);
}

export async function requestNativeMessagingPermission(): Promise<boolean> {
  return requestPermissions(NATIVE_MESSAGING_PERMISSIONS);
}

export async function hasClipboardReadPermission(): Promise<boolean> {
  return containsPermissions(CLIPBOARD_READ_PERMISSIONS);
}

export async function requestClipboardReadPermission(): Promise<boolean> {
  return requestPermissions(CLIPBOARD_READ_PERMISSIONS);
}
