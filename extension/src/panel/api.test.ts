import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { dropStopped, engine, isWaiting } from './api';

const listeners: Array<(m: unknown) => void> = [];
const sendMessage = vi.fn();
const sentId = (n = 0): string => (sendMessage.mock.calls[n]?.[0] as { id: string }).id;
const event = (id: string, type: string, payload: unknown): void => { for (const l of listeners) l({ kind: 'event', env: { id, type, payload } }); };

beforeEach(() => {
  sendMessage.mockReset().mockResolvedValue({ ok: true, data: { engineId: 'e1' } });
  vi.stubGlobal('chrome', { runtime: { sendMessage, onMessage: { addListener: (l: (m: unknown) => void) => listeners.push(l), removeListener: () => undefined } } });
});
afterEach(() => { dropStopped(null); vi.unstubAllGlobals(); });

describe('engine requests', () => {
  it('resolves with the reply that carries its id, however late', async () => {
    const reply = engine('repo.list', {}, z.array(z.string()));
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalled());
    event('another', 'repo.list.ok', ['no']);
    event(sentId(), 'repo.list.ok', ['yes']);
    expect(await reply).toEqual(['yes']);
    expect(isWaiting()).toBe(false);
  });

  it('rejects with the error the engine reports', async () => {
    const reply = engine('repo.list', {}, z.unknown());
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalled());
    event(sentId(), 'error', { code: 'REPO_BUSY', message: 'busy' });
    await expect(reply).rejects.toMatchObject({ code: 'REPO_BUSY', message: 'busy' });
  });

  it('rejects when the request was never accepted', async () => {
    sendMessage.mockResolvedValue({ ok: false, error: { code: 'VAULT_LOCKED', message: 'locked' } });
    await expect(engine('repo.list', {}, z.unknown())).rejects.toMatchObject({ code: 'VAULT_LOCKED' });
    expect(isWaiting()).toBe(false);
  });

  it('fails only the requests a stopped engine had taken', async () => {
    const lost = engine('repo.list', {}, z.unknown());
    const caught = lost.catch((err: unknown) => err);
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    await new Promise((r) => { setTimeout(r, 0); });
    sendMessage.mockResolvedValue({ ok: true, data: { engineId: 'e2' } });
    const kept = engine('repo.list', {}, z.unknown());
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2));
    await new Promise((r) => { setTimeout(r, 0); });
    dropStopped('e2');
    expect(await caught).toMatchObject({ code: 'ENGINE_STOPPED' });
    event(sentId(1), 'repo.list.ok', 1);
    expect(await kept).toBe(1);
  });
});
