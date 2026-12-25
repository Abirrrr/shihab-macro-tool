# Shihab Macro Tool — Technical Architecture

## Layers

- `src/domain/`: Pure models, trigger validation, Rich AST -> `plainText` / `safeHtml` compiler, image header & limit guards, backup DTO validation. Zero browser or Dexie imports.
- `src/application/`: Use-case services (`MacroService`, `ProfileService`, and M3–M6 delivery/backup/migration coordinators) depending only on `domain` and port interfaces.
- `src/infrastructure/`: Dexie v1 repositories (`shihab-macro-tool-db`), clipboard adapters, PNG normalizer, NativeAOT client, Google Drive REST v3 client.
- `src/extension/` & `src/ui/`: WXT MV3 entrypoints (Popup, Options/Full Manager Tab, Quick-Add, Background, Content, Offscreen) and React/Tailwind presentation.

## Performance Contract

- **Save Time:** Compile structured rich content into `plainText` + sanitized `safeHtml`; validate and normalize JPEG/WebP images to lossless canonical PNG.
- **Trigger Time:** Content scripts keep only an in-memory metadata snapshot (`{ id, trigger, kind }`). Delivery reads pre-compiled text or ready-to-write PNG bytes without runtime AST walking or image transcoding.
