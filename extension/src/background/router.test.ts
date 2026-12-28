// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Envelope } from '@tracely/shared';
import { createRouter } from './router';
import { memoryKeyStore } from './keystore';
import { memoryArea } from './storage';
import { Vault } from './vault';

const ID = '0b0b0b0b-0000-4000-8000-000000000001';

async function setup() {
  const vault = new Vault(memoryArea(), memoryKeyStore(), memoryArea());
  const requests: Array<{ type: string; payload: unknown }> = [];
  const engine = {
    send: async (env?: Envelope) => {
      if (env) requests.push({ type: env.type, payload: env.payload });
      return { engineId: 'e1' };
    },
  };
  return { vault, requests, route: createRouter({ vault, engine }) };
}

describe('background router', () => {
  it('says which engine is running, and which one took a request', async () => {
    const { route } = await setup();
    expect(await route({ kind: 'health' })).toEqual({ ok: true, data: { engineId: 'e1' } });
    expect(await route({ kind: 'engine', id: ID, type: 'repo.list', payload: {} })).toEqual({ ok: true, data: { engineId: 'e1' } });
  });

  it('injects a saved Git token by tokenId and keeps tokenId on connect', async () => {
    const { vault, requests, route } = await setup();
    const { id } = await vault.put({ label: 'GitHub', host: 'github.com', secret: 'ghp_tokenvalue0000' });
    await route({ kind: 'engine', id: ID, type: 'repo.connect', payload: { kind: 'clone', url: 'https://h/r.git' }, tokenId: id });
    expect(requests.at(-1)).toEqual({ type: 'repo.connect', payload: { kind: 'clone', url: 'https://h/r.git', token: 'ghp_tokenvalue0000', tokenId: id } });
  });

  it("injects the second-review model's key into reviewModel only", async () => {
    const { route, requests } = await setup();
    const put = await route({ kind: 'vault.put', credentialKind: 'provider', label: 'OpenAI', host: 'api.openai.com', secret: 'sk-review-key' });
    const id = (put as { data: { id: string } }).data.id;
    await route({ kind: 'engine', id: ID, type: 'runs.list', payload: { repoId: 'abcdef012345', reviewModel: { name: 'gpt-5.5', provider: { kind: 'openai' } } }, reviewApiKeyId: id });
    expect(requests.at(-1)?.payload).toEqual({ repoId: 'abcdef012345', reviewModel: { name: 'gpt-5.5', provider: { kind: 'openai' }, apiKey: 'sk-review-key' } });
  });

  it('injects a provider API key by apiKeyId and stores keys with their kind', async () => {
    const { requests, route } = await setup();
    const put = await route({ kind: 'vault.put', credentialKind: 'provider', label: 'Anthropic', host: 'api.anthropic.com', secret: 'sk-ant-api-abcd' });
    expect(put).toMatchObject({ ok: true, data: { kind: 'provider', last4: 'abcd' } });
    const id = put.ok && typeof put.data === 'object' && put.data !== null && 'id' in put.data ? String(put.data.id) : '';
    await route({ kind: 'engine', id: ID, type: 'provider.models', payload: { provider: { kind: 'anthropic' } }, apiKeyId: id });
    expect(requests.at(-1)).toEqual({ type: 'provider.models', payload: { provider: { kind: 'anthropic' }, apiKey: 'sk-ant-api-abcd' } });
  });

  it('puts the API key inside the model object when the request nests it (scan.start)', async () => {
    const { requests, route } = await setup();
    const put = await route({ kind: 'vault.put', credentialKind: 'provider', label: 'OpenAI', host: 'api.openai.com', secret: 'sk-main-key' });
    const id = (put as { data: { id: string } }).data.id;
    const model = { name: 'gpt-5.5', provider: { kind: 'openai' }, allowRemote: true };
    await route({ kind: 'engine', id: ID, type: 'scan.start', payload: { repoId: 'abcdef012345', model }, apiKeyId: id });
    expect(requests.at(-1)?.payload).toEqual({ repoId: 'abcdef012345', model: { ...model, apiKey: 'sk-main-key' } });
  });

  it('never returns a secret to the panel', async () => {
    const { route } = await setup();
    await route({ kind: 'vault.put', label: 'GitHub', host: 'github.com', secret: 'ghp_secretsecret' });
    expect(JSON.stringify(await route({ kind: 'vault.status' }))).not.toContain('ghp_secretsecret');
  });

  it('rejects malformed message kinds and too-short passphrases', async () => {
    const { route } = await setup();
    expect(await route({ kind: 'nope' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await route({ kind: 'vault.setPassphrase', passphrase: 'short' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
  });

  it('unlocking a vault with no passphrase is a no-op that reports its status', async () => {
    const { route } = await setup();
    expect(await route({ kind: 'vault.unlock', passphrase: 'x' })).toEqual({ ok: true, data: { credentials: [], protected: false, locked: false } });
  });

  it('reports VAULT_LOCKED when an engine call needs a secret from a locked vault', async () => {
    const { route } = await setup();
    const put = await route({ kind: 'vault.put', label: 'GitHub', host: 'github.com', secret: 'ghp_abcdefghijkl' });
    const id = (put as { data: { id: string } }).data.id;
    await route({ kind: 'vault.setPassphrase', passphrase: 'correct horse battery staple' });
    await route({ kind: 'vault.lock' });
    expect(await route({ kind: 'engine', id: ID, type: 'repo.list', payload: {}, tokenId: id })).toMatchObject({ ok: false, error: { code: 'VAULT_LOCKED' } });
  });
});
