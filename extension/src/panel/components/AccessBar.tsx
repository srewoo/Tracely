import { useState } from 'preact/hooks';
import { accessText, requestAccess } from '../access';
import { reportError } from '../actions/errors';
import { accessNeeded } from '../state';

/** Chrome only shows its permission prompts after a click, so work that lacked one waits here. */
export function AccessBar({ onGranted }: { readonly onGranted: () => void }) {
  const [busy, setBusy] = useState(false);
  const needed = accessNeeded.value;
  if (!needed) return null;
  const allow = async (): Promise<void> => {
    setBusy(true);
    try {
      if (!(await requestAccess(needed))) return;
      accessNeeded.value = null;
      onGranted();
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section class="notice-bar" aria-label="Permission needed">
      <div style={{ flex: 1 }}>
        <strong>Allow Tracely to {accessText(needed)}</strong>
        <div class="small muted">Chrome will ask you to confirm.</div>
      </div>
      <button class="btn btn-primary btn-sm" disabled={busy} onClick={() => void allow()}>Allow access</button>
      <button class="btn btn-ghost btn-sm" onClick={() => { accessNeeded.value = null; }}>Not now</button>
    </section>
  );
}
