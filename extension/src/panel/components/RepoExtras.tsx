import { useState } from 'preact/hooks';
import type { RepoRecord, RepoStatus } from '@tracely/shared';
import { reportError } from '../actions/errors';
import { deepenHistory, linkWorkingCopy } from '../actions/repos';
import { toErrorPayload } from '../api';

const MAX_DEPTH = 500;

/** Shallow-clone history: how much is fetched, and a way to fetch more for change review and blame. */
export function HistoryRow({ status }: { readonly status: RepoStatus | null }) {
  const [busy, setBusy] = useState(false);
  if (!status?.cloned || status.depth === undefined) return null;
  const more = async (): Promise<void> => {
    setBusy(true);
    try { await deepenHistory(); } catch (err) { reportError(err); } finally { setBusy(false); }
  };
  return (
    <div class="row small">
      <span class="muted">{status.pinned ? 'Pinned to this commit' : `History: ${status.depth} commit${status.depth === 1 ? '' : 's'}`}</span>
      <span class="spacer" />
      {!status.pinned && status.depth < MAX_DEPTH && <button class="btn-link" disabled={busy} onClick={() => void more()}>{busy ? 'Fetching…' : 'Fetch more history'}</button>}
    </div>
  );
}

/** Links the user's own checkout so its uncommitted edits can be analyzed; Tracely only reads it. */
export function WorkingCopyLink({ repo }: { readonly repo: RepoRecord }) {
  const [path, setPath] = useState('');
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (repo.source !== 'clone') return null;
  const save = async (value: string | null): Promise<void> => {
    setError(null);
    try {
      await linkWorkingCopy(value);
      setEditing(false);
    } catch (err) {
      setError(toErrorPayload(err).message);
    }
  };
  if (repo.localPath && !editing) {
    return (
      <div class="row small">
        <span class="muted truncate" title={repo.localPath}>Working copy: <span class="mono">{repo.localPath}</span></span>
        <span class="spacer" />
        <button class="btn-link" onClick={() => void save(null)}>Unlink</button>
      </div>
    );
  }
  if (!editing) return <button class="btn-link small" onClick={() => setEditing(true)}>Link your working copy to analyze uncommitted changes</button>;
  return (
    <form class="stack" style={{ gap: '6px' }} onSubmit={(e) => { e.preventDefault(); void save(path.trim()); }}>
      <div class="row">
        <input class="input mono" aria-label="Working copy path" placeholder="/Users/you/code/shop" value={path} onInput={(e) => setPath(e.currentTarget.value)} />
        <button class="btn btn-sm" type="submit" disabled={!path.trim()}>Link</button>
      </div>
      {error && <p class="field-error">{error}</p>}
    </form>
  );
}
