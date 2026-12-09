import { useState } from 'preact/hooks';
import type { Run, Stage } from '@tracely/shared';
import { reportError } from '../actions/errors';
import { cancelRun } from '../actions/runs';

const STAGES: ReadonlyArray<{ readonly id: Stage; readonly label: string }> = [
  { id: 'updating-repository', label: 'Updating repository' },
  { id: 'selecting-files', label: 'Selecting relevant files' },
  { id: 'analyzing', label: 'Tracing the flow with the model' },
  { id: 'validating', label: 'Checking the evidence' },
];

function stateOf(index: number, current: number): 'done' | 'current' | 'pending' {
  if (current === -1 || index > current) return 'pending';
  return index < current ? 'done' : 'current';
}

function CancelButton({ run }: { readonly run: Run }) {
  const [busy, setBusy] = useState(false);
  const cancel = (): void => {
    setBusy(true);
    cancelRun(run.runId).catch((err: unknown) => { setBusy(false); reportError(err); });
  };
  return (
    <button class="btn btn-sm" disabled={busy} onClick={cancel}>
      {busy ? 'Cancelling…' : 'Cancel'}
    </button>
  );
}

export function StageList({ run }: { readonly run: Run }) {
  const current = STAGES.findIndex((s) => s.id === run.stage);
  return (
    <div>
      {run.stage === 'queued' && <p class="small muted" role="status">Waiting for another analysis on this repository to finish.</p>}
      <p class="sr-only" role="status" aria-live="polite">{STAGES[current]?.label ?? 'Starting'}</p>
      <ol class="stages">
        {STAGES.map((s, i) => (
          <li key={s.id} class="stage" data-state={stateOf(i, current)}>
            <span class="stage-dot" aria-hidden="true" />
            {s.label}
            {i === current && s.id === 'analyzing' && run.filesScanned > 0 && <span class="small muted"> · {run.filesScanned} files</span>}
          </li>
        ))}
      </ol>
      <p class="small muted">Local models can take a minute or two. You can close the panel; the analysis keeps running.</p>
      <CancelButton run={run} />
      {run.kind === 'scan' && <p class="small muted">Cancelling a scan keeps the findings it has so far.</p>}
    </div>
  );
}
