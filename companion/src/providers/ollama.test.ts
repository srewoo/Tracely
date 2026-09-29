import { afterEach, describe, expect, it } from 'vitest';
import { startStubOllama, type StubOllama } from '../../test/helpers';
import { chatJson, listModels, showContextLength } from './ollama';

describe('ollama adapter', () => {
  let stub: StubOllama | undefined;
  afterEach(async () => {
    await stub?.close();
    stub = undefined;
  });

  it('lists models with their context length', async () => {
    stub = await startStubOllama([]);
    expect(await listModels(stub.url)).toEqual([{ name: 'llama3.1:8b', sizeBytes: 4_000_000_000, contextLength: 8192 }]);
  });

  it('sends a schema-constrained, non-streaming chat and parses the reply', async () => {
    stub = await startStubOllama([{ findings: [] }]);
    const out = await chatJson({ endpoint: stub.url, model: 'llama3.1:8b', system: 's', user: 'u', schema: { type: 'object' }, numCtx: 4096 });
    expect(out).toEqual({ findings: [] });
    const chat = stub.requests.find((r) => r.path === '/api/chat');
    expect(chat?.body).toMatchObject({ stream: false, format: { type: 'object' }, options: { num_ctx: 4096 } });
  });

  it('reports a missing model', async () => {
    stub = await startStubOllama([]);
    await expect(showContextLength(stub.url, 'nope')).rejects.toMatchObject({ code: 'MODEL_MISSING' });
  });

  it('reports non-JSON model output as MODEL_OUTPUT_INVALID', async () => {
    stub = await startStubOllama(['this is not json']);
    await expect(
      chatJson({ endpoint: stub.url, model: 'llama3.1:8b', system: 's', user: 'u', schema: {}, numCtx: 2048 }),
    ).rejects.toMatchObject({ code: 'MODEL_OUTPUT_INVALID' });
  });

  it('reports an unreachable endpoint', async () => {
    await expect(listModels('http://127.0.0.1:1')).rejects.toMatchObject({ code: 'OLLAMA_UNREACHABLE' });
  });

  it('refuses non-local endpoints so code never leaves the machine', async () => {
    await expect(listModels('http://10.0.0.5:11434')).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});
