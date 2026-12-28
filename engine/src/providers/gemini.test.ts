import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../platform/config';
import { startStubServer, type StubServer } from '../../test/helpers';
import { geminiAdapter } from './gemini';

const REQ = { model: 'gemini-2.5-pro', system: 's', user: 'u', schema: { type: 'object' }, numCtx: 8192 };

describe('Gemini adapter', () => {
  let stub: StubServer | undefined;
  beforeEach(() => { config.allowBaseOverride = true; });
  afterEach(async () => {
    config.allowBaseOverride = false;
    await stub?.close();
    stub = undefined;
  });

  it('lists generateContent models with their input limit, using the key header', async () => {
    stub = await startStubServer(() => ({ body: { models: [
      { name: 'models/gemini-2.5-pro', inputTokenLimit: 1048576, supportedGenerationMethods: ['generateContent'] },
      { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
    ] } }));
    expect(await geminiAdapter.listModels({ kind: 'gemini', baseUrl: stub.url }, 'g-key')).toEqual([{ name: 'gemini-2.5-pro', contextLength: 1048576 }]);
    expect(stub.calls[0]?.headers['x-goog-api-key']).toBe('g-key');
    expect(stub.calls[0]?.path).not.toContain('g-key');
  });

  it('requests JSON output and joins the text parts', async () => {
    stub = await startStubServer(() => ({ body: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"findings"' }, { text: ':[]}' }] } }] } }));
    expect(await geminiAdapter.chatJson({ kind: 'gemini', baseUrl: stub.url }, REQ, 'g-key')).toEqual({ findings: [] });
    expect(stub.calls[0]?.path).toBe('/models/gemini-2.5-pro:generateContent');
    expect(stub.calls[0]?.body).toMatchObject({ generationConfig: { responseMimeType: 'application/json' } });
  });

  it('reports safety blocks as MODEL_REFUSED and a missing key as PROVIDER_AUTH', async () => {
    stub = await startStubServer(() => ({ body: { promptFeedback: { blockReason: 'SAFETY' } } }));
    await expect(geminiAdapter.chatJson({ kind: 'gemini', baseUrl: stub.url }, REQ, 'g-key')).rejects.toMatchObject({ code: 'MODEL_REFUSED' });
    await expect(geminiAdapter.listModels({ kind: 'gemini' })).rejects.toMatchObject({ code: 'PROVIDER_AUTH' });
  });
});
