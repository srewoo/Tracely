import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Run } from '@tracely/shared';
import { health, runs } from '../state';
import { handleEvent } from './events';

const RUN: Run = {
  runId: 'r-1', repoId: 'abcdef012345', symptom: 's', model: 'm', status: 'running', stage: 'queued',
  filesScanned: 0, findings: [], provenance: null, error: null, startedAt: '2026-09-28T00:00:00Z', finishedAt: null,
};

afterEach(() => {
  runs.value = [];
  health.value = { state: 'checking' };
});

describe('handleEvent', () => {
  it('patches progress onto a known run', () => {
    runs.value = [RUN];
    handleEvent({ id: 'r-1', type: 'run.progress', payload: { runId: 'r-1', stage: 'analyzing', filesScanned: 4 } });
    expect(runs.value[0]).toMatchObject({ stage: 'analyzing', filesScanned: 4 });
  });

  it('looks for a running engine when one says it stopped', async () => {
    const sendMessage = vi.fn(async () => ({ ok: false, error: { code: 'ENGINE_STOPPED', message: 'gone' } }));
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    handleEvent({ id: '', type: 'engine.stopped', payload: { engineId: 'e1' } });
    await vi.waitFor(() => expect(health.value).toMatchObject({ state: 'error', code: 'ENGINE_STOPPED' }));
    expect(sendMessage).toHaveBeenCalledWith({ kind: 'health' });
    vi.unstubAllGlobals();
  });
});
