# Shihab Macro Tool — Charter & Decision Log

**Version:** 0.4 (Milestone 1 Baseline)  
**Product Name:** Shihab Macro Tool (`shihab-macro-tool`)

## Core Principles

1. **Strict Isolation:** Standalone repository; never modify or couple to `AI-Support-Workspace`.
2. **Macro-Only Focus:** Rich Text and Image macros only. No AI Side Panel, Knowledge Library, generated tags, or usage counters.
3. **Save-Time Performance:** Pre-compile `plainText`/`safeHtml` and normalize images to lossless PNG on save so trigger execution does minimal work.
4. **Multi-Profile First:** Explicit per-profile display names (e.g., `Artos`, `LimeSpot`) with separate weekly Google Drive backups.
5. **Documentation-First Continuity:** Every architectural decision is logged here before implementation.

## Locked Decisions

| ID    | Topic                     | Decision                                                                                                             | Status   |
| ----- | ------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------- |
| D-001 | Project Isolation         | Standalone repo (`shihab-macro-tool`); `AI-Support-Workspace` remains untouched.                                     | Locked   |
| D-002 | Scope & UI Mindset        | Text + Image macros only; no AI/Knowledge/usage counters.                                                            | Locked   |
| D-003 | Named Chrome Profiles     | Custom profile name per Chrome profile installation.                                                                 | Locked   |
| D-004 | Per-Profile Weekly Backup | Weekly unattended backup to each profile's own Google Drive (`drive.file` + `chrome.alarms`).                        | Locked   |
| D-005 | Clipboard Quick-Add       | `Ctrl+Shift+S` single-snapshot Image-over-Text capture into focused Save Macro UI.                                   | Locked   |
| D-006 | Mobile / iPhone           | Deferred soft requirement (Phase 2); backup JSON remains clean and portable.                                         | Deferred |
| D-009 | v7 Migration              | One-time importer for `AI-Support-Workspace` Backup v7 (Text + Image macros/assets only).                            | Locked   |
| D-010 | Delivery Engine           | Save-time precompilation + PNG normalization + `.NET 10` NativeAOT Windows companion over warm `connectNative` port. | Locked   |
| D-011 | Desktop UI Surfaces       | Keyboard-first Toolbar Popup + Full Manager Tab + Quick-Add UI with Tiptap Rich Text.                                | Locked   |
| D-012 | Official Identifiers      | DB `shihab-macro-tool-db`, backup `shihab-macro-tool-backup`, host `com.shihabmacrotool.clipboard_companion`.        | Locked   |
| D-013 | GitHub & CI               | Hosted at `Abirrrr/shihab-macro-tool` (`main`) with GitHub Actions CI.                                               | Locked   |
