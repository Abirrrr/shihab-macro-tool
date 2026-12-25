import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import type {
  CompanionStatusResponse,
  GetCompanionStatusRequestMessage,
} from '../../domain/delivery/protocol';
import type {
  MacroAsset,
  MacroEntry,
  MacroKind,
} from '../../domain/macro/types';
import {
  DEFAULT_PROFILE_CONFIG,
  slugifyProfileName,
  type PasteMode,
  type ProfileConfig,
} from '../../domain/profile/types';
import {
  hasClipboardReadPermission,
  hasTextClipboardPermission,
  isPermissionsApiAvailable,
  requestClipboardReadPermission,
  requestNativeMessagingPermission,
  requestTextClipboardPermission,
} from '../../infrastructure/clipboard/permissions';
import { openQuickAddWindow } from '../../infrastructure/runtime/navigation';
import type { AppServices } from '../../infrastructure/runtime/services';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ProfileSetupBanner } from '../components/ProfileSetupBanner';
import { filterMacros, type MacroFilterKind } from '../utils/search';
import {
  MacroAuthoringForm,
  type MacroFormSubmitPayload,
} from './MacroAuthoringForm';
import { MacroImageThumbnail } from './MacroImageThumbnail';

type ManagerSection = 'macros' | 'settings' | 'backup';

interface EditorSession {
  readonly key: string;
  readonly kind: MacroKind;
  readonly editingMacro: MacroEntry | null;
  readonly existingAsset: MacroAsset | null;
}

const PAGE_SIZE = 50;

