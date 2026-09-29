import { describe, expect, it } from 'vitest';
import { isLocalProvider, isLoopbackUrl } from './providers';

describe('provider locality', () => {
  it('treats Ollama and loopback OpenAI-compatible servers as local', () => {
    expect(isLocalProvider({ kind: 'ollama' })).toBe(true);
    expect(isLocalProvider({ kind: 'compatible', baseUrl: 'http://127.0.0.1:1234/v1' })).toBe(true);
    expect(isLocalProvider({ kind: 'compatible', baseUrl: 'https://openrouter.ai/api/v1' })).toBe(false);
  });

  it('treats hosted providers as remote', () => {
    for (const kind of ['anthropic', 'openai', 'gemini', 'xai'] as const) expect(isLocalProvider({ kind })).toBe(false);
  });

  it('rejects malformed URLs as non-loopback', () => {
    expect(isLoopbackUrl('not a url')).toBe(false);
    expect(isLoopbackUrl(undefined)).toBe(false);
  });
});
