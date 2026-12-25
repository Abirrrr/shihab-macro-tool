import Dexie, { type EntityTable } from 'dexie';
import type {
  CompiledTextProjection,
  MacroContent,
  MacroKind,
} from '../../domain/macro/types';
import type { ProfileConfig } from '../../domain/profile/types';

export const DATABASE_NAME = 'shihab-macro-tool-db';

export interface MacroPhysicalRecord {
  id: string;
  title: string;
  kind: MacroKind;
  trigger?: string;
  tags: string[];
  content: MacroContent;
  compiled?: CompiledTextProjection;
  createdAt: string;
  updatedAt: string;
}

export interface MacroAssetPhysicalRecord {
  id: string;
  macroId: string;
  mimeType: 'image/png';
  blob: Blob;
  byteSize: number;
  width: number;
  height: number;
  originalFilename: string | null;
  createdAt: string;
}

export interface ProfileConfigPhysicalRecord extends ProfileConfig {
  id: 'global';
}

export interface DatabaseOptions {
  readonly name?: string;
  readonly indexedDB?: IDBFactory;
  readonly IDBKeyRange?: typeof IDBKeyRange;
}

export class ShihabMacroDatabase extends Dexie {
  macros!: EntityTable<MacroPhysicalRecord, 'id'>;
  macroAssets!: EntityTable<MacroAssetPhysicalRecord, 'id'>;
  profileConfig!: EntityTable<ProfileConfigPhysicalRecord, 'id'>;

  constructor(options: DatabaseOptions = {}) {
    super(options.name ?? DATABASE_NAME, {
      ...(options.indexedDB ? { indexedDB: options.indexedDB } : {}),
      ...(options.IDBKeyRange ? { IDBKeyRange: options.IDBKeyRange } : {}),
    });

    this.version(1).stores({
      macros: 'id, &trigger, kind, updatedAt',
      macroAssets: 'id, macroId',
      profileConfig: 'id',
    });
  }
}

export function createDatabase(
  options?: DatabaseOptions,
): ShihabMacroDatabase {
  return new ShihabMacroDatabase(options);
}
