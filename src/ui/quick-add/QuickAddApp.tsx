import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
} from 'react';
import {
  captureSingleClipboardSnapshot,
  classifyPastedClipboardFallback,
  type ClipboardReaderLike,
  type QuickAddClipboardSnapshot,
} from '../../application/quick-add-service';
import {
  DomainValidationError,
  DuplicateTriggerError,
  type MacroKind,
  type RichMacroContent,
} from '../../domain/macro/types';
import {
  DEFAULT_PROFILE_CONFIG,
  type ProfileConfig,
} from '../../domain/profile/types';
import {
  hasClipboardReadPermission,
  isPermissionsApiAvailable,
  requestClipboardReadPermission,
} from '../../infrastructure/clipboard/permissions';
import { openManagerTab } from '../../infrastructure/runtime/navigation';
import type { AppServices } from '../../infrastructure/runtime/services';
import {
  ImageMacroEditor,
  type DraftImageSelection,
} from '../editor/ImageMacroEditor';
import { RichTextMacroEditor } from '../editor/RichTextMacroEditor';
import { createEmptyRichContent } from '../editor/tiptap-document';

interface QuickAddAppProps {
  readonly services: AppServices;
  readonly clipboardReader?: ClipboardReaderLike;
  readonly onSavedClose?: () => void;
}

