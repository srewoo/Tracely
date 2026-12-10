import { describe, expect, it } from 'vitest';
import type { Finding, Run } from '@tracely/shared';
import { useTempHome } from '../../test/helpers';
import { qualityStats } from './quality';
import { pruneRuns, reviewFinding, runsFor, saveRun } from './runs';
import { loadVerdicts, type VerdictEntry } from './verdicts';

const finding = (id: string, title: string, type: 'model-inferred' | 'static' = 'model-inferred', extra: Partial<Finding> = {}): Finding => ({
  id, title, summary: '', trigger: '', severity: 'medium', severityRationale: '', confidence: 'low', confidenceRationale: '',
  flow: { name: '', inferred: true, steps: [] }, evidence: [{ file: 'a.ts', startLine: 1, endLine: 1, excerpt: '', type }], verify: '', ...extra,
});
const run = (runId: string, model: string, findings: Finding[], promptTokens = 1000): Run => ({
  runId, kind: 'scan', repoId: 'aaaaaaaaaaaa', symptom: '', model, status: 'done', stage: 'ready', filesScanned: 1, findings,
  provenance: { repoId: 'aaaaaaaaaaaa', sha: 's', source: 'folder', provider: 'openai', model, local: false, promptTokens, startedAt: '', finishedAt: '' },
  error: null, startedAt: '2026-12-01T00:00:00Z', finishedAt: null,
});
const verdict = (model: string, fingerprint: string, v: Partial<VerdictEntry>): VerdictEntry => ({
  repoId: 'aaaaaaaaaaaa', provider: 'openai', model, fingerprint, dismissed: false, doubleChecked: false, disputed: false, at: '2026-12-08T00:00:00Z', ...v,
});

describe('quality stats', () => {
  it('counts each finding once per model, and splits rule hits from model findings', () => {
    const f1 = finding('m1', 'Off by one');
    const s = qualityStats([run('r1', 'gpt-x', [f1, finding('s1', 'Swallowed error', 'static')]), run('r2', 'gpt-x', [f1])], []);
    expect(s.rows.map((r) => [r.model, r.shown]).sort()).toEqual([['built-in rules', 1], ['gpt-x', 1]]);
  });

  it('rates incorrect over judged findings only, with reasons, a 30-day trend, and how the second review held up', () => {
    const now = Date.parse('2026-12-09T00:00:00Z');
    const s = qualityStats([], [
      verdict('gpt-x', 'a', { verdict: 'useful', doubleChecked: true }),
      verdict('gpt-x', 'b', { verdict: 'incorrect', reason: 'intended-behavior', disputed: true }),
      verdict('gpt-x', 'c', { verdict: 'incorrect', reason: 'wrong-trace', at: '2026-09-01T00:00:00Z' }),
      verdict('gpt-x', 'd', { dismissed: true }),
    ], now);
    const row = s.rows[0];
    expect(row).toMatchObject({ useful: 1, incorrect: 2, dismissed: 1, reasons: { 'intended-behavior': 1, 'wrong-trace': 1 }, recent: { useful: 1, incorrect: 1 }, doubleChecked: { useful: 1 }, disputed: { incorrect: 1 } });
    expect(row?.incorrectRate).toBeCloseTo(2 / 3);
    expect(s.judged).toBe(3);
  });

  it('reports tokens per useful finding from the kept runs', () => {
    const useful = finding('m1', 'Real bug', 'model-inferred', { review: { verdict: 'useful', status: 'open' } });
    const s = qualityStats([run('r1', 'gpt-x', [useful], 3000), run('r2', 'gpt-x', [], 1000)], []);
    expect(s.rows[0]?.tokensPerUseful).toBe(4000);
  });

  describe('verdict ledger', () => {
    useTempHome();

    it('keeps a verdict after the run it was given on is pruned', async () => {
      await saveRun(run('scan-1', 'gpt-x', [finding('m1', 'Real bug')]));
      await reviewFinding('scan-1', 'm1', { verdict: 'useful' });
      await pruneRuns('aaaaaaaaaaaa', 0);
      expect(await runsFor('aaaaaaaaaaaa')).toEqual([]);
      const s = qualityStats(await runsFor(), await loadVerdicts());
      expect(s.rows[0]).toMatchObject({ model: 'gpt-x', useful: 1, shown: 0 });
    });

    it('updates a changed verdict in place, and forgets a cleared one', async () => {
      await saveRun(run('scan-2', 'gpt-x', [finding('m1', 'Maybe bug')]));
      await reviewFinding('scan-2', 'm1', { verdict: 'useful' });
      await reviewFinding('scan-2', 'm1', { verdict: 'incorrect', reason: 'already-handled' });
      expect((await loadVerdicts()).map((v) => [v.verdict, v.reason])).toEqual([['incorrect', 'already-handled']]);
      await reviewFinding('scan-2', 'm1', { verdict: null });
      expect(await loadVerdicts()).toEqual([]);
    });
  });
});
