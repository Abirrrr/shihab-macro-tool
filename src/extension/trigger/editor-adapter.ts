import type { TriggerCatalogEntry } from '../../domain/delivery/protocol';
import {
  CANONICAL_TRIGGER_REGEX,
  MAX_TRIGGER_LENGTH,
  MIN_TRIGGER_LENGTH,
} from '../../domain/macro/trigger';

export type SupportedEditor =
  | {
      readonly kind: 'text-control';
      readonly element: HTMLInputElement | HTMLTextAreaElement;
    }
  | { readonly kind: 'contenteditable'; readonly host: HTMLElement };

export interface TextControlCleanupToken {
  readonly kind: 'text-control';
  readonly element: HTMLInputElement | HTMLTextAreaElement;
  readonly start: number;
  readonly end: number;
  readonly rawTrigger: string;
}

export interface ContentEditableCleanupToken {
  readonly kind: 'contenteditable';
  readonly host: HTMLElement;
  readonly startNode: Text;
  readonly startOffset: number;
  readonly endNode: Text;
  readonly endOffset: number;
  readonly rawTrigger: string;
}

export type PendingTriggerCleanup =
  TextControlCleanupToken | ContentEditableCleanupToken;

export interface MatchedTriggerCandidate {
  readonly entry: TriggerCatalogEntry;
  readonly cleanup: PendingTriggerCleanup;
}

const ALLOWED_INPUT_TYPES = new Set(['', 'text', 'search']);
const BLOCK_TAG_NAMES = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DD',
  'DIV',
  'DL',
  'DT',
  'FIELDSET',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'FORM',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'TABLE',
  'TD',
  'TH',
  'TR',
  'UL',
]);

function isElementLike(node: unknown): node is HTMLElement {
  return (
    typeof node === 'object' &&
    node !== null &&
    (node as Node).nodeType === 1 &&
    typeof (node as Element).tagName === 'string'
  );
}

function isSupportedTextControl(
  el: HTMLElement,
): el is HTMLInputElement | HTMLTextAreaElement {
  const tag = el.tagName.toUpperCase();
  if (tag === 'TEXTAREA') {
    const area = el as HTMLTextAreaElement;
    return !area.disabled && !area.readOnly;
  }
  if (tag === 'INPUT') {
    const input = el as HTMLInputElement;
    const typeAttr = (input.getAttribute('type') ?? '').trim().toLowerCase();
    return (
      ALLOWED_INPUT_TYPES.has(typeAttr) && !input.disabled && !input.readOnly
    );
  }
  return false;
}

function isEditableElement(el: HTMLElement): boolean {
  if (el.isContentEditable) return true;
  const attr = el.getAttribute('contenteditable');
  if (attr === null) return false;
  const normalized = attr.trim().toLowerCase();
  return (
    normalized === '' ||
    normalized === 'true' ||
    normalized === 'plaintext-only'
  );
}

function findContentEditableHost(el: HTMLElement): HTMLElement | null {
  if (!isEditableElement(el)) return null;
  let host: HTMLElement = el;
  let parent = host.parentElement;
  while (parent !== null && isEditableElement(parent)) {
    host = parent;
    parent = host.parentElement;
  }
  return host;
}

function resolveDeepActiveElement(doc: Document): HTMLElement | null {
  let active: Element | null = doc.activeElement;
  let guard = 0;
  while (active !== null && guard < 16) {
    guard++;
    const shadow = (active as HTMLElement).shadowRoot;
    if (
      shadow !== null &&
      shadow !== undefined &&
      shadow.activeElement !== null
    ) {
      active = shadow.activeElement;
      continue;
    }
    break;
  }
  return isElementLike(active) ? active : null;
}

function isElementFocused(target: HTMLElement): boolean {
  if (!target.isConnected) return false;
  const root = target.getRootNode();
  const rootActive = (root as Document | ShadowRoot).activeElement;
  if (rootActive === target) return true;
  if (isElementLike(rootActive) && target.contains(rootActive)) {
    return true;
  }
  const deepActive = resolveDeepActiveElement(target.ownerDocument);
  if (deepActive === null) return false;
  return deepActive === target || target.contains(deepActive);
}

/**
 * Resolves the actively focused supported editor from a keydown event,
 * supporting Shadow DOM (e.g., Intercom composer) via composedPath().
 */
