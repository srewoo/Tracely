import { describe, expect, it } from 'vitest';
import type { Finding } from '@tracely/shared';
import { NO_FILTER, filterFindings, languageOf, languagesIn } from './FindingFilters';

const f = (id: string, severity: Finding['severity'], extra: Partial<Finding> = {}): Finding => ({
  id, title: `Title ${id}`, summary: '', trigger: '', severity, severityRationale: '', confidence: 'low', confidenceRationale: '',
  flow: { name: `Flow ${id}`, inferred: true, steps: [] }, evidence: [{ file: `src/${id}.ts`, startLine: 1, endLine: 1, excerpt: '', type: 'model-inferred' }],
  verify: '', ...extra,
});
const ALL = [f('a', 'high'), f('b', 'low', { review: { status: 'fixed' } }), f('c', 'high', { suppressed: true })];

describe('filterFindings', () => {
  it('hides suppressed findings unless asked, and counts them', () => {
    expect(filterFindings(ALL, NO_FILTER)).toMatchObject({ suppressed: 1 });
    expect(filterFindings(ALL, NO_FILTER).visible.map((x) => x.id)).toEqual(['a', 'b']);
    expect(filterFindings(ALL, { ...NO_FILTER, showSuppressed: true }).visible).toHaveLength(3);
  });

  it('filters by severity, status (default open), and text across title, flow, and files', () => {
    expect(filterFindings(ALL, { ...NO_FILTER, severity: 'high' }).visible.map((x) => x.id)).toEqual(['a']);
    expect(filterFindings(ALL, { ...NO_FILTER, status: 'open' }).visible.map((x) => x.id)).toEqual(['a']);
    expect(filterFindings(ALL, { ...NO_FILTER, query: 'src/b' }).visible.map((x) => x.id)).toEqual(['b']);
  });

  it('filters by confidence', () => {
    const mixed = [f('a', 'high', { confidence: 'high' }), f('b', 'low')];
    expect(filterFindings(mixed, { ...NO_FILTER, confidence: 'high' }).visible.map((x) => x.id)).toEqual(['a']);
    expect(filterFindings(mixed, { ...NO_FILTER, confidence: 'medium' }).visible).toHaveLength(0);
  });

  it('filters by the language of any evidence file', () => {
    const ev = (file: string) => ({ file, startLine: 1, endLine: 1, excerpt: '', type: 'model-inferred' as const });
    const mixed = [f('py', 'high', { evidence: [ev('app/x.py')] }), f('both', 'high', { evidence: [ev('a.go'), ev('b.PY')] }), f('ts', 'low')];
    expect(filterFindings(mixed, { ...NO_FILTER, language: 'Python' }).visible.map((x) => x.id)).toEqual(['py', 'both']);
    expect(languagesIn(mixed)).toEqual(['Go', 'Python', 'TypeScript']);
    expect([languageOf('x.tsx'), languageOf('Gemfile'), languageOf('a.rb'), languageOf('Api.cs')]).toEqual(['TypeScript', 'Other', 'Ruby', 'C#']);
  });
});
