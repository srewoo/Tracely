import { describe, expect, it } from 'vitest';
import type { Finding } from '@tracely/shared';
import { markUntested, testGaps } from './test-gaps';

const finding = (file: string, category?: Finding['category']): Finding => ({
  id: file, title: 't', summary: '', trigger: '', severity: 'low', severityRationale: '', confidence: 'low', confidenceRationale: '',
  flow: { name: 'f', inferred: true, steps: [] }, evidence: [{ file, startLine: 1, endLine: 1, excerpt: '', type: 'static' }], verify: '',
  ...(category ? { category } : {}),
});

describe('test gaps', () => {
  it('lists the riskiest untested source files, leaving out tests, mocks, and test helpers', () => {
    const files = ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/a.test.ts', 'src/mocks/db.ts', 'src/store_mock.go'];
    const { report, untested } = testGaps([{ test: 'src/a.test.ts', covers: ['src/a.ts'] }], files, new Map([['src/b.ts', 1], ['src/c.ts', 5]]));
    expect(report).toEqual({ testFiles: 1, sourceFiles: 3, covered: 1, riskiestUntested: ['src/c.ts', 'src/b.ts'] });
    expect([...untested].sort()).toEqual(['src/b.ts', 'src/c.ts']);
  });

  it('marks code findings in untested files, but not dependency or infra findings, and nothing when there are no tests', () => {
    const untested = new Set(['src/b.ts', 'package-lock.json']);
    const marked = markUntested([finding('src/a.ts'), finding('src/b.ts'), finding('package-lock.json', 'dependency')], untested, 3);
    expect(marked.map((f) => f.untested ?? false)).toEqual([false, true, false]);
    expect(markUntested([finding('src/b.ts')], untested, 0)[0]?.untested).toBeUndefined();
  });
});
