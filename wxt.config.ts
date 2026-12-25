import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';
import extensionIdentity from './config/extension-identity.json';

const googleOAuthClientId = extensionIdentity.googleOAuthClientId.trim();

export default defineConfig({
  browser: 'chrome',
  manifestVersion: 3,
  srcDir: 'src',
  entrypointsDir: 'extension',
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'Shihab Macro Tool',
    key: extensionIdentity.manifestKey,
    description:
      'High-performance local-first Text & Image macro tool with multi-profile Google Drive backup.',
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
    action: {
      default_title: 'Shihab Macro Tool',
      default_icon: {
        16: 'icon/16.png',
        32: 'icon/32.png',
        48: 'icon/48.png',
      },
    },
    commands: {
      'quick-add-macro-from-clipboard': {
        description: 'Quick-add a Text or Image macro from clipboard',
        suggested_key: {
          default: 'Ctrl+Shift+S',
        },
      },
    },
    permissions: [
      'activeTab',
      'scripting',
      'alarms',
      'identity',
      'nativeMessaging',
    ],
    optional_permissions: ['clipboardWrite', 'offscreen', 'clipboardRead'],
    host_permissions: [
      'http://*/*',
      'https://*/*',
      'https://www.googleapis.com/*',
    ],
    ...(googleOAuthClientId.length > 0
      ? {
          oauth2: {
            client_id: googleOAuthClientId,
            scopes: ['https://www.googleapis.com/auth/drive.file'],
          },
        }
      : {}),
  },
  vite: () => ({
    plugins: [tailwindcss()],
  }),
});
