import type { Finding, Run } from '@tracely/shared';

export function fingerprintOf(f: Pick<Finding, 'title' | 'evidence'>): string {
  const title = f.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return `${title}|${f.evidence[0]?.file ?? ''}`;
}

const isRejected = (f: Finding): boolean => isRejectedReview(f.review);

export const isRejectedReview = (review: Finding['review']): boolean => review?.verdict === 'incorrect' || review?.status === 'dismissed';

/**
 * Compares a new run with earlier runs on the same repository: marks each finding new or persisting,
 * suppresses ones the user already dismissed or marked incorrect (in recent runs, or in the repository's
 * saved suppression list), and lists what the last run had that is now gone.
 */
export function applyLifecycle(
  findings: readonly Finding[], history: readonly Run[], suppressed: ReadonlySet<string> = new Set(),
  /** A team dismissal from the repository's .tracely/config.json. */
  teamDismissed: (f: Finding) => boolean = () => false,
): { findings: Finding[]; resolved: Array<{ title: string; file: string }> } {
  const past = history.filter((r) => r.status === 'done');
  const seen = new Set(past.flatMap((r) => r.findings.map((f) => f.fingerprint ?? fingerprintOf(f))));
  const rejected = new Set([...suppressed, ...past.flatMap((r) => r.findings.filter(isRejected).map((f) => f.fingerprint ?? fingerprintOf(f)))]);
  const annotated = findings.map((f) => {
    const fingerprint = fingerprintOf(f);
    return {
      ...f,
      fingerprint,
      lifecycle: seen.has(fingerprint) ? 'persisting' as const : 'new' as const,
      ...(rejected.has(fingerprint) || teamDismissed(f) ? { suppressed: true } : {}),
    };
  });
  const current = new Set(annotated.map((f) => f.fingerprint));
  const latest = past[0];
  const resolved = (latest?.findings ?? [])
    .filter((f) => !current.has(f.fingerprint ?? fingerprintOf(f)) && !isRejected(f))
    .map((f) => ({ title: f.title, file: f.evidence[0]?.file ?? '' }));
  return { findings: annotated, resolved };
}
