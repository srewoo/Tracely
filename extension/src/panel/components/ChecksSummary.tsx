import type { ChecksReport } from '@tracely/shared';

const plural = (n: number, word: string): string => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

function DependencyLine({ d }: { readonly d: NonNullable<ChecksReport['dependencies']> }) {
  if (d.status === 'none') return <p class="small muted">Dependencies: no manifest or lockfile in scope.</p>;
  if (d.status === 'failed') return <p class="small notice">Dependencies were not checked: {d.error ?? 'no vulnerability source answered'}.</p>;
  return (
    <p class="small muted">
      Dependencies: {plural(d.packages, 'package')} in {plural(d.manifests.length, 'manifest')} checked with {d.sources.join(', ')}; {d.vulnerable === 0 ? 'none has a known vulnerability' : `${plural(d.vulnerable, 'finding')}`}.
      {d.error ? ` Partly: ${d.error}.` : ''}
    </p>
  );
}

function TestsLine({ t }: { readonly t: NonNullable<ChecksReport['tests']> }) {
  if (t.testFiles === 0) return <p class="small notice">Tests: none found in this repository.</p>;
  return (
    <details class="small">
      <summary>Tests: {t.covered.toLocaleString()} of {plural(t.sourceFiles, 'source file')} have a test pointing at them</summary>
      {t.riskiestUntested.length > 0 && (
        <>
          <p class="small muted" style={{ margin: '4px 0' }}>Riskiest files with no test:</p>
          <ul class="mono small">{t.riskiestUntested.map((f) => <li key={f}>{f}</li>)}</ul>
        </>
      )}
    </details>
  );
}

/** What the checks beside the bug review looked at, so "no findings" can be told apart from "not checked". */
export function ChecksSummary({ report }: { readonly report: ChecksReport }) {
  const { infra, contracts, performance } = report;
  return (
    <>
      {report.dependencies && <DependencyLine d={report.dependencies} />}
      {infra && (
        <p class="small muted">
          Config and infrastructure: {plural(infra.dockerfiles, 'Dockerfile')}, {plural(infra.kubernetes, 'Kubernetes manifest')}, {plural(infra.migrations, 'migration')} checked
          {infra.tools.length > 0 ? ` (also ${infra.tools.join(', ')})` : ''}.
        </p>
      )}
      {performance && performance.ruleFindings > 0 && <p class="small muted">Performance: {plural(performance.ruleFindings, 'database or network call')} inside a loop.</p>}
      {report.tests && <TestsLine t={report.tests} />}
      {contracts && (
        <p class={`small ${contracts.unmapped.length > 0 ? 'notice' : 'muted'}`}>
          Contracts: {contracts.checked.toLocaleString()} of {plural(contracts.calls, 'API call')} target {contracts.repos.length > 0 ? contracts.repos.join(', ') : 'none of your other repositories'}; {contracts.mismatched === 0 ? 'all match a route' : `${contracts.mismatched} don’t match any route`}.
          {contracts.unmapped.length > 0 ? ` Not compared yet: ${contracts.unmapped.join(', ')} (open each in Tracely once to map it).` : ''}
        </p>
      )}
    </>
  );
}
