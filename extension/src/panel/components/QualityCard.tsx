import { useEffect, useState } from 'preact/hooks';
import { PROVIDER_LABELS, type QualityRow, type QualitySummary } from '@tracely/shared';
import { loadQuality } from '../actions/quality';
import { toErrorPayload } from '../api';
import { formatTokens } from './Locality';
import { activeRepo, runs } from '../state';
import { Section } from './Section';

/** Below this many verdicts a rate says more about luck than about the model. */
export const MIN_JUDGED = 5;

const pct = (n: number, of: number): string => `${Math.round((n / of) * 100)}%`;
const REASONS: ReadonlyArray<readonly [keyof QualityRow['reasons'], string]> = [
  ['wrong-trace', 'wrong trace'], ['intended-behavior', 'intended behavior'], ['already-handled', 'already handled'],
];

function ModelRow({ row }: { readonly row: QualityRow }) {
  const judged = row.useful + row.incorrect;
  const recent = row.recent.useful + row.recent.incorrect;
  const reasons = REASONS.filter(([k]) => row.reasons[k] > 0).map(([k, label]) => `${row.reasons[k]} ${label}`);
  const checked = row.doubleChecked.useful + row.doubleChecked.incorrect;
  const disputed = row.disputed.useful + row.disputed.incorrect;
  return (
    <li class="stack" style={{ gap: '2px' }} aria-label={row.model}>
      <div class="row">
        <strong class="mono truncate" style={{ flex: 1 }}>{row.model}</strong>
        {row.provider && <span class="small muted">{PROVIDER_LABELS[row.provider]}</span>}
      </div>
      {judged === 0 ? <p class="small muted" style={{ margin: 0 }}>No verdicts yet.</p> : (
        <p class="small" style={{ margin: 0 }}>
          {judged} judged · <strong>{row.incorrect} incorrect ({pct(row.incorrect, judged)})</strong>
          {judged < MIN_JUDGED && <span class="muted"> · too few to tell</span>}
          {recent > 0 && recent < judged && <span class="muted"> · last 30 days {pct(row.recent.incorrect, recent)}</span>}
        </p>
      )}
      {reasons.length > 0 && <p class="small muted" style={{ margin: 0 }}>Why incorrect: {reasons.join(', ')}</p>}
      {(checked > 0 || disputed > 0) && (
        <p class="small muted" style={{ margin: 0 }}>
          Second review:{checked > 0 && ` confirmed ones were incorrect ${row.doubleChecked.incorrect} of ${checked}`}
          {checked > 0 && disputed > 0 && ';'}{disputed > 0 && ` disputed ones were useful ${row.disputed.useful} of ${disputed}`}
        </p>
      )}
      <p class="small muted" style={{ margin: 0 }}>
        {row.shown} finding{row.shown === 1 ? '' : 's'} in recent runs{row.dismissed > 0 && ` · ${row.dismissed} dismissed`}
        {row.tokensPerUseful !== null && ` · ~${formatTokens(row.tokensPerUseful)} tokens per useful finding`}
      </p>
    </li>
  );
}

/** How each model's findings held up against the user's own verdicts. Local data only. */
export function QualityCard() {
  const repo = activeRepo.value;
  const [scope, setScope] = useState<'repo' | 'all'>('repo');
  const [summary, setSummary] = useState<QualitySummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const repoId = scope === 'repo' ? repo?.repoId : undefined;
  // runs changes whenever a verdict is saved, so the card follows the user's reviews.
  useEffect(() => {
    let live = true;
    loadQuality(repoId).then((s) => { if (live) { setSummary(s); setError(null); } }).catch((err: unknown) => { if (live) setError(toErrorPayload(err).message); });
    return () => { live = false; };
  }, [repoId, runs.value]);
  return (
    <Section title="Model quality" hint="From your own verdicts: how often each model's findings were marked incorrect. Dismissed (won't fix) doesn't count against a model.">
      <div class="row" role="radiogroup" aria-label="Which repositories">
        <label class="check"><input type="radio" name="quality-scope" checked={scope === 'repo'} onChange={() => setScope('repo')} /> <span>This repository</span></label>
        <label class="check"><input type="radio" name="quality-scope" checked={scope === 'all'} onChange={() => setScope('all')} /> <span>All repositories</span></label>
      </div>
      {error && <p class="small notice" role="alert">{error}</p>}
      {summary && summary.rows.length === 0 && <p class="small muted">No findings yet.</p>}
      {summary && summary.rows.length > 0 && summary.judged === 0 && (
        <p class="small muted">Mark findings correct or incorrect in their detail view to see how each model does here.</p>
      )}
      {summary && summary.rows.length > 0 && <ul class="plain-list stack" style={{ gap: '12px' }}>{summary.rows.map((r) => <ModelRow key={`${r.provider ?? ''}:${r.model}`} row={r} />)}</ul>}
    </Section>
  );
}
