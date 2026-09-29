import type { Severity } from '@tracely/shared';

const LEVEL: Readonly<Record<Severity, number>> = { low: 1, medium: 2, high: 3, critical: 4 };
const LABEL: Readonly<Record<Severity, string>> = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' };

export function SeverityGlyph({ severity }: { readonly severity: Severity }) {
  return (
    <span class={`sev sev-${severity}`}>
      <span class="sev-bars" aria-hidden="true">
        {[1, 2, 3, 4].map((i) => <i key={i} class={i <= LEVEL[severity] ? 'on' : ''} style={{ height: `${3 + i * 3}px` }} />)}
      </span>
      <span>{LABEL[severity]}</span>
    </span>
  );
}
