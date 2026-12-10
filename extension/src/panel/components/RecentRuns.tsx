import type { Run } from '@tracely/shared';
import { timeAgo } from '../format';
import { activeRunId, openFinding, runs, tab } from '../state';
import { Section } from './Section';

export function runSummary(run: Run): string {
  if (run.status === 'running') return 'running';
  if (run.status === 'error') return 'failed';
  const n = run.findings.length;
  return `${n} finding${n === 1 ? '' : 's'} · ${timeAgo(run.finishedAt ?? run.startedAt)}`;
}

export function RecentRuns() {
  const list = runs.value.slice(0, 5);
  if (list.length === 0) return null;
  const open = (runId: string): void => {
    activeRunId.value = runId;
    openFinding.value = null;
    tab.value = 'findings';
  };
  return (
    <Section title="Recent analyses">
      <ul class="plain-list">
        {list.map((r) => (
          <li key={r.runId} class="list-row">
            {/* Title gets the full width; the count and age sit underneath instead of squeezing it. */}
            <button class="recent-run" onClick={() => open(r.runId)}>
              <span class="truncate" title={r.symptom}>{r.symptom}</span>
              <span class="small muted">{runSummary(r)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}
