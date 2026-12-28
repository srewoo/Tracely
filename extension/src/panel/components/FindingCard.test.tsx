import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Finding, RepoRecord } from '@tracely/shared';
import type { Editor } from '../editor';
import { fileLinks } from '../links';
import { DEFAULT_SETTINGS } from '../settings-schema';
import { FindingCard } from './FindingCard';

vi.mock('../actions/runs', () => ({ reviewFinding: vi.fn(async () => undefined) }));

const FINDING: Finding = {
  id: 'f1', title: 'Expired coupons still reduce the total', summary: 's', trigger: 't',
  severity: 'high', severityRationale: 'r', confidence: 'medium', confidenceRationale: 'r',
  flow: { name: 'Checkout › Apply coupon', inferred: true, steps: [] },
  evidence: [
    { file: 'src/cart/pricing.ts', startLine: 1, endLine: 3, excerpt: 'x', type: 'model-inferred' },
    { file: 'src/cart/api.ts', startLine: 9, endLine: 9, excerpt: 'y', type: 'model-inferred' },
  ],
  verify: 'v',
};
const REPO: RepoRecord = { repoId: 'abcdef012345', source: 'folder', name: 'shop', path: '/folders/1/shop', createdAt: '' };
const at = (editor: Editor) => fileLinks(REPO, undefined, { ...DEFAULT_SETTINGS, editor, diskPaths: { [REPO.repoId]: '/Users/me/shop' } });

afterEach(cleanup);

describe('FindingCard', () => {
  it('shows severity as text, the primary location, and an editor link', () => {
    render(<FindingCard finding={FINDING} link={at('vscode')} index={0} onOpen={() => undefined} />);
    expect(screen.getByText('High')).toBeTruthy();
    expect(screen.getByText('Medium confidence')).toBeTruthy();
    expect(screen.getByText('src/cart/pricing.ts:1 · +1 file')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open in editor' }).getAttribute('href')).toBe('vscode://file/Users/me/shop/src/cart/pricing.ts:1');
  });

  it('opens details from the title', () => {
    const onOpen = vi.fn();
    render(<FindingCard finding={FINDING} link={() => undefined} index={0} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button', { name: FINDING.title }));
    expect(onOpen).toHaveBeenCalled();
  });
});

describe('FindingCard feedback', () => {
  it('rates a finding useful, and asks why when marked incorrect', async () => {
    const { reviewFinding } = await import('../actions/runs');
    render(<FindingCard finding={FINDING} runId="r-1" link={() => undefined} index={0} onOpen={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Useful' }));
    expect(reviewFinding).toHaveBeenCalledWith('r-1', 'f1', { verdict: 'useful' });
    fireEvent.click(screen.getByRole('button', { name: 'Incorrect' }));
    fireEvent.click(screen.getByRole('button', { name: 'Intended behavior' }));
    expect(reviewFinding).toHaveBeenLastCalledWith('r-1', 'f1', { reason: 'intended-behavior' });
  });

  it('builds JetBrains Toolbox links from the project folder', () => {
    render(<FindingCard finding={FINDING} link={at('jetbrains')} index={0} onOpen={() => undefined} />);
    expect(screen.getByRole('link', { name: 'Open in editor' }).getAttribute('href'))
      .toBe('jetbrains://idea/navigate/reference?project=shop&path=src%2Fcart%2Fpricing.ts:1');
  });
});
