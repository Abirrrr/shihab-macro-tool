// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TriggerCatalogEntry } from '../../src/domain/delivery/protocol';
import {
  executeCompareAndSwapCleanup,
  findTriggerCandidate,
  resolveFocusedEditable,
} from '../../src/extension/trigger/editor-adapter';

const CATALOG = new Map<string, TriggerCatalogEntry>([
  [';hi', { id: 'm1', trigger: ';hi', kind: 'text' }],
  [';refund-5', { id: 'm2', trigger: ';refund-5', kind: 'text' }],
]);

function makeSpaceEvent(target: EventTarget): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: ' ',
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  Object.defineProperty(event, 'composedPath', {
    value: () => [target],
  });
  return event;
}

describe('editor-adapter (Shadow DOM, contenteditable & CAS cleanup)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('matches and cleanly removes trigger in textarea while preserving surrounding text', () => {
    const area = document.createElement('textarea');
    area.value = 'Hello ;HI world';
    document.body.appendChild(area);
    area.focus();
    area.setSelectionRange(9, 9);

    const editor = resolveFocusedEditable(makeSpaceEvent(area), document);
    expect(editor?.kind).toBe('text-control');

    const match = findTriggerCandidate(editor!, CATALOG);
    expect(match?.entry.id).toBe('m1');

    let inputFired = false;
    area.addEventListener('input', () => {
      inputFired = true;
    });

    const outcome = executeCompareAndSwapCleanup(match!.cleanup);
    expect(outcome).toBe('cleaned');
    expect(area.value).toBe('Hello  world');
    expect(area.selectionStart).toBe(6);
    expect(inputFired).toBe(true);
  });

  it('rejects password inputs and inline non-whitespace continuations', () => {
    const pw = document.createElement('input');
    pw.type = 'password';
    pw.value = ';hi';
    document.body.appendChild(pw);
    pw.focus();
    pw.setSelectionRange(3, 3);
    expect(resolveFocusedEditable(makeSpaceEvent(pw), document)).toBeNull();

    const textInput = document.createElement('input');
    textInput.type = 'text';
    textInput.value = 'hello;hi';
    document.body.appendChild(textInput);
    textInput.focus();
    textInput.setSelectionRange(8, 8);
    const editor = resolveFocusedEditable(makeSpaceEvent(textInput), document);
    expect(findTriggerCandidate(editor!, CATALOG)).toBeNull();
  });

  it('preserves user text (stale CAS) if value changed before clipboard completed', () => {
    const area = document.createElement('textarea');
    area.value = ';hi';
    document.body.appendChild(area);
    area.focus();
    area.setSelectionRange(3, 3);

    const editor = resolveFocusedEditable(makeSpaceEvent(area), document);
    const match = findTriggerCandidate(editor!, CATALOG);
    expect(match).not.toBeNull();

    area.value = ';hi!';
    area.setSelectionRange(4, 4);

    expect(executeCompareAndSwapCleanup(match!.cleanup)).toBe('stale');
    expect(area.value).toBe(';hi!');
  });

  it('resolves Shadow DOM composer via composedPath() (Intercom pattern)', () => {
    const hostEl = document.createElement('div');
    document.body.appendChild(hostEl);
    const shadow = hostEl.attachShadow({ mode: 'open' });
    const innerArea = document.createElement('textarea');
    innerArea.value = ';refund-5';
    shadow.appendChild(innerArea);
    innerArea.focus();
    innerArea.setSelectionRange(9, 9);

    const event = new KeyboardEvent('keydown', {
      key: ' ',
      bubbles: true,
      composed: true,
    });
    Object.defineProperty(event, 'composedPath', {
      value: () => [innerArea, shadow, hostEl, document.body],
    });

    const editor = resolveFocusedEditable(event, document);
    expect(editor?.kind).toBe('text-control');
    const match = findTriggerCandidate(editor!, CATALOG);
    expect(match?.entry.id).toBe('m2');
    expect(executeCompareAndSwapCleanup(match!.cleanup)).toBe('cleaned');
    expect(innerArea.value).toBe('');
  });

  it('matches across <br> boundary in contenteditable and deletes only the trigger', () => {
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    editable.innerHTML = 'Line one<br>;hi';
    document.body.appendChild(editable);
    editable.focus();

    const triggerTextNode = editable.childNodes[2] as Text;
    const range = document.createRange();
    range.setStart(triggerTextNode, 3);
    range.collapse(true);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    const editor = resolveFocusedEditable(makeSpaceEvent(editable), document);
    expect(editor?.kind).toBe('contenteditable');

    const match = findTriggerCandidate(editor!, CATALOG);
    expect(match?.entry.id).toBe('m1');

    const result = executeCompareAndSwapCleanup(match!.cleanup);
    expect(result).toBe('cleaned');
    expect(editable.innerHTML).toBe('Line one<br>');
  });

  it('uses native execCommand("delete") first in managed contenteditable editors', () => {
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    editable.textContent = ';hi';
    document.body.appendChild(editable);
    editable.focus();

    const triggerTextNode = editable.firstChild as Text;
    const range = document.createRange();
    range.setStart(triggerTextNode, 3);
    range.collapse(true);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    const editor = resolveFocusedEditable(makeSpaceEvent(editable), document);
    const match = findTriggerCandidate(editor!, CATALOG);
    expect(match?.entry.id).toBe('m1');

    const execCommandSpy = vi.fn((command: string) => {
      if (command !== 'delete') return false;
      const activeSel = window.getSelection();
      expect(activeSel?.toString()).toBe(';hi');
      // Simulate managed rich-text editor replacing DOM node after beforeinput
      editable.textContent = '';
      const collapsed = document.createRange();
      collapsed.setStart(editable, 0);
      collapsed.collapse(true);
      activeSel?.removeAllRanges();
      activeSel?.addRange(collapsed);
      return false;
    });
    Object.defineProperty(document, 'execCommand', {
      value: execCommandSpy,
      configurable: true,
      writable: true,
    });

    let syntheticInputFired = false;
    editable.addEventListener('input', () => {
      syntheticInputFired = true;
    });

    const result = executeCompareAndSwapCleanup(match!.cleanup);
    expect(result).toBe('cleaned');
    expect(execCommandSpy).toHaveBeenCalledWith('delete', false);
    expect(editable.textContent).toBe('');
    expect(syntheticInputFired).toBe(false);
  });
});
