import { useEffect, useState } from 'preact/hooks';
import type { RepoRecord, Run } from '@tracely/shared';
import { ErrorPanel } from '../components/ErrorPanel';
import { EvidenceFigure } from '../components/Excerpt';
import { editorLink } from '../editor';
import { FindingCard } from '../components/FindingCard';
import { FindingFilters, NO_FILTER, categoriesIn, filterFindings, languagesIn, type Filter } from '../components/FindingFilters';
import { downloadText, remoteOf, runToJson, runToMarkdown, sourceLinker } from '../markdown';
import { runToHtml } from '../report-html';
import { printReport } from '../report-print';
import { StageList } from '../components/StageList';
import { RescanButtons, ScanSummary } from '../components/ScanSummary';
import { coverageText, timeAgo, verificationText } from '../format';
import { isTyping } from '../hooks';
import { LEADS_NOTE, isLeadScan, resultCount } from '../scan-wording';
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
        document.querySelector<HTMLElement>(`[data-finding-index="${next}"] .finding-title`)?.focus();
      } else if (e.key === '/') {
        // Jump to the filter box, the way "/" works in most developer tools.
        const input = document.querySelector<HTMLInputElement>('[data-filter-input]');
        if (input) { e.preventDefault(); input.focus(); }
      } else if (e.key === 'o') {
        document.querySelector<HTMLAnchorElement>(`[data-finding-index="${focus}"] a[data-editor-link]`)?.click();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [count, focus, setFocus]);
}

const RUN_LABEL: Readonly<Record<NonNullable<Run['kind']>, string>> = { investigate: 'Investigation', scan: 'Scan', static: 'Static checks' };

function RunHeader({ run }: { readonly run: Run }) {
  const all = runs.value;
  return (
    <div class="pinned">
      <div class="row">
        <span class="label" style={{ flex: 'none' }}>{RUN_LABEL[run.kind ?? 'investigate']}</span>
        {all.length > 1 && (
          <select class="input run-picker" aria-label="Choose an analysis"
            value={run.runId} onChange={(e) => { activeRunId.value = e.currentTarget.value; }}>
            {all.map((r) => <option key={r.runId} value={r.runId}>{r.kind === 'static' ? 'Static · ' : ''}{timeAgo(r.startedAt)} · {r.symptom.slice(0, 32)}</option>)}
          </select>
        )}
      </div>
      <p>{run.symptom}</p>
      {run.status === 'done' && (
        <>
          {(run.resolved?.length ?? 0) > 0 && (
            <p class="small muted" title={run.resolved?.map((r) => r.title).join('\n')}>
              {run.resolved?.length === 1 ? '1 finding from the last run no longer appears' : `${run.resolved?.length} findings from the last run no longer appear`}
            </p>
          )}
          <div class="row" style={{ marginTop: '8px', gap: '6px' }}>
            <RescanButtons run={run} />
            <span class="spacer" />
            <ExportMenu run={run} />
          </div>
        </>
      )}
    </div>
  );
}

type ExportFormat = 'html' | 'pdf' | 'md' | 'json';

/** One "Export" button instead of four; the formats are a click away. */
function ExportMenu({ run }: { readonly run: Run }) {
  const pick = (e: Event, format: ExportFormat): void => {
    (e.currentTarget as HTMLElement).closest('details')?.removeAttribute('open');
    void exportRun(run, format);
  };
  return (
    <details class="menu">
      <summary class="btn btn-ghost btn-sm">Export</summary>
      <div class="menu-pop" role="menu">
        <button role="menuitem" onClick={(e) => pick(e, 'pdf')}>PDF (print)</button>
        <button role="menuitem" onClick={(e) => pick(e, 'html')}>HTML</button>
        <button role="menuitem" onClick={(e) => pick(e, 'md')}>Markdown</button>
        <button role="menuitem" onClick={(e) => pick(e, 'json')}>JSON</button>
      </div>
    </details>
  );
}

