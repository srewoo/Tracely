import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RepoMap, Run } from '@tracely/shared';
import { openFlow, repoMap, runs } from '../state';
import { Flows } from './Flows';

vi.mock('../actions/map', () => ({ loadMap: vi.fn() }));

const MAP: RepoMap = {
  repoId: 'abcdef012345', sha: 'a1b2c3d4', key: 'a1b2c3d4', builtAt: '', files: 3, languages: { typescript: 3 }, tests: [],
  routes: [], staticRunId: null, semgrep: 'no-config', truncated: false,
  flows: [{
    id: 'f1', name: 'POST /cart/coupon', entry: { file: 'src/server.ts', line: 2 }, tests: [], inferred: true,
    steps: [{ label: 'POST /cart/coupon', file: 'src/server.ts', line: 2 }, { label: 'Calls applyCoupon()', file: 'src/cart.ts', line: 1 }],
  }],
};
const RUN = {
  runId: 'r1', repoId: 'abcdef012345', symptom: '', model: 'm', status: 'done', stage: 'ready', filesScanned: 0, provenance: null, error: null,
  startedAt: '', finishedAt: null,
  findings: [{ id: 'x', title: 'Swallowed error', summary: '', trigger: '', severity: 'medium', severityRationale: '', confidence: 'medium', confidenceRationale: '',
    flow: { name: '', inferred: true, steps: [] }, evidence: [{ file: 'src/cart.ts', startLine: 4, endLine: 5, excerpt: '', type: 'static' }], verify: '' }],
} satisfies Run;

afterEach(() => {
  cleanup();
  openFlow.value = null;
  runs.value = [];
});

describe('Flows', () => {
  it('lists flows with their linked findings and opens a step list without tests', () => {
    repoMap.value = { state: 'ready', map: MAP };
    runs.value = [RUN];
    render(<Flows />);
    expect(screen.getByText('1 finding')).toBeTruthy();
    fireEvent.click(screen.getByText('POST /cart/coupon'));
    expect(screen.getByText('Calls applyCoupon()')).toBeTruthy();
    expect(screen.getByText(/No test appears to cover these files/)).toBeTruthy();
    expect(screen.getByText('Swallowed error')).toBeTruthy();
  });

  it('explains when no entry points exist', () => {
    repoMap.value = { state: 'ready', map: { ...MAP, flows: [] } };
    render(<Flows />);
    expect(screen.getByText('No entry points found')).toBeTruthy();
  });
});
