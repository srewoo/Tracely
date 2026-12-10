import { useState } from 'preact/hooks';
import type { ErrorPayload, Finding, RepoRecord, Run, TestDraft, TestPlan, TestResult } from '@tracely/shared';
import { recordConsent } from '../actions/settings';
import { draftTest, planTest, runTest } from '../actions/verify';
import { toErrorPayload } from '../api';
import { repoMap, settings } from '../state';
import { ErrorPanel } from './ErrorPanel';
import { Locality, needsConsent } from './Locality';

/** Tests whose imports or names point at this finding's evidence files. */
function relatedTests(finding: Finding): string[] {
  const state = repoMap.value;
  if (state.state !== 'ready') return [];
  const files = new Set(finding.evidence.map((e) => e.file));
  return state.map.tests.filter((t) => t.covers.some((c) => files.has(c))).map((t) => t.test);
}

function TestRunner({ repo, run, finding, file }: { readonly repo: RepoRecord; readonly run: Run; readonly finding: Finding; readonly file: string }) {
  const [plan, setPlan] = useState<TestPlan | null>(null);
  const [result, setResult] = useState<TestResult | null>(null);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (err) { setError(toErrorPayload(err)); } finally { setBusy(false); }
  };
  return (
    <li class="test-row">
      <div class="row"><span class="mono small truncate" style={{ flex: 1 }}>{file}</span>
        {!plan && <button class="btn btn-sm" disabled={busy} onClick={() => void act(async () => setPlan(await planTest(repo, file)))}>Run…</button>}
      </div>
      {plan && !result && (
        <div class="confirm-run">
          <p class="small" style={{ margin: 0 }}>Tracely will run this command. It executes code from the repository with your user's permissions. API keys, tokens, and cloud credentials in the environment are removed first.</p>
          <pre class="code runtime"><code>{plan.display}</code></pre>
          <p class="small muted mono" style={{ margin: 0 }}>in {plan.cwd}</p>
          <div class="row">
            <button class="btn btn-primary btn-sm" disabled={busy} onClick={() => void act(async () => setResult(await runTest(repo, file, { runId: run.runId, findingId: finding.id })))}>{busy ? 'Running…' : 'Run test'}</button>
            <button class="btn btn-sm" disabled={busy} onClick={() => setPlan(null)}>Cancel</button>
          </div>
        </div>
      )}
      {result && (
        <details class={`test-result status-${result.status}`} open={result.status !== 'passed'}>
          <summary>{result.status === 'passed' ? 'Passed' : result.status === 'failed' ? 'Failed' : 'Could not run'} · {(result.durationMs / 1000).toFixed(1)} s</summary>
          <pre class="code runtime"><code>{result.output.split('\n').slice(-40).join('\n') || '(no output)'}</code></pre>
          {result.status === 'error' && <p class="small muted">Check that the project's dependencies are installed in {result.cwd}.</p>}
        </details>
      )}
      {error && <ErrorPanel error={error} />}
    </li>
  );
}

function DraftTest({ repo, run, finding }: { readonly repo: RepoRecord; readonly run: Run; readonly finding: Finding }) {
  const [draft, setDraft] = useState<TestDraft | null>(null);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const [busy, setBusy] = useState(false);
  // Drafting sends the finding's code to the model, so a remote provider needs the same consent as an analysis, asked here.
  const [consent, setConsent] = useState(false);
  const choice = settings.value.defaultModel;
  const blocked = needsConsent(repo, choice, consent);
  const make = async (): Promise<void> => {
    if (!choice || blocked) return;
    setBusy(true);
    setError(null);
    try {
      if (consent) recordConsent(repo.repoId, choice.provider);
      setDraft(await draftTest(repo, run.runId, finding.id, choice));
    } catch (err) { setError(toErrorPayload(err)); } finally { setBusy(false); }
  };
  return (
    <div class="stack" style={{ gap: '6px' }}>
      {!draft && <Locality repo={repo} choice={choice} consent={consent} onConsent={setConsent} />}
      {!draft && <button class="btn btn-sm" disabled={busy || !choice || blocked} onClick={() => void make()}>{busy ? 'Drafting…' : 'Draft a failing test'}</button>}
      {draft && (
        <>
          <p class="small" style={{ margin: 0 }}><span class="mono">{draft.path}</span> · {draft.explanation}</p>
          <pre class="code runtime"><code>{draft.code}</code></pre>
          <div class="row">
            <button class="btn btn-sm" onClick={() => void navigator.clipboard.writeText(draft.code)}>Copy test</button>
            <span class="small muted">A draft only. Tracely never writes it to your repository.</span>
          </div>
        </>
      )}
      {error && <ErrorPanel error={error} />}
    </div>
  );
}

export function VerificationBlock({ run, finding, repo }: { readonly run: Run; readonly finding: Finding; readonly repo: RepoRecord | undefined }) {
  const tests = relatedTests(finding);
  return (
    <section class="block">
      <h3>How to verify</h3>
      <p>{finding.verify}</p>
      {(finding.tests?.length ?? 0) > 0 && (
        <ul class="plain-list small">
          {finding.tests?.map((t, i) => <li key={i}><span class={`status-${t.status}`}>{t.status}</span> · <span class="mono">{t.file}</span></li>)}
        </ul>
      )}
      {repo && tests.length > 0 && <ul class="plain-list">{tests.map((t) => <TestRunner key={t} repo={repo} run={run} finding={finding} file={t} />)}</ul>}
      {repo && tests.length === 0 && <p class="small muted">No existing test covers these files.</p>}
      {repo && <DraftTest repo={repo} run={run} finding={finding} />}
    </section>
  );
}
