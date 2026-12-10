import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QualityRow } from '@tracely/shared';
import { loadQuality } from '../actions/quality';
import { activeRepoId, repos } from '../state';
import { QualityCard } from './QualityCard';

const row = (over: Partial<QualityRow>): QualityRow => ({
  provider: 'openai', model: 'gpt-5.4-mini', shown: 40, useful: 9, incorrect: 3, dismissed: 1,
  reasons: { 'wrong-trace': 2, 'intended-behavior': 1, 'already-handled': 0 }, incorrectRate: 0.25,
  recent: { useful: 4, incorrect: 0 }, doubleChecked: { useful: 6, incorrect: 1 }, disputed: { useful: 1, incorrect: 2 }, tokensPerUseful: 9800, ...over,
});

vi.mock('../actions/quality', () => ({ loadQuality: vi.fn() }));

beforeEach(() => {
  repos.value = [{ repoId: 'abcdef012345', source: 'folder', name: 'shop', path: '/r', createdAt: '' }];
  activeRepoId.value = 'abcdef012345';
});
afterEach(cleanup);

describe('QualityCard', () => {
  it("shows each model's incorrect rate, why, the trend, and how the second review held up", async () => {
    vi.mocked(loadQuality).mockResolvedValue({ rows: [row({}), row({ provider: null, model: 'built-in rules', useful: 1, incorrect: 1, reasons: { 'wrong-trace': 0, 'intended-behavior': 1, 'already-handled': 0 }, recent: { useful: 0, incorrect: 0 }, doubleChecked: { useful: 0, incorrect: 0 }, disputed: { useful: 0, incorrect: 0 }, tokensPerUseful: null })], judged: 14 });
    render(<QualityCard />);
    await waitFor(() => expect(screen.getByText('12 judged ·', { exact: false })).toBeTruthy());
    expect(screen.getByText('3 incorrect (25%)')).toBeTruthy();
    expect(screen.getByText(/last 30 days 0%/)).toBeTruthy();
    expect(screen.getByText('Why incorrect: 2 wrong trace, 1 intended behavior')).toBeTruthy();
    expect(screen.getByText(/confirmed ones were incorrect 1 of 7/)).toBeTruthy();
    expect(screen.getByText(/~10k tokens per useful finding/)).toBeTruthy();
    expect(screen.getAllByText(/too few to tell/)).toHaveLength(1);
    expect(loadQuality).toHaveBeenLastCalledWith('abcdef012345');
  });

  it('switches to all repositories', async () => {
    vi.mocked(loadQuality).mockResolvedValue({ rows: [], judged: 0 });
    render(<QualityCard />);
    fireEvent.click(screen.getByLabelText('All repositories'));
    await waitFor(() => expect(loadQuality).toHaveBeenLastCalledWith(undefined));
    expect(screen.getByText('No findings yet.')).toBeTruthy();
  });
});
