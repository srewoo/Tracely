import { useEffect, useState } from 'preact/hooks';
import { reportError } from '../actions/errors';
import { cleanUpClones, unusedClones } from '../actions/repos';
import { updateSettings } from '../actions/settings';
import { settings } from '../state';

const DAYS = 30;

/** Unused managed clones, with a one-click cleanup and an opt-in to do it automatically. */
export function CleanupClones() {
  const [unused, setUnused] = useState<Array<{ repoId: string; name: string }>>([]);
  const [busy, setBusy] = useState(false);
  const refresh = (): void => { unusedClones(DAYS).then(setUnused, reportError); };
  useEffect(refresh, []);
  const run = async (): Promise<void> => {
    setBusy(true);
    try { await cleanUpClones(DAYS); refresh(); } catch (err) { reportError(err); } finally { setBusy(false); }
  };
  return (
    <div class="stack" style={{ gap: '8px', marginTop: '10px' }}>
      {unused.length > 0 && (
        <div class="confirm">
          <p style={{ margin: 0 }}>{unused.length} clone{unused.length === 1 ? '' : 's'} not used in {DAYS}+ days: {unused.map((u) => u.name).join(', ')}</p>
          <div class="row"><button class="btn btn-danger btn-sm" disabled={busy} onClick={() => void run()}>{busy ? 'Cleaning up…' : 'Clean up'}</button></div>
        </div>
      )}
      <label class="check">
        <input type="checkbox" checked={settings.value.autoCleanup} onChange={(e) => { const on = e.currentTarget.checked; updateSettings((s) => ({ ...s, autoCleanup: on })); }} />
        <span>Automatically delete clones not used in {DAYS} days</span>
      </label>
    </div>
  );
}
