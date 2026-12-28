import { describe, expect, it } from 'vitest';
import type { Finding, Run } from '@tracely/shared';
import { applyLifecycle, fingerprintOf } from './lifecycle';

const finding = (title: string, file: string, review?: Finding['review']): Finding => ({
  id: title, title, summary: '', trigger: '', severity: 'medium', severityRationale: '', confidence: 'low', confidenceRationale: '',
  flow: { name: '', inferred: true, steps: [] }, evidence: [{ file, startLine: 1, endLine: 1, excerpt: '', type: 'model-inferred' }], verify: '',
  ...(review ? { review } : {}),
});
const run = (findings: Finding[], status: Run['status'] = 'done'): Run => ({
  runId: 'r', repoId: 'abcdef012345', symptom: '', model: 'm', status, stage: 'ready', filesScanned: 0, findings,
  provenance: null, error: null, startedAt: '2026-01-01T00:00:00Z', finishedAt: null,
});

describe('applyLifecycle', () => {
  it('fingerprints ignore punctuation and case', () => {
    expect(fingerprintOf(finding('Expired coupons: still apply!', 'a.ts'))).toBe(fingerprintOf(finding('expired coupons still apply', 'a.ts')));
  });

  it('marks new and persisting findings and lists resolved ones', () => {
    const history = [run([finding('Old bug', 'a.ts'), finding('Kept bug', 'b.ts')])];
    const { findings, resolved } = applyLifecycle([finding('Kept bug', 'b.ts'), finding('Fresh bug', 'c.ts')], history);
    expect(findings.map((f) => f.lifecycle)).toEqual(['persisting', 'new']);
    expect(resolved).toEqual([{ title: 'Old bug', file: 'a.ts' }]);
  });

  it('suppresses findings the user already rejected, and does not call them resolved', () => {
    const history = [run([finding('Noise', 'a.ts', { verdict: 'incorrect', status: 'open' }), finding('Wontfix', 'b.ts', { status: 'dismissed' })])];
    const { findings, resolved } = applyLifecycle([finding('Noise', 'a.ts')], history);
    expect(findings[0]?.suppressed).toBe(true);
    expect(resolved).toEqual([]);
  });

  it('ignores failed and running runs', () => {
    const { findings } = applyLifecycle([finding('A', 'a.ts')], [run([finding('A', 'a.ts')], 'error')]);
    expect(findings[0]?.lifecycle).toBe('new');
  });
});
