export interface DriveSnapshotFileInfo {
  readonly id: string;
  readonly name: string;
  readonly createdTime: string;
}

export interface DriveBackupStorageClient {
  ensureProfileFolder(
    token: string,
    rootFolderName: string,
    profileFolderName: string,
    cachedFolderId: string | null,
  ): Promise<string>;
  uploadJsonSnapshot(
    token: string,
    folderId: string,
    filename: string,
    jsonContent: string,
  ): Promise<DriveSnapshotFileInfo>;
  listSnapshots(
    token: string,
    folderId: string,
  ): Promise<readonly DriveSnapshotFileInfo[]>;
  deleteFile(token: string, fileId: string): Promise<void>;
}

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

function escapeDriveQueryValue(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll("'", "\\'");
}

export class GoogleDriveBackupClient implements DriveBackupStorageClient {
  private readonly fetchImpl: typeof fetch;

  constructor(fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)) {
    this.fetchImpl = fetchImpl;
  }

  async ensureProfileFolder(
    token: string,
    rootFolderName: string,
    profileFolderName: string,
    cachedFolderId: string | null,
  ): Promise<string> {
    if (cachedFolderId !== null && cachedFolderId.length > 0) {
      const alive = await this.isFolderAlive(token, cachedFolderId);
      if (alive) {
        return cachedFolderId;
      }
    }

    const rootId = await this.findOrCreateFolder(token, rootFolderName, null);
    return this.findOrCreateFolder(token, profileFolderName, rootId);
  }

  async uploadJsonSnapshot(
    token: string,
    folderId: string,
    filename: string,
    jsonContent: string,
  ): Promise<DriveSnapshotFileInfo> {
    const boundary = `shihab_macro_boundary_${Date.now().toString(16)}`;
    const metadata = JSON.stringify({
      name: filename,
      parents: [folderId],
      mimeType: 'application/json',
    });

    const body = [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      metadata,
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      jsonContent,
      `--${boundary}--`,
      '',
    ].join('\r\n');

    const response = await this.fetchImpl(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,createdTime`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      },
    );

    if (!response.ok) {
      throw new Error(`Google Drive upload failed (HTTP ${response.status}).`);
    }

    const json = (await response.json()) as {
      id?: string;
      name?: string;
      createdTime?: string;
    };

    if (typeof json.id !== 'string' || json.id.length === 0) {
      throw new Error('Google Drive upload returned no file ID.');
    }

    return {
      id: json.id,
      name: typeof json.name === 'string' ? json.name : filename,
      createdTime:
        typeof json.createdTime === 'string'
          ? json.createdTime
          : new Date().toISOString(),
    };
  }

  async listSnapshots(
    token: string,
    folderId: string,
  ): Promise<readonly DriveSnapshotFileInfo[]> {
    const q = `'${escapeDriveQueryValue(folderId)}' in parents and trashed = false and mimeType = 'application/json'`;
    const url = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&orderBy=createdTime%20desc&fields=files(id,name,createdTime)&pageSize=50`;

    const response = await this.fetchImpl(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!response.ok) {
      throw new Error(
        `Could not list Google Drive backups (HTTP ${response.status}).`,
      );
    }

    const payload = (await response.json()) as {
      files?: Array<{ id?: string; name?: string; createdTime?: string }>;
    };

    return (payload.files ?? [])
      .filter(
        (f): f is { id: string; name: string; createdTime: string } =>
          typeof f.id === 'string' &&
          typeof f.name === 'string' &&
          typeof f.createdTime === 'string',
      )
      .map((f) => ({
        id: f.id,
        name: f.name,
        createdTime: f.createdTime,
      }));
  }

  async deleteFile(token: string, fileId: string): Promise<void> {
    const response = await this.fetchImpl(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    if (!response.ok && response.status !== 404) {
      throw new Error(
        `Could not prune old Drive backup (HTTP ${response.status}).`,
      );
    }
  }

  private async isFolderAlive(
    token: string,
    folderId: string,
  ): Promise<boolean> {
    try {
      const response = await this.fetchImpl(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(folderId)}?fields=id,trashed,mimeType`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (!response.ok) return false;
      const json = (await response.json()) as {
        trashed?: boolean;
        mimeType?: string;
      };
      return json.trashed !== true && json.mimeType === FOLDER_MIME;
    } catch {
      return false;
    }
  }

  private async findOrCreateFolder(
    token: string,
    folderName: string,
    parentId: string | null,
  ): Promise<string> {
    const parentFilter =
      parentId !== null
        ? `'${escapeDriveQueryValue(parentId)}' in parents`
        : `'root' in parents`;
    const q = `name = '${escapeDriveQueryValue(folderName)}' and mimeType = '${FOLDER_MIME}' and ${parentFilter} and trashed = false`;
    const searchUrl = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1`;

    const searchRes = await this.fetchImpl(searchUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!searchRes.ok) {
      throw new Error(
        `Could not check Google Drive backup folder (HTTP ${searchRes.status}).`,
      );
    }

    const found = (await searchRes.json()) as {
      files?: Array<{ id?: string }>;
    };
    const existingId = found.files?.[0]?.id;
    if (typeof existingId === 'string' && existingId.length > 0) {
      return existingId;
    }

    const createRes = await this.fetchImpl(
      `${DRIVE_API_BASE}/files?fields=id`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: folderName,
          mimeType: FOLDER_MIME,
          ...(parentId !== null ? { parents: [parentId] } : {}),
        }),
      },
    );

    if (!createRes.ok) {
      throw new Error(
        `Could not create Google Drive backup folder "${folderName}" (HTTP ${createRes.status}).`,
      );
    }

    const created = (await createRes.json()) as { id?: string };
    if (typeof created.id !== 'string' || created.id.length === 0) {
      throw new Error(
        `Google Drive did not return a folder ID for "${folderName}".`,
      );
    }
    return created.id;
  }
}