async function exportRun(run: Run, format: ExportFormat): Promise<void> {
  const repo = (repos.value ?? []).find((r) => r.repoId === run.repoId);
  const link = sourceLinker(remoteOf(repo, settings.value.git.gitlab.host), run.provenance?.sha);
  const name = (ext: string): string => `tracely-${repo?.name ?? 'report'}-${run.startedAt.slice(0, 10)}.${ext}`;
  if (format === 'json') return downloadText(name('json'), runToJson(run, repo), 'application/json');
  if (format === 'md') return downloadText(name('md'), runToMarkdown(run, repo, link));
  const html = runToHtml(run, repo, link);
  // A report too large to hand to the print tab still downloads, and prints from the browser.
  if (format === 'pdf' && await printReport(html)) return undefined;
  return downloadText(name('html'), html, 'text/html');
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
  const { visible, suppressed, unconfirmed } = filterFindings(run.findings, filter);
  useFindingKeys(visible.length, focus, setFocus);
  const repo = (repos.value ?? []).find((r) => r.repoId === run.repoId);
  if (run.answer && run.findings.every((f) => f.disputed)) {
    return (
      <>
        <NoIssue answer={run.answer} repo={repo} />
        {run.findings.length > 0 && (
          <>
            <p class="small muted">Candidates the second review disputed. Check them if the problem still reproduces:</p>
            <ul class="finding-list">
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
        {run.kind === 'scan' ? <h2>No findings</h2> : <h2>No plausible cause found</h2>}
        {run.kind === 'scan'
          ? <p>Tracely checked {run.filesScanned} files.</p>
          : <p>Tracely checked {run.filesScanned} files and nothing there explains the symptom. Try adding error text, a route, or identifiers.</p>}
        {run.provenance?.coverage && <p class="small muted">Model reviewed {coverageText(run.provenance.coverage)}</p>}
        <ScanSummary run={run} />
      </div>
    );
  }
  const n = visible.length;
  const coverage = run.provenance?.coverage;
  const stoppedEarly = Boolean(coverage?.stoppedBy) || run.scan?.outcome === 'partial';
  return (
    <>
      {/* One line up top; everything about how the run went waits below the results. */}
      <p class={`small ${stoppedEarly ? 'notice' : 'muted'}`} style={{ marginBottom: '8px' }} title="Keyboard: j / k to move between findings, o to open in your editor, / to filter">
        {resultCount(run, n)}{coverage ? ` · reviewed ${coverageText(coverage)}` : ''}
        {suppressed > 0 && !filter.showSuppressed && (
          <> · <button class="btn-link" onClick={() => setFilter({ ...filter, showSuppressed: true })}>{suppressed} previously dismissed</button></>
        )}
        {unconfirmed > 0 && !filter.showUnconfirmed && (
          <> · <button class="btn-link" onClick={() => setFilter({ ...filter, showUnconfirmed: true })}>{unconfirmed} the second review couldn't confirm</button></>
        )}
      </p>
      {isLeadScan(run) && <p class="small muted" style={{ marginBottom: '8px' }}>{LEADS_NOTE}</p>}
      {run.findings.length > 2 && <FindingFilters value={filter} onChange={setFilter} languages={languagesIn(run.findings)} categories={categoriesIn(run.findings)} />}
      <ul class="finding-list">
        {visible.map((f, i) => (
          <li key={f.id}>
            <FindingCard finding={f} runId={run.runId} repoPath={repo?.path ?? ''} editor={settings.value.editor} index={i} onOpen={() => { openFinding.value = f.id; }} />
          </li>
        ))}
      </ul>
      <RunDetails run={run} />
    </>
  );
}

/** How the run went: second review, ranking, checks, reuse, team config. Closed by default; results come first. */
function RunDetails({ run }: { readonly run: Run }) {
  const verification = run.provenance?.verification;
  if (!verification && !run.scan) return null;
  return (
    <details class="run-details">
      <summary>{run.kind === 'scan' ? 'How this scan went' : 'How this analysis went'}</summary>
      <div class="stack" style={{ gap: '4px', marginTop: '6px' }}>
        {verification && <p class="small muted">{verificationText(verification)}</p>}
        <ScanSummary run={run} />
      </div>
    </details>
  );
}

export function Findings() {
  const run = activeRun.value;
  if (!run) {
    return (
      <div class="empty">
        <h2>No analyses yet</h2>
        <p>Investigate a bug you can describe, or scan your changes for risks. Start with New analysis below.</p>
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
