// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { memoryKeyStore } from './keystore';
import { memoryArea } from './storage';
import { Vault } from './vault';

const SECRET = 'ghp_supersecretvalue1234';

function makeVault() {
  const local = memoryArea();
  const keys = memoryKeyStore();
  const session = memoryArea();
  return { vault: new Vault(local, keys, session), local, keys, session };
}

const PASSPHRASE = 'correct horse battery staple';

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
    expect(await vault.status()).toEqual({ credentials: [], protected: false, locked: false });
  });

  it('starts fresh over a slice 1 passphrase-wrapped record', async () => {
    const { vault, local } = makeVault();
    await local.set('vault', { version: 1, salt: 'x', credentials: [] });
    expect(await vault.status()).toEqual({ credentials: [], protected: false, locked: false });
  });

  describe('with a passphrase', () => {
    it('reseals existing secrets so the browser-held key alone opens nothing', async () => {
      const { vault, keys, local } = makeVault();
      const meta = await vault.put({ label: 'GitHub', host: 'github.com', secret: SECRET });
      await vault.setPassphrase(PASSPHRASE);
      expect(await keys.load()).toBeNull();
      expect(await vault.status()).toMatchObject({ protected: true, locked: false });
      expect(await vault.secret(meta.id)).toBe(SECRET);
      expect(JSON.stringify(await local.get('vault'))).not.toContain('supersecret');
    });

    it('refuses secrets while locked, and unlocks only with the right passphrase', async () => {
      const { vault } = makeVault();
      const meta = await vault.put({ label: 'GitHub', host: 'github.com', secret: SECRET });
      await vault.setPassphrase(PASSPHRASE);
      await vault.lock();
      expect(await vault.status()).toMatchObject({ protected: true, locked: true, credentials: [{ id: meta.id }] });
      await expect(vault.secret(meta.id)).rejects.toMatchObject({ code: 'VAULT_LOCKED' });
      await expect(vault.put({ label: 'X', host: 'x', secret: 'abcdefgh' })).rejects.toMatchObject({ code: 'VAULT_LOCKED' });
      await expect(vault.unlock('wrong passphrase here')).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await vault.unlock(PASSPHRASE);
      expect(await vault.secret(meta.id)).toBe(SECRET);
    });

    it('locks again when the browser session ends, because the key lived only in session storage', async () => {
      const { vault, local, keys } = makeVault();
      const meta = await vault.put({ label: 'GitHub', host: 'github.com', secret: SECRET });
      await vault.setPassphrase(PASSPHRASE);
      const restarted = new Vault(local, keys, memoryArea());
      await expect(restarted.secret(meta.id)).rejects.toMatchObject({ code: 'VAULT_LOCKED' });
      await restarted.unlock(PASSPHRASE);
      expect(await restarted.secret(meta.id)).toBe(SECRET);
    });

    it('changes the passphrase, and can go back to no passphrase', async () => {
      const { vault } = makeVault();
      const meta = await vault.put({ label: 'GitHub', host: 'github.com', secret: SECRET });
      await vault.setPassphrase(PASSPHRASE);
      await vault.setPassphrase('a different long passphrase');
      await vault.lock();
      await expect(vault.unlock(PASSPHRASE)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await vault.unlock('a different long passphrase');
      await vault.removePassphrase();
      expect(await vault.status()).toMatchObject({ protected: false, locked: false });
      expect(await vault.secret(meta.id)).toBe(SECRET);
    });
  });
});
