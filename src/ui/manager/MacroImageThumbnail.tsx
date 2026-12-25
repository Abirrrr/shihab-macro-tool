import { useEffect, useState } from 'react';
import type { MacroAsset } from '../../domain/macro/types';

interface MacroImageThumbnailProps {
  readonly macroId: string;
  readonly assetId: string;
  readonly loadAsset: (macroId: string) => Promise<MacroAsset | undefined>;
}

export function MacroImageThumbnail({
  macroId,
  assetId,
  loadAsset,
}: MacroImageThumbnailProps) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dimensions, setDimensions] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;

    async function load() {
      const asset = await loadAsset(macroId);
      if (cancelled || asset === undefined) return;
      createdUrl = URL.createObjectURL(asset.blob);
      setPreviewUrl(createdUrl);
      setDimensions(`${asset.width}×${asset.height}`);
    }

    void load();

    return () => {
      cancelled = true;
      if (createdUrl !== null) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [macroId, assetId, loadAsset]);

  if (previewUrl === null) {
    return (
      <div className="flex h-16 w-24 items-center justify-center rounded-md border border-slate-800 bg-slate-950 text-[11px] text-slate-500">
        PNG
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3">
      <img
        src={previewUrl}
        alt="Saved image macro preview"
        className="h-16 w-24 rounded-md border border-slate-800 bg-slate-950 object-contain"
      />
      {dimensions !== null && (
        <span className="text-xs text-slate-500">{dimensions} PNG</span>
      )}
    </div>
  );
}
