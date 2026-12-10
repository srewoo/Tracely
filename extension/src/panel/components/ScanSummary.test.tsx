import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import type { Run } from '@tracely/shared';
import { scanPrefill, sheetOpen } from '../state';
import { RescanButtons, ScanSummary } from './ScanSummary';

const run = (scan: Run['scan']): Run => ({
  runId: 'scan-1', kind: 'scan', repoId: 'r', symptom: 's', model: 'm', status: 'done', stage: 'ready', filesScanned: 3, findings: [],
  provenance: null, error: null, startedAt: '', finishedAt: null, ...(scan ? { scan } : {}),
});
afterEach(cleanup);

describe('ScanSummary', () => {
  it('says a stopped-early scan with no findings is not clean, and lists what it missed', () => {
    render(<ScanSummary run={run({ outcome: 'partial', ranking: { history: false, commits: 1 }, unreviewed: ['src/pay.ts', 'src/cart.ts'] })} />);
    expect(screen.getByRole('status').textContent).toContain("doesn't mean the code is clean");
    expect(screen.getByText('Riskiest files the review did not reach (2)')).toBeTruthy();
    expect(screen.getByText(/this clone has no history/)).toBeTruthy();
  });

  it('reports an ignored repository config', () => {
    render(<ScanSummary run={run({ outcome: 'clean', repoConfig: { status: 'invalid', rules: 0, error: 'run: unrecognized key' } })} />);
    expect(screen.getByText(/was ignored: run: unrecognized key/)).toBeTruthy();
  });

  it('shows nothing for an investigation', () => {
    const { container } = render(<ScanSummary run={run(undefined)} />);
    expect(container.textContent).toBe('');
  });

  it('offers to continue a scan that stopped early, or to rescan everything, with the same scope and checks', () => {
    const checks = { dependencies: true, infra: true, performance: false, tests: true, contracts: true };
    const r = { ...run({ outcome: 'partial', scope: { kind: 'directory', path: 'src' }, checks, unreviewed: ['src/pay.ts'] }), provenance: {} as Run['provenance'] };
    render(<RescanButtons run={r} />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue scan' }));
    expect(scanPrefill.value).toEqual({ scope: { kind: 'directory', path: 'src' }, checks, reuse: true, useModel: true });
    expect(sheetOpen.value).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Rescan all' }));
    expect(scanPrefill.value?.reuse).toBe(false);
  });

  it('offers only a plain rescan for a rules-only scan, and none for old scans without a saved scope', () => {
    render(<RescanButtons run={run({ outcome: 'rules-only', scope: { kind: 'full' } })} />);
    expect(screen.getByRole('button', { name: 'Rescan' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Continue/ })).toBeNull();
    cleanup();
    render(<RescanButtons run={run({ outcome: 'rules-only' })} />);
    expect(screen.queryByRole('button', { name: /Rescan/ })).toBeNull();
  });

  it('says what each check looked at, so "nothing found" is not mistaken for "not checked"', () => {
    render(<ScanSummary run={run({
      outcome: 'findings', reused: { files: 40, findings: 3 },
      report: {
        dependencies: { status: 'checked', sources: ['OSV.dev'], manifests: ['package-lock.json'], packages: 120, vulnerable: 2 },
        infra: { dockerfiles: 1, kubernetes: 2, migrations: 0, tools: ['hadolint'] },
        tests: { testFiles: 5, sourceFiles: 30, covered: 12, riskiestUntested: ['src/pay.ts'] },
        contracts: { calls: 9, checked: 4, mismatched: 1, repos: ['orders-api'], unmapped: ['billing'] },
      },
    })} />);
    expect(screen.getByText(/Reused earlier reviews of 40 unchanged files \(3 findings shown again\)/)).toBeTruthy();
    expect(screen.getByText(/120 packages in 1 manifest checked with OSV.dev; 2 findings/)).toBeTruthy();
    expect(screen.getByText(/1 Dockerfile, 2 Kubernetes manifests, 0 migrations checked \(also hadolint\)/)).toBeTruthy();
    expect(screen.getByText(/12 of 30 source files have a test/)).toBeTruthy();
    expect(screen.getByText(/4 of 9 API calls target orders-api; 1 don’t match any route/)).toBeTruthy();
    expect(screen.getByText(/Not compared yet: billing/)).toBeTruthy();
  });
});
