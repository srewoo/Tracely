import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Finding, RepoMap, RepoRecord, Run } from '@tracely/shared';
import { draftTest } from '../actions/verify';
import { DEFAULT_SETTINGS } from '../settings-schema';
import { repoMap, settings } from '../state';
import { VerificationBlock } from './VerificationBlock';

vi.mock('../actions/verify', () => ({
  draftTest: vi.fn(async () => ({ path: 'src/cart.test.ts', code: 'test(...)', explanation: 'fails on expired coupons' })),
}));

const REPO: RepoRecord = { repoId: 'abcdef012345', source: 'folder', name: 'shop', path: '/r', createdAt: '' };
const FINDING: Finding = {
  id: 'f1', title: 't', summary: '', trigger: '', severity: 'high', severityRationale: '', confidence: 'medium', confidenceRationale: '',
  flow: { name: '', inferred: true, steps: [] }, evidence: [{ file: 'src/cart.ts', startLine: 1, endLine: 1, excerpt: '', type: 'model-inferred' }], verify: 'Apply an expired coupon.',
};
const RUN = { runId: 'r1', repoId: REPO.repoId, symptom: '', model: 'm', status: 'done', stage: 'ready', filesScanned: 0, findings: [FINDING], provenance: null, error: null, startedAt: '', finishedAt: null } satisfies Run;
const MAP = { repoId: REPO.repoId, sha: 'a', key: 'a', builtAt: '', files: 2, languages: {}, routes: [], flows: [], staticRunId: null, truncated: false,
  tests: [{ test: 'src/cart.test.ts', covers: ['src/cart.ts'] }] } satisfies RepoMap;

afterEach(cleanup);

describe('VerificationBlock', () => {
  it('lists the tests that cover the evidence, without offering to run them', () => {
    repoMap.value = { state: 'ready', map: MAP };
    render(<VerificationBlock run={RUN} finding={FINDING} repo={REPO} />);
    expect(screen.getByText('src/cart.test.ts')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Run/ })).toBeNull();
  });

  it('asks for consent right here before drafting with a remote model, and remembers it', async () => {
    repoMap.value = { state: 'ready', map: { ...MAP, tests: [] } };
    settings.value = { ...DEFAULT_SETTINGS, defaultModel: { provider: 'openai', model: 'gpt-5.4-mini' } };
    render(<VerificationBlock run={RUN} finding={FINDING} repo={REPO} />);
    const draft = screen.getByRole('button', { name: 'Draft a failing test' }) as HTMLButtonElement;
    expect(draft.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    expect(draft.disabled).toBe(false);
    fireEvent.click(draft);
    await waitFor(() => expect(draftTest).toHaveBeenCalled());
    expect(settings.value.consents[REPO.repoId]).toEqual(['openai']);
  });
});
