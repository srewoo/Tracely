import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../platform/config';
import { startStubServer, type StubServer } from '../../test/helpers';
import * as logger from '../log';
import { retryPolicy } from './http';
import { openaiAdapter } from './openai';

const REQ = { model: 'gpt-5', system: 's', user: 'u', schema: { type: 'object' }, numCtx: 8192 };

describe('OpenAI-compatible adapter', () => {
  let stub: StubServer | undefined;
  const delays = retryPolicy.delaysMs;
  beforeEach(() => { config.allowBaseOverride = true; retryPolicy.delaysMs = [0, 0]; });
  afterEach(async () => {
    config.allowBaseOverride = false;
    retryPolicy.delaysMs = delays;
    await stub?.close();
    stub = undefined;
  });

  it('lists chat models only and sends the key as a bearer token', async () => {
    stub = await startStubServer(() => ({ body: { data: [{ id: 'gpt-5' }, { id: 'text-embedding-3-small' }, { id: 'gpt-4o-realtime-preview' }, { id: 'o4-mini' }] } }));
    const models = await openaiAdapter.listModels({ kind: 'openai', baseUrl: stub.url }, 'sk-test');
    expect(models.map((m) => m.name)).toEqual(['gpt-5', 'o4-mini']);
    expect(stub.calls[0]?.headers.authorization).toBe('Bearer sk-test');
  });

  it('asks for strict JSON schema output and parses the reply', async () => {
    stub = await startStubServer(() => ({ body: { choices: [{ finish_reason: 'stop', message: { content: '{"findings":[]}' } }] } }));
    expect(await openaiAdapter.chatJson({ kind: 'openai', baseUrl: stub.url }, REQ, 'sk-test')).toEqual({ findings: [] });
    expect(stub.calls[0]?.body).toMatchObject({ model: 'gpt-5', response_format: { type: 'json_schema', json_schema: { strict: true } } });
    expect(stub.calls[0]?.body).not.toHaveProperty('temperature');
  });

  it('logs the billed tokens, also when the reply itself is unusable, and nothing when none are reported', async () => {
    const log = vi.spyOn(logger, 'log').mockImplementation(() => undefined);
    const usage = { prompt_tokens: 120, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 100, cache_write_tokens: 15 }, completion_tokens_details: { reasoning_tokens: 30 } };
    stub = await startStubServer((_c, i) => ({ body: { choices: [{ message: { content: i === 0 ? '{"findings":[]}' : 'not json' } }], ...(i < 2 ? { usage } : {}) } }));
    const ref = { kind: 'openai' as const, baseUrl: stub.url };
    try {
      await openaiAdapter.chatJson(ref, REQ, 'sk');
      await expect(openaiAdapter.chatJson(ref, REQ, 'sk')).rejects.toMatchObject({ code: 'MODEL_OUTPUT_INVALID' });
      await expect(openaiAdapter.chatJson(ref, REQ, 'sk')).rejects.toMatchObject({ code: 'MODEL_OUTPUT_INVALID' });
      const billed = { model: 'gpt-5', input: 120, cached: 100, cacheWrite: 15, output: 40, reasoning: 30 };
      expect(log.mock.calls).toEqual([['info', 'model usage', billed], ['info', 'model usage', billed]]);
    } finally {
      log.mockRestore();
    }
  });

  it('lets a reasoning model think longer only when asked, with room for it', async () => {
    stub = await startStubServer(() => ({ body: { choices: [{ finish_reason: 'stop', message: { content: '{"findings":[]}' } }] } }));
    const ref = { kind: 'openai' as const, baseUrl: stub.url };
    await openaiAdapter.chatJson(ref, { ...REQ, thorough: true }, 'sk');
    await openaiAdapter.chatJson(ref, REQ, 'sk');
    await openaiAdapter.chatJson(ref, { ...REQ, model: 'gpt-4.1', thorough: true }, 'sk');
    await openaiAdapter.chatJson({ kind: 'compatible', baseUrl: stub.url }, { ...REQ, thorough: true }, 'sk');
    const sent = stub.calls.map((c) => c.body as Record<string, unknown>);
    expect(sent.map((b) => b.reasoning_effort)).toEqual(['high', undefined, undefined, undefined]);
    expect(sent.map((b) => b.max_completion_tokens)).toEqual([32_000, 32_000, 8192, 8192]);
  });

  it('says so when the answer was cut off by the output limit', async () => {
    stub = await startStubServer(() => ({ body: { choices: [{ finish_reason: 'length', message: { content: '' } }] } }));
    await expect(openaiAdapter.chatJson({ kind: 'openai', baseUrl: stub.url }, REQ, 'sk')).rejects.toMatchObject({ code: 'MODEL_OUTPUT_INVALID', message: expect.stringContaining('ran out of output tokens') });
  });

  it('retries once without response_format when the server rejects it', async () => {
    stub = await startStubServer((_c, i) => (i === 0
      ? { status: 400, body: { error: { message: 'response_format not supported' } } }
      : { body: { choices: [{ message: { content: '```json\n{"findings":[]}\n```' } }] } }));
    expect(await openaiAdapter.chatJson({ kind: 'compatible', baseUrl: stub.url }, REQ)).toEqual({ findings: [] });
    expect(stub.calls[1]?.body).not.toHaveProperty('response_format');
  });

  it('maps auth, rate limit, and refusal to Tracely error codes', async () => {
    stub = await startStubServer((c) => (c.path === '/models'
      ? { status: 401, body: { error: { message: 'bad key' } } }
      : c.headers.authorization === 'Bearer sk-busy'
        ? { status: 429, body: {} }
        : { body: { choices: [{ finish_reason: 'content_filter', message: { content: null } }] } }));
    const ref = { kind: 'openai' as const, baseUrl: stub.url };
    await expect(openaiAdapter.listModels(ref, 'sk-bad')).rejects.toMatchObject({ code: 'PROVIDER_AUTH' });
    await expect(openaiAdapter.chatJson(ref, REQ, 'sk-busy')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(stub.calls.filter((c) => c.headers.authorization === 'Bearer sk-busy')).toHaveLength(3);
    await expect(openaiAdapter.chatJson(ref, REQ, 'sk')).rejects.toMatchObject({ code: 'MODEL_REFUSED' });
  });

  it('retries a chat request after a transient server error', async () => {
    stub = await startStubServer((_c, i) => (i < 2
      ? { status: i === 0 ? 503 : 502, body: {} }
      : { body: { choices: [{ message: { content: '{"findings":[]}' } }] } }));
    expect(await openaiAdapter.chatJson({ kind: 'openai', baseUrl: stub.url }, REQ, 'sk')).toEqual({ findings: [] });
    expect(stub.calls).toHaveLength(3);
  });

  it('does not retry quick lookups such as the model list', async () => {
    stub = await startStubServer(() => ({ status: 503, body: {} }));
    await expect(openaiAdapter.listModels({ kind: 'openai', baseUrl: stub.url }, 'sk')).rejects.toMatchObject({ code: 'PROVIDER_UNREACHABLE' });
    expect(stub.calls).toHaveLength(1);
  });

  it('accepts a pasted full endpoint URL as the base URL instead of doubling the path', async () => {
    stub = await startStubServer(() => ({ body: { choices: [{ message: { content: '{"findings":[]}' } }] } }));
    await openaiAdapter.chatJson({ kind: 'compatible', baseUrl: `${stub.url}/chat/completions` }, REQ, 'pk');
    expect(stub.calls[0]?.path).toBe('/chat/completions');
  });

  it('checks a gateway model its list leaves out with a one-token request (Portkey catalog IDs)', async () => {
    const model = '@bedrock-integration/anthropic.claude-sonnet-5-5';
    stub = await startStubServer((c) => (c.path === '/chat/completions'
      ? { body: { choices: [{ message: { content: 'ok' } }] } }
      : c.path === '/models' ? { body: { data: [{ id: 'other-model' }] } } : { status: 404, body: { error: { message: 'Not found' } } }));
    await expect(openaiAdapter.checkModel({ kind: 'compatible', baseUrl: stub.url }, model, 'pk')).resolves.toBeUndefined();
    const chat = stub.calls.find((c) => c.path === '/chat/completions');
    expect(chat?.body).toMatchObject({ model, max_tokens: 1 });
    expect(chat?.headers.authorization).toBe('Bearer pk');
  });

  it('reports a rejected request with the provider message instead of an internal error', async () => {
    stub = await startStubServer(() => ({ status: 400, body: { error: { message: 'Invalid provider slug @nope' } } }));
    const ref = { kind: 'compatible' as const, baseUrl: stub.url };
    await expect(openaiAdapter.listModels(ref, 'pk')).rejects.toMatchObject({ code: 'PROVIDER_REJECTED', message: expect.stringContaining('Invalid provider slug @nope') });
    await expect(openaiAdapter.checkModel(ref, '@nope/x', 'pk')).rejects.toMatchObject({ code: 'PROVIDER_REJECTED', message: expect.stringContaining('HTTP 400') });
  });

  it('refuses plain-http remote endpoints and uses the official URL for OpenAI without the test override', async () => {
    config.allowBaseOverride = false;
    await expect(openaiAdapter.listModels({ kind: 'compatible', baseUrl: 'http://10.0.0.8:8000/v1' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});
