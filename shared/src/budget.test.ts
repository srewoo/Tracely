import { describe, expect, it } from 'vitest';
import { LOCAL_CONTEXT_CAP, codeBudget, contextWindow, knownContext } from './budget';

describe('contextWindow', () => {
  it('uses the reported or known limit for remote models, capped by the per-request limit', () => {
    expect(contextWindow({ kind: 'anthropic', model: 'claude-opus-5', local: false, reported: 200_000, maxRequestTokens: 1_000_000 })).toBe(200_000);
    expect(contextWindow({ kind: 'openai', model: 'gpt-4.1-mini', local: false })).toBe(100_000); // default per-request limit
    expect(contextWindow({ kind: 'openai', model: 'gpt-4o', local: false, maxRequestTokens: 500_000 })).toBe(128_000);
    expect(contextWindow({ kind: 'compatible', model: 'mystery', local: false })).toBe(32_768);
  });

  it('keeps local models small enough to run on a laptop', () => {
    expect(contextWindow({ kind: 'ollama', model: 'qwen', local: true, reported: 131_072 })).toBe(LOCAL_CONTEXT_CAP);
    expect(contextWindow({ kind: 'ollama', model: 'qwen', local: true })).toBe(8192);
  });

  it('knows common OpenAI and xAI models and gives 60% to code', () => {
    expect([knownContext('openai', 'o3'), knownContext('xai', 'grok-4-fast'), knownContext('openai', 'davinci')]).toEqual([200_000, 256_000, undefined]);
    expect(codeBudget(100_000)).toBe(60_000);
  });
});
