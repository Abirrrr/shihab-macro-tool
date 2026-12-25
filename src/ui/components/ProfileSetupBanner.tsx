import { useState, type FormEvent } from 'react';
import { DomainValidationError } from '../../domain/macro/types';

interface ProfileSetupBannerProps {
  readonly compact?: boolean;
  readonly onSaveProfileName: (name: string) => Promise<void>;
}

export function ProfileSetupBanner({
  compact = false,
  onSaveProfileName,
}: ProfileSetupBannerProps) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await onSaveProfileName(name);
    } catch (err) {
      if (err instanceof DomainValidationError) {
        setError(err.message);
      } else {
        setError('Could not save profile name. Try again.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className={
        compact
          ? 'rounded-lg border border-indigo-500/40 bg-indigo-950/40 p-3'
          : 'rounded-xl border border-indigo-500/40 bg-indigo-950/35 p-4'
      }
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
            Name this Chrome profile
          </h2>
          <p className="mt-0.5 text-xs text-slate-300">
            Keep macros and weekly Drive backups cleanly labeled (e.g., Artos or
            LimeSpot).
          </p>
        </div>
      </div>

      <div className="mt-2.5 flex gap-2">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g., Artos"
          aria-label="Chrome profile name"
          maxLength={48}
          className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={saving || name.trim().length === 0}
          className="shrink-0 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Name'}
        </button>
      </div>

      {error !== null && (
        <p role="alert" className="mt-1.5 text-xs text-rose-400">
          {error}
        </p>
      )}
    </form>
  );
}
