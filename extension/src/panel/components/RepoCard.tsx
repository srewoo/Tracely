import { useState } from 'preact/hooks';
import type { RepoRecord, RepoStatus } from '@tracely/shared';
import { reportError } from '../actions/errors';
import { deleteRepo, refreshClone } from '../actions/repos';
import { formatBytes, sha7, timeAgo } from '../format';
import { HistoryRow, WorkingCopyLink } from './RepoExtras';

function commitText(repo: RepoRecord, status: RepoStatus | null): string {
  if (!status) return 'checking…';
  if (status.sha) return sha7(status.sha);
  return repo.source === 'clone' ? 'cloned on first analysis' : '—';
}

function DeleteClone({ repo, status }: { readonly repo: RepoRecord; readonly status: RepoStatus | null }) {
  const [confirming, setConfirming] = useState(false);
  const size = status?.cloned ? ` (${formatBytes(status.sizeBytes)})` : '';
  if (!confirming) return <button class="btn btn-ghost btn-sm" onClick={() => setConfirming(true)}>Delete clone</button>;
  return (
    <div class="confirm" style={{ width: '100%' }}>
      <p style={{ margin: 0 }}>Delete Tracely's copy of {repo.name}{size} and its connection? Your past analyses stay in the list.</p>
      <div class="row">
        <button class="btn btn-danger btn-sm" onClick={() => void deleteRepo(repo.repoId).catch(reportError)}>Delete clone</button>
        <button class="btn btn-sm" onClick={() => setConfirming(false)}>Cancel</button>
      </div>
    </div>
  );
}

export function RepoCard({ repo, status }: { readonly repo: RepoRecord; readonly status: RepoStatus | null }) {
  const [busy, setBusy] = useState(false);
  const isClone = repo.source === 'clone';
  const refresh = async (): Promise<void> => {
    setBusy(true);
    try {
      await refreshClone();
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section class="card" aria-label={`Repository ${repo.name}`}>
      <div class="row">
        <strong>{repo.name}</strong>
        <span class="spacer" />
        <span class="chip">{isClone ? 'Managed clone' : 'Local folder'}</span>
      </div>
      <dl class="kv small">
        <dt>Ref</dt><dd class="mono">{status?.ref ?? repo.ref ?? 'default branch'}</dd>
        <dt>Commit</dt><dd class="mono">{commitText(repo, status)}</dd>
        {isClone && <><dt>Size</dt><dd>{status?.cloned ? formatBytes(status.sizeBytes) : '—'}</dd></>}
        {isClone && <><dt>Updated</dt><dd>{status?.updatedAt ? timeAgo(status.updatedAt) : '—'}</dd></>}
        <dt>{isClone ? 'Remote' : 'Path'}</dt><dd class="mono truncate" title={repo.url ?? repo.path}>{repo.url ?? repo.path}</dd>
      </dl>
      {status?.fresh === false && <p class="notice" style={{ marginBottom: '8px' }}>The remote branch has moved. The next analysis refreshes automatically.</p>}
      <div class="stack" style={{ gap: '6px', marginBottom: '8px' }}>
        <HistoryRow status={status} />
        <WorkingCopyLink repo={repo} />
      </div>
      {isClone && (
        <div class="row" style={{ flexWrap: 'wrap' }}>
          {status?.cloned && <button class="btn btn-sm" disabled={busy} onClick={() => void refresh()}>{busy ? 'Refreshing…' : 'Refresh clone'}</button>}
          <span class="spacer" />
          <DeleteClone repo={repo} status={status} />
        </div>
      )}
    </section>
  );
}
