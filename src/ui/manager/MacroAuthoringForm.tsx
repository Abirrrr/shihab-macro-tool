import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  DomainValidationError,
  DuplicateTriggerError,
  type ImageMacroEntry,
  type MacroAsset,
  type MacroEntry,
  type MacroKind,
  type RichMacroContent,
} from '../../domain/macro/types';
import {
  ImageMacroEditor,
  type DraftImageSelection,
} from '../editor/ImageMacroEditor';
import { RichTextMacroEditor } from '../editor/RichTextMacroEditor';
import { createEmptyRichContent } from '../editor/tiptap-document';

export interface MacroFormSubmitPayload {
  readonly mode: 'create' | 'edit';
  readonly id?: string;
  readonly kind: MacroKind;
  readonly title: string;
  readonly trigger: string | null;
  readonly tags: string[];
  readonly richContent?: RichMacroContent;
  readonly image?: {
    readonly bytes: Uint8Array;
    readonly originalFilename: string | null;
  };
}

interface MacroAuthoringFormProps {
  readonly kind: MacroKind;
  readonly editingMacro: MacroEntry | null;
  readonly existingAsset: MacroAsset | null;
  readonly saving: boolean;
  readonly onSubmit: (payload: MacroFormSubmitPayload) => Promise<void>;
  readonly onCancel: () => void;
}

export function MacroAuthoringForm({
  kind,
  editingMacro,
  existingAsset,
  saving,
  onSubmit,
  onCancel,
}: MacroAuthoringFormProps) {
  const titleInputRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(editingMacro?.title ?? '');
  const [trigger, setTrigger] = useState(editingMacro?.trigger ?? '');
  const [tagsText, setTagsText] = useState(
    editingMacro !== null ? editingMacro.tags.join(', ') : '',
  );
  const [richContent, setRichContent] = useState<RichMacroContent>(
    editingMacro !== null && editingMacro.kind === 'text'
      ? editingMacro.content
      : createEmptyRichContent(),
  );
  const [editorError, setEditorError] = useState<string | null>(null);
  const [draftImage, setDraftImage] = useState<DraftImageSelection | null>(
    null,
  );
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    titleInputRef.current?.focus();
  }, []);

  useEffect(() => {
    return () => {
      if (draftImage !== null) {
        URL.revokeObjectURL(draftImage.previewUrl);
      }
    };
  }, [draftImage]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);

    if (editorError !== null) {
      setFormError(editorError);
      return;
    }

    const parsedTags = tagsText
      .split(',')
      .map((tag) => tag.trim())
      .filter((tag) => tag.length > 0);

    if (kind === 'image' && editingMacro === null && draftImage === null) {
      setFormError('Paste or select an image before saving.');
      return;
    }

    try {
      await onSubmit({
        mode: editingMacro === null ? 'create' : 'edit',
        ...(editingMacro !== null ? { id: editingMacro.id } : {}),
        kind,
        title,
        trigger: trigger === '' ? null : trigger,
        tags: parsedTags,
        ...(kind === 'text' ? { richContent } : {}),
        ...(kind === 'image' && draftImage !== null
          ? {
              image: {
                bytes: draftImage.bytes,
                originalFilename: draftImage.originalFilename,
              },
            }
          : {}),
      });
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
    }
  }

  const isEditing = editingMacro !== null;
  const heading = isEditing
    ? `Edit ${kind === 'text' ? 'Text' : 'Image'} Macro`
    : `New ${kind === 'text' ? 'Text' : 'Image'} Macro`;

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="rounded-xl border border-slate-800 bg-slate-900 p-5 shadow-lg"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">{heading}</h2>
          <p className="text-xs text-slate-400">
            {kind === 'text'
              ? 'Formatted text is pre-compiled on save for instant delivery.'
              : 'Images are stored as lossless PNG for zero-lag clipboard writes.'}
          </p>
        </div>
        <span className="rounded-md bg-slate-800 px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-slate-300">
          {kind}
        </span>
      </div>

      <div className="mt-4 space-y-3.5">
        <div>
          <label
            htmlFor="macro-title-input"
            className="block text-xs font-medium text-slate-300"
          >
            Title
          </label>
          <input
            ref={titleInputRef}
            id="macro-title-input"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              kind === 'text'
                ? 'e.g., Refund Policy Reply'
                : 'e.g., Billing Settings Screenshot'
            }
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="macro-trigger-input"
              className="block text-xs font-medium text-slate-300"
            >
              Trigger <span className="text-slate-500">(optional)</span>
            </label>
            <input
              id="macro-trigger-input"
              type="text"
              value={trigger}
              onChange={(e) => setTrigger(e.target.value)}
              placeholder=";hello"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Starts with <code>;</code> (letters, numbers, single hyphens)
            </p>
          </div>

          <div>
            <label
              htmlFor="macro-tags-input"
              className="block text-xs font-medium text-slate-300"
            >
              Tags <span className="text-slate-500">(comma-separated)</span>
            </label>
            <input
              id="macro-tags-input"
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="billing, onboarding"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <span className="mb-1 block text-xs font-medium text-slate-300">
            {kind === 'text' ? 'Content' : 'Image'}
          </span>

          {kind === 'text' ? (
            <RichTextMacroEditor
              initialContent={richContent}
              onChange={(nextContent, parseError) => {
                setRichContent(nextContent);
                setEditorError(parseError);
              }}
            />
          ) : (
            <ImageMacroEditor
              existingAsset={
                editingMacro !== null &&
                (editingMacro as ImageMacroEntry).kind === 'image'
                  ? existingAsset
                  : null
              }
              draftImage={draftImage}
              onSelectImage={setDraftImage}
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

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {saving ? 'Saving...' : isEditing ? 'Save Changes' : 'Save Macro'}
          </button>
        </div>
      </div>
    </form>
  );
}
