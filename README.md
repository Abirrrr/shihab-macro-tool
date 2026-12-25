# Shihab Macro Tool

A fast, standalone, local-first **Text & Image Macro Tool** built as a Chrome Manifest V3 extension for multi-profile daily support workflows (e.g., `Artos`, `LimeSpot`).

## Core Highlights

- **All-in-One Rich Text & Image Macros:** Structured non-HTML rich text (bold, italic, validated safe links, bullet/numbered lists) and full-resolution lossless PNG image macros.
- **Save-Time Compilation & Normalization:** Rich text projections (`plainText`, `safeHtml`) and 1:1 lossless PNG storage run once at save time so `;trigger + Space` stays instant.
- **Warm Windows Native Companion:** Single per-user `.NET 10` companion shared across all Chrome profiles over a persistent `connectNative()` port for sub-5ms `PNG` + `CF_DIBV5` image clipboard delivery and optional guarded `Ctrl+V` auto-paste.
- **Instant Clipboard Quick-Add (`Ctrl+Shift+S`):** Captures one clipboard snapshot (Image-over-Text precedence) into a streamlined Save Macro window with draft protection.
- **Per-Profile Weekly Google Drive Auto-Backup + Backup v7 Migrator:** Automated weekly backups to each Chrome profile's own Google Drive (`Shihab Macro Tool Backups/<ProfileName>/`) with rolling 4-week retention, missed-run catch-up, manual JSON Export/Restore, and a one-time `AI-Support-Workspace` Backup v7 importer.
- **Zero Bloat:** Cleanly separated from `AI-Support-Workspace` with no AI drafting, Knowledge Library, tags clutter, or usage counters.

## Quickstart

```powershell
pnpm install
pnpm validate
```

### Install Windows Companion (Once for All Chrome Profiles)

```powershell
.\native\windows-clipboard-companion\scripts\install-companion.ps1
```

### Optional: Enable Weekly Google Drive Auto-Backup (One OAuth Client for All Profiles)

1. In Google Cloud Console, enable **Google Drive API** and create one **OAuth Client ID** of type **Chrome Extension** using Extension ID `peeadhmggneemibdbdegmaikjekalgdd`.
2. Paste the Client ID into `config/extension-identity.json` under `"googleOAuthClientId"`.
3. Run `pnpm build` and click **Reload** in `chrome://extensions`.

## Milestone Roadmap

- [x] **M1:** Foundation, Lean Dexie v1 Schema, Rich Compiler, Image Guards & Core Services
- [x] **M2:** Desktop UI Surfaces (Toolbar Popup, Full Manager Tab, Tiptap Rich & Image Authoring)
- [x] **M3:** High-Speed Trigger Expansion & Text Delivery (Intercom & Crisp Shadow DOM + Macro Shield Icons)
- [x] **M4:** Warm Windows Companion (Instant Image Clipboard + Guarded Automatic `Ctrl+V` Paste + Shared Multi-Profile Extension ID)
- [x] **M5:** Instant Clipboard Quick-Add Hotkey (`Ctrl+Shift+S`) + UI & Lossless PNG Polish
- [x] **M6:** Weekly Google Drive Auto-Backup, Manual JSON Export/Restore & `AI-Support-Workspace` Backup v7 Migrator
