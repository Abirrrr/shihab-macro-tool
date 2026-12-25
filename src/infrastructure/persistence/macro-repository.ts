import {
  DuplicateTriggerError,
  RecordNotFoundError,
  type CompiledTextProjection,
  type ImageMacroEntry,
  type MacroAsset,
  type MacroEntry,
  type RichMacroContent,
  type TextMacroEntry,
} from '../../domain/macro/types';
import type {
  MacroAssetPhysicalRecord,
  MacroPhysicalRecord,
  ShihabMacroDatabase,
} from './database';

export interface CreateTextMacroRecordInput {
  readonly title: string;
  readonly trigger: string | null;
  readonly tags: readonly string[];
  readonly content: RichMacroContent;
  readonly compiled: CompiledTextProjection;
}

export interface CreateImageMacroRecordInput {
  readonly title: string;
  readonly trigger: string | null;
  readonly tags: readonly string[];
  readonly asset: {
    readonly blob: Blob;
    readonly byteSize: number;
    readonly width: number;
    readonly height: number;
    readonly originalFilename: string | null;
  };
}

export interface UpdateImageMacroRecordInput {
  readonly title: string;
  readonly trigger: string | null;
  readonly tags: readonly string[];
  readonly replacementAsset?: {
    readonly blob: Blob;
    readonly byteSize: number;
    readonly width: number;
    readonly height: number;
    readonly originalFilename: string | null;
  };
}

export interface MacroRepository {
  createText(input: CreateTextMacroRecordInput): Promise<TextMacroEntry>;
  createImage(input: CreateImageMacroRecordInput): Promise<{
    macro: ImageMacroEntry;
    asset: MacroAsset;
  }>;
  updateText(
    id: string,
    input: CreateTextMacroRecordInput,
  ): Promise<TextMacroEntry>;
  updateImage(
    id: string,
    input: UpdateImageMacroRecordInput,
  ): Promise<{ macro: ImageMacroEntry; asset: MacroAsset }>;
  get(id: string): Promise<MacroEntry | undefined>;
  getAssetByMacroId(macroId: string): Promise<MacroAsset | undefined>;
  findByTrigger(trigger: string): Promise<MacroEntry | undefined>;
  list(): Promise<readonly MacroEntry[]>;
  delete(id: string): Promise<boolean>;
  getTotalAssetBytes(): Promise<number>;
}

function nextTimestamp(previousIso: string, nowIso: string): string {
  if (nowIso > previousIso) {
    return nowIso;
  }
  const nextMs = Date.parse(previousIso) + 1;
  return new Date(nextMs).toISOString();
}

