export type MacroKind = 'text' | 'image';

export interface RichTextMarks {
  readonly bold: boolean;
  readonly italic: boolean;
}

export interface RichTextNode {
  readonly type: 'text';
  readonly text: string;
  readonly marks: RichTextMarks;
}

export interface RichHardBreakNode {
  readonly type: 'hardBreak';
}

export interface RichLinkNode {
  readonly type: 'link';
  readonly text: string;
  readonly href: string;
  readonly marks: RichTextMarks;
}

export type RichInlineNode = RichTextNode | RichHardBreakNode | RichLinkNode;

export interface RichParagraphBlock {
  readonly type: 'paragraph';
  readonly content: readonly RichInlineNode[];
}

export interface RichListItem {
  readonly content: readonly RichInlineNode[];
}

export interface RichListBlock {
  readonly type: 'list';
  readonly listType: 'unordered' | 'ordered';
  readonly items: readonly RichListItem[];
}

export type RichBlock = RichParagraphBlock | RichListBlock;

export interface RichMacroContent {
  readonly kind: 'rich';
  readonly blocks: readonly RichBlock[];
}

export interface ImageMacroContent {
  readonly kind: 'image';
  readonly assetId: string;
}

export type MacroContent = RichMacroContent | ImageMacroContent;

export interface CompiledTextProjection {
  readonly plainText: string;
  readonly safeHtml: string;
}

export interface TextMacroEntry {
  readonly id: string;
  readonly title: string;
  readonly kind: 'text';
  readonly trigger: string | null;
  readonly tags: readonly string[];
  readonly content: RichMacroContent;
  readonly compiled: CompiledTextProjection;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ImageMacroEntry {
  readonly id: string;
  readonly title: string;
  readonly kind: 'image';
  readonly trigger: string | null;
  readonly tags: readonly string[];
  readonly content: ImageMacroContent;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type MacroEntry = TextMacroEntry | ImageMacroEntry;

export interface MacroAsset {
  readonly id: string;
  readonly macroId: string;
  readonly mimeType: 'image/png';
  readonly blob: Blob;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
  readonly originalFilename: string | null;
  readonly createdAt: string;
}

export class DomainValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'DomainValidationError';
    this.code = code;
  }
}

export class DuplicateTriggerError extends Error {
  readonly trigger: string;

  constructor(trigger: string) {
    super(`Trigger "${trigger}" is already assigned to another macro.`);
    this.name = 'DuplicateTriggerError';
    this.trigger = trigger;
  }
}

export class RecordNotFoundError extends Error {
  readonly entity: 'macro' | 'asset';
  readonly id: string;

  constructor(entity: 'macro' | 'asset', id: string) {
    super(`${entity} "${id}" was not found.`);
    this.name = 'RecordNotFoundError';
    this.entity = entity;
    this.id = id;
  }
}
