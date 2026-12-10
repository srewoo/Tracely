import type { ScanChecks } from '@tracely/shared';
import { settings } from '../state';

type Checks = Required<ScanChecks>;

const LOCAL: ReadonlyArray<{ readonly key: Exclude<keyof Checks, 'dependencies'>; readonly label: string; readonly hint: string }> = [
  { key: 'infra', label: 'Config and infra', hint: 'Dockerfiles, Kubernetes, SQL migrations' },
  { key: 'performance', label: 'Performance', hint: 'N+1 calls, unbounded reads' },
  { key: 'tests', label: 'Test gaps', hint: 'risky files with no test' },
  { key: 'contracts', label: 'API contracts', hint: 'calls vs. your other repos’ routes' },
];

/**
 * The checks a scan runs beside the bug review, collapsed by default with sensible defaults ticked; the summary
 * says how many are on so a closed list hides nothing. Labels stay one line; detail is in each row's tooltip.
 */
export function ScanChecksFields({ value, onChange }: { readonly value: Checks; readonly onChange: (c: Checks) => void }) {
  const localOnly = settings.value.localOnly;
  const deps = value.dependencies && !localOnly;
  const on = LOCAL.filter(({ key }) => value[key]).length + (deps ? 1 : 0);
  return (
    <details class="checks">
      <summary><span class="check-legend">Also check</span> <span class="small muted">· {on} of {LOCAL.length + 1} on{deps ? ', one online' : ''}</span></summary>
      <fieldset class="stack" style={{ gap: '6px', border: 0, padding: 0, margin: '8px 0 0' }}>
        <legend class="sr-only">Also check</legend>
        {LOCAL.map(({ key, label, hint }) => (
          <label key={key} class="check">
            <input type="checkbox" checked={value[key]} onChange={(e) => onChange({ ...value, [key]: e.currentTarget.checked })} />
            <span>{label} <span class="muted small">· {hint}</span></span>
          </label>
        ))}
        <label class="check" title="Sends package names and versions (never code) to a vulnerability database: govulncheck’s and osv-scanner’s if installed, otherwise OSV.dev.">
          <input type="checkbox" checked={deps} disabled={localOnly}
            onChange={(e) => onChange({ ...value, dependencies: e.currentTarget.checked })} />
          <span>Vulnerable dependencies <span class="muted small">· {localOnly ? 'off in local-only mode' : 'sends package names online'}</span></span>
        </label>
        <p class="small muted" style={{ margin: '4px 0 0' }}>
          Always on: security (SQL and shell injection, eval, unsafe HTML, TLS checks off, hard-coded secrets) and ignored errors.
          The model review also looks for missing auth or ownership checks and unhandled enum values.
        </p>
      </fieldset>
    </details>
  );
}
