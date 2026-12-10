import type { Evidence, Finding, Severity } from '@tracely/shared';
import { displayId, maxSeverity, compareVersions, type Hit } from './advisory';
import { LineReader } from './evidence';

const ORDER: Readonly<Record<Severity, number>> = { critical: 0, high: 1, medium: 2, low: 3 };
const MEDIUM_WHY = 'The vulnerable version is installed; whether your code calls the vulnerable function is not checked';

const groupKey = (h: Hit): string => `${h.pkg.manifest}\0${h.pkg.ecosystem}\0${h.pkg.name}\0${h.pkg.version}`;

function title(h: Hit, hits: readonly Hit[]): string {
  const id = displayId(h.advisory);
  const what = hits.length === 1 ? `a known vulnerability (${id})` : `${hits.length} known vulnerabilities (${id} and ${hits.length - 1} more)`;
  return `${h.pkg.name} ${h.pkg.version} has ${what}`;
}

async function toFinding(id: string, hits: readonly Hit[], reader: LineReader): Promise<Finding> {
  const sorted = [...hits].sort((a, b) => ORDER[a.advisory.severity] - ORDER[b.advisory.severity]);
  const top = sorted[0];
  if (!top) throw new Error('empty group');
  const { pkg } = top;
  const severity = hits.reduce<Severity>((s, h) => maxSeverity(s, h.advisory.severity), 'low');
  const fixed = hits.map((h) => h.advisory.fixed).filter((f): f is string => !!f).sort(compareVersions).pop();
  const called = hits.find((h) => h.called)?.called;
  const where = await reader.locate(pkg.manifest, pkg.name, pkg.version);
  const evidence: Evidence[] = [{ file: pkg.manifest, startLine: where.line, endLine: where.line, excerpt: where.excerpt || `${pkg.name} ${pkg.version}`, type: 'static' }];
  if (called) {
    evidence.push({ file: called.file, startLine: called.line, endLine: called.line, excerpt: (await reader.at(called.file, called.line)) || `calls ${called.symbol}`, type: 'static' });
  }
  const ids = sorted.map((h) => h.advisory.id).join(', ');
  const summary = hits.length === 1
    ? `${top.advisory.summary} (${ids})`
    : `${top.advisory.summary} Advisories: ${ids}.`;
  return {
    id,
    category: 'dependency',
    title: title(top, sorted),
    summary,
    trigger: `${pkg.name} ${pkg.version} is declared in ${pkg.manifest}, and ${hits.length === 1 ? 'an advisory affects' : 'advisories affect'} that version.`,
    severity,
    severityRationale: `Highest severity among the advisories: ${severity} (${top.advisory.id}).`,
    confidence: called ? 'high' : 'medium',
    confidenceRationale: called
      ? `govulncheck found a call from your code (${called.file}:${called.line}) to the vulnerable ${called.symbol}.`
      : MEDIUM_WHY,
    flow: { name: 'Dependencies', inferred: true, steps: [] },
    evidence,
    verify: `Read the advisory (${displayId(top.advisory)}), check whether your code uses the affected API, then upgrade and rerun your tests.`,
    ...(fixed ? { fixDirection: `Upgrade to ${fixed} or later` } : {}),
  } as Finding;
}

/** One finding per (package, version, manifest); advisories for it are merged and the worst severity wins. */
export async function buildFindings(repoPath: string, hits: readonly Hit[]): Promise<Finding[]> {
  const groups = new Map<string, Hit[]>();
  for (const h of hits) groups.set(groupKey(h), [...(groups.get(groupKey(h)) ?? []), h]);
  const reader = new LineReader(repoPath);
  const worst = (g: Hit[]): number => Math.min(...g.map((h) => ORDER[h.advisory.severity]));
  const ordered = [...groups.values()].sort((a, b) => worst(a) - worst(b) || a[0]!.pkg.name.localeCompare(b[0]!.pkg.name));
  const out: Finding[] = [];
  for (const [i, g] of ordered.entries()) out.push(await toFinding(`d${i + 1}`, g, reader));
  return out;
}