export function resolveFocusedEditable(
  event: KeyboardEvent,
  doc: Document,
): SupportedEditor | null {
  const path =
    typeof event.composedPath === 'function' ? event.composedPath() : [];

  for (const node of path) {
    if (!isElementLike(node)) continue;
    if (isSupportedTextControl(node)) {
      return isElementFocused(node)
        ? { kind: 'text-control', element: node }
        : null;
    }
    const host = findContentEditableHost(node);
    if (host !== null) {
      return isElementFocused(host) ? { kind: 'contenteditable', host } : null;
    }
  }

  const deepActive = resolveDeepActiveElement(doc);
  if (deepActive === null) return null;

  if (isSupportedTextControl(deepActive)) {
    return { kind: 'text-control', element: deepActive };
  }
  const host = findContentEditableHost(deepActive);
  if (host !== null) {
    return { kind: 'contenteditable', host };
  }
  return null;
}

function isBoundaryWhitespace(char: string): boolean {
  return /\s/.test(char) || char === '\u00a0' || char === '\u200b';
}

function extractTriggerSuffix(windowText: string): string | null {
  if (windowText.length < MIN_TRIGGER_LENGTH) return null;

  const minIndex = Math.max(0, windowText.length - MAX_TRIGGER_LENGTH);
  let semiIndex = -1;
  for (let i = windowText.length - 1; i >= minIndex; i--) {
    const ch = windowText[i];
    if (ch === ';') {
      semiIndex = i;
      break;
    }
    if (ch === undefined || isBoundaryWhitespace(ch)) {
      return null;
    }
  }

  if (semiIndex === -1) return null;

  if (semiIndex > 0) {
    const beforeChar = windowText[semiIndex - 1];
    if (beforeChar === undefined || !isBoundaryWhitespace(beforeChar)) {
      return null;
    }
  }

  const rawTrigger = windowText.slice(semiIndex);
  if (
    rawTrigger.length < MIN_TRIGGER_LENGTH ||
    rawTrigger.length > MAX_TRIGGER_LENGTH
  ) {
    return null;
  }

  const canonical = rawTrigger.toLowerCase();
  if (!CANONICAL_TRIGGER_REGEX.test(canonical)) {
    return null;
  }

  return rawTrigger;
}

function getLiveSelection(host: HTMLElement): Selection | null {
  const root = host.getRootNode() as
    (ShadowRoot & { getSelection?: () => Selection | null }) | Document;
  if (typeof root.getSelection === 'function') {
    const shadowSel = root.getSelection();
    if (shadowSel !== null && shadowSel.rangeCount > 0) {
      return shadowSel;
    }
  }
  return host.ownerDocument.getSelection();
}

interface TextSegment {
  readonly node: Text;
  readonly endOffset: number;
}

function isBlockBoundaryElement(node: Node): boolean {
  if (!isElementLike(node)) return false;
  const tag = node.tagName.toUpperCase();
  return tag === 'BR' || BLOCK_TAG_NAMES.has(tag);
}

/**
 * Walks backward from a collapsed caret inside a contenteditable host,
 * collecting contiguous text nodes up to maxChars and stopping at block/BR boundaries.
 */
function collectPrecedingTextSegments(
  host: HTMLElement,
  anchorNode: Node,
  anchorOffset: number,
  maxChars: number,
): {
  readonly segments: TextSegment[];
  readonly hitBlockBoundary: boolean;
} | null {
  const segments: TextSegment[] = [];
  let totalChars = 0;

  let currentNode: Node | null = anchorNode;

  if (anchorNode.nodeType === 3) {
    const textNode = anchorNode as Text;
    const len = Math.min(anchorOffset, textNode.data.length);
    if (len > 0) {
      segments.push({ node: textNode, endOffset: len });
      totalChars += len;
    }
  } else if (isElementLike(anchorNode)) {
    const prevChild =
      anchorOffset > 0
        ? (anchorNode.childNodes[anchorOffset - 1] ?? null)
        : null;
    if (prevChild === null || isBlockBoundaryElement(prevChild)) {
      return { segments: [], hitBlockBoundary: true };
    }
    let leaf: Node = prevChild;
    while (leaf.lastChild !== null) {
      if (isBlockBoundaryElement(leaf.lastChild)) {
        return { segments: [], hitBlockBoundary: true };
      }
      leaf = leaf.lastChild;
    }
    if (leaf.nodeType === 3) {
      const textNode = leaf as Text;
      segments.push({ node: textNode, endOffset: textNode.data.length });
      totalChars += textNode.data.length;
      currentNode = textNode;
    } else {
      currentNode = leaf;
    }
  } else {
    return null;
  }

  let hitBlockBoundary = false;

  while (
    totalChars < maxChars &&
    currentNode !== null &&
    currentNode !== host
  ) {
    let prev: Node | null = currentNode.previousSibling;
    if (prev === null) {
      const parent: Node | null = currentNode.parentNode;
      if (
        parent === null ||
        parent === host ||
        isBlockBoundaryElement(parent)
      ) {
        hitBlockBoundary = true;
        break;
      }
      currentNode = parent;
      continue;
    }

    if (isBlockBoundaryElement(prev)) {
      hitBlockBoundary = true;
      break;
    }

    while (prev.lastChild !== null) {
      if (isBlockBoundaryElement(prev.lastChild)) {
        hitBlockBoundary = true;
        prev = null;
        break;
      }
      prev = prev.lastChild;
    }

    if (prev === null) {
      break;
    }

    if (prev.nodeType === 3) {
      const textNode = prev as Text;
      if (textNode.data.length > 0) {
        segments.push({ node: textNode, endOffset: textNode.data.length });
        totalChars += textNode.data.length;
      }
    }
    currentNode = prev;
  }

  if (currentNode === host) {
    hitBlockBoundary = true;
  }

  return { segments, hitBlockBoundary };
}

