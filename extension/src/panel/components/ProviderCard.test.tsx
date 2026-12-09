import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addManualModel, saveProviderKey } from '../actions/providers';
import { DEFAULT_SETTINGS } from '../settings-schema';
import { providerStatus, settings, vault } from '../state';
import { ProviderCard } from './ProviderCard';

vi.mock('../actions/providers', () => ({
  saveProviderKey: vi.fn(async () => undefined),
  removeProviderKey: vi.fn(async () => undefined),
  checkProvider: vi.fn(async () => undefined),
  saveEndpoint: vi.fn(async () => undefined),
  addManualModel: vi.fn(async () => undefined),
  removeManualModel: vi.fn(async () => undefined),
}));

beforeEach(() => {
  settings.value = DEFAULT_SETTINGS;
  providerStatus.value = {};
  vault.value = { credentials: [], protected: false, locked: false };
});
afterEach(cleanup);

describe('ProviderCard', () => {
  it('saves a new key for a remote provider', async () => {
    render(<ProviderCard kind="anthropic" />);
    expect(screen.getByText('Remote')).toBeTruthy();
    expect(screen.getByText('Not set up')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add key' }));
    fireEvent.input(screen.getByLabelText('Anthropic API key'), { target: { value: ' sk-ant-api-1234 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and check' }));
    await waitFor(() => expect(saveProviderKey).toHaveBeenCalledWith('anthropic', 'sk-ant-api-1234'));
  });

  it('shows readiness and the saved key suffix, never the key', () => {
    settings.value = { ...DEFAULT_SETTINGS, providers: { ...DEFAULT_SETTINGS.providers, openai: { credentialId: 'k9', manualModels: [] } } };
    vault.value = { credentials: [{ id: 'k9', kind: 'provider', label: 'OpenAI', host: 'api.openai.com', last4: 'Zx9Q', createdAt: '2026-09-28T00:00:00Z' }], protected: false, locked: false };
    providerStatus.value = { openai: { state: 'ready', models: [{ name: 'gpt-5' }, { name: 'o4-mini' }] } };
    render(<ProviderCard kind="openai" />);
    expect(screen.getByText('Ready · 2 models')).toBeTruthy();
    expect(screen.getByText('Key ···Zx9Q')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Replace key' })).toBeTruthy();
  });

  it('labels Ollama as local and shows its endpoint', () => {
    providerStatus.value = { ollama: { state: 'ready', models: [{ name: 'qwen2.5-coder:latest' }] } };
    render(<ProviderCard kind="ollama" />);
    expect(screen.getByText('Local')).toBeTruthy();
    expect(screen.getByLabelText('Ollama base URL')).toHaveProperty('value', 'http://127.0.0.1:11434');
    expect(screen.queryByRole('button', { name: 'Add key' })).toBeNull();
  });
});

describe('ProviderCard model IDs and policy', () => {
  it('lets a user type a model ID the provider did not list', async () => {
    providerStatus.value = { compatible: { state: 'ready', models: [] } };
    render(<ProviderCard kind="compatible" />);
    fireEvent.input(screen.getByLabelText('Add a OpenAI-compatible model ID'), { target: { value: ' my-finetune ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(addManualModel).toHaveBeenCalledWith('compatible', 'my-finetune'));
  });

  it('explains why a provider is off', () => {
    providerStatus.value = { gemini: { state: 'off', reason: 'not-allowed' } };
    render(<ProviderCard kind="gemini" />);
    expect(screen.getByText('Off · not in your allowed providers')).toBeTruthy();
  });
});
