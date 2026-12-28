import { useState } from 'preact/hooks';
import type { ErrorPayload, Finding, FixDraft, RepoRecord, Run } from '@tracely/shared';
import { draftFix } from '../actions/fix';
import { recordConsent } from '../actions/settings';
import { toErrorPayload } from '../api';
import { downloadText } from '../markdown';
import { settings } from '../state';
import { AppliedNote, ApplyFix } from './ApplyFix';
import { DiffView } from './DiffView';
import { ErrorPanel } from './ErrorPanel';
import { Locality, needsConsent } from './Locality';

function Loading() {
  return (
    <div role="status">
      <p class="small muted" style={{ margin: '0 0 6px' }}>Drafting a fix…</p>
      {['45%', '90%', '75%', '85%'].map((width) => <div key={width} class="skeleton skeleton-line" style={{ width }} aria-hidden="true" />)}
    </div>
  );
}

function Drafted({ repo, run, finding, draft }: { readonly repo: RepoRecord; readonly run: Run; readonly finding: Finding; readonly draft: FixDraft }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(draft.diff);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (err) { setError(toErrorPayload(err)); }
  };
  const save = (): void => downloadText(`tracely-fix-${finding.id.replace(/[^\w-]/g, '_')}.patch`, draft.diff, 'text/x-diff');
  return (
    <>
      <p>{draft.explanation}</p>
      <DiffView diff={draft.diff} />
      <p class="small muted">Drafted by <span class="mono">{draft.model}</span> and not tested.</p>
      <div class="row" style={{ flexWrap: 'wrap' }}>
        <button class="btn btn-sm" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy patch'}</button>
        <button class="btn btn-sm" onClick={save}>Save as .patch</button>
      </div>
      {error && <ErrorPanel error={error} />}
      <ApplyFix repo={repo} runId={run.runId} findingId={finding.id} draft={draft} />
    </>
  );
}

/** Drafts a fix for one finding. Drafting writes nothing to the repository. */
export function FixBlock({ run, finding, repo }: { readonly run: Run; readonly finding: Finding; readonly repo: RepoRecord }) {
  const [draft, setDraft] = useState<FixDraft | null>(null);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const choice = settings.value.defaultModel;
  const blocked = needsConsent(repo, choice, consent);
  const make = async (): Promise<void> => {
    if (!choice || blocked) return;
    setBusy(true);
    setError(null);
    try {
      if (consent) recordConsent(repo.repoId, choice.provider);
      setDraft(await draftFix(repo, run.runId, finding.id, choice));
    } catch (err) {
      setError(toErrorPayload(err));
    } finally { setBusy(false); }
  };
  return (
    <section class="block">
      <h3>Fix</h3>
      <div class="stack" style={{ gap: '6px' }}>
        {!draft && finding.fixApplied && <AppliedNote applied={finding.fixApplied} />}
        {!draft && <Locality repo={repo} choice={choice} consent={consent} onConsent={setConsent} />}
        {!draft && !busy && (
          <div class="row"><button class="btn btn-sm" disabled={!choice || blocked} onClick={() => void make()}>Draft a fix</button></div>
        )}
        {!draft && !choice && <p class="small muted">Choose a default model in Settings to draft a fix.</p>}
        {busy && <Loading />}
        {draft && <Drafted repo={repo} run={run} finding={finding} draft={draft} />}
        {error && <ErrorPanel error={error} />}
      </div>
    </section>
  );
}
