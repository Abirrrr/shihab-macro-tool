export const TEXT_CLIPBOARD_PERMISSIONS = [
  'clipboardWrite',
  'offscreen',
] as const;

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

export async function hasTextClipboardPermission(): Promise<boolean> {
  const api = getChromePermissions();
  if (api === undefined) return false;
  try {
    const result = await api.contains({
      permissions: [...TEXT_CLIPBOARD_PERMISSIONS],
    });
    return result === true;
  } catch {
    return false;
  }
}

export async function requestTextClipboardPermission(): Promise<boolean> {
  const api = getChromePermissions();
  if (api === undefined) return false;
  try {
    const granted = await api.request({
      permissions: [...TEXT_CLIPBOARD_PERMISSIONS],
    });
    return granted === true;
  } catch {
    return false;
  }
}
