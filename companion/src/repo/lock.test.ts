import { describe, expect, it } from 'vitest';
import { TracelyError } from '@tracely/shared';
import { withSignal } from '../cancel';
import { isRepoBusy, isRepoRunning, tryRepoLock, withRepoLock } from './lock';

const deferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
};

describe('repository lock', () => {
  it('runs holders of one repository one after another, in order', async () => {
    const order: string[] = [];
    const gate = deferred();
    const first = withRepoLock('aaaaaaaaaaaa', async () => { order.push('first start'); await gate.promise; order.push('first end'); });
    const second = withRepoLock('aaaaaaaaaaaa', async () => { order.push('second'); });
    await Promise.resolve();
    expect(order).toEqual(['first start']);
    gate.resolve();
    await Promise.all([first, second]);
    expect(order).toEqual(['first start', 'first end', 'second']);
    expect(isRepoBusy('aaaaaaaaaaaa')).toBe(false);
  });

  it('lets different repositories run at the same time', async () => {
    const gate = deferred();
    const slow = withRepoLock('bbbbbbbbbbbb', () => gate.promise);
    await expect(withRepoLock('cccccccccccc', async () => 'done')).resolves.toBe('done');
    gate.resolve();
    await slow;
  });

  it('refuses maintenance while a run holds the repository', async () => {
    const gate = deferred();
    const held = withRepoLock('dddddddddddd', () => gate.promise, 'run');
    expect(isRepoRunning('dddddddddddd')).toBe(true);
    await expect(tryRepoLock('dddddddddddd', async () => 'x')).rejects.toMatchObject({ code: 'REPO_BUSY' });
    gate.resolve();
    await held;
    expect(isRepoRunning('dddddddddddd')).toBe(false);
    await expect(tryRepoLock('dddddddddddd', async () => 'x')).resolves.toBe('x');
  });

  it('refuses maintenance while a run is queued behind a short task', async () => {
    const gate = deferred();
    const task = withRepoLock('ffffffffffff', () => gate.promise);
    const run = withRepoLock('ffffffffffff', async () => 'run', 'run');
    await expect(tryRepoLock('ffffffffffff', async () => 'x')).rejects.toMatchObject({ code: 'REPO_BUSY' });
    gate.resolve();
    await Promise.all([task, run]);
  });

  it('queues a quick request behind another short task instead of refusing it', async () => {
    const order: string[] = [];
    const gate = deferred();
    const estimate = withRepoLock('gggggggggggg', async () => { await gate.promise; order.push('first estimate'); });
    expect(isRepoBusy('gggggggggggg')).toBe(true);
    expect(isRepoRunning('gggggggggggg')).toBe(false);
    const next = tryRepoLock('gggggggggggg', async () => { order.push('second estimate'); return 'ok'; });
    gate.resolve();
    await expect(next).resolves.toBe('ok');
    await estimate;
    expect(order).toEqual(['first estimate', 'second estimate']);
  });

  it('stops waiting when the queued run is cancelled, and releases after a failure', async () => {
    const gate = deferred();
    const held = withRepoLock('eeeeeeeeeeee', () => gate.promise);
    const controller = new AbortController();
    let ran = false;
    const queued = withSignal(controller.signal, () => withRepoLock('eeeeeeeeeeee', async () => { ran = true; }));
    controller.abort();
    await expect(queued).rejects.toBeInstanceOf(TracelyError);
    expect(ran).toBe(false);
    gate.resolve();
    await held;
    await expect(withRepoLock('eeeeeeeeeeee', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    await expect(withRepoLock('eeeeeeeeeeee', async () => 'free')).resolves.toBe('free');
  });
});
