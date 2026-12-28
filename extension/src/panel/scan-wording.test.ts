import { describe, expect, it } from 'vitest';
import type { Run } from '@tracely/shared';
import { runToMarkdown } from './markdown';
import { runToHtml } from './report-html';
import { LEADS_NOTE, isLeadScan, resultCount } from './scan-wording';

const PROVENANCE = { repoId: 'r', sha: 'a1b2c3d4', source: 'folder', provider: 'ollama', model: 'm', local: true, startedAt: '', finishedAt: '' } as Run['provenance'];
const FINDING = {
  id: 'f1', title: 'Rounding is wrong', summary: 's', trigger: 't', severity: 'medium', severityRationale: '', confidence: 'medium', confidenceRationale: '',
  flow: { name: '', inferred: true, steps: [] }, evidence: [{ file: 'a.ts', startLine: 1, endLine: 1, excerpt: 'x', type: 'model-inferred' }], verify: 'v',
} as Run['findings'][number];
const scan = (scope: NonNullable<Run['scan']>['scope'], more: Partial<Run> = {}): Run => ({
  runId: 'r1', kind: 'scan', repoId: 'r', symptom: 'Risk scan', model: 'm', status: 'done', stage: 'ready', filesScanned: 1, findings: [FINDING],
  provenance: PROVENANCE, error: null, startedAt: '2026-01-01T00:00:00Z', finishedAt: null, scan: { outcome: 'findings', ...(scope ? { scope } : {}) }, ...more,
});

describe('scan wording', () => {
  it('calls broad model reviews leads, and nothing else', () => {
    expect(resultCount(scan({ kind: 'full' }), 2)).toBe('2 leads to check');
    expect(resultCount(scan({ kind: 'directory', path: 'src' }), 1)).toBe('1 lead to check');
    expect(resultCount(scan({ kind: 'changed' }), 2)).toBe('2 findings');
    expect(isLeadScan(scan({ kind: 'full' }, { provenance: null }))).toBe(false); // Rules only.
    expect(isLeadScan(scan(undefined))).toBe(false); // An old run without a saved scope.
    expect(resultCount(scan({ kind: 'full' }, { kind: 'investigate' }), 1)).toBe('1 candidate cause');
  });

  it('carries the caveat into exported reports', () => {
    for (const report of [runToMarkdown(scan({ kind: 'full' }), undefined), runToHtml(scan({ kind: 'full' }), undefined)]) expect(report).toContain(LEADS_NOTE);
    for (const report of [runToMarkdown(scan({ kind: 'changed' }), undefined), runToHtml(scan({ kind: 'changed' }), undefined)]) expect(report).not.toContain(LEADS_NOTE);
  });

  it('never presents an empty result as proof', () => {
    const empty = scan({ kind: 'full' }, { findings: [], scan: { outcome: 'clean', scope: { kind: 'full' } } });
    for (const report of [runToMarkdown(empty, undefined), runToHtml(empty, undefined)]) expect(report).toContain('isn’t proof there are none');
  });
});
