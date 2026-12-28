import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Finding, FixDraft, RepoRecord, Run } from '@tracely/shared';
import { applyFix, draftFix } from '../actions/fix';
import { PanelError } from '../api';
import { DEFAULT_SETTINGS } from '../settings-schema';
import { settings } from '../state';
import { FixBlock } from './FixBlock';

vi.mock('../actions/fix', () => ({ draftFix: vi.fn(), applyFix: vi.fn() }));

const REPO: RepoRecord = { repoId: 'abcdef012345', source: 'folder', name: 'shop', path: '/work/shop', createdAt: '' };
const FINDING: Finding = {
  id: 'f1', title: 't', summary: '', trigger: '', severity: 'high', severityRationale: '', confidence: 'medium', confidenceRationale: '',
  flow: { name: '', inferred: true, steps: [] }, evidence: [{ file: 'src/cart.ts', startLine: 1, endLine: 1, excerpt: '', type: 'model-inferred' }], verify: 'v',
};
const RUN = { runId: 'r1', repoId: REPO.repoId, symptom: '', model: 'm', status: 'done', stage: 'ready', filesScanned: 0, findings: [FINDING], provenance: null, error: null, startedAt: '', finishedAt: null } satisfies Run;
const DRAFT: FixDraft = { id: 'a'.repeat(64), diff: '--- a/src/cart.ts\n+++ b/src/cart.ts\n@@ -1 +1 @@\n-old\n+new\n', explanation: 'Checks expiry.', files: ['src/cart.ts'], model: 'llama', promptTokens: 10 };

function show(repo: RepoRecord = REPO, finding: Finding = FINDING) {
  settings.value = { ...DEFAULT_SETTINGS, defaultModel: { provider: 'ollama', model: 'llama' } };
  render(<FixBlock run={RUN} finding={finding} repo={repo} />);
}
async function drafted(repo?: RepoRecord) {
  vi.mocked(draftFix).mockResolvedValue(DRAFT);
  show(repo);
  fireEvent.click(screen.getByRole('button', { name: 'Draft a fix' }));
  await waitFor(() => expect(screen.getByText('Checks expiry.')).toBeTruthy());
  expect(screen.getByText(/not tested/)).toBeTruthy();
}
const button = (name: string) => screen.queryByRole('button', { name });

afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe('FixBlock', () => {
  it('is idle until asked, then shows a loading placeholder', () => {
    vi.mocked(draftFix).mockReturnValue(new Promise(() => undefined));
    show();
    expect(draftFix).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Draft a fix' }));
    expect(screen.getByRole('status').textContent).toContain('Drafting a fix');
    expect(button('Draft a fix')).toBeNull();
  });

  it('shows the diff with its markers and applies only after confirming the folder and files', async () => {
    vi.mocked(applyFix).mockResolvedValue({ path: '/work/shop', files: DRAFT.files, at: '' });
    await drafted();
    expect(screen.getByText('+new').className).toBe('diff-add');
    expect(screen.getByText('-old').className).toBe('diff-del');
    expect(button('Copy patch')).toBeTruthy();
    expect(button('Save as .patch')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Apply to working copy…' }));
    expect(screen.getByText('shop')).toBeTruthy();
    expect(screen.getByText('src/cart.ts')).toBeTruthy();
    expect(applyFix).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Apply patch' }));
    await waitFor(() => expect(screen.getByText(/Fix applied to/)).toBeTruthy());
    expect(applyFix).toHaveBeenCalledWith('r1', 'f1', DRAFT.id);
    expect(screen.getByText(/run your tests there/)).toBeTruthy();
  });

  it('says what failed when applying is refused', async () => {
    vi.mocked(applyFix).mockRejectedValue(new PanelError('BAD_REQUEST', 'src/cart.ts has uncommitted changes. Use Copy patch and apply it by hand.'));
    await drafted();
    fireEvent.click(screen.getByRole('button', { name: 'Apply to working copy…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply patch' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('uncommitted changes'));
  });

  it('does not offer applying to a managed clone, and targets a linked working copy', async () => {
    const clone: RepoRecord = { ...REPO, source: 'clone', path: '/tracely/clone' };
    await drafted(clone);
    expect(button('Apply to working copy…')).toBeNull();
    cleanup();
    await drafted({ ...clone, localPath: '/work/mine' });
    fireEvent.click(screen.getByRole('button', { name: 'Apply to working copy…' }));
    expect(screen.getByText('mine')).toBeTruthy();
  });

  it('shows a failed draft, and an earlier applied fix', async () => {
    vi.mocked(draftFix).mockRejectedValue(new PanelError('MODEL_OUTPUT_INVALID', 'Unusable answer.'));
    show(REPO, { ...FINDING, fixApplied: { path: '/work/shop', files: ['src/cart.ts'], at: '' } });
    expect(screen.getByText(/Fix applied to/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Draft a fix' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Unusable answer.'));
  });
});