function toDomainMacro(record: MacroPhysicalRecord): MacroEntry {
  if (record.kind === 'text') {
    if (record.content.kind !== 'rich' || record.compiled === undefined) {
      throw new Error(`Corrupt text macro record "${record.id}".`);
    }
    return {
      id: record.id,
      title: record.title,
      kind: 'text',
      trigger: record.trigger ?? null,
      tags: [...record.tags],
      content: record.content,
      compiled: record.compiled,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  if (record.content.kind !== 'image') {
    throw new Error(`Corrupt image macro record "${record.id}".`);
  }

  return {
    id: record.id,
    title: record.title,
    kind: 'image',
    trigger: record.trigger ?? null,
    tags: [...record.tags],
    content: record.content,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function toDomainAsset(record: MacroAssetPhysicalRecord): MacroAsset {
  return {
    id: record.id,
    macroId: record.macroId,
    mimeType: record.mimeType,
    blob: record.blob,
    byteSize: record.byteSize,
    width: record.width,
    height: record.height,
    originalFilename: record.originalFilename,
    createdAt: record.createdAt,
  };
}

function isConstraintError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'ConstraintError' ||
      error.message.toLowerCase().includes('uniqueness'))
  );
}

export class DexieMacroRepository implements MacroRepository {
  private readonly db: ShihabMacroDatabase;
  private readonly clock: () => Date;
  private readonly idGenerator: () => string;

  constructor(
    db: ShihabMacroDatabase,
    deps: { clock?: () => Date; idGenerator?: () => string } = {},
  ) {
    this.db = db;
    this.clock = deps.clock ?? (() => new Date());
    this.idGenerator = deps.idGenerator ?? (() => crypto.randomUUID());
  }

  async createText(input: CreateTextMacroRecordInput): Promise<TextMacroEntry> {
    const now = this.clock().toISOString();
    const record: MacroPhysicalRecord = {
      id: this.idGenerator(),
      title: input.title,
      kind: 'text',
      ...(input.trigger !== null ? { trigger: input.trigger } : {}),
      tags: [...input.tags],
      content: input.content,
      compiled: input.compiled,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await this.db.macros.add(record);
    } catch (error) {
      if (input.trigger !== null && isConstraintError(error)) {
        throw new DuplicateTriggerError(input.trigger);
      }
      throw error;
    }

    return toDomainMacro(record) as TextMacroEntry;
  }

  async createImage(input: CreateImageMacroRecordInput): Promise<{
    macro: ImageMacroEntry;
    asset: MacroAsset;
  }> {
    const now = this.clock().toISOString();
    const macroId = this.idGenerator();
    const assetId = this.idGenerator();

    const assetRecord: MacroAssetPhysicalRecord = {
      id: assetId,
      macroId,
      mimeType: 'image/png',
      blob: input.asset.blob,
      byteSize: input.asset.byteSize,
      width: input.asset.width,
      height: input.asset.height,
      originalFilename: input.asset.originalFilename,
      createdAt: now,
    };

    const macroRecord: MacroPhysicalRecord = {
      id: macroId,
      title: input.title,
      kind: 'image',
      ...(input.trigger !== null ? { trigger: input.trigger } : {}),
      tags: [...input.tags],
      content: { kind: 'image', assetId },
      createdAt: now,
      updatedAt: now,
    };

    try {
      await this.db.transaction(
        'rw',
        this.db.macros,
        this.db.macroAssets,
        async () => {
          await this.db.macros.add(macroRecord);
          await this.db.macroAssets.add(assetRecord);
        },
      );
    } catch (error) {
      if (input.trigger !== null && isConstraintError(error)) {
        throw new DuplicateTriggerError(input.trigger);
      }
      throw error;
    }

    return {
      macro: toDomainMacro(macroRecord) as ImageMacroEntry,
      asset: toDomainAsset(assetRecord),
    };
  }

  async updateText(
    id: string,
    input: CreateTextMacroRecordInput,
  ): Promise<TextMacroEntry> {
    try {
      const updated = await this.db.transaction(
        'rw',
        this.db.macros,
        async () => {
          const existing = await this.db.macros.get(id);
          if (existing === undefined || existing.kind !== 'text') {
            throw new RecordNotFoundError('macro', id);
          }

          const next: MacroPhysicalRecord = {
            id: existing.id,
            title: input.title,
            kind: 'text',
            ...(input.trigger !== null ? { trigger: input.trigger } : {}),
            tags: [...input.tags],
            content: input.content,
            compiled: input.compiled,
            createdAt: existing.createdAt,
            updatedAt: nextTimestamp(
              existing.updatedAt,
              this.clock().toISOString(),
            ),
          };

          await this.db.macros.put(next);
          return next;
        },
      );

      return toDomainMacro(updated) as TextMacroEntry;
    } catch (error) {
      if (input.trigger !== null && isConstraintError(error)) {
        throw new DuplicateTriggerError(input.trigger);
      }
      throw error;
    }
  }

  async updateImage(
    id: string,
    input: UpdateImageMacroRecordInput,
  ): Promise<{ macro: ImageMacroEntry; asset: MacroAsset }> {
    try {
      return await this.db.transaction(
        'rw',
        this.db.macros,
        this.db.macroAssets,
        async () => {
          const existing = await this.db.macros.get(id);
          if (
            existing === undefined ||
            existing.kind !== 'image' ||
            existing.content.kind !== 'image'
          ) {
            throw new RecordNotFoundError('macro', id);
          }

          const now = this.clock().toISOString();
          let activeAssetRecord: MacroAssetPhysicalRecord;
          let activeAssetId = existing.content.assetId;

          if (input.replacementAsset !== undefined) {
            const newAssetId = this.idGenerator();
            activeAssetRecord = {
              id: newAssetId,
              macroId: existing.id,
              mimeType: 'image/png',
              blob: input.replacementAsset.blob,
              byteSize: input.replacementAsset.byteSize,
              width: input.replacementAsset.width,
              height: input.replacementAsset.height,
              originalFilename: input.replacementAsset.originalFilename,
              createdAt: now,
            };
            await this.db.macroAssets.delete(existing.content.assetId);
            await this.db.macroAssets.add(activeAssetRecord);
            activeAssetId = newAssetId;
          } else {
            const currentAsset = await this.db.macroAssets.get(
              existing.content.assetId,
            );
            if (currentAsset === undefined) {
              throw new RecordNotFoundError('asset', existing.content.assetId);
            }
            activeAssetRecord = currentAsset;
          }

          const nextMacro: MacroPhysicalRecord = {
            id: existing.id,
            title: input.title,
            kind: 'image',
            ...(input.trigger !== null ? { trigger: input.trigger } : {}),
            tags: [...input.tags],
            content: { kind: 'image', assetId: activeAssetId },
            createdAt: existing.createdAt,
            updatedAt: nextTimestamp(existing.updatedAt, now),
          };

          await this.db.macros.put(nextMacro);

          return {
            macro: toDomainMacro(nextMacro) as ImageMacroEntry,
            asset: toDomainAsset(activeAssetRecord),
          };
        },
      );
    } catch (error) {
      if (input.trigger !== null && isConstraintError(error)) {
        throw new DuplicateTriggerError(input.trigger);
      }
      throw error;
    }
  }

  async get(id: string): Promise<MacroEntry | undefined> {
    const record = await this.db.macros.get(id);
    return record === undefined ? undefined : toDomainMacro(record);
  }

  async getAssetByMacroId(macroId: string): Promise<MacroAsset | undefined> {
    const record = await this.db.macroAssets
      .where('macroId')
      .equals(macroId)
      .first();
    return record === undefined ? undefined : toDomainAsset(record);
  }

  async findByTrigger(trigger: string): Promise<MacroEntry | undefined> {
    const record = await this.db.macros
      .where('trigger')
      .equals(trigger)
      .first();
    return record === undefined ? undefined : toDomainMacro(record);
  }

  async list(): Promise<readonly MacroEntry[]> {
    const records = await this.db.macros.toArray();
    records.sort((a, b) => {
      if (a.updatedAt !== b.updatedAt) {
        return a.updatedAt < b.updatedAt ? 1 : -1;
      }
      return a.id.localeCompare(b.id);
    });
    return records.map(toDomainMacro);
  }

  async delete(id: string): Promise<boolean> {
    return this.db.transaction(
      'rw',
      this.db.macros,
      this.db.macroAssets,
      async () => {
        const existing = await this.db.macros.get(id);
        if (existing === undefined) {
          return false;
        }
        await this.db.macros.delete(id);
        await this.db.macroAssets.where('macroId').equals(id).delete();
        return true;
      },
    );
  }

  async getTotalAssetBytes(): Promise<number> {
    const assets = await this.db.macroAssets.toArray();
    return assets.reduce((sum, asset) => sum + asset.byteSize, 0);
  }
}
