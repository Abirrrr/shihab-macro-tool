import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MacroService,
  type PngNormalizer,
} from '../../src/application/macro-service';
import { ProfileService } from '../../src/application/profile-service';
import { plainTextToRichContent } from '../../src/domain/macro/rich-compiler';
import { DuplicateTriggerError } from '../../src/domain/macro/types';
import {
  createDatabase,
  type ShihabMacroDatabase,
} from '../../src/infrastructure/persistence/database';
import { DexieMacroRepository } from '../../src/infrastructure/persistence/macro-repository';
import { DexieProfileRepository } from '../../src/infrastructure/persistence/profile-repository';

function makeValidPngBytes(width = 64, height = 64): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes[11] = 13;
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function makeMinimalJpegBytes(
  width = 120,
  height = 80,
): Uint8Array<ArrayBuffer> {
  // SOI + SOF0 segment with width/height
  const bytes = new Uint8Array(15);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xc0; // SOF0
  bytes[4] = 0x00;
  bytes[5] = 0x0b; // segment length 11
  bytes[6] = 0x08; // precision
  bytes[7] = (height >> 8) & 0xff;
  bytes[8] = height & 0xff;
  bytes[9] = (width >> 8) & 0xff;
  bytes[10] = width & 0xff;
  return bytes;
}

describe('MacroService & ProfileService (Dexie v1 integration)', () => {
  let dbName: string;
  let db: ShihabMacroDatabase;
  let normalizerCalls: number;
  let macroService: MacroService;
  let profileService: ProfileService;

  beforeEach(() => {
    dbName = `shihab-macro-test-${crypto.randomUUID()}`;
    db = createDatabase({ name: dbName, indexedDB, IDBKeyRange });
    normalizerCalls = 0;

    const mockNormalizer: PngNormalizer = {
      async normalizeToPng({ width, height }) {
        normalizerCalls++;
        const pngBytes = makeValidPngBytes(width, height);
        return {
          blob: new Blob([pngBytes], { type: 'image/png' }),
          byteSize: pngBytes.byteLength,
          width,
          height,
        };
      },
    };

    macroService = new MacroService(
      new DexieMacroRepository(db),
      mockNormalizer,
    );
    profileService = new ProfileService(new DexieProfileRepository(db));
  });

  afterEach(async () => {
    db.close();
    await db.delete();
  });

  it('creates, pre-compiles, updates, and looks up text macros by trigger', async () => {
    const created = await macroService.createTextMacro({
      title: 'Greeting',
      trigger: ';Hello',
      tags: ['Artos', 'intro'],
      content: plainTextToRichContent('Hello!\nHow can I help?'),
    });

    expect(created.trigger).toBe(';hello');
    expect(created.compiled.plainText).toBe('Hello!\nHow can I help?');
    expect(created.compiled.safeHtml).toBe('<p>Hello!<br>How can I help?</p>');

    const found = await macroService.findByTrigger(';HELLO');
    expect(found?.id).toBe(created.id);

    const updated = await macroService.updateTextMacro(created.id, {
      title: 'Greeting v2',
      trigger: ';hi',
      tags: ['Artos'],
      content: plainTextToRichContent('Hi there!'),
    });

    expect(updated.createdAt).toBe(created.createdAt);
    expect(updated.updatedAt > created.updatedAt).toBe(true);
    expect(updated.compiled.plainText).toBe('Hi there!');
    expect(await macroService.findByTrigger(';hello')).toBeUndefined();
    expect((await macroService.findByTrigger(';hi'))?.id).toBe(created.id);
  });

  it('enforces unique triggers while allowing multiple triggerless macros', async () => {
    await macroService.createTextMacro({
      title: 'No trigger 1',
      content: plainTextToRichContent('One'),
    });
    await macroService.createTextMacro({
      title: 'No trigger 2',
      content: plainTextToRichContent('Two'),
    });
    await macroService.createTextMacro({
      title: 'First',
      trigger: ';dup',
      content: plainTextToRichContent('First'),
    });

    await expect(
      macroService.createTextMacro({
        title: 'Second',
        trigger: ';DUP',
        content: plainTextToRichContent('Second'),
      }),
    ).rejects.toThrow(DuplicateTriggerError);
  });

  it('normalizes JPEG to canonical PNG on save and cascades asset delete', async () => {
    const { macro, asset } = await macroService.createImageMacro({
      title: 'Dashboard Screenshot',
      trigger: ';dash',
      image: {
        bytes: makeMinimalJpegBytes(120, 80),
        originalFilename: 'dash.jpg',
      },
    });

    expect(normalizerCalls).toBe(1);
    expect(asset.mimeType).toBe('image/png');
    expect(asset.width).toBe(120);
    expect(asset.height).toBe(80);
    expect(macro.content.assetId).toBe(asset.id);

    const deleted = await macroService.deleteMacro(macro.id);
    expect(deleted).toBe(true);
    expect(await macroService.getMacro(macro.id)).toBeUndefined();
    expect(await macroService.getMacroAsset(macro.id)).toBeUndefined();
  });

  it('persists named profile configuration across database reopen', async () => {
    const saved = await profileService.setProfileName('Artos');
    expect(saved.profileName).toBe('Artos');
    expect(saved.pasteMode).toBe('clipboard-only');

    await profileService.setPasteMode('automatic');
    db.close();

    const reopened = createDatabase({ name: dbName, indexedDB, IDBKeyRange });
    try {
      const reopenedProfile = await new ProfileService(
        new DexieProfileRepository(reopened),
      ).getProfileConfig();
      expect(reopenedProfile.profileName).toBe('Artos');
      expect(reopenedProfile.pasteMode).toBe('automatic');
    } finally {
      reopened.close();
    }
  });
});
