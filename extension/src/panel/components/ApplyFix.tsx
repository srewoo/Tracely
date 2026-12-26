import { useState } from 'preact/hooks';
import type { ErrorPayload, FixApplied, FixDraft, RepoRecord } from '@tracely/shared';
import { applyFix } from '../actions/fix';
import { toErrorPayload } from '../api';
import { ErrorPanel } from './ErrorPanel';

export function AppliedNote({ applied, repo }: { readonly applied: FixApplied; readonly repo: RepoRecord }) {
  const showTests = (): void => { document.getElementById('verify-block')?.scrollIntoView({ block: 'start' }); };
  return (
    <div class="stack" style={{ gap: '6px' }} role="status">
      <p class="small" style={{ margin: 0 }}>Fix applied to <span class="mono">{applied.path}</span>. Review it with <code>git diff</code>.</p>
      {repo.source === 'folder'
        ? <div class="row"><button class="btn btn-sm" onClick={showTests}>Run tests</button></div>
        : <p class="small muted" style={{ margin: 0 }}>Run your tests there. Tracely's Run tests uses its own clone, which doesn't have this change.</p>}
    </div>
  );
}

/** Offered only for the user's own checkout. Nothing is written until "Apply patch" in the confirm step. */
export function ApplyFix({ repo, runId, findingId, draft }: { readonly repo: RepoRecord; readonly runId: string; readonly findingId: string; readonly draft: FixDraft }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [applied, setApplied] = useState<FixApplied | null>(null);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const target = repo.source === 'folder' ? repo.path : repo.localPath;
  if (!target) return <p class="small muted" style={{ margin: 0 }}>To apply from here, link your working copy on the repository card.</p>;
  if (applied) return <AppliedNote applied={applied} repo={repo} />;
  const apply = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try { setApplied(await applyFix(runId, findingId, draft.id)); } catch (err) { setError(toErrorPayload(err)); } finally { setBusy(false); }
  };
  return (
    <div class="stack" style={{ gap: '6px' }}>
      {!confirming && <div class="row"><button class="btn btn-sm" onClick={() => setConfirming(true)}>Apply to working copy…</button></div>}
      {confirming && (
        <div class="confirm-run">
          <p class="small" style={{ margin: 0 }}>Tracely will change these files in <span class="mono">{target}</span>. Nothing is committed or staged.</p>
          <ul class="plain-list small">{draft.files.map((f) => <li key={f} class="mono">{f}</li>)}</ul>
          <div class="row">
            <button class="btn btn-sm" disabled={busy} onClick={() => void apply()}>{busy ? 'Applying…' : 'Apply patch'}</button>
            <button class="btn btn-sm" disabled={busy} onClick={() => { setConfirming(false); setError(null); }}>Cancel</button>
          </div>
        </div>
      )}
      {error && <ErrorPanel error={error} />}
    </div>
  );
}
