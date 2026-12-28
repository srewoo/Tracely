import { LEADS_NOTE, OUTCOME, isLeadScan, resultCount } from './scan-wording';
import { PROVIDER_LABELS, type Finding, type RepoRecord, type Run } from '@tracely/shared';
import { normalizeRemote } from '../lib/git-page';
import { capitalize, evidenceLabel, sha7 } from './format';

/** A web link to lines at the analyzed commit, when the repository lives on a known host. */
export type SourceLink = (file: string, start: number, end?: number) => string | undefined;

export interface Remote { readonly kind: 'github' | 'gitlab' | 'bitbucket'; readonly web: string }

export function remoteOf(repo: RepoRecord | undefined, gitlabHost = 'gitlab.com'): Remote | null {
  if (!repo?.url) return null;
  const path = normalizeRemote(repo.url);
  const host = path.split('/')[0] ?? '';
  const web = `https://${path}`;
  if (host === 'github.com') return { kind: 'github', web };
  if (host === 'bitbucket.org') return { kind: 'bitbucket', web };
  if (host === 'gitlab.com' || host === gitlabHost.toLowerCase()) return { kind: 'gitlab', web };
  return null;
}

export function sourceLinker(remote: Remote | null, sha: string | undefined): SourceLink {
  if (!remote || !sha) return () => undefined;
  return (file, start, end = start) => {
    const f = file.split('/').map(encodeURIComponent).join('/');
    if (remote.kind === 'github') return `${remote.web}/blob/${sha}/${f}#L${start}${end > start ? `-L${end}` : ''}`;
    if (remote.kind === 'gitlab') return `${remote.web}/-/blob/${sha}/${f}#L${start}${end > start ? `-${end}` : ''}`;
    return `${remote.web}/src/${sha}/${f}#lines-${start}${end > start ? `:${end}` : ''}`;
  };
}

const where = (file: string, start: number, end: number, link: SourceLink): string => {
  const label = `\`${file}:${start}${end > start ? `-${end}` : ''}\``;
  const url = link(file, start, end);
  return url ? `[${label}](${url})` : label;
};

const fence = (text: string): string => {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  return '`'.repeat(longest + 1);
};

export function findingToMarkdown(f: Finding, run: Run, repo: RepoRecord | undefined, link: SourceLink = () => undefined): string {
  const lines = [
    `### ${f.title}`,
    '',
    `**Severity:** ${capitalize(f.severity)} · **Confidence:** ${capitalize(f.confidence)} · ${evidenceLabel(f)}`,
    '',
    f.summary,
    '',
    `**When:** ${f.trigger}`,
  ];
  if (f.runtimeEvidence) lines.push('', `**Runtime evidence:** \`${f.runtimeEvidence.replace(/`/g, "'")}\``);
  if (f.flow.steps.length > 0) {
    lines.push('', `**Flow (inferred): ${f.flow.name}**`, '', ...f.flow.steps.map((s, i) => `${i + 1}. ${s.label} — ${where(s.file, s.line, s.line, link)}`));
  }
  lines.push('', '**Evidence**');
  for (const e of f.evidence) {
    const tick = fence(e.excerpt);
    lines.push('', where(e.file, e.startLine, e.endLine, link), tick, e.excerpt, tick);
  }
  lines.push('', `**How to verify:** ${f.verify}`);
  if (f.fixDirection) lines.push('', `**Possible fix direction:** ${f.fixDirection}`);
  if (f.review?.status && f.review.status !== 'open') lines.push('', `**Status:** ${f.review.status}`);
  if (f.review?.note) lines.push('', `**Note:** ${f.review.note}`);
  const p = run.provenance;
  if (p) lines.push('', `_${repo?.name ?? 'repository'} @ ${sha7(p.sha)} · ${p.model} (${PROVIDER_LABELS[p.provider]}, ${p.local ? 'local' : 'remote'})_`);
  return lines.join('\n');
}

export function runToMarkdown(run: Run, repo: RepoRecord | undefined, link: SourceLink = () => undefined): string {
  const visible = run.findings.filter((f) => !f.suppressed && !f.unconfirmed);
  const hidden = run.findings.filter((f) => !f.suppressed && f.unconfirmed).length;
  const header = [
    `# Tracely report: ${repo?.name ?? 'repository'}`,
    '',
    `**${run.kind === 'scan' ? 'Scope' : 'Symptom'}:** ${run.symptom}`,
    '',
    `${resultCount(run, visible.length)}. ${isLeadScan(run) && visible.length > 0 ? `${LEADS_NOTE} ` : ''}Findings are model-assisted and unverified unless marked otherwise.`,
  ];
  const outcome = run.scan?.outcome ? ['', `**Scan outcome:** ${OUTCOME[run.scan.outcome].text}${run.scan.unreviewed?.length ? ` Riskiest files not reviewed: ${run.scan.unreviewed.map((f) => `\`${f}\``).join(', ')}` : ''}`] : [];
  const answer = run.answer && visible.length === 0
    ? ['', '## Works as intended (model-inferred)', '', run.answer.explanation, ...run.answer.evidence.flatMap((e) => ['', where(e.file, e.startLine, e.endLine, link), fence(e.excerpt), e.excerpt, fence(e.excerpt)])]
    : [];
  const note = hidden > 0 ? ['', `_${hidden} more finding${hidden === 1 ? '' : 's'} the second review couldn't confirm ${hidden === 1 ? 'is' : 'are'} left out; the JSON export has them._`] : [];
  return [...header, ...outcome, ...note, ...answer, ...visible.flatMap((f) => ['', '---', '', findingToMarkdown(f, run, repo, link)])].join('\n') + '\n';
}

/** The run as data, for scripts and other tools. Suppressed findings stay in, marked. */
export function runToJson(run: Run, repo: RepoRecord | undefined): string {
  const { runId, kind, symptom, context, model, status, findings, answer, provenance, scan, startedAt, finishedAt } = run;
  const repository = repo ? { name: repo.name, ...(repo.url ? { url: repo.url } : {}) } : undefined;
  return `${JSON.stringify({ tracely: 1, runId, kind, symptom, context, model, status, repository, provenance, scan, answer, findings, startedAt, finishedAt }, null, 2)}\n`;
}

export function downloadText(filename: string, text: string, type = 'text/markdown'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
