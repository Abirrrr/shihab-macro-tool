// @vitest-environment jsdom
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DeliveryCoordinator,
  type TextClipboardTransport,
} from '../../src/application/delivery-coordinator';
import {
  MacroService,
  type PngNormalizer,
} from '../../src/application/macro-service';
import {
  TriggerCatalogCoordinator,
  TriggerCatalogService,
  type CatalogSubscriberPort,
} from '../../src/application/trigger-catalog';
import type { CatalogPortMessage } from '../../src/domain/delivery/protocol';
import { plainTextToRichContent } from '../../src/domain/macro/rich-compiler';
import type { CompiledTextProjection } from '../../src/domain/macro/types';
import { copyTextRepresentations } from '../../src/infrastructure/clipboard/offscreen-text';
import {
  createDatabase,
  type ShihabMacroDatabase,
} from '../../src/infrastructure/persistence/database';
import { DexieMacroRepository } from '../../src/infrastructure/persistence/macro-repository';

describe('Milestone 3 — Trigger Catalog, Delivery Coordinator & Offscreen Copy', () => {
  let db: ShihabMacroDatabase;
  let repo: DexieMacroRepository;
  let macroService: MacroService;
  let catalogCoordinator: TriggerCatalogCoordinator;
  let writtenProjections: CompiledTextProjection[];
  let permissionGranted: boolean;
  let deliveryCoordinator: DeliveryCoordinator;

  beforeEach(() => {
    db = createDatabase({
      name: `shihab-m3-test-${crypto.randomUUID()}`,
      indexedDB,
      IDBKeyRange,
    });
    repo = new DexieMacroRepository(db);
    writtenProjections = [];
    permissionGranted = true;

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

    catalogCoordinator = new TriggerCatalogCoordinator(
      new TriggerCatalogService(repo),
      42,
    );

    macroService = new MacroService(repo, mockNormalizer, {
      onCatalogChanged: async () => {
        await catalogCoordinator.invalidateAndRepublish();
      },
    });

    const mockTransport: TextClipboardTransport = {
      async hasPermission() {
        return permissionGranted;
      },
      async writeText(_requestId, projection) {
        writtenProjections.push(projection);
        return { ok: true };
      },
    };

    deliveryCoordinator = new DeliveryCoordinator({
      repo,
      textClipboard: mockTransport,
      getCurrentEpoch: () => catalogCoordinator.getEpoch(),
    });
  });

  afterEach(async () => {
    db.close();
    await db.delete();
  });

  it('publishes metadata-only snapshots and invalidates before republishing on save', async () => {
    const received: CatalogPortMessage[] = [];
    const port: CatalogSubscriberPort = {
      postMessage(message) {
        received.push(message);
      },
    };

    await catalogCoordinator.connectPort(port);
    expect(received).toHaveLength(1);
    expect(received[0]?.type).toBe('catalog:snapshot');

    await macroService.createTextMacro({
      title: 'Greeting',
      trigger: ';hello',
      content: plainTextToRichContent('Secret body never sent to page frames'),
    });

    expect(received[1]).toEqual({ type: 'catalog:invalidate', epoch: 42 });
    const latest = received[2];
    expect(latest?.type).toBe('catalog:snapshot');
    if (latest?.type === 'catalog:snapshot') {
      expect(latest.snapshot.entries).toHaveLength(1);
      const entry = latest.snapshot.entries[0]!;
      expect(Object.keys(entry).sort()).toEqual(['id', 'kind', 'trigger']);
      expect(entry.trigger).toBe(';hello');
    }
  });

  it('delivers pre-compiled text, enforces permission, and rejects stale epochs', async () => {
    const created = await macroService.createTextMacro({
      title: 'Quick Reply',
      trigger: ';quick',
      content: plainTextToRichContent('Fast line 1\nFast line 2'),
    });

    const stale = await deliveryCoordinator.executeTrigger({
      type: 'delivery:execute-trigger',
      requestId: 'r-stale',
      epoch: 1,
      macroId: created.id,
      trigger: ';quick',
      kind: 'text',
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.code).toBe('stale-catalog');

    permissionGranted = false;
    const denied = await deliveryCoordinator.executeTrigger({
      type: 'delivery:execute-trigger',
      requestId: 'r-perm',
      epoch: 42,
      macroId: created.id,
      trigger: ';quick',
      kind: 'text',
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe('permission-required');
    expect(writtenProjections).toHaveLength(0);

    permissionGranted = true;
    const ok = await deliveryCoordinator.executeTrigger({
      type: 'delivery:execute-trigger',
      requestId: 'r-ok',
      epoch: 42,
      macroId: created.id,
      trigger: ';quick',
      kind: 'text',
    });
    expect(ok.ok).toBe(true);
    expect(writtenProjections).toEqual([
      {
        plainText: 'Fast line 1\nFast line 2',
        safeHtml: '<p>Fast line 1<br>Fast line 2</p>',
      },
    ]);
  });

  it('writes exact text/plain and text/html via offscreen copy handler', () => {
    const written = new Map<string, string>();
    const originalExecCommand = document.execCommand;
    document.execCommand = (commandId: string) => {
      if (commandId !== 'copy') return false;
      const ev = new Event('copy', { cancelable: true }) as Event & {
        clipboardData: { setData: (type: string, data: string) => void };
      };
      ev.clipboardData = {
        setData(type: string, data: string) {
          written.set(type, data);
        },
      };
      document.dispatchEvent(ev);
      return true;
    };

    try {
      const failure = copyTextRepresentations(document, {
        plainText: 'Hello',
        safeHtml: '<p><strong>Hello</strong></p>',
      });
      expect(failure).toBeUndefined();
      expect(written.get('text/plain')).toBe('Hello');
      expect(written.get('text/html')).toBe('<p><strong>Hello</strong></p>');
    } finally {
      document.execCommand = originalExecCommand;
    }
  });
});
