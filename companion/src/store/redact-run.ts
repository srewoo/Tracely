import type { Evidence, Run } from '@tracely/shared';
import { redactSecretText } from '../investigate/secrets';

const clean = (text: string): string => redactSecretText(text).text;
const cleanEvidence = <T extends Pick<Evidence, 'excerpt'>>(e: T): T => ({ ...e, excerpt: clean(e.excerpt) });

/**
 * A run as the panel gets it, and from there exports, Jira, and issue links: quoted lines have secrets
 * replaced. Static rules quote files as they are, and the stored run stays that way so findings can be
 * found again after the code moves.
 */
export function redactRun(run: Run): Run {
  return {
    ...run,
    findings: run.findings.map((f) => ({
      ...f,
      evidence: f.evidence.map(cleanEvidence),
      ...(f.runtimeEvidence ? { runtimeEvidence: clean(f.runtimeEvidence) } : {}),
    })),
    ...(run.answer ? { answer: { ...run.answer, evidence: run.answer.evidence.map(cleanEvidence) } } : {}),
  };
}
