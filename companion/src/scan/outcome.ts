import type { Finding, Provenance, ScanReport } from '@tracely/shared';

/** How many of the riskiest unreviewed files a partial scan lists. */
export const UNREVIEWED_SHOWN = 10;

/**
 * A scan's honest result, from the findings the user will actually see (team and personal dismissals,
 * and findings the second review could not confirm, removed). "clean" only when the model reviewed every file in scope; otherwise an empty result is
 * "partial", because the files it never read could hold anything.
 */
export function scanOutcome(report: ScanReport, provenance: Provenance | null | undefined, findings: readonly Finding[]): NonNullable<ScanReport['outcome']> {
  if (report.outcome === 'rules-only') return 'rules-only';
  if (findings.some((f) => !f.suppressed && !f.unconfirmed)) return 'findings';
  const c = provenance?.coverage;
  return c && (c.files < c.of || c.stoppedBy !== undefined) ? 'partial' : 'clean';
}
