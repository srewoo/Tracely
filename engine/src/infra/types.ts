import type { Finding, Severity } from '@tracely/shared';

export type InfraKind = 'dockerfile' | 'kubernetes' | 'migration';

/** One problem a rule found, before it is turned into a Finding. Lines are 1-based. */
export interface InfraIssue {
  readonly rule: string;
  readonly title: string;
  /** What breaks, in one sentence. */
  readonly summary: string;
  readonly trigger: string;
  readonly severity: Severity;
  readonly category: 'infra' | 'security';
  readonly line: number;
  readonly endLine: number;
  readonly excerpt: string;
  readonly verify: string;
  readonly fix: string;
}

export const FLOW_NAME: Readonly<Record<InfraKind, string>> = {
  dockerfile: 'Dockerfile',
  kubernetes: 'Kubernetes',
  migration: 'Database migration',
};

/** The cited lines, trimmed and capped so one long line cannot bloat a finding. */
export function excerptOf(lines: readonly string[], startLine: number, endLine: number): string {
  return lines.slice(startLine - 1, Math.min(endLine, startLine + 4)).map((l) => l.trimEnd()).join('\n').slice(0, 400);
}

export function toFinding(id: string, kind: InfraKind, file: string, issue: InfraIssue): Finding {
  return {
    id,
    title: issue.title,
    summary: issue.summary,
    trigger: issue.trigger,
    severity: issue.severity,
    severityRationale: `Rated ${issue.severity} from the file alone; it does not show how the service is deployed around this.`,
    confidence: 'medium',
    confidenceRationale: `Matched by an exact pattern (${issue.rule}); whether it applies depends on the deployment around the file.`,
    flow: { name: FLOW_NAME[kind], inferred: true, steps: [] },
    evidence: [{ file, startLine: issue.line, endLine: issue.endLine, excerpt: issue.excerpt, type: 'static' }],
    verify: issue.verify,
    fixDirection: issue.fix,
    category: issue.category,
  };
}
