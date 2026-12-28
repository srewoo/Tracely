import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../platform/config';
import { startStubServer, type StubServer } from '../../test/helpers';
import { anthropicAdapter } from './anthropic';

const REQ = { model: 'claude-opus-5', system: 's', user: 'u', schema: { type: 'object', additionalProperties: false }, numCtx: 32768 };
const message = (content: unknown[], stop_reason = 'end_turn') => ({
  id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5', content, stop_reason,
  stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
});

describe('Anthropic adapter', () => {
  let stub: StubServer | undefined;
  beforeEach(() => { config.allowBaseOverride = true; });
  afterEach(async () => {
    config.allowBaseOverride = false;
    await stub?.close();
    stub = undefined;
  });

  it('lists models with their context window', async () => {
    stub = await startStubServer(() => ({ body: {
      data: [{ type: 'model', id: 'claude-opus-5', display_name: 'Claude Opus 5', created_at: '2026-01-01T00:00:00Z', max_input_tokens: 1000000 }],
      has_more: false, first_id: 'claude-opus-5', last_id: 'claude-opus-5',
    } }));
    expect(await anthropicAdapter.listModels({ kind: 'anthropic', baseUrl: stub.url }, 'sk-ant-test')).toEqual([{ name: 'claude-opus-5', contextLength: 1000000 }]);
    expect(stub.calls[0]?.headers['x-api-key']).toBe('sk-ant-test');
  });

  it('sends a JSON schema output format and parses the text block', async () => {
    stub = await startStubServer(() => ({ body: message([{ type: 'text', text: '{"findings":[]}' }]) }));
    expect(await anthropicAdapter.chatJson({ kind: 'anthropic', baseUrl: stub.url }, REQ, 'sk-ant-test')).toEqual({ findings: [] });
    expect(stub.calls[0]?.body).toMatchObject({ model: 'claude-opus-5', output_config: { format: { type: 'json_schema' } } });
    expect(stub.calls[0]?.body).not.toHaveProperty('temperature');
  });

  it('retries without the output format when the model rejects it', async () => {
    stub = await startStubServer((_c, i) => (i === 0
      ? { status: 400, body: { type: 'error', error: { type: 'invalid_request_error', message: 'output_config.format is not supported for this model' } } }
      : { body: message([{ type: 'text', text: '{"findings":[]}' }]) }));
    expect(await anthropicAdapter.chatJson({ kind: 'anthropic', baseUrl: stub.url }, REQ, 'sk-ant-test')).toEqual({ findings: [] });
    expect(stub.calls[1]?.body).not.toHaveProperty('output_config');
  });

  it('maps a refusal and a bad key to Tracely error codes', async () => {
    stub = await startStubServer((_c, i) => (i === 0
      ? { body: message([], 'refusal') }
      : { status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } }));
    const ref = { kind: 'anthropic' as const, baseUrl: stub.url };
    await expect(anthropicAdapter.chatJson(ref, REQ, 'sk-ant-test')).rejects.toMatchObject({ code: 'MODEL_REFUSED' });
    await expect(anthropicAdapter.listModels(ref, 'sk-ant-bad')).rejects.toMatchObject({ code: 'PROVIDER_AUTH' });
  });
});
