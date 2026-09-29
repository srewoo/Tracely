import { useEffect, useState } from 'preact/hooks';
import type { RepoRecord, Run } from '@tracely/shared';
import { ErrorPanel } from '../components/ErrorPanel';
import { EvidenceFigure } from '../components/Excerpt';
import { editorLink } from '../editor';
import { FindingCard } from '../components/FindingCard';
import { FindingFilters, NO_FILTER, filterFindings, languagesIn, type Filter } from '../components/FindingFilters';
import { downloadText, remoteOf, runToJson, runToMarkdown, sourceLinker } from '../markdown';
import { StageList } from '../components/StageList';
import { coverageText, timeAgo, verificationText } from '../format';
import { isTyping } from '../hooks';
import { activeRun, activeRunId, connectOpen, openFinding, repos, runs, settings, sheetOpen } from '../state';
import { FindingDetail } from './FindingDetail';

function useFindingKeys(count: number, focus: number, setFocus: (i: number) => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (isTyping(e) || sheetOpen.value || connectOpen.value || count === 0) return;
      if (e.key === 'j' || e.key === 'k') {
        e.preventDefault();
        const next = Math.max(0, Math.min(count - 1, focus + (e.key === 'j' ? 1 : -1)));
        setFocus(next);
        document.querySelector<HTMLElement>(`[data-finding-index="${next}"]`)?.focus();
      } else if (e.key === 'o') {
        document.querySelector<HTMLAnchorElement>(`[data-finding-index="${focus}"] a[data-editor-link]`)?.click();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [count, focus, setFocus]);
}

function RunHeader({ run }: { readonly run: Run }) {
  const all = runs.value;
  return (
    <div class="pinned">
      <div class="row">
        <span class="label">{run.kind === 'static' ? 'Static checks' : 'Investigating'}</span>
        <span class="spacer" />
        {all.length > 1 && (
          <select class="input" aria-label="Choose an analysis" style={{ width: 'auto', minHeight: '26px', padding: '0 6px', fontSize: '12px' }}
            value={run.runId} onChange={(e) => { activeRunId.value = e.currentTarget.value; }}>
            {all.map((r) => <option key={r.runId} value={r.runId}>{r.kind === 'static' ? '◇ ' : ''}{timeAgo(r.startedAt)} · {r.symptom.slice(0, 40)}</option>)}
          </select>
        )}
      </div>
      <p>{run.symptom}</p>
      {run.status === 'done' && (
        <div class="row small" style={{ marginTop: '8px', flexWrap: 'wrap' }}>
          {(run.resolved?.length ?? 0) > 0 && (
            <span class="muted" title={run.resolved?.map((r) => r.title).join('\n')}>
              {run.resolved?.length} finding{run.resolved?.length === 1 ? '' : 's'} from the last run no longer appear
            </span>
          )}
          <span class="spacer" />
          <button class="btn btn-ghost btn-sm" onClick={() => exportRun(run, 'md')}>Export Markdown</button>
          <button class="btn btn-ghost btn-sm" onClick={() => exportRun(run, 'json')}>Export JSON</button>
        </div>
      )}
    </div>
  );
}

function exportRun(run: Run, format: 'md' | 'json'): void {
  const repo = (repos.value ?? []).find((r) => r.repoId === run.repoId);
  const name = `tracely-${repo?.name ?? 'report'}-${run.startedAt.slice(0, 10)}.${format}`;
  if (format === 'json') downloadText(name, runToJson(run, repo), 'application/json');
  else downloadText(name, runToMarkdown(run, repo, sourceLinker(remoteOf(repo, settings.value.git.gitlab.host), run.provenance?.sha)));
}

