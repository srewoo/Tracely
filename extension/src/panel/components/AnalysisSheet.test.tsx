import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepoRecord } from '@tracely/shared';
import { startInvestigation } from '../actions/runs';
import { DEFAULT_SETTINGS } from '../settings-schema';
import { activeRepoId, providerStatus, repos, settings } from '../state';
import { AnalysisSheet } from './AnalysisSheet';

vi.mock('../actions/runs', () => ({ startInvestigation: vi.fn(async () => undefined) }));
vi.mock('../actions/settings', () => ({ hasConsent: () => false }));

const REPO: RepoRecord = {
  repoId: 'abcdef012345', source: 'clone', name: 'shop', path: '/Users/me/.tracely/clones/abcdef012345',
  url: 'https://github.com/acme/shop.git', tokenId: '8c6f1e1e-4b0a-4c55-9d53-1d7f3a4b2c10', createdAt: '2026-09-28T00:00:00Z',
};
const LOCAL = { provider: 'ollama' as const, model: 'qwen2.5-coder:latest' };
const REMOTE = { provider: 'anthropic' as const, model: 'claude-opus-5' };

beforeEach(() => {
  repos.value = [REPO];
  activeRepoId.value = REPO.repoId;
  providerStatus.value = {
    ollama: { state: 'ready', models: [{ name: LOCAL.model }] },
    anthropic: { state: 'ready', models: [{ name: REMOTE.model, contextLength: 1_000_000 }] },
  };
  settings.value = { ...DEFAULT_SETTINGS, defaultModel: LOCAL, providers: { ...DEFAULT_SETTINGS.providers, anthropic: { credentialId: 'k1', manualModels: [] } } };
});
afterEach(cleanup);

const typeSymptom = (text: string): void => {
  fireEvent.input(screen.getByLabelText("What's going wrong?"), { target: { value: text } });
};
const start = (): HTMLElement => screen.getByRole('button', { name: 'Start investigation' });

describe('AnalysisSheet', () => {
  it('starts a local investigation with trimmed, non-empty context only', async () => {
    render(<AnalysisSheet />);
    typeSymptom(' total is wrong ');
    expect(screen.getByText(/Code stays on this machine/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '+ Add a route, error text, or steps' }));
    fireEvent.input(screen.getByLabelText('Route or URL'), { target: { value: ' /cart ' } });
    fireEvent.click(start());
    await waitFor(() => expect(startInvestigation).toHaveBeenCalledWith({
      repo: REPO, symptom: 'total is wrong', choice: LOCAL, context: { route: '/cart' },
    }));
  });

  it('requires consent before sending code to a remote provider', async () => {
    settings.value = { ...settings.value, defaultModel: REMOTE };
    render(<AnalysisSheet />);
    typeSymptom('total is wrong');
    expect(screen.getByText(/Selected code is sent to Anthropic · up to ~60k tokens per request/)).toBeTruthy();
    expect(start()).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('checkbox'));
    expect(start()).toHaveProperty('disabled', false);
    fireEvent.click(start());
    await waitFor(() => expect(startInvestigation).toHaveBeenLastCalledWith(expect.objectContaining({ choice: REMOTE })));
  });
});
