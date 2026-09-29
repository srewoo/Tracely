// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { memoryKeyStore } from './keystore';
import { memoryArea } from './storage';
import { Vault } from './vault';

const SECRET = 'ghp_supersecretvalue1234';

function makeVault() {
  const local = memoryArea();
  const keys = memoryKeyStore();
  return { vault: new Vault(local, keys), local, keys };
}

describe('Vault', () => {
  it('stores secrets encrypted and reads them back without any passphrase', async () => {
    const { vault, local } = makeVault();
    const meta = await vault.put({ label: 'GitHub', host: 'github.com', secret: SECRET });
    expect(meta).toMatchObject({ kind: 'git', label: 'GitHub', last4: '1234' });
    expect(JSON.stringify(await local.get('vault'))).not.toContain('supersecret');
    expect(await vault.secret(meta.id)).toBe(SECRET);
  });

  it('keeps provider keys apart from git tokens and removes one at a time', async () => {
    const { vault } = makeVault();
    const git = await vault.put({ label: 'GitHub', host: 'github.com', secret: SECRET });
    await vault.put({ kind: 'provider', label: 'OpenAI', host: 'api.openai.com', secret: 'sk-openai-9999' });
    expect((await vault.status()).credentials.map((c) => c.kind)).toEqual(['git', 'provider']);
    await vault.remove(git.id);
    await expect(vault.secret(git.id)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('cannot decrypt once the browser-held key is gone, and clear() wipes everything', async () => {
    const { vault, keys } = makeVault();
    const meta = await vault.put({ label: 'GitHub', host: 'github.com', secret: SECRET });
    await keys.clear();
    await expect(vault.secret(meta.id)).rejects.toThrow();
    await vault.clear();
    expect(await vault.status()).toEqual({ credentials: [] });
  });

  it('starts fresh over a slice 1 passphrase-wrapped record', async () => {
    const { vault, local } = makeVault();
    await local.set('vault', { version: 1, salt: 'x', credentials: [] });
    expect(await vault.status()).toEqual({ credentials: [] });
  });
});
