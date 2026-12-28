import { useState } from 'preact/hooks';
import type { RepoRecord, RepoStatus } from '@tracely/shared';
import { reportError } from '../actions/errors';
import { deepenHistory, linkWorkingCopy, pickFolder, setDiskPath } from '../actions/repos';
import { toErrorPayload } from '../api';
import { folderName } from '../links';
import { settings } from '../state';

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

/** Links the user's own checkout so its uncommitted edits can be analyzed. It changes only when a fix is applied. */
export function WorkingCopyLink({ repo }: { readonly repo: RepoRecord }) {
  const [error, setError] = useState<string | null>(null);
  if (repo.source !== 'clone') return null;
  const act = async (work: () => Promise<void>): Promise<void> => {
    setError(null);
    try { await work(); } catch (err) { setError(toErrorPayload(err).message); }
  };
  const link = async (): Promise<void> => {
    const path = await pickFolder();
    if (path) await linkWorkingCopy(path);
  };
  return (
    <>
      {repo.localPath ? (
        <div class="row small">
          <span class="muted truncate">Working copy: <span class="mono">{folderName(repo.localPath)}</span></span>
          <span class="spacer" />
          <button class="btn-link" onClick={() => void act(() => linkWorkingCopy(null))}>Unlink</button>
        </div>
      ) : <button class="btn-link small" onClick={() => void act(link)}>Link your working copy to analyze uncommitted changes…</button>}
      {error && <p class="field-error" role="alert">{error}</p>}
    </>
  );
}

/** Chrome never says where a picked folder is, so "Open in editor" needs the path from the user. */
export function DiskPath({ repo }: { readonly repo: RepoRecord }) {
  const saved = settings.value.diskPaths[repo.repoId] ?? '';
  const [editing, setEditing] = useState(false);
  const [path, setPath] = useState(saved);
  const save = (e: Event): void => {
    e.preventDefault();
    setDiskPath(repo.repoId, path.trim());
    setEditing(false);
  };
  if (!editing) {
    return (
      <div class="row small">
        {saved && <span class="muted truncate" title={saved}>Opens in editor from: <span class="mono">{saved}</span></span>}
        {saved && <span class="spacer" />}
        <button class="btn-link" onClick={() => { setPath(saved); setEditing(true); }}>{saved ? 'Change' : 'Set the folder path to open findings in your editor'}</button>
      </div>
    );
  }
  return (
    <form class="stack" style={{ gap: '6px' }} onSubmit={save}>
      <label class="field"><span>Full path of this repository on your computer</span>
        <input class="input mono" spellcheck={false} placeholder="/Users/you/code/shop" value={path} onInput={(e) => setPath(e.currentTarget.value)} />
      </label>
      <div class="row">
        <button class="btn btn-sm" type="submit">Save</button>
        <button class="btn btn-sm" type="button" onClick={() => setEditing(false)}>Cancel</button>
      </div>
    </form>
  );
}
