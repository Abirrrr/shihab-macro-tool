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
import { ProfileService } from '../../src/application/profile-service';
import {
  TriggerCatalogCoordinator,
  TriggerCatalogService,
  type CatalogSubscriberPort,
} from '../../src/application/trigger-catalog';
import type {
  CatalogPortMessage,
  NativePasteContext,
} from '../../src/domain/delivery/protocol';
import { plainTextToRichContent } from '../../src/domain/macro/rich-compiler';
import type { CompiledTextProjection } from '../../src/domain/macro/types';
import {
  bytesToBase64,
  type NativeCompanionTransport,
} from '../../src/infrastructure/clipboard/native-client';
import {
  createDatabase,
  type ShihabMacroDatabase,
} from '../../src/infrastructure/persistence/database';
import { DexieMacroRepository } from '../../src/infrastructure/persistence/macro-repository';
import { DexieProfileRepository } from '../../src/infrastructure/persistence/profile-repository';

function makeMinimalPngBytes(width = 64, height = 64): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(24));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes[11] = 13;
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

describe('Milestone 3 & 4 — Catalog, Text/Image Delivery & Guarded Auto-Paste', () => {
  let db: ShihabMacroDatabase;
  let repo: DexieMacroRepository;
  let profileRepo: DexieProfileRepository;
  let macroService: MacroService;
  let profileService: ProfileService;
  let catalogCoordinator: TriggerCatalogCoordinator;
  let writtenProjections: CompiledTextProjection[];
  let writtenImages: Uint8Array[];
  let pasteCalls: NativePasteContext[];
  let textPermGranted: boolean;
  let nativePermGranted: boolean;
  let pasteShouldSucceed: boolean;
  let deliveryCoordinator: DeliveryCoordinator;

  const sampleContext: NativePasteContext = {
    foregroundHwnd: '1001',
    rootHwnd: '2002',
    processId: 7777,
    clipboardSequenceNumber: 55,
  };

  beforeEach(() => {
    db = createDatabase({
      name: `shihab-m5-test-${crypto.randomUUID()}`,
      indexedDB,
      IDBKeyRange,
    });
    repo = new DexieMacroRepository(db);
    profileRepo = new DexieProfileRepository(db);
    writtenProjections = [];
    writtenImages = [];
    pasteCalls = [];
    textPermGranted = true;
    nativePermGranted = true;
    pasteShouldSucceed = true;

    const mockNormalizer: PngNormalizer = {
      async normalizeToPng({ width, height }) {
        const bytes = makeMinimalPngBytes(width, height);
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
    profileService = new ProfileService(profileRepo);

    const mockTextTransport: TextClipboardTransport = {
      async hasPermission() {
        return textPermGranted;
      },
      async writeText(_requestId, projection) {
        writtenProjections.push(projection);
        return { ok: true };
      },
    };

    const mockNativeCompanion: NativeCompanionTransport = {
      async hasPermission() {
        return nativePermGranted;
      },
      async getCapabilities() {
        return {
          ok: true,
          protocolVersion: 1,
          hostVersion: '1.0.0',
          persistent: true,
        };
      },
      async writeImagePng(_requestId, pngBytes) {
        writtenImages.push(pngBytes);
        return { ok: true, context: sampleContext };
      },
      async capturePasteContext() {
        return { ok: true, context: sampleContext };
      },
      async pasteClipboard(_requestId, context) {
        pasteCalls.push(context);
        return pasteShouldSucceed
          ? { ok: true, pasted: true }
          : { ok: false, pasted: false, error: 'not_foreground' };
      },
      disconnect() {},
    };

    deliveryCoordinator = new DeliveryCoordinator({
      repo,
      profileRepo,
      textClipboard: mockTextTransport,
      nativeCompanion: mockNativeCompanion,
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

    await macroService.createTextMacro({
      title: 'Greeting',
      trigger: ';hello',
      content: plainTextToRichContent('Secret body never sent to page frames'),
    });

    expect(received[1]).toEqual({ type: 'catalog:invalidate', epoch: 42 });
    const latest = received[2];
    expect(latest?.type).toBe('catalog:snapshot');
    if (latest?.type === 'catalog:snapshot') {
      expect(Object.keys(latest.snapshot.entries[0]!).sort()).toEqual([
        'id',
        'kind',
        'trigger',
      ]);
    }
  });

  it('delivers lossless PNG Image macros untouched via warm companion and supports one-use guarded auto-paste', async () => {
    await profileService.setPasteMode('automatic');
    const originalBytes = makeMinimalPngBytes(64, 64);

    const { macro } = await macroService.createImageMacro({
      title: 'Checkout Screenshot',
      trigger: ';img-checkout',
      image: { bytes: originalBytes, originalFilename: 'c.png' },
    });

    const sender = { tabId: 10, windowId: 2, frameId: 0 };
    const execRes = await deliveryCoordinator.executeTrigger(
      {
        type: 'delivery:execute-trigger',
        requestId: 'req-img-1',
        epoch: 42,
        macroId: macro.id,
        trigger: ';img-checkout',
        kind: 'image',
      },
      sender,
    );

    expect(execRes.ok).toBe(true);
    expect(writtenImages).toHaveLength(1);
    expect(writtenImages[0]).toEqual(originalBytes);
    if (execRes.ok) {
      expect(execRes.mode).toBe('automatic-ready');
      expect(execRes.pasteToken).toBeDefined();

      const commit1 = await deliveryCoordinator.commitAutoPaste(
        {
          type: 'delivery:commit-auto-paste',
          requestId: 'req-img-1',
          pasteToken: execRes.pasteToken!,
        },
        sender,
      );
      expect(commit1.pasted).toBe(true);
      expect(commit1.message).toBe('Paste sent');
      expect(pasteCalls).toHaveLength(1);

      const commitReplay = await deliveryCoordinator.commitAutoPaste(
        {
          type: 'delivery:commit-auto-paste',
          requestId: 'req-img-1',
          pasteToken: execRes.pasteToken!,
        },
        sender,
      );
      expect(commitReplay.pasted).toBe(false);
      expect(pasteCalls).toHaveLength(1);
    }
  });

  it('falls back cleanly to manual Ctrl+V when native paste safety declines', async () => {
    await profileService.setPasteMode('automatic');
    pasteShouldSucceed = false;

    const created = await macroService.createTextMacro({
      title: 'Fast Reply',
      trigger: ';fast',
      content: plainTextToRichContent('Hello!'),
    });

    const execRes = await deliveryCoordinator.executeTrigger({
      type: 'delivery:execute-trigger',
      requestId: 'req-txt-1',
      epoch: 42,
      macroId: created.id,
      trigger: ';fast',
      kind: 'text',
    });

    expect(execRes.ok).toBe(true);
    if (execRes.ok && execRes.pasteToken !== undefined) {
      const commit = await deliveryCoordinator.commitAutoPaste({
        type: 'delivery:commit-auto-paste',
        requestId: 'req-txt-1',
        pasteToken: execRes.pasteToken,
      });
      expect(commit.pasted).toBe(false);
      expect(commit.message).toBe('Snippet copied — press Ctrl+V');
    }
  });

  it('reports Ready companion status and encodes large base64 without stack overflow', async () => {
    const status = await deliveryCoordinator.getCompanionStatus();
    expect(status.status).toBe('ready');
    expect(status.persistent).toBe(true);

    const sample = new Uint8Array(100_000);
    sample[0] = 0x89;
    sample[99_999] = 0x42;
    const encoded = bytesToBase64(sample);
    expect(encoded.length).toBeGreaterThan(130_000);
  });
});
