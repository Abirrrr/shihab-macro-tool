// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MacroService,
  type PngNormalizer,
} from '../../src/application/macro-service';
import { ProfileService } from '../../src/application/profile-service';
import { plainTextToRichContent } from '../../src/domain/macro/rich-compiler';
import type { MacroEntry } from '../../src/domain/macro/types';
import type { MacroClipboardWriter } from '../../src/infrastructure/clipboard/browser-copy';
import {
  createDatabase,
  type ShihabMacroDatabase,
} from '../../src/infrastructure/persistence/database';
import { DexieMacroRepository } from '../../src/infrastructure/persistence/macro-repository';
import { DexieProfileRepository } from '../../src/infrastructure/persistence/profile-repository';
import type { AppServices } from '../../src/infrastructure/runtime/services';
import { ManagerApp } from '../../src/ui/manager/ManagerApp';
import { PopupApp } from '../../src/ui/popup/PopupApp';
import { QuickAddApp } from '../../src/ui/quick-add/QuickAddApp';

describe('Milestone 2–5 UI — PopupApp, ManagerApp & QuickAddApp', () => {
  let db: ShihabMacroDatabase;
  let services: AppServices;
  let copiedMacros: MacroEntry[];

  beforeEach(() => {
    db = createDatabase({
      name: `shihab-ui-test-${crypto.randomUUID()}`,
      indexedDB,
      IDBKeyRange,
    });
    copiedMacros = [];

    const mockNormalizer: PngNormalizer = {
      async normalizeToPng({ width, height }) {
        const bytes = new Uint8Array(new ArrayBuffer(24));
        return {
          blob: new Blob([bytes], { type: 'image/png' }),
          byteSize: bytes.byteLength,
          width,
          height,
        };
      },
    };

    const mockClipboard: MacroClipboardWriter = {
      async copyMacro(macro) {
        copiedMacros.push(macro);
      },
    };

    services = {
      macroService: new MacroService(
        new DexieMacroRepository(db),
        mockNormalizer,
      ),
      profileService: new ProfileService(new DexieProfileRepository(db)),
      clipboardWriter: mockClipboard,
    };
  });

  afterEach(async () => {
    cleanup();
    db.close();
    await db.delete();
  });

  it('lets the user name a profile, click Copy on a popup macro, and open Quick Add', async () => {
    await services.macroService.createTextMacro({
      title: 'Greeting Reply',
      trigger: ';hello',
      tags: [],
      content: plainTextToRichContent('Hello from Artos support!'),
    });

    const openManagerSpy = vi.fn();
    const openQuickAddSpy = vi.fn();
    render(
      <PopupApp
        services={services}
        onOpenManager={openManagerSpy}
        onOpenQuickAdd={openQuickAddSpy}
      />,
    );

    const profileInput = await screen.findByLabelText('Chrome profile name');
    fireEvent.change(profileInput, { target: { value: 'Artos' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Name' }));

    const badge = await screen.findByTestId('popup-profile-badge');
    expect(badge.textContent).toBe('Artos');

    const copyButton = await screen.findByRole('button', {
      name: 'Copy Greeting Reply',
    });
    fireEvent.click(copyButton);

    await waitFor(() => {
      expect(copiedMacros).toHaveLength(1);
    });

    fireEvent.click(screen.getByRole('button', { name: '+ Quick Add' }));
    expect(openQuickAddSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Manager' }));
    expect(openManagerSpy).toHaveBeenCalledTimes(1);
  });

  it('renders Full Manager Tab without tags UI and supports Copy, Delete, and Settings', async () => {
    await services.profileService.setProfileName('LimeSpot');
    await services.macroService.createTextMacro({
      title: 'Shipping Delay',
      trigger: ';ship',
      tags: [],
      content: plainTextToRichContent('Your shipment is on the way.'),
    });

    render(<ManagerApp services={services} initialHash="" />);

    expect(
      (await screen.findByTestId('manager-profile-badge')).textContent,
    ).toBe('LimeSpot');
    expect(await screen.findByText('Shipping Delay')).toBeTruthy();
    expect(screen.queryByText(/All tags/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => {
      expect(copiedMacros).toHaveLength(1);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Delete "Shipping Delay"?')).toBeTruthy();

    const confirmButtons = screen.getAllByRole('button', { name: 'Delete' });
    const modalConfirm = confirmButtons[confirmButtons.length - 1];
    if (modalConfirm !== undefined) {
      fireEvent.click(modalConfirm);
    }

    await waitFor(() => {
      expect(screen.queryByText('Shipping Delay')).toBeNull();
    });

    fireEvent.click(
      screen.getByRole('button', { name: /Profile & Settings/i }),
    );
    expect(await screen.findByDisplayValue('LimeSpot')).toBeTruthy();
    expect(
      screen.getByText('Instant Clipboard Quick-Add (Ctrl+Shift+S)'),
    ).toBeTruthy();
  });

  it('captures clipboard text in QuickAddApp and saves directly to Dexie', async () => {
    const closeSpy = vi.fn();
    render(
      <QuickAddApp
        services={services}
        clipboardReader={{
          async readText() {
            return 'Quick macro from clipboard';
          },
        }}
        onSavedClose={closeSpy}
      />,
    );

    const titleInput = await screen.findByDisplayValue(
      'Quick macro from clipboard',
    );
    expect(titleInput).toBeTruthy();

    const triggerInput = screen.getByLabelText(/Trigger/i);
    fireEvent.change(triggerInput, { target: { value: ';quick' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Macro' }));

    await waitFor(async () => {
      const saved = await services.macroService.listMacros();
      expect(saved).toHaveLength(1);
      expect(saved[0]?.trigger).toBe(';quick');
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });
  });
});
