import { useState } from 'preact/hooks';
import type { TestPlan } from '@tracely/shared';

function sandboxNote(sandboxed: boolean, network: boolean): string {
  if (!sandboxed) return "No sandbox available: runs with your user's permissions.";
  return `Sandboxed: ${network ? 'network allowed' : 'no network'}, writes limited to the repository.`;
}

/** The exact command, where it runs, and what it may touch. Nothing runs until "Run test". */
export function ConfirmRun({ plan, busy, onRun, onCancel }: {
  readonly plan: TestPlan;
  readonly busy: boolean;
  readonly onRun: (allowNetwork: boolean) => void;
  readonly onCancel: () => void;
}) {
  // Per run: every confirmation starts with the network off.
  const [network, setNetwork] = useState(false);
  const sandboxed = plan.sandbox.kind !== 'none';
  return (
    <div class="confirm-run">
      <p class="small" style={{ margin: 0 }}>Tracely will run this command, which executes code from the repository. API keys, tokens, and cloud credentials in the environment are removed first.</p>
      <p class="small" style={{ margin: 0 }} title={sandboxed ? "The run's own temporary folder is writable too. Tool caches are read-only, and .git folders can't be changed." : undefined}>{sandboxNote(sandboxed, network)}</p>
      <pre class="code runtime"><code>{plan.display}</code></pre>
      <p class="small muted mono" style={{ margin: 0 }}>in {plan.cwd}</p>
      {sandboxed && (
        <label class="check">
          <input type="checkbox" checked={network} disabled={busy} onChange={(e) => setNetwork(e.currentTarget.checked)} />
          <span>Allow network access</span>
        </label>
      )}
      <div class="row">
        <button class="btn btn-primary btn-sm" disabled={busy} onClick={() => onRun(network)}>{busy ? 'Running…' : 'Run test'}</button>
        <button class="btn btn-sm" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
