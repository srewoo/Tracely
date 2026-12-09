import { useState } from 'preact/hooks';
import { toErrorPayload } from '../../api';
import { lockVault, removePassphrase, setPassphrase } from '../../actions/vault';
import { reportError } from '../../actions/errors';
import { Section } from '../../components/Section';
import { vault } from '../../state';

const MIN_LENGTH = 12;

function PassphraseForm({ changing, onDone }: { readonly changing: boolean; readonly onDone: () => void }) {
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = first.length > 0 && first.length < MIN_LENGTH ? `Use at least ${MIN_LENGTH} characters.`
    : second.length > 0 && second !== first ? "The two entries don't match." : null;
  const submit = async (e: Event): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await setPassphrase(first);
      onDone();
    } catch (err) {
      setError(toErrorPayload(err).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form class="stack" style={{ gap: '8px' }} onSubmit={(e) => void submit(e)}>
      <input class="input" type="password" autocomplete="new-password" aria-label={changing ? 'New passphrase' : 'Passphrase'}
        placeholder={changing ? 'New passphrase' : 'Passphrase'} value={first} onInput={(e) => setFirst(e.currentTarget.value)} />
      <input class="input" type="password" autocomplete="new-password" aria-label="Repeat passphrase" placeholder="Repeat passphrase"
        value={second} onInput={(e) => setSecond(e.currentTarget.value)} />
      {(problem ?? error) && <p class="field-error" role="alert">{problem ?? error}</p>}
      <p class="small muted" style={{ margin: 0 }}>There is no recovery: if you forget it, clear the saved keys and add them again.</p>
      <div class="row">
        <button class="btn btn-primary btn-sm" type="submit" disabled={busy || problem !== null || first.length < MIN_LENGTH || first !== second}>
          {busy ? 'Encrypting…' : changing ? 'Change passphrase' : 'Set passphrase'}
        </button>
        <button class="btn btn-sm" type="button" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

export function SecurityPage() {
  const [editing, setEditing] = useState(false);
  const status = vault.value;
  const isProtected = status?.protected ?? false;
  return (
    <Section
      title="Passphrase"
      hint={isProtected
        ? 'Saved keys and tokens are sealed under your passphrase. They unlock for this browser session only, and lock again when Chrome quits.'
        : 'Without a passphrase, saved keys are sealed under a key this browser keeps, so anyone with a copy of this browser profile could use them. A passphrase closes that gap; you enter it once per browser session.'}
    >
      <p class={`small provider-status status-${isProtected ? 'ready' : 'unset'}`} role="status">
        <span class="status-dot" aria-hidden="true" />
        {isProtected ? (status?.locked ? 'Protected · locked' : 'Protected · unlocked') : 'Not protected by a passphrase'}
      </p>
      {editing ? <PassphraseForm changing={isProtected} onDone={() => setEditing(false)} /> : (
        <div class="row">
          <span class="spacer" />
          {isProtected && !status?.locked && <button class="btn btn-ghost btn-sm" onClick={() => void removePassphrase().catch(reportError)}>Remove passphrase</button>}
          {isProtected && !status?.locked && <button class="btn btn-sm" onClick={() => void lockVault().catch(reportError)}>Lock now</button>}
          {!status?.locked && <button class="btn btn-sm" onClick={() => setEditing(true)}>{isProtected ? 'Change passphrase' : 'Set a passphrase'}</button>}
        </div>
      )}
    </Section>
  );
}
