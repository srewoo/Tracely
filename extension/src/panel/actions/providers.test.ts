import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../settings-schema';
import { providerStatus, settings } from '../state';
import { checkProvider, ensureDefaultModel, saveEndpoint } from './providers';

const companion = vi.fn(async (..._args: unknown[]) => [{ name: 'model-a' }]);
vi.mock('../api', () => ({ companion: (...args: unknown[]) => companion(...args), toErrorPayload: (e: unknown) => ({ code: 'INTERNAL', message: String(e) }) }));
vi.mock('./settings', async () => {
  const state = await import('../state');
  return {
    setDefaultModel: (c: unknown) => { state.settings.value = { ...state.settings.value, defaultModel: c as never }; },
    updateSettings: (f: (s: typeof state.settings.value) => typeof state.settings.value) => { state.settings.value = f(state.settings.value); },
  };
});
const removeToken = vi.fn(async (_id: string) => undefined);
vi.mock('./vault', () => ({ addToken: vi.fn(), removeToken: (id: string) => removeToken(id) }));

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

describe('cloud models and endpoints', () => {
  it('hides Ollama cloud models in local-only mode', async () => {
    companion.mockResolvedValueOnce([{ name: 'gpt-oss:120b-cloud' }, { name: 'qwen:7b' }]);
    settings.value = { ...settings.value, localOnly: true };
    await checkProvider('ollama');
    expect(providerStatus.value.ollama).toEqual({ state: 'ready', models: [{ name: 'qwen:7b' }] });
  });

  it('forgets the saved key when the endpoint moves to another host, but not for a new path', async () => {
    const withKey = (baseUrl: string) => ({ ...settings.value, providers: { ...settings.value.providers, compatible: { baseUrl, credentialId: 'k2', manualModels: [] } } });
    settings.value = withKey('https://api.good.example/v1');
    await saveEndpoint('compatible', 'https://api.good.example/v2');
    expect(settings.value.providers.compatible.credentialId).toBe('k2');
    await saveEndpoint('compatible', 'https://evil.example/v1');
    expect(settings.value.providers.compatible.credentialId).toBeUndefined();
    expect(removeToken).toHaveBeenCalledWith('k2');
    expect(companion.mock.lastCall?.[3]).toEqual({ apiKeyId: undefined });
  });
});
