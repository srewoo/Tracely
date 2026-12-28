import { useState } from 'preact/hooks';
import type { RepoRecord, RepoStatus } from '@tracely/shared';
import { reportError } from '../actions/errors';
import { refreshClone } from '../actions/repos';
import { formatBytes, sha7, timeAgo } from '../format';
import { DiskPath, HistoryRow, WorkingCopyLink } from './RepoExtras';

function commitText(repo: RepoRecord, status: RepoStatus | null): string {
  if (!status) return 'checking…';
  if (status.sha) return sha7(status.sha);
  return repo.source === 'clone' ? 'cloned on first analysis' : '—';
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
  const facts = [
    `${status?.ref ?? repo.ref ?? 'default branch'} · ${commitText(repo, status)}`,
    ...(isClone && status?.cloned ? [formatBytes(status.sizeBytes)] : []),
    ...(isClone && status?.updatedAt ? [`updated ${timeAgo(status.updatedAt)}`] : []),
  ];
  // Everyday facts on one line; upkeep (history depth, working copy, refresh) sits under Manage.
  // Deleting a clone lives in Settings > Repositories.
  return (
    <section class="card" aria-label={`Repository ${repo.name}`}>
      <div class="row">
        <strong class="truncate">{repo.name}</strong>
        <span class="spacer" />
        <span class="chip">{isClone ? 'Managed clone' : 'Local folder'}</span>
      </div>
      <p class="small muted mono" style={{ margin: '6px 0 0' }}>{facts.join(' · ')}</p>
      {repo.url && <p class="small muted mono truncate" style={{ margin: '2px 0 0' }} title={repo.url}>{repo.url}</p>}
      {status?.fresh === false && <p class="notice" style={{ marginTop: '8px' }}>The remote branch has moved. The next analysis refreshes automatically.</p>}
      <details class="manage">
        <summary class="small muted">Manage</summary>
        <div class="stack" style={{ gap: '6px', marginTop: '6px' }}>
          <HistoryRow status={status} />
          <WorkingCopyLink repo={repo} />
          <DiskPath key={repo.repoId} repo={repo} />
          {isClone && status?.cloned && (
            <div class="row">
              <button class="btn btn-sm" disabled={busy} onClick={() => void refresh()}>{busy ? 'Refreshing…' : 'Refresh clone'}</button>
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
