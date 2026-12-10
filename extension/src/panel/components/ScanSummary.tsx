import type { Run, ScanReport } from '@tracely/shared';
import { scanPrefill, sheetOpen } from '../state';
import { ChecksSummary } from './ChecksSummary';

/** Opens the scan form set up like this scan, continuing where it stopped or starting over. */
function rescan(run: Run, reuse: boolean): void {
  const s = run.scan;
  if (!s?.scope) return;
  scanPrefill.value = { scope: s.scope, ...(s.checks ? { checks: s.checks } : {}), reuse, useModel: run.provenance !== null };
  sheetOpen.value = true;
}

/** Rescan actions; they live in the run header, beside Export, rather than in the middle of the results. */
export function RescanButtons({ run }: { readonly run: Run }) {
  if (!run.scan?.scope || run.status === 'running') return null;
  const modelRan = run.provenance !== null;
  const canContinue = modelRan && run.scan.scope.kind !== 'changed';
  return (
    <>
      {canContinue && (
        <button type="button" class="btn btn-sm" title="Review only files not reviewed yet or changed since; earlier findings for unchanged files are shown again."
          onClick={() => rescan(run, true)}>{(run.scan.unreviewed?.length ?? 0) > 0 ? 'Continue scan' : 'Rescan changes'}</button>
      )}
      <button type="button" class="btn btn-sm" title="Review every file in scope again" onClick={() => rescan(run, false)}>{canContinue ? 'Rescan all' : 'Rescan'}</button>
    </>
  );
}

const OUTCOME: Readonly<Record<NonNullable<ScanReport['outcome']>, { readonly text: string; readonly tone: 'muted' | 'notice' }>> = {
  findings: { text: 'Found possible problems.', tone: 'muted' },
  clean: { text: 'Clean: the model reviewed every file in scope and found nothing.', tone: 'muted' },
  partial: { text: "Nothing found, but the review stopped early, so this doesn't mean the code is clean.", tone: 'notice' },
  'rules-only': { text: 'Built-in rules only: no model reviewed the code.', tone: 'muted' },
};

/** What a scan covered and concluded: outcome, how files were ranked, what it never reached, the checks, and the team config. */
export function ScanSummary({ run }: { readonly run: Run }) {
  const s = run.scan;
  if (!s) return null;
  const outcome = s.outcome ? OUTCOME[s.outcome] : null;
  const unreviewed = s.unreviewed ?? [];
  return (
    <div class="stack" style={{ gap: '4px' }} aria-label="Scan summary">
      {outcome && <p class={`small ${outcome.tone}`} role="status">{outcome.text}</p>}
      {s.ranking && (
        <p class="small muted">
          {s.ranking.history
            ? `Riskiest files first, from ${s.ranking.commits.toLocaleString()} commits of history (past fixes, churn) and the code (branching, how many files use it).`
            : 'Riskiest files first, from the code only (branching, how many files use it): this clone has no history. Fetch more history (Overview › repository card › Manage) to rank by past fixes too.'}
        </p>
      )}
      {unreviewed.length > 0 && (
        <details class="small">
          <summary>Riskiest files the review did not reach ({unreviewed.length})</summary>
          <ul class="mono small">{unreviewed.map((f) => <li key={f}>{f}</li>)}</ul>
        </details>
      )}
      {s.reused && s.reused.files > 0 && (
        <p class="small muted">Reused earlier reviews of {s.reused.files.toLocaleString()} unchanged file{s.reused.files === 1 ? '' : 's'} ({s.reused.findings} finding{s.reused.findings === 1 ? '' : 's'} shown again).</p>
      )}
      {s.report && <ChecksSummary report={s.report} />}
      {s.repoConfig?.status === 'loaded' && (
        <p class="small muted">Applied this repository's .tracely/config.json{s.repoConfig.rules > 0 ? ` (${s.repoConfig.rules} team dismissal${s.repoConfig.rules === 1 ? '' : 's'})` : ''}.</p>
      )}
      {s.repoConfig?.status === 'invalid' && (
        <p class="small notice">This repository's .tracely/config.json was ignored: {s.repoConfig.error ?? 'it is not valid'}.</p>
      )}
    </div>
  );
}
