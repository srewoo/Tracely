// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Envelope } from '@tracely/shared';
import { EngineHost, type WorkerLike } from './host';

function setup() {
  const posted: unknown[] = [];
  const events: Envelope[] = [];
  const close = vi.fn();
  const worker: WorkerLike = { postMessage: (m) => { posted.push(m); }, onmessage: null, onerror: null };
  const host = new EngineHost({ engineId: 'e1', worker, broadcast: (env) => { events.push(env); }, close, idleMs: 1000 });
  const reply = (env: Envelope): void => worker.onmessage?.({ data: env } as MessageEvent<unknown>);
  return { host, worker, posted, events, close, reply };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('EngineHost', () => {
  it('takes a request at once and broadcasts the reply later', () => {
    const { host, posted, events, reply } = setup();
    const env = { id: 'a', type: 'repo.list', payload: {} };
    expect(host.receive({ target: 'engine', env })).toEqual({ engineId: 'e1' });
    expect(posted).toEqual([env]);
    reply({ id: 'a', type: 'repo.list.ok', payload: [] });
    expect(events).toEqual([{ id: 'a', type: 'repo.list.ok', payload: [] }]);
  });

  it('answers a health check without bothering the worker, and ignores other messages', () => {
    const { host, posted } = setup();
    expect(host.receive({ target: 'engine' })).toEqual({ engineId: 'e1' });
    expect(host.receive({ kind: 'health' })).toBeUndefined();
    expect(posted).toEqual([]);
  });

  it('stays open while a request or a run is in progress, then closes after a quiet while', () => {
    const { host, close, reply } = setup();
    host.receive({ target: 'engine', env: { id: 'a', type: 'scan.start', payload: {} } });
    vi.advanceTimersByTime(5000);
    reply({ id: 'a', type: 'scan.start.ok', payload: { runId: 'r1' } });
    vi.advanceTimersByTime(5000);
    expect(close).not.toHaveBeenCalled();
    reply({ id: 'r1', type: 'run.done', payload: { runId: 'r1' } });
    vi.advanceTimersByTime(999);
    expect(close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('says so and closes when the worker dies', () => {
    const { worker, events, close } = setup();
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    worker.onerror?.({ message: 'out of memory' } as ErrorEvent);
    expect(events).toEqual([{ id: '', type: 'engine.stopped', payload: { engineId: 'e1' } }]);
    expect(close).toHaveBeenCalled();
    quiet.mockRestore();
  });
});
