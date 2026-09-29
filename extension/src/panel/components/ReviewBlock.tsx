import { useState } from 'preact/hooks';
import type { Finding, Run } from '@tracely/shared';
import { reportError } from '../actions/errors';
import { reviewFinding, type ReviewPatch } from '../actions/runs';
import { FindingFeedback } from './FindingFeedback';

const STATUSES = ['open', 'investigating', 'fixed', 'dismissed', 'needs-review'] as const;

/** Status, notes, and rating for one finding. */
export function ReviewBlock({ run, finding }: { readonly run: Run; readonly finding: Finding }) {
  const [note, setNote] = useState(finding.review?.note ?? '');
  const save = (patch: ReviewPatch): void => { void reviewFinding(run.runId, finding.id, patch).catch(reportError); };
  return (
    <section class="block review">
      <h3>Your review</h3>
      <div class="row" style={{ flexWrap: 'wrap' }}>
        <label class="field" style={{ flex: 1, minWidth: '140px' }}>
          <span>Status</span>
          <select class="input" value={finding.review?.status ?? 'open'} onChange={(e) => {
            const status = STATUSES.find((s) => s === e.currentTarget.value);
            if (status) save({ status });
          }}>
            {STATUSES.map((s) => <option key={s} value={s}>{s[0]?.toUpperCase()}{s.slice(1).replace('-', ' ')}</option>)}
          </select>
        </label>
        <FindingFeedback runId={run.runId} finding={finding} />
      </div>
      <label class="field">
        <span>Notes and reproduction details</span>
        <textarea class="input" rows={3} maxLength={4000} value={note} onInput={(e) => setNote(e.currentTarget.value)}
          onBlur={() => { if (note !== (finding.review?.note ?? '')) save({ note }); }} />
      </label>
    </section>
  );
}
