import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepoRecord } from '@tracely/shared';
import { estimateScan, startScan } from '../actions/verify';
import { DEFAULT_SCAN_CHECKS } from '@tracely/shared';
import { DEFAULT_SETTINGS } from '../settings-schema';
import { activeRepoId, providerStatus, repos, scanPrefill, settings } from '../state';
import { ScanForm } from './ScanForm';

vi.mock('../actions/verify', () => ({
  estimateScan: vi.fn(async () => ({ files: 900, lines: 400_000, paths: [] })),
  startScan: vi.fn(async () => undefined),
}));
vi.mock('../actions/settings', () => ({ hasConsent: () => false }));

const REPO: RepoRecord = { repoId: 'abcdef012345', source: 'folder', name: 'shop', path: '/r', createdAt: '' };
beforeEach(() => {
  repos.value = [REPO];
  activeRepoId.value = REPO.repoId;
  settings.value = DEFAULT_SETTINGS;
});
afterEach(cleanup);

describe('ScanForm', () => {
  it('asks before scanning more than the line limit, then runs rules only by default', async () => {
    render(<ScanForm />);
    fireEvent.click(screen.getByRole('radio', { name: 'Whole repo' }));
    await waitFor(() => expect(screen.getByText(/900 files · 400,000 lines/)).toBeTruthy(), { timeout: 2000 });
    expect(estimateScan).toHaveBeenLastCalledWith(REPO, { kind: 'full' }, null);
    const start = screen.getByRole('button', { name: 'Start scan' });
    expect(start).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('checkbox', { name: /Scan anyway/ }));
    expect(start).toHaveProperty('disabled', false);
    fireEvent.click(start);
    await waitFor(() => expect(startScan).toHaveBeenCalledWith(REPO, { kind: 'full' }, null, { checks: DEFAULT_SCAN_CHECKS, reuse: false }));
  });

  it('estimates the batched model review and how much the token limit covers', async () => {
    settings.value = { ...DEFAULT_SETTINGS, defaultModel: { provider: 'anthropic', model: 'claude-opus-5' } };
    providerStatus.value = { anthropic: { state: 'ready', models: [{ name: 'claude-opus-5', contextLength: 200_000 }] } };
    render(<ScanForm />);
    fireEvent.click(screen.getByRole('radio', { name: 'Whole repo' }));
    await waitFor(() => expect(screen.getByText(/900 files/)).toBeTruthy(), { timeout: 2000 });
    fireEvent.click(screen.getByRole('checkbox', { name: /Also ask a model/ }));
    // 400k lines ≈ 4M tokens; the 500k default limit, in requests of at most 12k tokens of code plus 1.5k of instructions.
    expect(await screen.findByText(/about 500k tokens in ~38 requests/, {}, { timeout: 2000 })).toBeTruthy();
    expect(screen.getByText(/covers about 11% of the code/)).toBeTruthy();
    expect(screen.getByText(/up to ~60k tokens per request/)).toBeTruthy();
  });

  it('reruns an earlier scan: same scope and checks, skipping files the model already reviewed', async () => {
    settings.value = { ...DEFAULT_SETTINGS, defaultModel: { provider: 'ollama', model: 'qwen' }, analysis: { ...DEFAULT_SETTINGS.analysis, maxLines: 1_000_000 } };
    providerStatus.value = { ollama: { state: 'ready', models: [{ name: 'qwen', contextLength: 32_000 }] } };
    vi.mocked(estimateScan).mockResolvedValue({ files: 900, lines: 400_000, paths: [], reviewed: 300 });
    scanPrefill.value = { scope: { kind: 'directory', path: 'src' }, checks: { ...DEFAULT_SCAN_CHECKS, dependencies: true }, reuse: true, useModel: true };
    render(<ScanForm />);
    expect(await screen.findByText(/Skip the 300 unchanged files this model already reviewed/, {}, { timeout: 2000 })).toBeTruthy();
    expect(estimateScan).toHaveBeenLastCalledWith(REPO, { kind: 'directory', path: 'src' }, { provider: 'ollama', model: 'qwen' });
    fireEvent.click(screen.getByRole('button', { name: 'Start rescan' }));
    await waitFor(() => expect(startScan).toHaveBeenCalledWith(REPO, { kind: 'directory', path: 'src' }, { provider: 'ollama', model: 'qwen' }, {
      checks: { ...DEFAULT_SCAN_CHECKS, dependencies: true }, reuse: true,
    }));
  });
});
