export interface DriveAuthTokenProvider {
  isConfigured(): boolean;
  getToken(interactive: boolean): Promise<string>;
  invalidateToken(token: string): Promise<void>;
}

interface ChromeIdentityLike {
  getAuthToken(details: {
    interactive: boolean;
  }): Promise<{ token?: string } | string>;
  removeCachedAuthToken?(details: { token: string }): Promise<void>;
}

interface ChromeRuntimeLike {
  getManifest?(): { oauth2?: { client_id?: string } };
}

export class ChromeIdentityTokenProvider implements DriveAuthTokenProvider {
  private readonly identityApi: ChromeIdentityLike | undefined;
  private readonly runtimeApi: ChromeRuntimeLike | undefined;

  constructor(
    identityApi?: ChromeIdentityLike,
    runtimeApi?: ChromeRuntimeLike,
  ) {
    const globalChrome = (
      globalThis as typeof globalThis & {
        chrome?: {
          identity?: ChromeIdentityLike;
          runtime?: ChromeRuntimeLike;
        };
      }
    ).chrome;
    this.identityApi = identityApi ?? globalChrome?.identity;
    this.runtimeApi = runtimeApi ?? globalChrome?.runtime;
  }

  isConfigured(): boolean {
    const clientId = this.runtimeApi?.getManifest?.()?.oauth2?.client_id ?? '';
    return clientId.trim().length > 0;
  }

  async getToken(interactive: boolean): Promise<string> {
    if (!this.isConfigured()) {
      throw new Error(
        'Google Drive OAuth Client ID is not configured yet in config/extension-identity.json.',
      );
    }
    if (this.identityApi === undefined) {
      throw new Error('Chrome Identity API is unavailable.');
    }

    const result = await this.identityApi.getAuthToken({ interactive });
    const token =
      typeof result === 'string'
        ? result
        : typeof result?.token === 'string'
          ? result.token
          : '';

    if (token.length === 0) {
      throw new Error(
        interactive
          ? 'Google sign-in was cancelled or returned no access token.'
          : 'Google Drive session expired. Open Backup & Migration and click Back Up to Google Drive Now to reconnect.',
      );
    }

    return token;
  }

  async invalidateToken(token: string): Promise<void> {
    if (
      token.length === 0 ||
      typeof this.identityApi?.removeCachedAuthToken !== 'function'
    ) {
      return;
    }
    try {
      await this.identityApi.removeCachedAuthToken({ token });
    } catch {
      // Ignore cache eviction failures.
    }
  }
}