export function findTriggerCandidate(
  editor: SupportedEditor,
  catalog: ReadonlyMap<string, TriggerCatalogEntry>,
): MatchedTriggerCandidate | null {
  if (catalog.size === 0) return null;

  if (editor.kind === 'text-control') {
    const el = editor.element;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (
      start === null ||
      end === null ||
      start !== end ||
      start < MIN_TRIGGER_LENGTH
    ) {
      return null;
    }

    const windowStart = Math.max(0, start - (MAX_TRIGGER_LENGTH + 1));
    const windowText = el.value.slice(windowStart, start);
    const rawTrigger = extractTriggerSuffix(windowText);
    if (rawTrigger === null) return null;

    const entry = catalog.get(rawTrigger.toLowerCase());
    if (entry === undefined) return null;

    return {
      entry,
      cleanup: {
        kind: 'text-control',
        element: el,
        start: start - rawTrigger.length,
        end: start,
        rawTrigger,
      },
    };
  }

  const selection = getLiveSelection(editor.host);
  if (
    selection === null ||
    selection.rangeCount === 0 ||
    !selection.isCollapsed
  ) {
    return null;
  }

  const range = selection.getRangeAt(0);
  if (!editor.host.contains(range.startContainer)) {
    return null;
  }

  const collected = collectPrecedingTextSegments(
    editor.host,
    range.startContainer,
    range.startOffset,
    MAX_TRIGGER_LENGTH + 1,
  );
  if (collected === null || collected.segments.length === 0) {
    return null;
  }

  const ordered = [...collected.segments].reverse();
  const fullWindow = ordered
    .map((seg) => seg.node.data.slice(0, seg.endOffset))
    .join('');

  const trimmedWindow =
    fullWindow.length > MAX_TRIGGER_LENGTH + 1
      ? fullWindow.slice(fullWindow.length - (MAX_TRIGGER_LENGTH + 1))
      : fullWindow;

  const rawTrigger = extractTriggerSuffix(trimmedWindow);
  if (rawTrigger === null) return null;

  const entry = catalog.get(rawTrigger.toLowerCase());
  if (entry === undefined) return null;

  const endSegment = collected.segments[0];
  if (endSegment === undefined) return null;

  let remaining = rawTrigger.length;
  let startNode: Text = endSegment.node;
  let startOffset = endSegment.endOffset;

  for (const seg of collected.segments) {
    if (remaining <= seg.endOffset) {
      startNode = seg.node;
      startOffset = seg.endOffset - remaining;
      remaining = 0;
      break;
    }
    remaining -= seg.endOffset;
  }

  if (remaining !== 0) return null;

  return {
    entry,
    cleanup: {
      kind: 'contenteditable',
      host: editor.host,
      startNode,
      startOffset,
      endNode: endSegment.node,
      endOffset: endSegment.endOffset,
      rawTrigger,
    },
  };
}

function dispatchBubblingInputEvent(target: HTMLElement): void {
  try {
    const inputEvent =
      typeof InputEvent === 'function'
        ? new InputEvent('input', {
            bubbles: true,
            composed: true,
            inputType: 'deleteContentBackward',
          })
        : new Event('input', { bubbles: true, composed: true });
    target.dispatchEvent(inputEvent);
  } catch {
    target.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  }
}

