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
            <button class="btn-link truncate" style={{ flex: 1, color: 'var(--text)' }} onClick={() => open(r.runId)}>{r.symptom}</button>
            <span class="small muted">{runSummary(r)}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
