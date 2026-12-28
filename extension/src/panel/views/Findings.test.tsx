import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import type { Run } from '@tracely/shared';
import { LEADS_NOTE } from '../scan-wording';
import { activeRunId, runs } from '../state';
import { Findings } from './Findings';

const run = (scope: NonNullable<NonNullable<Run['scan']>['scope']>): Run => ({
  runId: 'scan-1', kind: 'scan', repoId: 'r', symptom: 'Risk scan', model: 'm', status: 'done', stage: 'ready', filesScanned: 1, error: null, startedAt: '2026-01-01T00:00:00Z', finishedAt: null,
  provenance: { repoId: 'r', sha: 'a1b2c3d4', source: 'folder', provider: 'ollama', model: 'm', local: true, startedAt: '', finishedAt: '' },
  scan: { outcome: 'findings', scope },
  findings: [{
    id: 'f1', title: 'Rounding is wrong', summary: 's', trigger: 't', severity: 'medium', severityRationale: '', confidence: 'medium', confidenceRationale: '',
    flow: { name: '', inferred: true, steps: [] }, evidence: [{ file: 'a.ts', startLine: 1, endLine: 1, excerpt: 'x', type: 'model-inferred' }], verify: 'v',
  }],
});
const show = (r: Run): void => { runs.value = [r]; activeRunId.value = r.runId; render(<Findings />); };
afterEach(() => { cleanup(); runs.value = []; activeRunId.value = null; });

describe('Findings', () => {
  it('shows a whole-repo model review as leads, with the caveat above the list', () => {
    show(run({ kind: 'full' }));
    expect(screen.getByText(/1 lead to check/)).toBeTruthy();
    expect(screen.getByText(LEADS_NOTE)).toBeTruthy();
  });

  it('keeps calling results of a changed-files scan findings', () => {
    show(run({ kind: 'changed' }));
    expect(screen.getByText(/1 finding/)).toBeTruthy();
    expect(screen.queryByText(LEADS_NOTE)).toBeNull();
  });
});
