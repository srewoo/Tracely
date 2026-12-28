import { describe, expect, it } from 'vitest';
import type { Run } from '@tracely/shared';
import { handlers } from '../handlers';
import { useTempHome } from '../../test/helpers';
import { saveRun } from './runs';

describe('runs as the panel receives them', () => {
  useTempHome();

  it('has secrets replaced in quoted lines, so exports and issues carry none', async () => {
    const run: Run = {
      runId: 'r-1', kind: 'static', repoId: 'abcdefabcdef', symptom: 's', model: 'built-in rules', status: 'done', stage: 'ready', filesScanned: 1,
      findings: [{
        id: 's1', title: 't', summary: 's', trigger: 't', severity: 'high', severityRationale: 'r', confidence: 'medium', confidenceRationale: 'r',
        flow: { name: 'f', inferred: true, steps: [] }, verify: 'v', runtimeEvidence: 'Authorization: Bearer abcdefghijklmnop123456',
        evidence: [{ file: 'a.js', startLine: 1, endLine: 1, excerpt: 'const password = "hunter2hunter2";', type: 'static' }],
      }],
      resolved: [], provenance: null, error: null, startedAt: new Date().toISOString(), finishedAt: null,
    };
    await saveRun(run);
    const shown = JSON.stringify(await handlers['runs.get']?.run({ runId: 'r-1' }, () => undefined));
    expect(shown).toContain('[REDACTED]');
    expect(shown).not.toContain('hunter2');
    expect(shown).not.toContain('abcdefghijklmnop123456');
  });
});