/** The model's case that the code already handles the symptom, with the lines it relied on. */
function NoIssue({ answer, repo }: { readonly answer: NonNullable<Run['answer']>; readonly repo: RepoRecord | undefined }) {
  const link = (file: string, line: number): string | undefined => (repo ? editorLink(settings.value.editor, repo.path, file, line) : undefined);
  return (
    <div class="stack">
      <div class="empty" style={{ paddingBottom: 0 }}>
        <h2>This looks like it works as intended</h2>
        <p>{answer.explanation}</p>
        <p class="small muted">Model-inferred. Check the lines below. If you can still reproduce the problem, add the exact error or steps and run it again.</p>
      </div>
      {answer.evidence.map((e, i) => <EvidenceFigure key={i} evidence={e} href={link(e.file, e.startLine)} />)}
    </div>
  );
}

function FindingList({ run }: { readonly run: Run }) {
  const [focus, setFocus] = useState(0);
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const { visible, suppressed } = filterFindings(run.findings, filter);
  useFindingKeys(visible.length, focus, setFocus);
  const repo = (repos.value ?? []).find((r) => r.repoId === run.repoId);
  if (run.answer && run.findings.every((f) => f.disputed)) {
    return (
      <>
        <NoIssue answer={run.answer} repo={repo} />
        {run.findings.length > 0 && (
          <>
            <p class="small muted">Candidates the second review disputed. Check them if the problem still reproduces:</p>
            <ul class="list">
              {run.findings.map((f, i) => (
                <li key={f.id}>
                  <FindingCard finding={f} runId={run.runId} repoPath={repo?.path ?? ''} editor={settings.value.editor} index={i} onOpen={() => { openFinding.value = f.id; }} />
                </li>
              ))}
            </ul>
          </>
        )}
      </>
    );
  }
  if (run.findings.length === 0) {
    return (
      <div class="empty">
        <h2>No plausible cause found</h2>
        <p>Tracely checked {run.filesScanned} files and nothing there explains the symptom. Try adding error text, a route, or identifiers.</p>
        {run.provenance?.coverage && <p class="small muted">Model reviewed {coverageText(run.provenance.coverage)}</p>}
      </div>
    );
  }
  const n = visible.length;
  return (
    <>
      {run.findings.length > 2 && <FindingFilters value={filter} onChange={setFilter} languages={languagesIn(run.findings)} />}
      {run.provenance?.coverage && (
        <p class={`small ${run.provenance.coverage.stoppedBy ? 'notice' : 'muted'}`}>Model reviewed {coverageText(run.provenance.coverage)}</p>
      )}
      {run.provenance?.verification && <p class="small muted">{verificationText(run.provenance.verification)}</p>}
      <p class="small muted">
        {n} candidate cause{n === 1 ? '' : 's'} · j/k to move, o to open
        {suppressed > 0 && !filter.showSuppressed && (
          <> · <button class="btn-link" onClick={() => setFilter({ ...filter, showSuppressed: true })}>{suppressed} previously dismissed</button></>
        )}
      </p>
      <ul class="list">
        {visible.map((f, i) => (
          <li key={f.id}>
            <FindingCard finding={f} runId={run.runId} repoPath={repo?.path ?? ''} editor={settings.value.editor} index={i} onOpen={() => { openFinding.value = f.id; }} />
          </li>
        ))}
      </ul>
    </>
  );
}

export function Findings() {
  const run = activeRun.value;
  if (!run) {
    return (
      <div class="empty">
        <h2>No analyses yet</h2>
        <p>Describe a bug and Tracely will trace it through your code.</p>
        <button class="btn btn-primary" onClick={() => { sheetOpen.value = true; }}>Investigate an issue</button>
      </div>
    );
  }
  const finding = openFinding.value ? run.findings.find((f) => f.id === openFinding.value) : undefined;
  if (finding) return <FindingDetail run={run} finding={finding} />;
  return (
    <div>
      <RunHeader run={run} />
      {run.status === 'running' && <StageList run={run} />}
      {run.status === 'error' && run.error && <ErrorPanel error={run.error} onRetry={() => { sheetOpen.value = true; }} />}
      {run.status === 'done' && <FindingList run={run} />}
    </div>
  );
}
