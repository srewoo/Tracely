import type { Finding, TestGapReport, TestLink } from '@tracely/shared';
import { isTestFile } from '../analysis/tests';

const SHOWN = 10;
/** Test helpers and mocks are not product code: nobody writes tests for them. */
const SUPPORT = /(^|\/)(mocks?|mockdata|testsupport|testdata|testutils?|fixtures?)\/|_mock\.go$|(^|\/)mock_[^/]+$/i;

/**
 * Which in-scope source files no test points at (by import or by name), riskiest first. Reported beside the
 * findings rather than as findings: a missing test is a gap to plan for, not a defect to fix today.
 */
export function testGaps(links: readonly TestLink[], files: readonly string[], risk: ReadonlyMap<string, number>): { report: TestGapReport; untested: ReadonlySet<string> } {
  const covered = new Set(links.flatMap((l) => l.covers));
  const sources = files.filter((f) => !isTestFile(f) && !SUPPORT.test(f));
  const untested = new Set(sources.filter((f) => !covered.has(f)));
  const riskiestUntested = [...untested].sort((a, b) => (risk.get(b) ?? 0) - (risk.get(a) ?? 0) || a.localeCompare(b)).slice(0, SHOWN);
  return {
    report: { testFiles: links.length, sourceFiles: sources.length, covered: sources.length - untested.size, riskiestUntested },
    untested,
  };
}

/** Marks code findings whose file no test touches. Pointless when the repository has no tests at all. */
export function markUntested(findings: readonly Finding[], untested: ReadonlySet<string>, testFiles: number): Finding[] {
  if (testFiles === 0) return [...findings];
  return findings.map((f) => {
    const file = f.evidence[0]?.file;
    const code = f.category === undefined || f.category === 'bug' || f.category === 'security' || f.category === 'performance';
    return code && file && untested.has(file) ? { ...f, untested: true } : f;
  });
}
