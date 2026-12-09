import { useState } from 'preact/hooks';
import { toErrorPayload } from '../api';
import { unlockVault } from '../actions/vault';
import { notice, vault } from '../state';

/** Shown while a passphrase-protected vault is locked: nothing that needs a key or token can run until it opens. */
export function UnlockBar() {
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!vault.value?.locked) return null;
  const submit = async (e: Event): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await unlockVault(passphrase);
      setPassphrase('');
      if (notice.value?.code === 'VAULT_LOCKED') notice.value = null;
    } catch (err) {
      setError(toErrorPayload(err).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form class="notice-bar" onSubmit={(e) => void submit(e)} aria-label="Unlock saved keys">
      <div class="stack" style={{ flex: 1, gap: '6px' }}>
        <strong>Saved keys and tokens are locked</strong>
        <div class="row">
          <input class="input" type="password" autocomplete="current-password" aria-label="Passphrase" placeholder="Passphrase"
            value={passphrase} onInput={(e) => setPassphrase(e.currentTarget.value)} />
          <button class="btn btn-primary btn-sm" type="submit" disabled={busy || !passphrase}>{busy ? 'Unlocking…' : 'Unlock'}</button>
        </div>
        {error && <p class="field-error" role="alert">{error}</p>}
      </div>
    </form>
  );
}