/**
 * Attempts native selection deletion via `document.execCommand('delete')` so
 * virtual-DOM / managed rich-text editors (ProseMirror, Tiptap, Lexical, Slate,
 * Quill, custom React composers) receive a real `beforeinput` editing event and
 * synchronize their internal document model before auto-paste runs.
 *
 * Returns `true` only when the DOM confirms the trigger text nodes were detached
 * or shortened; otherwise returns `false` so the caller can fall back safely.
 */
function tryNativeContentEditableDelete(
  pending: ContentEditableCleanupToken,
  selection: Selection,
  deleteRange: Range,
): boolean {
  const doc = pending.host.ownerDocument;
  if (typeof doc.execCommand !== 'function') {
    return false;
  }

  const initialStartLength = pending.startNode.data.length;
  const initialEndLength = pending.endNode.data.length;

  selection.removeAllRanges();
  selection.addRange(deleteRange);

  try {
    doc.execCommand('delete', false);
  } catch {
    return false;
  }

  const nodesDetached =
    !pending.startNode.isConnected ||
    !pending.endNode.isConnected ||
    !pending.host.contains(pending.startNode) ||
    !pending.host.contains(pending.endNode);
  if (nodesDetached) {
    return true;
  }

  const lengthChanged =
    pending.startNode.data.length !== initialStartLength ||
    pending.endNode.data.length !== initialEndLength;
  return lengthChanged;
}

/**
 * Compare-and-Swap trigger cleanup executed ONLY after confirmed clipboard write.
 * Verifies editor focus, collapsed caret position, and unchanged trigger text
 * before removing the trigger. Returns 'stale' without modifying the page if
 * anything changed while clipboard preparation ran.
 */
export function executeCompareAndSwapCleanup(
  pending: PendingTriggerCleanup,
): 'cleaned' | 'stale' {
  if (pending.kind === 'text-control') {
    const el = pending.element;
    if (!isElementFocused(el)) return 'stale';
    if (el.selectionStart !== pending.end || el.selectionEnd !== pending.end) {
      return 'stale';
    }
    if (el.value.slice(pending.start, pending.end) !== pending.rawTrigger) {
      return 'stale';
    }

    if (typeof el.setRangeText === 'function') {
      el.setRangeText('', pending.start, pending.end, 'start');
    } else {
      el.value = el.value.slice(0, pending.start) + el.value.slice(pending.end);
      el.setSelectionRange(pending.start, pending.start);
    }

    dispatchBubblingInputEvent(el);
    return 'cleaned';
  }

  const host = pending.host;
  if (
    !isElementFocused(host) ||
    !pending.startNode.isConnected ||
    !pending.endNode.isConnected ||
    !host.contains(pending.startNode) ||
    !host.contains(pending.endNode)
  ) {
    return 'stale';
  }

  const selection = getLiveSelection(host);
  if (
    selection === null ||
    selection.rangeCount === 0 ||
    !selection.isCollapsed
  ) {
    return 'stale';
  }

  const liveRange = selection.getRangeAt(0);
  const caretMatches =
    (liveRange.startContainer === pending.endNode &&
      liveRange.startOffset === pending.endOffset) ||
    (liveRange.startContainer === pending.endNode.parentNode &&
      pending.endNode.parentNode !== null &&
      pending.endOffset === pending.endNode.data.length &&
      liveRange.startContainer.childNodes[liveRange.startOffset - 1] ===
        pending.endNode);

  if (!caretMatches) {
    return 'stale';
  }

  const deleteRange = host.ownerDocument.createRange();
  try {
    deleteRange.setStart(pending.startNode, pending.startOffset);
    deleteRange.setEnd(pending.endNode, pending.endOffset);
  } catch {
    return 'stale';
  }

  if (deleteRange.toString() !== pending.rawTrigger) {
    return 'stale';
  }

  if (tryNativeContentEditableDelete(pending, selection, deleteRange)) {
    return 'cleaned';
  }

  deleteRange.deleteContents();
  deleteRange.collapse(true);
  selection.removeAllRanges();
  selection.addRange(deleteRange);
  dispatchBubblingInputEvent(host);
  return 'cleaned';
}

export function isPendingCleanupStillFocused(
  pending: PendingTriggerCleanup,
): boolean {
  if (pending.kind === 'text-control') {
    const el = pending.element;
    return (
      isElementFocused(el) &&
      el.selectionStart !== null &&
      el.selectionStart === el.selectionEnd
    );
  }
  const host = pending.host;
  if (!isElementFocused(host)) return false;
  const sel = getLiveSelection(host);
  return sel !== null && sel.rangeCount > 0 && sel.isCollapsed;
}
