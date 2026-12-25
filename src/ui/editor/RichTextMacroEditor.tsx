import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useEffect, useState, type KeyboardEvent } from 'react';
import { validateSafeHref } from '../../domain/macro/rich-compiler';
import {
  DomainValidationError,
  type RichMacroContent,
} from '../../domain/macro/types';
import {
  richContentToTiptapDocument,
  tiptapDocumentToRichContent,
  type TiptapNode,
} from './tiptap-document';

interface RichTextMacroEditorProps {
  readonly initialContent: RichMacroContent;
  readonly autoFocus?: boolean;
  readonly onChange: (
    content: RichMacroContent,
    parseError: string | null,
  ) => void;
}

export function RichTextMacroEditor({
  initialContent,
  autoFocus = false,
  onChange,
}: RichTextMacroEditorProps) {
  const [linkInputOpen, setLinkInputOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);

  const editor = useEditor({
    shouldRerenderOnTransaction: true,
    extensions: [
      StarterKit.configure({
        blockquote: false,
        code: false,
        codeBlock: false,
        dropcursor: false,
        heading: false,
        horizontalRule: false,
        strike: false,
        underline: false,
        link: {
          openOnClick: false,
          autolink: false,
          linkOnPaste: false,
          protocols: ['http', 'https', 'mailto'],
        },
        undoRedo: {},
      }),
    ],
    content: richContentToTiptapDocument(initialContent),
    onUpdate: ({ editor: currentEditor }) => {
      try {
        const next = tiptapDocumentToRichContent(
          currentEditor.getJSON() as TiptapNode,
        );
        onChange(next, null);
      } catch (err) {
        const message =
          err instanceof DomainValidationError
            ? err.message
            : 'Unsupported formatting in editor.';
        onChange(initialContent, message);
      }
    },
  });

  useEffect(() => {
    if (autoFocus && editor !== null) {
      editor.commands.focus('end');
    }
  }, [autoFocus, editor]);

  function openLinkEditor() {
    if (editor === null) return;
    const currentHref = editor.getAttributes('link').href;
    setLinkUrl(typeof currentHref === 'string' ? currentHref : 'https://');
    setLinkError(null);
    setLinkInputOpen(true);
  }

  function applyLink() {
    if (editor === null) return;
    setLinkError(null);

    try {
      const safeHref = validateSafeHref(linkUrl);
      const { from, to } = editor.state.selection;
      if (from === to && !editor.isActive('link')) {
        editor
          .chain()
          .focus()
          .insertContent({
            type: 'text',
            text: safeHref,
            marks: [{ type: 'link', attrs: { href: safeHref } }],
          })
          .run();
      } else {
        editor
          .chain()
          .focus()
          .extendMarkRange('link')
          .setLink({ href: safeHref })
          .run();
      }
      setLinkInputOpen(false);
      setLinkUrl('');
    } catch (err) {
      setLinkError(
        err instanceof DomainValidationError
          ? err.message
          : 'Enter a valid http://, https://, or mailto: URL.',
      );
    }
  }

  function handleLinkKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      applyLink();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setLinkInputOpen(false);
      setLinkError(null);
    }
  }

  function removeLink() {
    if (editor === null) return;
    editor.chain().focus().extendMarkRange('link').unsetLink().run();
    setLinkInputOpen(false);
    setLinkUrl('');
    setLinkError(null);
  }

  const buttonClass = (active: boolean) =>
    `rounded px-2 py-1 text-xs font-medium transition-colors ${
      active
        ? 'bg-indigo-600 text-white'
        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
    }`;

  return (
    <div className="tiptap-macro-editor overflow-hidden rounded-lg border border-slate-700 bg-slate-950 focus-within:border-indigo-500">
      <div
        role="toolbar"
        aria-label="Rich text formatting"
        className="flex flex-wrap items-center gap-1 border-b border-slate-800 bg-slate-900/90 px-2 py-1.5"
      >
        <button
          type="button"
          onClick={() => editor?.chain().focus().toggleBold().run()}
          aria-pressed={editor?.isActive('bold') ?? false}
          className={buttonClass(editor?.isActive('bold') ?? false)}
          title="Bold (Ctrl+B)"
        >
          <strong>B</strong>
        </button>
        <button
          type="button"
          onClick={() => editor?.chain().focus().toggleItalic().run()}
          aria-pressed={editor?.isActive('italic') ?? false}
          className={buttonClass(editor?.isActive('italic') ?? false)}
          title="Italic (Ctrl+I)"
        >
          <em>I</em>
        </button>
        <button
          type="button"
          onClick={openLinkEditor}
          aria-pressed={editor?.isActive('link') ?? false}
          className={buttonClass(editor?.isActive('link') ?? false)}
          title="Insert or edit link"
        >
          Link
        </button>
        <span className="mx-1 h-4 w-px bg-slate-800" aria-hidden="true" />
        <button
          type="button"
          onClick={() => editor?.chain().focus().toggleBulletList().run()}
          aria-pressed={editor?.isActive('bulletList') ?? false}
          className={buttonClass(editor?.isActive('bulletList') ?? false)}
          title="Bullet list"
        >
          • List
        </button>
        <button
          type="button"
          onClick={() => editor?.chain().focus().toggleOrderedList().run()}
          aria-pressed={editor?.isActive('orderedList') ?? false}
          className={buttonClass(editor?.isActive('orderedList') ?? false)}
          title="Numbered list"
        >
          1. List
        </button>
        <span className="mx-1 h-4 w-px bg-slate-800" aria-hidden="true" />
        <button
          type="button"
          onClick={() => editor?.chain().focus().undo().run()}
          disabled={!(editor?.can().undo() ?? false)}
          className="rounded px-2 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-40"
          title="Undo"
        >
          Undo
        </button>
        <button
          type="button"
          onClick={() => editor?.chain().focus().redo().run()}
          disabled={!(editor?.can().redo() ?? false)}
          className="rounded px-2 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-40"
          title="Redo"
        >
          Redo
        </button>
      </div>

      {linkInputOpen && (
        <div className="border-b border-slate-800 bg-slate-900/60 p-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              onKeyDown={handleLinkKeyDown}
              placeholder="https://example.com"
              aria-label="Link URL"
              className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={applyLink}
              className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500"
            >
              Apply
            </button>
            {editor?.isActive('link') && (
              <button
                type="button"
                onClick={removeLink}
                className="rounded border border-slate-700 px-2 py-1 text-xs text-rose-300 hover:bg-slate-800"
              >
                Unlink
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setLinkInputOpen(false);
                setLinkError(null);
              }}
              className="rounded px-2 py-1 text-xs text-slate-400 hover:text-slate-200"
            >
              Cancel
            </button>
          </div>
          {linkError !== null && (
            <p role="alert" className="mt-1 text-xs text-rose-400">
              {linkError}
            </p>
          )}
        </div>
      )}

      <EditorContent editor={editor} aria-label="Macro rich text content" />
    </div>
  );
}
