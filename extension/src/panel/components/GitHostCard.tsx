import { useState } from 'preact/hooks';
import type { GitHostKind } from '@tracely/shared';
import { GIT_HOST_LABELS, hostOf, removeGitToken, saveGitToken, setGitLabHost } from '../actions/git';
import { reportError } from '../actions/errors';
import { toErrorPayload } from '../api';
import { settings, vault } from '../state';

const SCOPES: Readonly<Record<GitHostKind, string>> = {
  github: 'Create a fine-grained token at github.com → Settings → Developer settings, with read-only Contents access.',
  gitlab: 'Create a personal access token with the read_repository and read_user scopes.',
  bitbucket: 'Create a repository, project, or workspace access token with the Repositories: Read scope (Bitbucket Cloud).',
};

const PLACEHOLDERS: Readonly<Record<GitHostKind, string>> = { github: 'github_pat_…', gitlab: 'glpat-…', bitbucket: 'ATCTT…' };

function TokenForm({ kind, onDone }: { readonly kind: GitHostKind; readonly onDone: () => void }) {
  const [secret, setSecret] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: Event): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await saveGitToken(kind, secret.trim());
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
      <div class="row">
        <input class="input mono" aria-label={`${GIT_HOST_LABELS[kind]} token`} type={show ? 'text' : 'password'} autocomplete="off"
          spellcheck={false} placeholder={PLACEHOLDERS[kind]} value={secret} onInput={(e) => setSecret(e.currentTarget.value)} />
        <button type="button" class="btn btn-sm" aria-pressed={show} onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>
      </div>
      <p class="small muted" style={{ margin: 0 }}>{SCOPES[kind]} Stored encrypted in this browser and never synced.</p>
      {error && <p class="field-error" role="alert">{error}</p>}
      <div class="row">
        <button class="btn btn-primary btn-sm" type="submit" disabled={busy || !secret.trim()}>{busy ? 'Checking…' : 'Save and check'}</button>
        <button class="btn btn-sm" type="button" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function GitLabHost() {
  const [host, setHost] = useState(settings.value.git.gitlab.host);
  const valid = /^[a-z0-9.-]+(:\d+)?$/i.test(host.trim());
  return (
    <div class="row">
      <input class="input mono" aria-label="GitLab host" spellcheck={false} aria-invalid={!valid} value={host} onInput={(e) => setHost(e.currentTarget.value)} />
      <button class="btn btn-sm" disabled={!valid || host.trim() === settings.value.git.gitlab.host} onClick={() => setGitLabHost(host.trim().toLowerCase())}>Save</button>
    </div>
  );
}

export function GitHostCard({ kind }: { readonly kind: GitHostKind }) {
  const [editing, setEditing] = useState(false);
  const config = settings.value.git[kind];
  const credential = vault.value?.credentials.find((c) => c.id === config.credentialId);
  const host = hostOf(kind);
  return (
    <article class="card provider" aria-label={GIT_HOST_LABELS[kind]}>
      <div class="row">
        <strong>{GIT_HOST_LABELS[kind]}</strong>
        <span class="spacer" />
        <span class="small muted mono">{host}</span>
      </div>
      <p class={`small provider-status status-${credential ? 'ready' : 'unset'}`} role="status">
        <span class="status-dot" aria-hidden="true" />
        {credential ? `Connected${config.account ? ` as ${config.account}` : ''}` : 'No token · public repositories only'}
      </p>
      {kind === 'gitlab' && <GitLabHost />}
      {!editing ? (
        <div class="row">
          {credential && <span class="small muted mono">Token ···{credential.last4}</span>}
          <span class="spacer" />
          {credential && <button class="btn btn-ghost btn-sm" onClick={() => void removeGitToken(kind).catch(reportError)}>Remove</button>}
          <button class="btn btn-sm" onClick={() => setEditing(true)}>{credential ? 'Replace token' : 'Add token'}</button>
        </div>
      ) : <TokenForm kind={kind} onDone={() => setEditing(false)} />}
    </article>
  );
}
