import {
  inspectAndValidateImageBytes,
  MAX_ASSET_BYTES,
  MAX_PROFILE_ASSETS_BYTES,
  type SupportedInputImageMime,
} from '../domain/macro/image-guards';
import { compileRichContent } from '../domain/macro/rich-compiler';
import {
  normalizeTags,
  normalizeTrigger,
  validateMacroTitle,
} from '../domain/macro/trigger';
import {
  DomainValidationError,
  type ImageMacroEntry,
  type MacroAsset,
  type MacroEntry,
  type RichMacroContent,
  type TextMacroEntry,
} from '../domain/macro/types';
import type { MacroRepository } from '../infrastructure/persistence/macro-repository';

export interface NormalizedPngResult {
  readonly blob: Blob;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Port for save-time conversion of JPEG/WebP images to canonical lossless PNG.
 * PNG inputs pass through after inspection without re-encoding.
 */
export interface PngNormalizer {
  normalizeToPng(input: {
    readonly bytes: Uint8Array;
    readonly mimeType: SupportedInputImageMime;
    readonly width: number;
    readonly height: number;
  }): Promise<NormalizedPngResult>;
}

export interface MacroServiceHooks {
  readonly onCatalogChanged?: () => void | Promise<void>;
}

export interface SaveTextMacroInput {
  readonly title: string;
  readonly trigger?: string | null;
  readonly tags?: readonly string[];
  readonly content: RichMacroContent;
}

export interface RawImageAssetInput {
  readonly bytes: Uint8Array;
  readonly originalFilename?: string | null;
}

export interface SaveImageMacroInput {
  readonly title: string;
  readonly trigger?: string | null;
  readonly tags?: readonly string[];
  readonly image: RawImageAssetInput;
}

export interface UpdateImageMacroInput {
  readonly title: string;
  readonly trigger?: string | null;
  readonly tags?: readonly string[];
  readonly replacementImage?: RawImageAssetInput;
}

export class MacroService {
  private readonly repo: MacroRepository;
  private readonly pngNormalizer: PngNormalizer;
  private readonly hooks: MacroServiceHooks;

  constructor(
    repo: MacroRepository,
    pngNormalizer: PngNormalizer,
    hooks: MacroServiceHooks = {},
  ) {
    this.repo = repo;
    this.pngNormalizer = pngNormalizer;
    this.hooks = hooks;
  }

  async createTextMacro(input: SaveTextMacroInput): Promise<TextMacroEntry> {
    const title = validateMacroTitle(input.title);
    const trigger = normalizeTrigger(input.trigger ?? null);
    const tags = normalizeTags(input.tags ?? []);
    const compiled = compileRichContent(input.content);

    const created = await this.repo.createText({
      title,
      trigger,
      tags,
      content: input.content,
      compiled,
    });
    await this.notifyCatalogChanged();
    return created;
  }

  async updateTextMacro(
    id: string,
    input: SaveTextMacroInput,
  ): Promise<TextMacroEntry> {
    const title = validateMacroTitle(input.title);
    const trigger = normalizeTrigger(input.trigger ?? null);
    const tags = normalizeTags(input.tags ?? []);
    const compiled = compileRichContent(input.content);

    const updated = await this.repo.updateText(id, {
      title,
      trigger,
      tags,
      content: input.content,
      compiled,
    });
    await this.notifyCatalogChanged();
    return updated;
  }

  async createImageMacro(input: SaveImageMacroInput): Promise<{
    macro: ImageMacroEntry;
    asset: MacroAsset;
  }> {
    const title = validateMacroTitle(input.title);
    const trigger = normalizeTrigger(input.trigger ?? null);
    const tags = normalizeTags(input.tags ?? []);

    const normalizedAsset = await this.prepareImageAsset(input.image, 0);

    const result = await this.repo.createImage({
      title,
      trigger,
      tags,
      asset: {
        ...normalizedAsset,
        originalFilename: input.image.originalFilename ?? null,
      },
    });
    await this.notifyCatalogChanged();
    return result;
  }