function resolveInitialStateFromHash(hash: string): {
  section: ManagerSection;
  initialNewKind: MacroKind | null;
} {
  const cleaned = hash.replace(/^#/, '').toLowerCase();
  if (cleaned === 'settings') {
    return { section: 'settings', initialNewKind: null };
  }
  if (cleaned === 'backup') {
    return { section: 'backup', initialNewKind: null };
  }
  if (cleaned === 'new-text') {
    return { section: 'macros', initialNewKind: 'text' };
  }
  if (cleaned === 'new-image') {
    return { section: 'macros', initialNewKind: 'image' };
  }
  return { section: 'macros', initialNewKind: null };
}

async function fetchCompanionStatus(): Promise<CompanionStatusResponse | null> {
  const runtime = (
    globalThis as typeof globalThis & {
      chrome?: {
        runtime?: {
          sendMessage?: (
            msg: GetCompanionStatusRequestMessage,
          ) => Promise<CompanionStatusResponse>;
        };
      };
    }
  ).chrome?.runtime;
  if (typeof runtime?.sendMessage !== 'function') return null;

  try {
    const status = await runtime.sendMessage({
      type: 'companion:get-status',
    });
    return status !== undefined && typeof status === 'object' ? status : null;
  } catch {
    return {
      status: 'error',
      message: 'Could not reach background service worker.',
    };
  }
}

interface ManagerAppProps {
  readonly services: AppServices;
  readonly initialHash?: string;
}

export function ManagerApp({ services, initialHash }: ManagerAppProps) {
  const resolved = resolveInitialStateFromHash(
    initialHash ?? (typeof window !== 'undefined' ? window.location.hash : ''),
  );

  const [section, setSection] = useState<ManagerSection>(resolved.section);
  const [profile, setProfile] = useState<ProfileConfig>(DEFAULT_PROFILE_CONFIG);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [macros, setMacros] = useState<readonly MacroEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<MacroFilterKind>('all');
  const [page, setPage] = useState(1);

  const [editorSession, setEditorSession] = useState<EditorSession | null>(
    resolved.initialNewKind !== null
      ? {
          key: `create-${resolved.initialNewKind}-initial`,
          kind: resolved.initialNewKind,
          editingMacro: null,
          existingAsset: null,
        }
      : null,
  );
  const [savingMacro, setSavingMacro] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<MacroEntry | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Settings form state
  const [profileNameDraft, setProfileNameDraft] = useState('');
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState<string | null>(null);
  const [clipboardPermGranted, setClipboardPermGranted] = useState(false);
  const [clipboardReadGranted, setClipboardReadGranted] = useState(false);
  const [clipboardPermAvailable] = useState(() => isPermissionsApiAvailable());
  const [requestingClipboardPerm, setRequestingClipboardPerm] = useState(false);
  const [requestingClipboardRead, setRequestingClipboardRead] = useState(false);
  const [companionStatus, setCompanionStatus] =
    useState<CompanionStatusResponse | null>(null);
  const [checkingCompanion, setCheckingCompanion] = useState(false);
  const [enablingCompanion, setEnablingCompanion] = useState(false);

  const editorContainerRef = useRef<HTMLDivElement>(null);

  const refreshData = useCallback(async () => {
    const [loadedProfile, loadedMacros] = await Promise.all([
      services.profileService.getProfileConfig(),
      services.macroService.listMacros(),
    ]);
    setProfile(loadedProfile);
    setProfileNameDraft(loadedProfile.profileName);
    setProfileLoaded(true);
    setMacros(loadedMacros);
    setLoading(false);
  }, [services]);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      const [loadedProfile, loadedMacros] = await Promise.all([
        services.profileService.getProfileConfig(),
        services.macroService.listMacros(),
      ]);
      if (cancelled) return;
      setProfile(loadedProfile);
      setProfileNameDraft(loadedProfile.profileName);
      setProfileLoaded(true);
      setMacros(loadedMacros);
      setLoading(false);
      if (isPermissionsApiAvailable()) {
        const [writeGranted, readGranted] = await Promise.all([
          hasTextClipboardPermission(),
          hasClipboardReadPermission(),
        ]);
        if (!cancelled) {
          setClipboardPermGranted(writeGranted);
          setClipboardReadGranted(readGranted);
        }
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [services]);

  useEffect(() => {
    if (section !== 'settings') return;
    let cancelled = false;
    void fetchCompanionStatus().then((status) => {
      if (!cancelled && status !== null) {
        setCompanionStatus(status);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [section]);

  async function handleCheckCompanionStatus() {
    setCheckingCompanion(true);
    try {
      const status = await fetchCompanionStatus();
      if (status !== null) {
        setCompanionStatus(status);
      }
    } finally {
      setCheckingCompanion(false);
    }
  }

  const loadAsset = useCallback(
    (macroId: string) => services.macroService.getMacroAsset(macroId),
    [services],
  );

  const filteredMacros = useMemo(
    () => filterMacros(macros, searchQuery, kindFilter),
    [macros, searchQuery, kindFilter],
  );

  const totalPages = Math.max(1, Math.ceil(filteredMacros.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedMacros = useMemo(
    () =>
      filteredMacros.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredMacros, safePage],
  );

  function showToast(message: string) {
    setStatusMessage(message);
  }

  function startCreate(kind: MacroKind) {
    setSection('macros');
    setEditorSession({
      key: `create-${kind}-${Date.now()}`,
      kind,
      editingMacro: null,
      existingAsset: null,
    });
    editorContainerRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }

  async function startEdit(macro: MacroEntry) {
    setSection('macros');
    const asset =
      macro.kind === 'image'
        ? ((await services.macroService.getMacroAsset(macro.id)) ?? null)
        : null;
    setEditorSession({
      key: `edit-${macro.id}-${Date.now()}`,
      kind: macro.kind,
      editingMacro: macro,
      existingAsset: asset,
    });
    editorContainerRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }

  async function handleFormSubmit(payload: MacroFormSubmitPayload) {
    setSavingMacro(true);
    try {
      if (payload.kind === 'text' && payload.richContent !== undefined) {
        if (payload.mode === 'create') {
          await services.macroService.createTextMacro({
            title: payload.title,
            trigger: payload.trigger,
            tags: [],
            content: payload.richContent,
          });
          showToast(`Saved text macro "${payload.title}".`);
        } else if (payload.id !== undefined) {
          await services.macroService.updateTextMacro(payload.id, {
            title: payload.title,
            trigger: payload.trigger,
            tags: [],
            content: payload.richContent,
          });
          showToast(`Updated text macro "${payload.title}".`);
        }
      } else if (payload.kind === 'image') {
        if (payload.mode === 'create' && payload.image !== undefined) {
          await services.macroService.createImageMacro({
            title: payload.title,
            trigger: payload.trigger,
            tags: [],
            image: payload.image,
          });
          showToast(`Saved image macro "${payload.title}".`);
        } else if (payload.mode === 'edit' && payload.id !== undefined) {
          await services.macroService.updateImageMacro(payload.id, {
            title: payload.title,
            trigger: payload.trigger,
            tags: [],
            ...(payload.image !== undefined
              ? { replacementImage: payload.image }
              : {}),
          });
          showToast(`Updated image macro "${payload.title}".`);
        }
      }

      await refreshData();
      setEditorSession(null);
    } finally {
      setSavingMacro(false);
    }
  }

  async function handleConfirmDelete() {
    if (deleteTarget === null) return;
    setDeleting(true);
    try {
      const targetTitle = deleteTarget.title;
      const targetId = deleteTarget.id;
      await services.macroService.deleteMacro(targetId);
      if (editorSession?.editingMacro?.id === targetId) {
        setEditorSession(null);
      }
      setDeleteTarget(null);
      await refreshData();
      showToast(`Deleted "${targetTitle}".`);
    } finally {
      setDeleting(false);
    }
  }

  async function handleCopyMacro(macro: MacroEntry) {
    try {
      await services.clipboardWriter.copyMacro(macro, loadAsset);
      setCopiedId(macro.id);
      showToast(
        macro.kind === 'text'
          ? `Copied "${macro.title}" — press Ctrl+V`
          : `Copied image "${macro.title}" — press Ctrl+V`,
      );
      setTimeout(() => {
        setCopiedId((current) => (current === macro.id ? null : current));
      }, 1500);
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Could not copy macro to clipboard.',
      );
    }
  }

  async function handleSaveProfileName(name: string) {
    const saved = await services.profileService.setProfileName(name);
    setProfile(saved);
    setProfileNameDraft(saved.profileName);
    showToast(`Profile named "${saved.profileName}".`);
  }

  async function handleSaveSettings(event: FormEvent) {
    event.preventDefault();
    setSettingsSaving(true);
    setSettingsMessage(null);
    try {
      const saved =
        await services.profileService.setProfileName(profileNameDraft);
      setProfile(saved);
      setProfileNameDraft(saved.profileName);
      setSettingsMessage('Profile settings saved.');
    } catch (err) {
      setSettingsMessage(
        err instanceof Error ? err.message : 'Could not save profile settings.',
      );
    } finally {
      setSettingsSaving(false);
    }
  }

  async function handlePasteModeChange(mode: PasteMode) {
    const saved = await services.profileService.setPasteMode(mode);
    setProfile(saved);
    setSettingsMessage(
      mode === 'automatic'
        ? 'Paste mode set to Automatic (uses Windows Companion with safe Ctrl+V fallback).'
        : 'Paste mode set to Copy to clipboard (manual Ctrl+V).',
    );
  }

  async function handleEnableCompanion() {
    setEnablingCompanion(true);
    setSettingsMessage(null);
    try {
      const granted = await requestNativeMessagingPermission();
      if (!granted) {
        setSettingsMessage(
          'Native Messaging permission was not granted. Manual Copy still works.',
        );
        return;
      }
      await handleCheckCompanionStatus();
      setSettingsMessage(
        'Native Messaging enabled. Checked Windows Companion.',
      );
    } finally {
      setEnablingCompanion(false);
    }
  }

  async function handleEnableClipboardDelivery() {
    setRequestingClipboardPerm(true);
    setSettingsMessage(null);
    try {
      const granted = await requestTextClipboardPermission();
      setClipboardPermGranted(granted);
      setSettingsMessage(
        granted
          ? 'Trigger Clipboard Delivery enabled! Type ;trigger + Space in any web editor.'
          : 'Clipboard permission was not granted. Manual Copy in Popup/Manager still works.',
      );
    } finally {
      setRequestingClipboardPerm(false);
    }
  }

  async function handleEnableClipboardRead() {
    setRequestingClipboardRead(true);
    setSettingsMessage(null);
    try {
      const granted = await requestClipboardReadPermission();
      setClipboardReadGranted(granted);
      setSettingsMessage(
        granted
          ? 'Instant Quick-Add Clipboard Capture enabled! Press Ctrl+Shift+S anytime.'
          : 'Clipboard Read permission was not granted. You can still paste with Ctrl+V inside Quick Add.',
      );
    } finally {
      setRequestingClipboardRead(false);
    }
  }

  const navClass = (active: boolean) =>
    `rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
      active
        ? 'bg-indigo-600 text-white'
        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
    }`;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-3.5">
          <div className="flex items-center gap-3">
            <img
              src="/icon/48.png"
              alt=""
              className="h-8 w-8 shrink-0 object-contain"
            />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-semibold tracking-tight text-slate-100">
                  Shihab Macro Tool
                </h1>
                {profile.profileName.length > 0 && (
                  <span
                    data-testid="manager-profile-badge"
                    className="rounded-full border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-0.5 text-xs font-medium text-indigo-300"
                  >
                    {profile.profileName}
                  </span>
                )}
              </div>
            </div>
          </div>

          <nav
            aria-label="Manager sections"
            className="flex items-center gap-1.5"
          >
            <button
              type="button"
              onClick={() => setSection('macros')}
              className={navClass(section === 'macros')}
            >
              Macros
            </button>
            <button
              type="button"
              onClick={() => setSection('settings')}
              className={navClass(section === 'settings')}
            >
              Profile &amp; Settings
            </button>
            <button
              type="button"
              onClick={() => setSection('backup')}
              className={navClass(section === 'backup')}
            >
              Backup &amp; Migration
            </button>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-6">
        {statusMessage !== null && (
          <div
            role="status"
            aria-live="polite"
            className="mb-4 flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-950/35 px-3.5 py-2 text-xs text-emerald-200"
          >
            <span>{statusMessage}</span>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="text-emerald-300 hover:text-white"
            >
              Dismiss
            </button>
          </div>
        )}

        {profileLoaded && profile.profileName.length === 0 && (
          <div className="mb-5">
            <ProfileSetupBanner onSaveProfileName={handleSaveProfileName} />
          </div>
        )}

        {section === 'macros' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="space-y-4 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => startCreate('text')}
                    className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                  >
                    + New Text Macro
                  </button>
                  <button
                    type="button"
                    onClick={() => startCreate('image')}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-800"
                  >
                    + New Image Macro
                  </button>
                  <button
                    type="button"
                    onClick={() => void openQuickAddWindow()}
                    className="rounded-lg border border-indigo-500/40 bg-indigo-950/40 px-3 py-2 text-xs font-medium text-indigo-200 hover:bg-indigo-900/50"
                  >
                    Quick Add from Clipboard
                  </button>
                </div>

                <div
                  role="group"
                  aria-label="Filter by macro type"
                  className="flex rounded-lg border border-slate-800 bg-slate-900 p-0.5"
                >
                  {(['all', 'text', 'image'] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => {
                        setKindFilter(kind);
                        setPage(1);
                      }}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize ${
                        kindFilter === kind
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {kind === 'all'
                        ? 'All'
                        : kind === 'text'
                          ? 'Text'
                          : 'Images'}
                    </button>
                  ))}
                </div>
              </div>

              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search by title, ;trigger, or content..."
                aria-label="Search macros"
                className="w-full rounded-lg border border-slate-800 bg-slate-900 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
              />

              {loading ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900 p-8 text-center text-sm text-slate-400">
                  Loading macros...
                </div>
              ) : pagedMacros.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/50 p-8 text-center">
                  <p className="text-sm font-medium text-slate-300">
                    {macros.length === 0
                      ? 'No macros yet'
                      : 'No macros match your filter'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {macros.length === 0
                      ? 'Create a Rich Text or Image macro to get started.'
                      : 'Try clearing your search query or type filter.'}
                  </p>
                </div>
              ) : (
                <ul className="space-y-2.5">
                  {pagedMacros.map((macro) => (
                    <li
                      key={macro.id}
                      className="rounded-xl border border-slate-800 bg-slate-900 p-4 transition-colors hover:border-slate-700"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="truncate text-sm font-semibold text-slate-100">
                              {macro.title}
                            </h3>
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-300">
                              {macro.kind}
                            </span>
                            {macro.trigger !== null && (
                              <code className="rounded bg-indigo-950/70 px-1.5 py-0.5 font-mono text-xs text-indigo-300">
                                {macro.trigger}
                              </code>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCopyMacro(macro)}
                            className="rounded-md bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-100 hover:bg-indigo-600"
                          >
                            {copiedId === macro.id ? 'Copied' : 'Copy'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void startEdit(macro)}
                            className="rounded-md border border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(macro)}
                            className="rounded-md border border-slate-800 px-2.5 py-1 text-xs font-medium text-rose-400 hover:border-rose-500/40 hover:bg-rose-950/40"
                          >
                            Delete
                          </button>
                        </div>
                      </div>

                      <div className="mt-3 border-t border-slate-800/80 pt-2.5">
                        {macro.kind === 'text' ? (
                          <p className="line-clamp-3 whitespace-pre-wrap text-xs leading-relaxed text-slate-400">
                            {macro.compiled.plainText}
                          </p>
                        ) : (
                          <MacroImageThumbnail
                            macroId={macro.id}
                            assetId={macro.content.assetId}
                            loadAsset={loadAsset}
                          />
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {totalPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs text-slate-400">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="rounded border border-slate-800 px-3 py-1 hover:bg-slate-900 disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <span>
                    Page {safePage} of {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="rounded border border-slate-800 px-3 py-1 hover:bg-slate-900 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              )}
            </section>

            <aside ref={editorContainerRef} className="lg:col-span-5">
              <div className="sticky top-20">
                {editorSession !== null ? (
                  <MacroAuthoringForm
                    key={editorSession.key}
                    kind={editorSession.kind}
                    editingMacro={editorSession.editingMacro}
                    existingAsset={editorSession.existingAsset}
                    saving={savingMacro}
                    onSubmit={handleFormSubmit}
                    onCancel={() => setEditorSession(null)}
                  />
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-6 text-center">
                    <h2 className="text-sm font-semibold text-slate-200">
                      Create or edit a macro
                    </h2>
                    <p className="mt-1.5 text-xs text-slate-400">
                      Select any macro on the left to edit, or create a new Rich
                      Text or Image macro right away.
                    </p>
                    <div className="mt-4 flex justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => startCreate('text')}
                        className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                      >
                        New Text Macro
                      </button>
                      <button
                        type="button"
                        onClick={() => startCreate('image')}
                        className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                      >
                        New Image Macro
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </aside>
          </div>
        )}

        {section === 'settings' && (
          <section className="mx-auto max-w-2xl space-y-5">
            <form
              onSubmit={(e) => void handleSaveSettings(e)}
              className="rounded-xl border border-slate-800 bg-slate-900 p-5"
            >
              <h2 className="text-base font-semibold text-slate-100">
                Chrome Profile Identity
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Each Chrome profile keeps its own isolated macro library and
                weekly Google Drive backup folder.
              </p>

              <div className="mt-4">
                <label
                  htmlFor="settings-profile-name"
                  className="block text-xs font-medium text-slate-300"
                >
                  Profile Name
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    id="settings-profile-name"
                    type="text"
                    value={profileNameDraft}
                    onChange={(e) => setProfileNameDraft(e.target.value)}
                    placeholder="e.g., Artos or LimeSpot"
                    maxLength={48}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-indigo-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={
                      settingsSaving ||
                      profileNameDraft.trim().length === 0 ||
                      profileNameDraft.trim() === profile.profileName
                    }
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    {settingsSaving ? 'Saving...' : 'Save'}
                  </button>
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  Drive backup folder:{' '}
                  <code className="text-slate-300">
                    My Drive / Shihab Macro Tool Backups /{' '}
                    {profileNameDraft.trim() || 'Unnamed Profile'} /
                  </code>
                  {' • '}
                  Snapshot prefix:{' '}
                  <code className="text-slate-300">
                    {slugifyProfileName(profileNameDraft || 'profile')}-macros-
                  </code>
                </p>
              </div>
            </form>

            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-slate-100">
                    Trigger Clipboard Delivery
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    Allows <code>;trigger + Space</code> in Intercom, Crisp, and
                    web editors to copy pre-compiled rich Text macros via an
                    offscreen clipboard transport.
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    clipboardPermGranted
                      ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border border-amber-500/40 bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {clipboardPermGranted ? 'Enabled' : 'Not enabled'}
                </span>
              </div>

              {!clipboardPermGranted && (
                <div className="mt-3">
                  <button
                    type="button"
                    disabled={
                      !clipboardPermAvailable || requestingClipboardPerm
                    }
                    onClick={() => void handleEnableClipboardDelivery()}
                    className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    {requestingClipboardPerm
                      ? 'Requesting permission...'
                      : 'Enable Trigger Clipboard Delivery'}
                  </button>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-slate-100">
                    Windows Native Companion (Image Triggers &amp; Auto-Paste)
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    Warm local helper shared across all Chrome profiles for
                    instant lossless PNG clipboard writes and guarded automatic{' '}
                    <code>Ctrl+V</code> paste.
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    companionStatus?.status === 'ready'
                      ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border border-amber-500/40 bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {companionStatus?.status === 'ready'
                    ? `Ready v${companionStatus.hostVersion ?? '1.0.0'}`
                    : companionStatus?.status === 'not-installed'
                      ? 'Not installed'
                      : companionStatus?.status === 'permission-required'
                        ? 'Not enabled'
                        : companionStatus?.status === 'incompatible'
                          ? 'Update needed'
                          : 'Not checked'}
                </span>
              </div>

              {companionStatus !== null && (
                <p className="mt-2 text-xs text-slate-300">
                  {companionStatus.message}
                </p>
              )}

              {companionStatus?.status === 'not-installed' && (
                <div className="mt-2.5 rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] text-indigo-300">
                  .\native\windows-clipboard-companion\scripts\install-companion.ps1
                </div>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {companionStatus?.status !== 'ready' && (
                  <button
                    type="button"
                    disabled={!clipboardPermAvailable || enablingCompanion}
                    onClick={() => void handleEnableCompanion()}
                    className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    {enablingCompanion
                      ? 'Enabling...'
                      : 'Enable Windows Companion'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={checkingCompanion}
                  onClick={() => void handleCheckCompanionStatus()}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                >
                  {checkingCompanion ? 'Checking...' : 'Check Status'}
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-slate-100">
                    Instant Clipboard Quick-Add (Ctrl+Shift+S)
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    Reads one clipboard snapshot (Image-over-Text) when you
                    press{' '}
                    <kbd className="rounded bg-slate-800 px-1.5 py-0.5">
                      Ctrl+Shift+S
                    </kbd>{' '}
                    or click <strong>+ Quick Add</strong>. Customize the hotkey
                    anytime at{' '}
                    <code className="text-indigo-300">
                      chrome://extensions/shortcuts
                    </code>
                    .
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    clipboardReadGranted
                      ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border border-amber-500/40 bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {clipboardReadGranted
                    ? 'Auto-capture enabled'
                    : 'Manual Ctrl+V'}
                </span>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {!clipboardReadGranted && (
                  <button
                    type="button"
                    disabled={
                      !clipboardPermAvailable || requestingClipboardRead
                    }
                    onClick={() => void handleEnableClipboardRead()}
                    className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    {requestingClipboardRead
                      ? 'Requesting permission...'
                      : 'Enable Instant Clipboard Capture'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void openQuickAddWindow()}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
                >
                  Test Quick Add Window
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <h2 className="text-base font-semibold text-slate-100">
                Trigger Paste Behavior
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Controls what happens after a <code>;trigger + Space</code>{' '}
                macro is placed on your clipboard.
              </p>

              <div className="mt-3 space-y-2">
                <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-800 bg-slate-950 p-3">
                  <input
                    type="radio"
                    name="paste-mode"
                    checked={profile.pasteMode === 'clipboard-only'}
                    onChange={() =>
                      void handlePasteModeChange('clipboard-only')
                    }
                    className="mt-0.5"
                  />
                  <div>
                    <div className="text-sm font-medium text-slate-100">
                      Copy to clipboard (manual Ctrl+V)
                    </div>
                    <p className="text-xs text-slate-400">
                      Default safe mode. Copies the macro, cleans up the
                      trigger, and lets you press Ctrl+V.
                    </p>
                  </div>
                </label>

                <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-800 bg-slate-950 p-3">
                  <input
                    type="radio"
                    name="paste-mode"
                    checked={profile.pasteMode === 'automatic'}
                    onChange={() => void handlePasteModeChange('automatic')}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="text-sm font-medium text-slate-100">
                      Paste automatically (Windows Companion)
                    </div>
                    <p className="text-xs text-slate-400">
                      Sends one guarded Win32 Ctrl+V after verifying active
                      window, process, clipboard sequence, and modifier
                      keys—with automatic fallback to manual Ctrl+V if anything
                      changes.
                    </p>
                  </div>
                </label>
              </div>
            </div>

            {settingsMessage !== null && (
              <p
                role="status"
                aria-live="polite"
                className="text-xs text-emerald-300"
              >
                {settingsMessage}
              </p>
            )}
          </section>
        )}

        {section === 'backup' && (
          <section className="mx-auto max-w-2xl space-y-5">
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-100">
                  Weekly Google Drive Auto-Backup
                </h2>
                <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300">
                  Arrives in Milestone 6
                </span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-400">
                Each Chrome profile will automatically back up weekly to its own
                Google Drive under{' '}
                <code className="text-slate-200">
                  Shihab Macro Tool Backups /{' '}
                  {profile.profileName || '<Profile Name>'}
                </code>{' '}
                with rolling 4-week retention and missed-run catch-up.
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-100">
                  Migrate from AI-Support-Workspace (Backup v7)
                </h2>
                <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300">
                  Arrives in Milestone 6
                </span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-400">
                One-time migration tool to import all your existing Text &amp;
                Image snippets and assets from an AI-Support-Workspace Backup v7
                JSON file while ignoring AI settings, Knowledge, and usage
                stats.
              </p>
            </div>
          </section>
        )}
      </main>

      {deleteTarget !== null && (
        <ConfirmDialog
          title={`Delete "${deleteTarget.title}"?`}
          description="This macro and any owned image asset will be permanently removed from this Chrome profile."
          busy={deleting}
          onConfirm={() => void handleConfirmDelete()}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}
