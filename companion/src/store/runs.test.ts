import { describe, expect, it } from 'vitest';
import type { Run } from '@tracely/shared';
import { useTempHome } from '../../test/helpers';
import { getRun, listRuns, markInterruptedRuns, reviewFinding, saveRun } from './runs';

const makeRun = (runId: string, repoId: string, startedAt: string, status: Run['status'] = 'done'): Run => ({
  runId, repoId, symptom: 's', model: 'm', status, stage: 'ready', filesScanned: 0, findings: [],
  provenance: null, error: null, startedAt, finishedAt: null,
});

describe('run store', () => {
  useTempHome();

  it('saves, reads, and lists runs newest first per repository', async () => {
    await saveRun(makeRun('r-1', 'aaaaaaaaaaaa', '2026-01-01T00:00:00.000Z'));
    await saveRun(makeRun('r-2', 'aaaaaaaaaaaa', '2026-01-02T00:00:00.000Z'));
    await saveRun(makeRun('r-3', 'bbbbbbbbbbbb', '2026-01-03T00:00:00.000Z'));
    expect((await getRun('r-1')).runId).toBe('r-1');
    expect((await listRuns('aaaaaaaaaaaa')).map((r) => r.runId)).toEqual(['r-2', 'r-1']);
  });

  it('rejects run ids that could escape the runs directory', async () => {
    await expect(getRun('../../etc/passwd')).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('marks runs left running by a previous process as interrupted', async () => {
    await saveRun(makeRun('r-9', 'aaaaaaaaaaaa', '2026-01-01T00:00:00.000Z', 'running'));
    await markInterruptedRuns();
    expect(await getRun('r-9')).toMatchObject({ status: 'error', error: { code: 'INTERNAL' } });
  });
});

describe('finding reviews', () => {
  useTempHome();
  const withFinding = (): Run => ({
    ...makeRun('r-5', 'aaaaaaaaaaaa', '2026-01-01T00:00:00.000Z'),
    findings: [{
      id: 'f1', title: 't', summary: '', trigger: '', severity: 'low', severityRationale: '', confidence: 'low', confidenceRationale: '',
      flow: { name: '', inferred: true, steps: [] }, evidence: [{ file: 'a.ts', startLine: 1, endLine: 1, excerpt: '', type: 'model-inferred' }], verify: '',
    }],
  });

  it('stores verdicts, reasons, statuses, and notes, and clears the reason when the verdict changes', async () => {
    await saveRun(withFinding());
    await reviewFinding('r-5', 'f1', { verdict: 'incorrect', reason: 'intended-behavior', note: 'by design' });
    expect((await getRun('r-5')).findings[0]?.review).toMatchObject({ verdict: 'incorrect', reason: 'intended-behavior', status: 'open', note: 'by design' });
    await reviewFinding('r-5', 'f1', { verdict: 'useful', status: 'investigating' });
    const review = (await getRun('r-5')).findings[0]?.review;
    expect(review).toMatchObject({ verdict: 'useful', status: 'investigating', note: 'by design' });
    expect(review).not.toHaveProperty('reason');
    await reviewFinding('r-5', 'f1', { verdict: null });
    expect((await getRun('r-5')).findings[0]?.review).not.toHaveProperty('verdict');
  });

  it('rejects unknown findings', async () => {
    await saveRun(withFinding());
    await expect(reviewFinding('r-5', 'nope', { status: 'fixed' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});
