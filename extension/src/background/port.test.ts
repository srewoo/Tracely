// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { VERSION } from '@tracely/shared';
import type { Envelope } from '@tracely/shared';
import { CompanionPort, type NativeApi, type NativePort } from './port';

interface Sent { readonly id: string; readonly type: string; readonly payload: unknown }

class FakePort implements NativePort {
  readonly sent: Sent[] = [];
  private readonly messageListeners: Array<(m: unknown) => void> = [];
  private readonly disconnectListeners: Array<() => void> = [];
  readonly onMessage = { addListener: (cb: (m: unknown) => void): void => { this.messageListeners.push(cb); } };
  readonly onDisconnect = { addListener: (cb: () => void): void => { this.disconnectListeners.push(cb); } };
  postMessage(message: unknown): void { this.sent.push(message as Sent); }
  deliver(message: unknown): void { for (const cb of this.messageListeners) cb(message); }
  drop(): void { for (const cb of this.disconnectListeners) cb(); }
}

function setup(lastError?: string) {
  const ports: FakePort[] = [];
  const native: NativeApi = {
    connectNative: () => { const p = new FakePort(); ports.push(p); return p; },
    lastErrorMessage: () => lastError,
  };
  const events: Envelope[] = [];
  const disconnects: string[] = [];
  const port = new CompanionPort(native, (e) => events.push(e), (c) => disconnects.push(c));
  const current = (): FakePort => {
    const p = ports.at(-1);
    if (!p) throw new Error('no port opened');
    return p;
  };
  return { port, ports, events, disconnects, current };
}

describe('CompanionPort', () => {
  it('resolves replies by id and forwards other envelopes as events', async () => {
    const s = setup();
    const reply = s.port.request('hello', { extVersion: VERSION });
    const id = s.current().sent[0]?.id;
    s.current().deliver({ id: 'r-1', type: 'run.progress', payload: { stage: 'analyzing' } });
    s.current().deliver({ id, type: 'hello.ok', payload: { version: VERSION } });
    await expect(reply).resolves.toEqual({ version: VERSION });
    expect(s.events).toEqual([{ id: 'r-1', type: 'run.progress', payload: { stage: 'analyzing' } }]);
  });

  it('rejects error replies with their code', async () => {
    const s = setup();
    const reply = s.port.request('repo.connect', {});
    s.current().deliver({ id: s.current().sent[0]?.id, type: 'error', payload: { code: 'CLONE_AUTH', message: 'nope' } });
    await expect(reply).rejects.toMatchObject({ code: 'CLONE_AUTH', message: 'nope' });
  });

  it('reassembles chunked replies in any order', async () => {
    const s = setup();
    const reply = s.port.request('runs.get', {});
    const id = s.current().sent[0]?.id;
    const data = Buffer.from(JSON.stringify({ big: 'é'.repeat(10) })).toString('base64');
    s.current().deliver({ id, type: 'runs.get.ok', part: 1, parts: 2, payload: data.slice(8) });
    s.current().deliver({ id, type: 'runs.get.ok', part: 0, parts: 2, payload: data.slice(0, 8) });
    await expect(reply).resolves.toEqual({ big: 'é'.repeat(10) });
  });

  it('reports a missing host and reconnects on the next request', async () => {
    const s = setup('Specified native messaging host not found.');
    const reply = s.port.request('hello', {});
    const assertion = expect(reply).rejects.toMatchObject({ code: 'HOST_NOT_INSTALLED' });
    s.current().drop();
    await assertion;
    expect(s.disconnects).toEqual(['HOST_NOT_INSTALLED']);
    void s.port.request('hello', {}).catch(() => undefined);
    expect(s.ports).toHaveLength(2);
  });

  it('times out when the host never answers', async () => {
    vi.useFakeTimers();
    const s = setup();
    const assertion = expect(s.port.request('hello', {}, 1000)).rejects.toMatchObject({ code: 'HOST_OFFLINE' });
    vi.advanceTimersByTime(1001);
    await assertion;
    vi.useRealTimers();
  });
});