export function QuickAddApp({
  services,
  clipboardReader,
  onSavedClose = () => {
    if (typeof window !== 'undefined') {
      window.close();
    }
  },
}: QuickAddAppProps) {
  const [profile, setProfile] = useState<ProfileConfig>(DEFAULT_PROFILE_CONFIG);
  const [kind, setKind] = useState<MacroKind>('text');
  const [title, setTitle] = useState('');
  const [trigger, setTrigger] = useState('');
  const [richContent, setRichContent] = useState<RichMacroContent>(
    createEmptyRichContent(),
  );
  const [editorSessionKey, setEditorSessionKey] = useState(0);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [draftImage, setDraftImage] = useState<DraftImageSelection | null>(
    null,
  );
  const [isDirty, setIsDirty] = useState(false);

  const [needsPermission, setNeedsPermission] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(
    'Capturing clipboard snapshot...',
  );
  const [formError, setFormError] = useState<string | null>(null);

  const titleInputRef = useRef<HTMLInputElement>(null);

  const applySnapshot = useCallback((snapshot: QuickAddClipboardSnapshot) => {
    setFormError(null);
    if (snapshot.kind === 'image') {
      const previewBlob = new Blob([snapshot.bytes], {
        type: snapshot.metadata.mimeType,
      });
      const previewUrl = URL.createObjectURL(previewBlob);
      setKind('image');
      setTitle(snapshot.suggestedTitle);
      setDraftImage({
        bytes: snapshot.bytes,
        originalFilename: 'clipboard-screenshot.png',
        metadata: snapshot.metadata,
        previewUrl,
      });
      setStatusNote(
        `Captured ${snapshot.metadata.width}×${snapshot.metadata.height} lossless image from clipboard.`,
      );
      setIsDirty(false);
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
      return;
    }

    if (snapshot.kind === 'text') {
      setKind('text');
      setTitle(snapshot.suggestedTitle);
      setRichContent(snapshot.richContent);
      setEditorSessionKey((k) => k + 1);
      setDraftImage(null);
      setStatusNote('Captured text from clipboard — review and save.');
      setIsDirty(false);
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
      return;
    }

    setStatusNote(snapshot.reason);
  }, []);

  const runCapture = useCallback(
    async (forceReplace = false) => {
      if (isDirty && !forceReplace) {
        setFormError(
          'You have unsaved edits. Click "Replace Draft from Clipboard" to overwrite.',
        );
        return;
      }

      setCapturing(true);
      setFormError(null);
      try {
        const reader =
          clipboardReader ??
          (globalThis.navigator?.clipboard as ClipboardReaderLike | undefined);
        const snapshot = await captureSingleClipboardSnapshot(reader);
        setNeedsPermission(false);
        applySnapshot(snapshot);
      } catch {
        setNeedsPermission(true);
        setStatusNote(
          'Click "Grant Clipboard Read & Capture" below, or press Ctrl+V anywhere in this window.',
        );
      } finally {
        setCapturing(false);
      }
    },
    [applySnapshot, clipboardReader, isDirty],
  );

  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      const loadedProfile = await services.profileService.getProfileConfig();
      if (cancelled) return;
      setProfile(loadedProfile);

      if (isPermissionsApiAvailable()) {
        const permitted = await hasClipboardReadPermission();
        if (cancelled) return;
        if (!permitted) {
          setNeedsPermission(true);
          setStatusNote(
            'Grant optional Clipboard Read once for instant Ctrl+Shift+S capture, or press Ctrl+V now.',
          );
          return;
        }
      }

      await runCapture(true);
    }
    void bootstrap();
    return () => {
      cancelled = true;
    };
    // Run once on mount for single-snapshot capture
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [services]);

  useEffect(() => {
    return () => {
      if (draftImage !== null) {
        URL.revokeObjectURL(draftImage.previewUrl);
      }
    };
  }, [draftImage]);

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isDirty]);

  async function handleGrantAndCapture() {
    const granted = await requestClipboardReadPermission();
    if (!granted) {
      setFormError(
        'Clipboard Read permission was not granted. You can still paste manually with Ctrl+V.',
      );
      return;
    }
    setNeedsPermission(false);
    await runCapture(true);
  }

  async function handleManualPasteFallback(event: ClipboardEvent) {
    const target = event.target as HTMLElement | null;
    if (
      target !== null &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable)
    ) {
      return;
    }

    const items = event.clipboardData?.items;
    if (items === undefined) return;

    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        event.preventDefault();
        const file = item.getAsFile();
        if (file !== null) {
          const bytes = new Uint8Array(await file.arrayBuffer());
          try {
            applySnapshot(classifyPastedClipboardFallback(bytes, null));
          } catch (err) {
            setFormError(
              err instanceof Error ? err.message : 'Invalid pasted image.',
            );
          }
        }
        return;
      }
    }

    const text = event.clipboardData.getData('text/plain');
    if (text.trim().length > 0) {
      event.preventDefault();
      try {
        applySnapshot(classifyPastedClipboardFallback(null, text));
      } catch (err) {
        setFormError(
          err instanceof Error ? err.message : 'Invalid pasted text.',
        );
      }
    }
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    setFormError(null);

    if (editorError !== null) {
      setFormError(editorError);
      return;
    }

    if (kind === 'image' && draftImage === null) {
      setFormError('Paste or choose an image before saving.');
      return;
    }

    setSaving(true);
    try {
      if (kind === 'text') {
        await services.macroService.createTextMacro({
          title,
          trigger: trigger === '' ? null : trigger,
          tags: [],
          content: richContent,
        });
      } else if (draftImage !== null) {
        await services.macroService.createImageMacro({
          title,
          trigger: trigger === '' ? null : trigger,
          tags: [],
          image: {
            bytes: draftImage.bytes,
            originalFilename: draftImage.originalFilename,
          },
        });
      }

      setIsDirty(false);
      setStatusNote('Saved! Active immediately across all open tabs.');
      onSavedClose();
    } catch (err) {
      if (
        err instanceof DomainValidationError ||
        err instanceof DuplicateTriggerError
      ) {
        setFormError(err.message);
      } else if (err instanceof Error) {
        setFormError(err.message);
      } else {
        setFormError('Could not save macro. Try again.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      onPaste={(e) => void handleManualPasteFallback(e)}
      className="min-h-screen bg-slate-950 text-slate-100"
    >
      <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <img
            src="/icon/32.png"
            alt=""
            className="h-6 w-6 shrink-0 object-contain"
          />
          <h1 className="text-sm font-semibold text-slate-100">
            Quick Add Macro
          </h1>
          {profile.profileName.length > 0 && (
            <span className="rounded-full border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-300">
              {profile.profileName}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => void openManagerTab()}
          className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800"
        >
          Open Manager
        </button>
      </header>

      <main className="p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2 text-xs text-slate-300">
          <span>{statusNote ?? 'Ready'}</span>
          <div className="flex items-center gap-1.5">
            {needsPermission ? (
              <button
                type="button"
                onClick={() => void handleGrantAndCapture()}
                className="rounded-md bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                Grant Clipboard Read &amp; Capture
              </button>
            ) : (
              <button
                type="button"
                disabled={capturing}
                onClick={() => void runCapture(true)}
                className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                {capturing
                  ? 'Reading...'
                  : isDirty
                    ? 'Replace Draft from Clipboard'
                    : 'Re-read Clipboard'}
              </button>
            )}
          </div>
        </div>

        <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5">
          <div className="flex items-center justify-between">
            <div
              role="group"
              aria-label="Macro type"
              className="flex rounded-lg border border-slate-800 bg-slate-900 p-0.5"
            >
              {(['text', 'image'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => {
                    setKind(option);
                    setFormError(null);
                  }}
                  className={`rounded-md px-3 py-1 text-xs font-medium capitalize ${
                    kind === option
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {option === 'text' ? 'Rich Text' : 'Image (PNG)'}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-slate-500">
              Hotkey:{' '}
              <kbd className="rounded bg-slate-800 px-1.5 py-0.5">
                Ctrl+Shift+S
              </kbd>
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="quick-add-title"
                className="block text-xs font-medium text-slate-300"
              >
                Title
              </label>
              <input
                ref={titleInputRef}
                id="quick-add-title"
                type="text"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setIsDirty(true);
                }}
                placeholder="e.g., Shipping Update"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="quick-add-trigger"
                className="block text-xs font-medium text-slate-300"
              >
                Trigger <span className="text-slate-500">(optional)</span>
              </label>
              <input
                id="quick-add-trigger"
                type="text"
                value={trigger}
                onChange={(e) => {
                  setTrigger(e.target.value);
                  setIsDirty(true);
                }}
                placeholder=";ship"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <span className="mb-1 block text-xs font-medium text-slate-300">
              {kind === 'text' ? 'Content' : 'Image'}
            </span>

            {kind === 'text' ? (
              <RichTextMacroEditor
                key={`quick-add-rich-${editorSessionKey}`}
                initialContent={richContent}
                onChange={(next, err) => {
                  setRichContent(next);
                  setEditorError(err);
                  setIsDirty(true);
                }}
              />
            ) : (
              <ImageMacroEditor
                existingAsset={null}
                draftImage={draftImage}
                onSelectImage={(selection) => {
                  setDraftImage(selection);
                  setIsDirty(true);
                }}
              />
            )}
          </div>

          {formError !== null && (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-300"
            >
              {formError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onSavedClose}
              disabled={saving}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Macro'}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
