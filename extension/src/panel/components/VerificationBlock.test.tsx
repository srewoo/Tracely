import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Finding, RepoMap, RepoRecord, Run } from '@tracely/shared';
import { runTest } from '../actions/verify';
import { repoMap } from '../state';
import { VerificationBlock } from './VerificationBlock';

vi.mock('../actions/verify', () => ({
  planTest: vi.fn(async () => ({ command: ['npx', 'vitest', 'run', 'src/cart.test.ts'], display: 'npx vitest run src/cart.test.ts', cwd: '/r', runner: 'vitest' })),
  runTest: vi.fn(async () => ({ status: 'failed', exitCode: 1, output: 'expected 10, got 0', durationMs: 1200, command: 'npx vitest run src/cart.test.ts', cwd: '/r' })),
  draftTest: vi.fn(),
}));

const REPO: RepoRecord = { repoId: 'abcdef012345', source: 'folder', name: 'shop', path: '/r', createdAt: '' };
const FINDING: Finding = {
  id: 'f1', title: 't', summary: '', trigger: '', severity: 'high', severityRationale: '', confidence: 'medium', confidenceRationale: '',
  flow: { name: '', inferred: true, steps: [] }, evidence: [{ file: 'src/cart.ts', startLine: 1, endLine: 1, excerpt: '', type: 'model-inferred' }], verify: 'Apply an expired coupon.',
};
const RUN = { runId: 'r1', repoId: REPO.repoId, symptom: '', model: 'm', status: 'done', stage: 'ready', filesScanned: 0, findings: [FINDING], provenance: null, error: null, startedAt: '', finishedAt: null } satisfies Run;
const MAP = { repoId: REPO.repoId, sha: 'a', key: 'a', builtAt: '', files: 2, languages: {}, routes: [], flows: [], staticRunId: null, semgrep: 'no-config', truncated: false,
  tests: [{ test: 'src/cart.test.ts', covers: ['src/cart.ts'] }] } satisfies RepoMap;

afterEach(cleanup);

describe('VerificationBlock', () => {
  it('shows the exact command and folder, and runs only after the user confirms', async () => {
    repoMap.value = { state: 'ready', map: MAP };
    render(<VerificationBlock run={RUN} finding={FINDING} repo={REPO} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run…' }));
    await waitFor(() => expect(screen.getByText('npx vitest run src/cart.test.ts')).toBeTruthy());
    expect(screen.getByText('in /r')).toBeTruthy();
    expect(runTest).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Run test' }));
    await waitFor(() => expect(screen.getByText(/Failed · 1.2 s/)).toBeTruthy());
    expect(runTest).toHaveBeenCalledWith(REPO, 'src/cart.test.ts', { runId: 'r1', findingId: 'f1' });
  });
});
