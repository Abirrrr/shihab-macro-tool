import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';

export default defineConfig({
  browser: 'chrome',
  manifestVersion: 3,
  srcDir: 'src',
  entrypointsDir: 'extension',
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'Shihab Macro Tool',
    description:
      'High-performance local-first Text & Image macro tool with multi-profile Google Drive backup.',
    action: {
      default_title: 'Shihab Macro Tool',
    },
    commands: {
      'quick-add-macro-from-clipboard': {
        description: 'Quick-add a Text or Image macro from clipboard',
        suggested_key: {
          default: 'Ctrl+Shift+S',
        },
      },
    },
    permissions: ['activeTab', 'scripting', 'alarms', 'identity'],
    optional_permissions: [
      'clipboardWrite',
      'offscreen',
      'nativeMessaging',
      'clipboardRead',
    ],
    host_permissions: [
      'http://*/*',
      'https://*/*',
      'https://www.googleapis.com/*',
    ],
  },
  vite: () => ({
    plugins: [tailwindcss()],
  }),
});
