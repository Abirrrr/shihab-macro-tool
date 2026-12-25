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

describe('Milestone 2–4 UI — PopupApp & ManagerApp', () => {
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
        const bytes = new Uint8Array(24);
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

  it('lets the user name a profile, click Copy on a popup macro, and press Enter to copy', async () => {
    await services.macroService.createTextMacro({
      title: 'Greeting Reply',
      trigger: ';hello',
      tags: ['intro'],
      content: plainTextToRichContent('Hello from Artos support!'),
    });

    const openManagerSpy = vi.fn();
    render(<PopupApp services={services} onOpenManager={openManagerSpy} />);

    // First-run profile name setup appears when unnamed
    const profileInput = await screen.findByLabelText('Chrome profile name');
    fireEvent.change(profileInput, { target: { value: 'Artos' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Name' }));

    const badge = await screen.findByTestId('popup-profile-badge');
    expect(badge.textContent).toBe('Artos');

    // Explicit Copy button directly on the shown macro row
    const copyButton = await screen.findByRole('button', {
      name: 'Copy Greeting Reply',
    });
    fireEvent.click(copyButton);

    await waitFor(() => {
      expect(copiedMacros).toHaveLength(1);
      expect(copiedMacros[0]?.title).toBe('Greeting Reply');
    });

    // Keyboard-first search + Enter to copy still works
    const searchInput = screen.getByLabelText('Search macros');
    fireEvent.change(searchInput, { target: { value: ';hello' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    await waitFor(() => {
      expect(copiedMacros).toHaveLength(2);
    });

    // Open Full Manager button works
    fireEvent.click(screen.getByRole('button', { name: 'Manager' }));
    expect(openManagerSpy).toHaveBeenCalledTimes(1);

    // Confirm zero usage count text is rendered
    expect(screen.queryByText(/usage count/i)).toBeNull();
  });

  it('renders Full Manager Tab with Profile Settings, Copy, and Delete confirmation', async () => {
    await services.profileService.setProfileName('LimeSpot');
    await services.macroService.createTextMacro({
      title: 'Shipping Delay',
      trigger: ';ship',
      tags: ['orders'],
      content: plainTextToRichContent('Your shipment is on the way.'),
    });

    render(<ManagerApp services={services} initialHash="" />);

    expect(
      (await screen.findByTestId('manager-profile-badge')).textContent,
    ).toBe('LimeSpot');
    expect(await screen.findByText('Shipping Delay')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => {
      expect(copiedMacros).toHaveLength(1);
      expect(copiedMacros[0]?.title).toBe('Shipping Delay');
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
  });
});
