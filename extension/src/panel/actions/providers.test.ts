import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../settings-schema';
import { providerStatus, settings } from '../state';
import { checkProvider, ensureDefaultModel } from './providers';

const companion = vi.fn(async (..._args: unknown[]) => [{ name: 'model-a' }]);
vi.mock('../api', () => ({ companion: (...args: unknown[]) => companion(...args), toErrorPayload: (e: unknown) => ({ code: 'INTERNAL', message: String(e) }) }));
vi.mock('./settings', async () => {
  const state = await import('../state');
  return {
    setDefaultModel: (c: unknown) => { state.settings.value = { ...state.settings.value, defaultModel: c as never }; },
    updateSettings: (f: (s: typeof state.settings.value) => typeof state.settings.value) => { state.settings.value = f(state.settings.value); },
  };
});
vi.mock('./vault', () => ({ addToken: vi.fn(), removeToken: vi.fn() }));

beforeEach(() => {
  companion.mockClear();
  providerStatus.value = {};
  settings.value = { ...DEFAULT_SETTINGS, providers: { ...DEFAULT_SETTINGS.providers, anthropic: { credentialId: 'k1', manualModels: [] } } };
});
afterEach(() => { settings.value = DEFAULT_SETTINGS; });

describe('local-only mode', () => {
  it('never contacts a remote provider while local-only is on', async () => {
    settings.value = { ...settings.value, localOnly: true };
    await checkProvider('anthropic');
    expect(providerStatus.value.anthropic).toEqual({ state: 'off', reason: 'local-only' });
    expect(companion).not.toHaveBeenCalled();
  });

  it('moves the default model off a provider that is no longer ready', () => {
    settings.value = { ...settings.value, defaultModel: { provider: 'anthropic', model: 'claude-opus-5' } };
    providerStatus.value = { anthropic: { state: 'off', reason: 'local-only' }, ollama: { state: 'ready', models: [{ name: 'qwen2.5-coder:latest' }] } };
    ensureDefaultModel();
    expect(settings.value.defaultModel).toEqual({ provider: 'ollama', model: 'qwen2.5-coder:latest' });
  });
});
