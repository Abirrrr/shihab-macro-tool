# Shihab Macro Tool

A fast, standalone, local-first **Text & Image Macro Tool** built as a Chrome Manifest V3 extension for multi-profile daily support workflows (e.g., `Artos`, `LimeSpot`).

## Core Highlights

- **All-in-One Rich Text & Image Macros:** Structured non-HTML rich text (bold, italic, validated safe links, bullet/numbered lists) and lossless PNG image macros.
- **Save-Time Compilation & Normalization:** Rich text projections (`plainText`, `safeHtml`) and PNG image normalization run once at save time so `;trigger + Space` stays instant.
- **Shadow DOM Trigger Expansion:** Works across `input`, `textarea`, `contenteditable`, Intercom, and Crisp with metadata-only port catalogs, lifecycle recovery, and compare-and-swap cleanup.
- **Named Chrome Profiles + Weekly Google Drive Auto-Backup:** Each Chrome profile has its own display name and backs up weekly to its own Google Drive.
- **Zero Bloat:** Cleanly separated from `AI-Support-Workspace` with no AI drafting, Knowledge Library, or usage counters.

## Quickstart

```powershell
pnpm install
pnpm validate
```

## Milestone Roadmap

- [x] **M1:** Foundation, Lean Dexie v1 Schema, Rich Compiler, Image Guards & Core Services
- [x] **M2:** Desktop UI Surfaces (Toolbar Popup, Full Manager Tab, Tiptap Rich & Image Authoring)
- [x] **M3:** High-Speed Trigger Expansion & Text Delivery (Intercom & Crisp Shadow DOM + Macro Shield Icons)
- [ ] **M4:** NativeAOT Windows Companion (Warm Image Clipboard + Guarded Auto-Paste)
- [ ] **M5:** Instant Clipboard Quick-Add Hotkey (`Ctrl+Shift+S`)
- [ ] **M6:** Weekly Google Drive Auto-Backup & `AI-Support-Workspace` Backup v7 Migrator
