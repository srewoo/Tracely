import { describe, expect, it } from 'vitest';
import type { Run } from '@tracely/shared';
import { makeRepo } from '../../test/helpers';
import { reanchorRun } from './reanchor';

const run = (startLine: number): Run => ({
  runId: 'r', repoId: 'abcdef012345', symptom: '', model: 'm', status: 'done', stage: 'ready', filesScanned: 0, provenance: null, error: null, startedAt: '', finishedAt: null,
  findings: [{
    id: 'f1', title: 't', summary: '', trigger: '', severity: 'low', severityRationale: '', confidence: 'low', confidenceRationale: '', verify: '',
    flow: { name: '', inferred: true, steps: [{ label: 's', file: 'a.ts', line: startLine }] },
    evidence: [{ file: 'a.ts', startLine, endLine: startLine + 1, excerpt: 'return total - coupon.amount;\n}', type: 'model-inferred' }],
  }],
});

describe('reanchorRun', () => {
  it('follows code that moved and leaves unmoved code alone', async () => {
    const dir = makeRepo({ 'a.ts': '// header\n// more\n\nfunction f() {\n  return total - coupon.amount;\n}\n' });
    const moved = (await reanchorRun(run(2), dir)).findings[0];
    expect(moved?.evidence[0]).toMatchObject({ startLine: 5, endLine: 6 });
    expect(moved?.flow.steps[0]?.line).toBe(5);
    expect(moved).not.toHaveProperty('outdated');
    expect((await reanchorRun(run(5), dir)).findings[0]?.evidence[0]?.startLine).toBe(5);
  });

  it('marks findings outdated when their code is gone', async () => {
    const dir = makeRepo({ 'a.ts': 'function f() {\n  return 0;\n}\n' });
    expect((await reanchorRun(run(2), dir)).findings[0]?.outdated).toBe(true);
  });
});
