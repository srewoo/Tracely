import { afterEach, describe, expect, it } from 'vitest';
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

  it('switches to the health screen when the host disconnects', () => {
    handleEvent({ id: '', type: 'host.disconnected', payload: { code: 'HOST_OFFLINE' } });
    expect(health.value).toMatchObject({ state: 'error', code: 'HOST_OFFLINE' });
  });
});
