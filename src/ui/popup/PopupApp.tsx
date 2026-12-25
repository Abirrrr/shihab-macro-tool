import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import type { MacroEntry } from '../../domain/macro/types';
import {
  DEFAULT_PROFILE_CONFIG,
  type ProfileConfig,
} from '../../domain/profile/types';
import {
  openManagerTab,
  openQuickAddWindow,
} from '../../infrastructure/runtime/navigation';
import type { AppServices } from '../../infrastructure/runtime/services';
import { ProfileSetupBanner } from '../components/ProfileSetupBanner';
import { filterMacros, type MacroFilterKind } from '../utils/search';

interface PopupAppProps {
  readonly services: AppServices;
  readonly onOpenManager?: (hash?: string) => Promise<void> | void;
  readonly onOpenQuickAdd?: () => Promise<void> | void;
}

export function PopupApp({
  services,
  onOpenManager = openManagerTab,
  onOpenQuickAdd = openQuickAddWindow,
}: PopupAppProps) {
  const [profile, setProfile] = useState<ProfileConfig>(DEFAULT_PROFILE_CONFIG);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [macros, setMacros] = useState<readonly MacroEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<MacroFilterKind>('all');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const [loadedProfile, loadedMacros] = await Promise.all([
        services.profileService.getProfileConfig(),
        services.macroService.listMacros(),
      ]);
      if (cancelled) return;
      setProfile(loadedProfile);
      setProfileLoaded(true);
      setMacros(loadedMacros);
      setLoading(false);
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [services]);

  useEffect(() => {
    searchInputRef.current?.focus();
  }, []);

  const filtered = useMemo(
    () => filterMacros(macros, query, kindFilter),
    [macros, query, kindFilter],
  );

  const clampedIndex = Math.min(
    selectedIndex,
    Math.max(0, filtered.length - 1),
  );

  const loadAsset = useCallback(
    (macroId: string) => services.macroService.getMacroAsset(macroId),
    [services],
  );

  async function handleCopy(macro: MacroEntry) {
    try {
      await services.clipboardWriter.copyMacro(macro, loadAsset);
      setCopiedId(macro.id);
      setToast(`Copied "${macro.title}" — press Ctrl+V`);
      setTimeout(() => {
        setCopiedId((current) => (current === macro.id ? null : current));
      }, 1500);
    } catch (err) {
      setToast(
        err instanceof Error ? err.message : 'Could not copy to clipboard.',
      );
    }
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filtered.length > 0) {
        setSelectedIndex((current) =>
          Math.min(filtered.length - 1, current + 1),
        );
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelectedIndex((current) => Math.max(0, current - 1));
      return;
    }

    if (event.key === 'Enter') {
      const activeMacro = filtered[clampedIndex];
      if (activeMacro !== undefined) {
        event.preventDefault();
        void handleCopy(activeMacro);
      }
      return;
    }

    if (event.key === 'Escape' && query.length > 0) {
      event.preventDefault();
      setQuery('');
      setSelectedIndex(0);
    }
  }

  async function handleSaveProfileName(name: string) {
    const saved = await services.profileService.setProfileName(name);
    setProfile(saved);
    setToast(`Profile set to "${saved.profileName}".`);
  }

  return (
    <div className="flex w-[390px] flex-col bg-slate-950 text-slate-100">
      <header className="flex items-center justify-between gap-2 border-b border-slate-800 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <img
            src="/icon/32.png"
            alt=""
            className="h-6 w-6 shrink-0 object-contain"
          />
          <span className="truncate text-xs font-semibold tracking-tight text-slate-100">
            Shihab Macro Tool
          </span>
          {profile.profileName.length > 0 && (
            <span
              data-testid="popup-profile-badge"
              className="truncate rounded-full border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-300"
            >
              {profile.profileName}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void onOpenQuickAdd()}
            title="Quick-add macro from clipboard (Ctrl+Shift+S)"
            className="rounded-md bg-indigo-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-indigo-500"
          >
            + Quick Add
          </button>
          <button
            type="button"
            onClick={() => void onOpenManager()}
            title="Open Full Manager tab"
            className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
          >
            Manager
          </button>
        </div>
      </header>

      <div className="space-y-2.5 p-3">
        {profileLoaded && profile.profileName.length === 0 && (
          <ProfileSetupBanner
            compact
            onSaveProfileName={handleSaveProfileName}
          />
        )}

        <div className="space-y-2">
          <input
            ref={searchInputRef}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder="Search macros or ;trigger... (Enter to copy)"
            aria-label="Search macros"
            className="w-full rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
          />

          <div className="flex items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Filter macros"
              className="flex rounded-md border border-slate-800 bg-slate-900 p-0.5"
            >
              {(['all', 'text', 'image'] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => {
                    setKindFilter(kind);
                    setSelectedIndex(0);
                  }}
                  className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                    kindFilter === kind
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {kind === 'all' ? 'All' : kind === 'text' ? 'Text' : 'Images'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void onOpenManager('new-image')}
              className="text-[11px] text-slate-400 hover:text-indigo-300"
            >
              + Image Macro
            </button>
          </div>
        </div>

        {toast !== null && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-md border border-emerald-500/30 bg-emerald-950/40 px-2.5 py-1.5 text-[11px] text-emerald-200"
          >
            {toast}
          </div>
        )}

        <div className="max-h-72 overflow-y-auto">
          {loading ? (
            <p className="py-6 text-center text-xs text-slate-500">
              Loading...
            </p>
          ) : filtered.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-800 py-6 text-center">
              <p className="text-xs font-medium text-slate-300">
                {macros.length === 0
                  ? 'No macros saved yet'
                  : 'No matches found'}
              </p>
              <button
                type="button"
                onClick={() => void onOpenManager('new-text')}
                className="mt-2 rounded-md bg-indigo-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-indigo-500"
              >
                Open Full Manager
              </button>
            </div>
          ) : (
            <ul
              role="listbox"
              aria-label="Macro results"
              className="space-y-1.5"
            >
              {filtered.slice(0, 40).map((macro, index) => {
                const isSelected = index === clampedIndex;
                const isCopied = copiedId === macro.id;
                return (
                  <li
                    key={macro.id}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setSelectedIndex(index)}
                    onClick={() => void handleCopy(macro)}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 transition-colors ${
                      isSelected
                        ? 'border-indigo-500/60 bg-indigo-950/40'
                        : 'border-slate-800/80 bg-slate-900/70 hover:border-slate-700'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-slate-100">
                          {macro.title}
                        </span>
                        <span className="shrink-0 rounded bg-slate-800 px-1 py-0.5 text-[9px] font-medium uppercase text-slate-400">
                          {macro.kind}
                        </span>
                        {macro.trigger !== null && (
                          <code className="shrink-0 rounded bg-slate-950 px-1 py-0.5 font-mono text-[10px] text-indigo-300">
                            {macro.trigger}
                          </code>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-slate-400">
                        {macro.kind === 'text'
                          ? macro.compiled.plainText.replaceAll('\n', ' ')
                          : 'Image macro (Lossless PNG)'}
                      </p>
                    </div>

                    <button
                      type="button"
                      aria-label={`Copy ${macro.title}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleCopy(macro);
                      }}
                      className={`shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        isCopied
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-800 text-slate-100 hover:bg-indigo-600'
                      }`}
                    >
                      {isCopied ? 'Copied' : 'Copy'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <footer className="flex items-center justify-between border-t border-slate-800 px-3.5 py-2 text-[11px] text-slate-500">
        <span>↑↓ navigate • Enter or Copy</span>
        <button
          type="button"
          onClick={() => void onOpenManager()}
          className="font-medium text-indigo-400 hover:text-indigo-300"
        >
          Open Full Manager →
        </button>
      </footer>
    </div>
  );
}
