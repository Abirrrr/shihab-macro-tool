# Shihab Macro Tool — Data Schema (Dexie v1)

Database name: `shihab-macro-tool-db` (Physical schema version `1`).

| Store           | Indexes                         | Purpose                                                                                                            |
| --------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `macros`        | `id, &trigger, kind, updatedAt` | Authoritative Text and Image macro entries (`trigger` omitted when `null` for sparse unique index)                 |
| `macroAssets`   | `id, macroId`                   | 1-to-1 owned canonical lossless `image/png` Blob records                                                           |
| `profileConfig` | `id`                            | Singleton (`id: 'global'`) holding `profileName`, `pasteMode`, Google Drive backup state, and `lastManualExportAt` |
