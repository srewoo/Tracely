import { describe, expect, it } from 'vitest';
import type { Finding, Run } from '@tracely/shared';
import { useTempHome } from '../../test/helpers';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { paths } from '../paths';
import { applyLifecycle } from './lifecycle';
import { getRun, listRuns, markInterruptedRuns, pruneRuns, reviewFinding, saveRun } from './runs';
import { loadSuppressions } from './suppressions';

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

  it('sees a run rewritten by another process, not a stale cached copy', async () => {
    await saveRun(makeRun('r-x', 'cccccccccccc', '2026-01-01T00:00:00.000Z'));
    expect((await listRuns('cccccccccccc'))[0]?.symptom).toBe('s');
    // Another companion (a second Chrome profile) writes the same file.
    await new Promise((r) => setTimeout(r, 5));
    await writeFile(join(paths.runs(), 'r-x.json'), JSON.stringify({ ...makeRun('r-x', 'cccccccccccc', '2026-01-01T00:00:00.000Z'), symptom: 'changed elsewhere' }));
    expect((await listRuns('cccccccccccc'))[0]?.symptom).toBe('changed elsewhere');
  });

  it('keeps the newest runs, drops old ones, and never drops a running run', async () => {
    const repo = 'dddddddddddd';
    for (let i = 0; i < 5; i++) await saveRun(makeRun(`p-${i}`, repo, `2026-12-0${i + 1}T00:00:00.000Z`));
    await saveRun(makeRun('p-running', repo, '2026-11-01T00:00:00.000Z', 'running'));
    await saveRun(makeRun('p-ancient', repo, '2025-01-01T00:00:00.000Z'));
    const removed = await pruneRuns(repo, 3, Date.parse('2026-12-09T00:00:00.000Z'));
    expect(removed).toBe(3);
    expect((await listRuns(repo)).map((r) => r.runId)).toEqual(['p-4', 'p-3', 'p-2', 'p-running']);
  });

  it('remembers a dismissal after the run it was made on is pruned', async () => {
    const repo = 'eeeeeeeeeeee';
    const finding: Finding = {
      id: 'f1', title: 'Coupon never expires', summary: '', trigger: '', severity: 'medium', severityRationale: '', confidence: 'low', confidenceRationale: '',
      flow: { name: '', inferred: true, steps: [] }, evidence: [{ file: 'cart.ts', startLine: 1, endLine: 1, excerpt: '', type: 'model-inferred' }], verify: '',
    };
    await saveRun({ ...makeRun('d-1', repo, '2026-01-01T00:00:00.000Z'), findings: [finding] });
    await reviewFinding('d-1', 'f1', { status: 'dismissed' });
    await pruneRuns(repo, 0);
    expect(await listRuns(repo)).toEqual([]);
    const later = applyLifecycle([finding], [], await loadSuppressions(repo));
    expect(later.findings[0]?.suppressed).toBe(true);
    // Reopening it forgets the dismissal.
    await saveRun({ ...makeRun('d-2', repo, '2026-02-01T00:00:00.000Z'), findings: [finding] });
    await reviewFinding('d-2', 'f1', { status: 'open' });
    expect((await loadSuppressions(repo)).size).toBe(0);
  });
});