  async updateImageMacro(
    id: string,
    input: UpdateImageMacroInput,
  ): Promise<{ macro: ImageMacroEntry; asset: MacroAsset }> {
    const title = validateMacroTitle(input.title);
    const trigger = normalizeTrigger(input.trigger ?? null);
    const tags = normalizeTags(input.tags ?? []);

    let replacementAsset:
      | (NormalizedPngResult & { readonly originalFilename: string | null })
      | undefined;

    if (input.replacementImage !== undefined) {
      const existingAsset = await this.repo.getAssetByMacroId(id);
      const freedBytes = existingAsset?.byteSize ?? 0;
      const prepared = await this.prepareImageAsset(
        input.replacementImage,
        freedBytes,
      );
      replacementAsset = {
        ...prepared,
        originalFilename: input.replacementImage.originalFilename ?? null,
      };
    }

    const result = await this.repo.updateImage(id, {
      title,
      trigger,
      tags,
      ...(replacementAsset !== undefined ? { replacementAsset } : {}),
    });
    await this.notifyCatalogChanged();
    return result;
  }

  async getMacro(id: string): Promise<MacroEntry | undefined> {
    return this.repo.get(id);
  }

  async getMacroAsset(macroId: string): Promise<MacroAsset | undefined> {
    return this.repo.getAssetByMacroId(macroId);
  }

  async findByTrigger(rawTrigger: string): Promise<MacroEntry | undefined> {
    const canonical = normalizeTrigger(rawTrigger);
    if (canonical === null) return undefined;
    return this.repo.findByTrigger(canonical);
  }

  async listMacros(): Promise<readonly MacroEntry[]> {
    return this.repo.list();
  }

  async deleteMacro(id: string): Promise<boolean> {
    const deleted = await this.repo.delete(id);
    if (deleted) {
      await this.notifyCatalogChanged();
    }
    return deleted;
  }

  private async notifyCatalogChanged(): Promise<void> {
    if (this.hooks.onCatalogChanged === undefined) return;
    try {
      await this.hooks.onCatalogChanged();
    } catch {
      // Best-effort notification: persistence has already succeeded.
    }
  }

  private async prepareImageAsset(
    image: RawImageAssetInput,
    freedExistingBytes: number,
  ): Promise<NormalizedPngResult> {
    const inspected = inspectAndValidateImageBytes(image.bytes);

    let normalized: NormalizedPngResult;
    if (inspected.mimeType === 'image/png') {
      const safeBytes = new Uint8Array(image.bytes);
      normalized = {
        blob: new Blob([safeBytes], { type: 'image/png' }),
        byteSize: safeBytes.byteLength,
        width: inspected.width,
        height: inspected.height,
      };
    } else {
      normalized = await this.pngNormalizer.normalizeToPng({
        bytes: image.bytes,
        mimeType: inspected.mimeType,
        width: inspected.width,
        height: inspected.height,
      });
    }

    if (normalized.byteSize > MAX_ASSET_BYTES) {
      throw new DomainValidationError(
        'image-too-large',
        `Normalized PNG (${normalized.byteSize} bytes) exceeds the ${MAX_ASSET_BYTES / (1024 * 1024)} MiB limit.`,
      );
    }

    const currentTotal = await this.repo.getTotalAssetBytes();
    const projectedTotal =
      Math.max(0, currentTotal - freedExistingBytes) + normalized.byteSize;
    if (projectedTotal > MAX_PROFILE_ASSETS_BYTES) {
      throw new DomainValidationError(
        'profile-asset-quota-exceeded',
        `Saving this image would exceed the ${MAX_PROFILE_ASSETS_BYTES / (1024 * 1024)} MiB profile image budget.`,
      );
    }

    return normalized;
  }
}
