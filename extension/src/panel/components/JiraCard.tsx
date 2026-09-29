import { useState } from 'preact/hooks';
import { removeJira, saveJira } from '../actions/jira';
import { reportError } from '../actions/errors';
import { toErrorPayload } from '../api';
import { settings, vault } from '../state';

const SITE = /^[a-z0-9.-]+(:\d+)?$/i;
const siteOf = (raw: string): string => raw.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();

function JiraForm({ onDone }: { readonly onDone: () => void }) {
  const [site, setSite] = useState(settings.value.jira.site ?? '');
  const [email, setEmail] = useState(settings.value.jira.email ?? '');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const host = siteOf(site);
  const submit = async (e: Event): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await saveJira(host, email.trim(), secret.trim());
      setSecret('');
      onDone();
    } catch (err) {
      setError(toErrorPayload(err).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form class="stack" style={{ gap: '8px' }} onSubmit={(e) => void submit(e)}>
      <input class="input mono" aria-label="Jira site" spellcheck={false} placeholder="acme.atlassian.net" value={site} onInput={(e) => setSite(e.currentTarget.value)} />
      <input class="input" aria-label="Jira account email" type="email" autocomplete="off" placeholder="you@company.com (leave empty for a Data Center token)" value={email} onInput={(e) => setEmail(e.currentTarget.value)} />
      <input class="input mono" aria-label="Jira API token" type="password" autocomplete="off" spellcheck={false} placeholder="API token" value={secret} onInput={(e) => setSecret(e.currentTarget.value)} />
      <p class="small muted" style={{ margin: 0 }}>
        Jira Cloud: create an API token at id.atlassian.com → Security. Data Center: use a personal access token and leave the email empty.
        Stored encrypted in this browser and never synced. Tracely only creates an issue when you click Create.
      </p>
      {error && <p class="field-error" role="alert">{error}</p>}
      <div class="row">
        <button class="btn btn-primary btn-sm" type="submit" disabled={busy || !SITE.test(host) || !secret.trim()}>{busy ? 'Checking…' : 'Save and check'}</button>
        <button class="btn btn-sm" type="button" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

export function JiraCard() {
  const [editing, setEditing] = useState(false);
  const jira = settings.value.jira;
  const credential = vault.value?.credentials.find((c) => c.id === jira.credentialId);
  return (
    <article class="card provider" aria-label="Jira">
      <div class="row">
        <strong>Jira</strong>
        <span class="spacer" />
        {jira.site && <span class="small muted mono">{jira.site}</span>}
      </div>
      <p class={`small provider-status status-${credential ? 'ready' : 'unset'}`} role="status">
        <span class="status-dot" aria-hidden="true" />
        {credential ? `Connected${jira.account ? ` as ${jira.account}` : ''}` : 'Not connected · findings can still be copied for Jira'}
      </p>
      {!editing ? (
        <div class="row">
          {credential && <span class="small muted mono">Token ···{credential.last4}</span>}
          <span class="spacer" />
          {credential && <button class="btn btn-ghost btn-sm" onClick={() => void removeJira().catch(reportError)}>Remove</button>}
          <button class="btn btn-sm" onClick={() => setEditing(true)}>{credential ? 'Replace token' : 'Connect Jira'}</button>
        </div>
      ) : <JiraForm onDone={() => setEditing(false)} />}
    </article>
  );
}
