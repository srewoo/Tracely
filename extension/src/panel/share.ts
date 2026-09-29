import { PROVIDER_LABELS, type Finding, type RepoRecord, type Run } from '@tracely/shared';
import { capitalize, evidenceLabel, sha7 } from './format';
import type { Remote, SourceLink } from './markdown';

// Browsers and hosts reject very long URLs; GitHub's limit is about 8k characters.
const MAX_ENCODED_BODY = 6000;
const TRUNCATED = '\n\n_Truncated to fit a link. Export the full report from Tracely._';

function fitBody(body: string): string {
  if (encodeURIComponent(body).length <= MAX_ENCODED_BODY) return body;
  let lo = 0;
  let hi = body.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (encodeURIComponent(body.slice(0, mid) + TRUNCATED).length <= MAX_ENCODED_BODY) lo = mid;
    else hi = mid - 1;
  }
  return body.slice(0, lo) + TRUNCATED;
}

/**
 * A prefilled "new issue" page on the repository's host. Nothing is posted: the user reviews it there
 * and submits it themselves. Bitbucket has no prefill, so it gets none.
 */
export function newIssueUrl(remote: Remote | null, title: string, body: string): string | undefined {
  if (!remote || remote.kind === 'bitbucket') return undefined;
  const q = (k: string, v: string): string => `${k}=${encodeURIComponent(v)}`;
  const t = title.slice(0, 250);
  const b = fitBody(body);
  return remote.kind === 'github'
    ? `${remote.web}/issues/new?${q('title', t)}&${q('body', b)}`
    : `${remote.web}/-/issues/new?${q('issue[title]', t)}&${q('issue[description]', b)}`;
}

/** Jira wiki markup treats {, [, |, *, _ and friends as syntax, so model text is escaped. */
const esc = (text: string): string => text.replace(/([{}[\]|*_^~+#-])/g, '\\$1');

function codeBlock(excerpt: string): string {
  // {noformat} ends at the first "{noformat}", so that string can't appear inside.
  return `{noformat}\n${excerpt.replaceAll('{noformat}', '{ noformat}')}\n{noformat}`;
}

function where(file: string, start: number, end: number, link: SourceLink): string {
  const label = `${file}:${start}${end > start ? `-${end}` : ''}`;
  const url = link(file, start, end);
  return url ? `[${esc(label)}|${url}]` : `{{${esc(label)}}}`;
}

export function findingToJira(f: Finding, run: Run, repo: RepoRecord | undefined, link: SourceLink): string {
  const lines = [
    `*Severity:* ${capitalize(f.severity)} · *Confidence:* ${capitalize(f.confidence)} · ${esc(evidenceLabel(f))}`,
    '',
    esc(f.summary),
    '',
    `*When:* ${esc(f.trigger)}`,
  ];
  if (f.runtimeEvidence) lines.push('', '*Runtime evidence*', codeBlock(f.runtimeEvidence));
  if (f.flow.steps.length > 0) {
    lines.push('', `h4. Flow (inferred): ${esc(f.flow.name)}`, ...f.flow.steps.map((s) => `# ${esc(s.label)} — ${where(s.file, s.line, s.line, link)}`));
  }
  lines.push('', 'h4. Evidence');
  for (const e of f.evidence) lines.push(where(e.file, e.startLine, e.endLine, link), codeBlock(e.excerpt));
  lines.push('', `*How to verify:* ${esc(f.verify)}`);
  if (f.fixDirection) lines.push('', `*Possible fix direction:* ${esc(f.fixDirection)}`);
  const p = run.provenance;
  const origin = p ? ` · ${esc(repo?.name ?? 'repository')} @ ${sha7(p.sha)} · ${esc(p.model)} (${PROVIDER_LABELS[p.provider]}, ${p.local ? 'local' : 'remote'})` : '';
  lines.push('', `_Found by Tracely${origin}. Model-assisted: check the cited lines before acting._`);
  return lines.join('\n');
}

/** Summary line for an issue: severity first so triage can sort without opening it. */
export const issueTitle = (f: Finding): string => `[${capitalize(f.severity)}] ${f.title}`;
