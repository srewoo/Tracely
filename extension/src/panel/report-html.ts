import { LEADS_NOTE, OUTCOME, isLeadScan } from './scan-wording';
import { PROVIDER_LABELS, type Finding, type RepoRecord, type Run, type Severity } from '@tracely/shared';
import { CATEGORY_LABEL, capitalize, coverageText, evidenceLabel, sha7, verificationText } from './format';
import type { SourceLink } from './markdown';

/**
 * A self-contained HTML report of one run: inline styles, no scripts, and a CSP that forbids them, so a
 * finding's text (which can quote repository code) can never run when the file is opened. Styled for
 * print too, so the same document becomes the PDF.
 */

const SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium', 'low'];

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Only http(s) links survive; anything else renders as plain text. */
const safeUrl = (url: string | undefined): string | null => (url && /^https?:\/\//i.test(url) ? url : null);

function where(file: string, start: number, end: number, link: SourceLink): string {
  const label = `<code>${escapeHtml(`${file}:${start}${end > start ? `-${end}` : ''}`)}</code>`;
  const url = safeUrl(link(file, start, end));
  return url ? `<a href="${escapeHtml(url)}">${label}</a>` : label;
}

const STYLE = `
:root { --ink:#16181d; --muted:#5b616e; --line:rgba(22,24,29,.12); --bg:#faf9f6; --card:#fff; --accent:#3d5bd9;
  --critical:#b4233c; --high:#c2410c; --medium:#a16207; --low:#4b5563; }
* { box-sizing:border-box; }
body { margin:0; background:var(--bg); color:var(--ink); font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif; }
main { max-width:920px; margin:0 auto; padding:40px 28px 64px; }
h1 { font-size:26px; letter-spacing:-.02em; margin:0 0 4px; }
h2 { font-size:17px; margin:40px 0 12px; }
h3 { font-size:16px; margin:6px 0 8px; letter-spacing:-.01em; }
code, pre { font:12.5px/1.5 "JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace; }
pre { background:#f3f2ee; border:1px solid var(--line); border-radius:6px; padding:10px 12px; overflow-x:auto; white-space:pre-wrap; word-break:break-word; margin:6px 0 12px; }
a { color:var(--accent); text-decoration:none; } a:hover { text-decoration:underline; }
.meta { color:var(--muted); margin:0; }
.facts { display:grid; grid-template-columns:max-content 1fr; gap:4px 16px; margin:20px 0 0; }
.facts dt { color:var(--muted); } .facts dd { margin:0; }
.tally { display:flex; flex-wrap:wrap; gap:8px; margin:16px 0 0; padding:0; list-style:none; }
.tally li { border:1px solid var(--line); background:var(--card); border-radius:6px; padding:8px 12px; min-width:96px; }
.tally b { display:block; font-size:20px; font-variant-numeric:tabular-nums; }
.tally span { color:var(--muted); font-size:12px; }
.finding { background:var(--card); border:1px solid var(--line); border-radius:8px; padding:16px 18px; margin:0 0 12px; break-inside:avoid-page; }
.tags { display:flex; flex-wrap:wrap; gap:6px 10px; align-items:center; font-size:12.5px; color:var(--muted); }
.sev { font-weight:600; } .sev-critical { color:var(--critical); } .sev-high { color:var(--high); } .sev-medium { color:var(--medium); } .sev-low { color:var(--low); }
.chip { border:1px solid var(--line); border-radius:4px; padding:0 6px; }
.label { font-weight:600; }
.finding p { margin:6px 0; }
ol.flow { margin:4px 0 8px; padding-left:20px; }
footer { margin-top:40px; color:var(--muted); font-size:12px; }
@media print {
  body { background:#fff; } main { max-width:none; padding:0; }
  .finding { border-color:#ccc; } a { color:inherit; } pre { background:#f6f6f6; }
  @page { margin:16mm 14mm; }
}`;

function evidenceHtml(f: Finding, link: SourceLink): string {
  return f.evidence.map((e) => `<div>${where(e.file, e.startLine, e.endLine, link)}${e.excerpt ? `<pre>${escapeHtml(e.excerpt)}</pre>` : ''}</div>`).join('');
}

export function findingToHtml(f: Finding, link: SourceLink): string {
  const category = f.category && f.category !== 'bug' ? `<span class="chip">${escapeHtml(CATEGORY_LABEL[f.category] ?? f.category)}</span>` : '';
  const flow = f.flow.steps.length > 0
    ? `<p><span class="label">Flow (inferred): ${escapeHtml(f.flow.name)}</span></p><ol class="flow">${f.flow.steps.map((s) => `<li>${escapeHtml(s.label)} — ${where(s.file, s.line, s.line, link)}</li>`).join('')}</ol>`
    : '';
  const optional = [
    f.runtimeEvidence ? `<p><span class="label">Runtime evidence:</span> <code>${escapeHtml(f.runtimeEvidence)}</code></p>` : '',
    f.fixDirection ? `<p><span class="label">Possible fix:</span> ${escapeHtml(f.fixDirection)}</p>` : '',
    f.review?.status && f.review.status !== 'open' ? `<p><span class="label">Status:</span> ${escapeHtml(f.review.status)}</p>` : '',
    f.review?.note ? `<p><span class="label">Note:</span> ${escapeHtml(f.review.note)}</p>` : '',
  ].join('');
  return `<article class="finding">
<div class="tags"><span class="sev sev-${f.severity}">${capitalize(f.severity)}</span><span>${capitalize(f.confidence)} confidence</span>${category}<span>${escapeHtml(evidenceLabel(f))}</span></div>
<h3>${escapeHtml(f.title)}</h3>
<p>${escapeHtml(f.summary)}</p>
<p><span class="label">When:</span> ${escapeHtml(f.trigger)}</p>
${flow}<p class="label">Evidence</p>${evidenceHtml(f, link)}
<p><span class="label">How to verify:</span> ${escapeHtml(f.verify)}</p>${optional}
</article>`;
}

const tally = (items: ReadonlyArray<readonly [string, number]>): string =>
  `<ul class="tally">${items.map(([label, n]) => `<li><b>${n}</b><span>${escapeHtml(label)}</span></li>`).join('')}</ul>`;

function summaryHtml(run: Run, visible: readonly Finding[], hidden: number): string {
  const bySeverity = SEVERITIES.map((s) => [capitalize(s), visible.filter((f) => f.severity === s).length] as const);
  const categories = [...new Set(visible.map((f) => f.category ?? 'bug'))];
  const byCategory = categories.map((c) => [CATEGORY_LABEL[c] ?? c, visible.filter((f) => (f.category ?? 'bug') === c).length] as const);
  const p = run.provenance;
  const notes = [
    isLeadScan(run) && visible.length > 0 ? LEADS_NOTE : '',
    run.scan?.outcome && visible.length === 0 ? OUTCOME[run.scan.outcome].text : '',
    p?.coverage ? `Reviewed ${coverageText(p.coverage)}.` : '',
    p?.verification ? verificationText(p.verification) : '',
    run.scan?.unreviewed?.length ? `Riskiest files not reviewed: ${run.scan.unreviewed.map((f) => `<code>${escapeHtml(f)}</code>`).join(', ')}.` : '',
    hidden > 0 ? `${hidden} finding${hidden === 1 ? '' : 's'} the second review couldn't confirm ${hidden === 1 ? 'is' : 'are'} left out; the JSON export has them.` : '',
  ].filter(Boolean).map((t) => `<p class="meta">${t.includes('<code>') ? t : escapeHtml(t)}</p>`).join('');
  return `<h2>Summary</h2>${tally(bySeverity)}${byCategory.length > 1 ? tally(byCategory) : ''}<div style="margin-top:12px">${notes}</div>`;
}

function factsHtml(run: Run, repo: RepoRecord | undefined): string {
  const p = run.provenance;
  const rows: Array<[string, string]> = [
    [run.kind === 'scan' ? 'Scope' : 'Symptom', run.symptom],
    ['Commit', p ? sha7(p.sha) : '—'],
    ['Model', p ? `${p.model} (${PROVIDER_LABELS[p.provider]}, ${p.local ? 'local' : 'remote'})${p.reviewModel ? ` · second review: ${p.reviewModel}` : ''}` : run.model],
    ['Started', new Date(run.startedAt).toLocaleString()],
  ];
  if (repo?.url) rows.splice(1, 0, ['Repository', repo.url]);
  return `<dl class="facts">${rows.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>`;
}

export function runToHtml(run: Run, repo: RepoRecord | undefined, link: SourceLink = () => undefined): string {
  const visible = run.findings
    .filter((f) => !f.suppressed && !f.unconfirmed)
    .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  const hidden = run.findings.filter((f) => !f.suppressed && f.unconfirmed).length;
  const name = repo?.name ?? 'repository';
  const kind = run.kind === 'scan' ? 'Risk scan' : 'Investigation';
  const answer = run.answer && visible.length === 0
    ? `<h2>Works as intended (model-inferred)</h2><p>${escapeHtml(run.answer.explanation)}</p>${run.answer.evidence.map((e) => `<div>${where(e.file, e.startLine, e.endLine, link)}<pre>${escapeHtml(e.excerpt)}</pre></div>`).join('')}`
    : '';
  const findings = visible.length > 0 ? `<h2>${isLeadScan(run) ? 'Leads to check' : 'Findings'}</h2>${visible.map((f) => findingToHtml(f, link)).join('\n')}` : '';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(`Tracely ${kind.toLowerCase()}: ${name}`)}</title>
<style>${STYLE}</style></head>
<body><main>
<h1>${escapeHtml(name)}</h1>
<p class="meta">Tracely ${escapeHtml(kind.toLowerCase())} report</p>
${factsHtml(run, repo)}
${summaryHtml(run, visible, hidden)}
${answer}${findings}
<footer>Findings are model-assisted and unverified unless marked test-verified or runtime-observed. Generated by Tracely on ${escapeHtml(new Date().toLocaleString())}.</footer>
</main></body></html>
`;
}
