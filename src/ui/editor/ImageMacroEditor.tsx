import { useEffect, useRef, useState, type ClipboardEvent } from 'react';
import {
  inspectAndValidateImageBytes,
  type InspectedImageMetadata,
} from '../../domain/macro/image-guards';
import {
  DomainValidationError,
  type MacroAsset,
} from '../../domain/macro/types';
import { formatBytes } from '../utils/search';

export interface DraftImageSelection {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly originalFilename: string | null;
  readonly metadata: InspectedImageMetadata;
  readonly previewUrl: string;
}

interface ImageMacroEditorProps {
  readonly existingAsset: MacroAsset | null;
  readonly draftImage: DraftImageSelection | null;
  readonly onSelectImage: (selection: DraftImageSelection | null) => void;
}

export function ImageMacroEditor({
  existingAsset,
  draftImage,
  onSelectImage,
}: ImageMacroEditorProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [existingPreviewUrl, setExistingPreviewUrl] = useState<string | null>(
    null,
  );
  const [renderError, setRenderError] = useState(false);

  useEffect(() => {
    if (existingAsset === null) {
      return;
    }
    const url = URL.createObjectURL(existingAsset.blob);
    const frameId = requestAnimationFrame(() => {
      setExistingPreviewUrl(url);
      setRenderError(false);
    });
    return () => {
      cancelAnimationFrame(frameId);
      URL.revokeObjectURL(url);
    };
  }, [existingAsset]);

  async function ingestFile(file: File | null | undefined) {
    if (file === null || file === undefined) return;
    setError(null);
    setRenderError(false);

    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const metadata = inspectAndValidateImageBytes(bytes);

      const previewBlob = new Blob([bytes], { type: metadata.mimeType });
      const previewUrl = URL.createObjectURL(previewBlob);

      onSelectImage({
        bytes,
        originalFilename: file.name || null,
        metadata,
        previewUrl,
      });
    } catch (err) {
      setError(
        err instanceof DomainValidationError
          ? err.message
          : 'Could not read image. Use a valid PNG, JPEG, or static WebP up to 5 MiB.',
      );
    }
  }

  function handlePaste(event: ClipboardEvent) {
    const items = event.clipboardData?.items;
    if (items === undefined) return;

    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        event.preventDefault();
        const file = item.getAsFile();
        void ingestFile(file);
        return;
      }
    }
    setError(
      'No image found on the clipboard. Take a screenshot and press Ctrl+V.',
    );
  }

  function handleClearDraft() {
    setError(null);
    onSelectImage(null);
    if (fileInputRef.current !== null) {
      fileInputRef.current.value = '';
    }
  }

  const activePreviewUrl =
    draftImage !== null
      ? draftImage.previewUrl
      : existingAsset !== null
        ? existingPreviewUrl
        : null;

  const activeDetails =
    draftImage !== null
      ? `${draftImage.metadata.width}×${draftImage.metadata.height} • ${formatBytes(draftImage.metadata.byteSize)} ${draftImage.metadata.mimeType === 'image/png' ? '(Original lossless PNG — untouched)' : '(Full-resolution lossless PNG on save)'}`
      : existingAsset !== null
        ? `${existingAsset.width}×${existingAsset.height} • ${formatBytes(existingAsset.byteSize)} (Lossless PNG)`
        : null;

  return (
    <div className="space-y-2.5">
      <div
        tabIndex={0}
        onPaste={handlePaste}
        aria-label="Paste screenshot with Ctrl+V or choose an image file"
        className="rounded-lg border border-dashed border-slate-700 bg-slate-950 p-4 text-center transition-colors focus:border-indigo-500 focus:outline-none"
      >
        {activePreviewUrl !== null && !renderError ? (
          <div className="space-y-2">
            <img
              src={activePreviewUrl}
              alt="Macro image preview"
              onError={() => setRenderError(true)}
              className="mx-auto max-h-52 max-w-full rounded-md border border-slate-800 object-contain"
            />
            {activeDetails !== null && (
              <p className="text-xs text-slate-400">{activeDetails}</p>
            )}
          </div>
        ) : activePreviewUrl !== null && renderError ? (
          <div className="rounded-md bg-slate-900 p-4 text-xs text-amber-300">
            Preview could not render, but the validated image is preserved.
          </div>
        ) : (
          <div className="py-4">
            <p className="text-sm font-medium text-slate-200">
              Click here and press{' '}
              <kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-xs">
                Ctrl+V
              </kbd>{' '}
              to paste a screenshot
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Full native resolution, zero compression (PNG kept bit-for-bit;
              JPEG/WebP saved as lossless PNG, up to 5 MiB).
            </p>
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => void ingestFile(e.target.files?.[0])}
            className="hidden"
            aria-label="Choose image file"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            {activePreviewUrl !== null
              ? 'Replace from file'
              : 'Choose image file'}
          </button>
          {draftImage !== null && (
            <button
              type="button"
              onClick={handleClearDraft}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-slate-800"
            >
              {existingAsset !== null ? 'Revert replacement' : 'Remove image'}
            </button>
          )}
        </div>
      </div>

      {error !== null && (
        <p role="alert" className="text-xs text-rose-400">
          {error}
        </p>
      )}
    </div>
  );
}
