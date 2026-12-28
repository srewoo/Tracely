// Second-review replay (npm run eval:judged [-- --model <name>] [repo ...]): reruns the skeptic pass on every
// scan finding you have judged useful or incorrect in Tracely, and scores what a scan would keep against your
// verdicts. Reads the folder Tracely 0.5 and earlier kept (~/.tracely, or TRACELY_HOME);
// the findings' code never leaves the repositories it came from except to the model, exactly as in a scan. Costs real tokens. Key: OPENAI_API_KEY from the environment or .env.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Finding, ProviderKind, RunStart } from '@tracely/shared';
import { contextBudget } from '../engine/src/investigate/model-pass';
import { skepticPass } from '../engine/src/investigate/skeptic';
import { setUpNode } from '../engine/src/platform/node';
import { loadRepos } from '../engine/src/repo/registry';
import { runsFor } from '../engine/src/store/runs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const MODEL = flag('--model') ?? 'gpt-5.4-mini';
const PROVIDER = (flag('--provider') ?? 'openai') as ProviderKind;
const only = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));

function envKey(): string | undefined {
  if (process.env.OPENAI_API_KEY) return process.env.OPENAI_API_KEY;
  const file = join(ROOT, '.env');
  if (!existsSync(file)) return undefined;
  const line = readFileSync(file, 'utf8').split('\n').find((l) => /^\s*OPENAI_API_KEY\s*=/.test(l));
  return line?.replace(/^\s*OPENAI_API_KEY\s*=\s*/, '').trim().replace(/^['"]|['"]$/g, '');
}

type Label = 'useful' | 'incorrect';
const dump: Array<{ repo: string; label: Label; severity: string; outcome: 'confirmed' | 'unsure' | 'rejected'; reason?: string }> = [];
interface Row { repo: string; useful: number; incorrect: number; keptUseful: number; keptIncorrect: number; confirmedUseful: number; confirmedIncorrect: number; tokens: number }

const key = envKey();
if (PROVIDER !== 'ollama' && !key) { console.error('Set OPENAI_API_KEY (environment or .env).'); process.exit(1); }
setUpNode(process.env.TRACELY_HOME ?? join(homedir(), '.tracely'));
const repos = await loadRepos();
const rows: Row[] = [];
for (const repo of repos.filter((r) => only.length === 0 || only.includes(r.name))) {
  // Latest judged copy of each finding, model findings only (rule hits are not the second review's job).
  const judged = new Map<string, { finding: Finding; label: Label }>();
  for (const run of (await runsFor(repo.repoId)).filter((r) => r.kind === 'scan' && r.status === 'done').sort((a, b) => a.startedAt.localeCompare(b.startedAt))) {
    for (const f of run.findings) {
      const label = f.review?.verdict;
      if (!label || !f.evidence.some((e) => e.type === 'model-inferred')) continue;
      const { review: _r, lifecycle: _l, suppressed: _s, doubleChecked: _d, disputed: _x, ...clean } = f;
      judged.set(f.fingerprint ?? f.id, { finding: { ...clean, id: `j${judged.size + 1}` }, label });
    }
  }
  if (judged.size === 0 || !existsSync(repo.path)) continue;
  process.stdout.write(`${repo.name} (${judged.size} judged)… `);
  const req: RunStart = { repoId: repo.repoId, symptom: 'Risk scan', model: MODEL, provider: { kind: PROVIDER }, ...(key ? { apiKey: key } : {}), allowRemote: true, maxRequestTokens: 100_000 };
  const findings = [...judged.values()].map((j) => j.finding);
  const labels = new Map([...judged.values()].map((j) => [j.finding.id, j.label]));
  const result = await skepticPass(req, repo, findings, await contextBudget(req));
  const kept = new Map(result.findings.map((f) => [f.id, f]));
  const row: Row = { repo: repo.name, useful: 0, incorrect: 0, keptUseful: 0, keptIncorrect: 0, confirmedUseful: 0, confirmedIncorrect: 0, tokens: result.promptTokens };
  for (const [id, label] of labels) {
    row[label] += 1;
    const k = kept.get(id);
    if (k) row[label === 'useful' ? 'keptUseful' : 'keptIncorrect'] += 1;
    if (k?.doubleChecked) row[label === 'useful' ? 'confirmedUseful' : 'confirmedIncorrect'] += 1;
  }
  rows.push(row);
  const rejected = new Map(result.rejections.map((r) => [r.finding.id, r.reason]));
  for (const f of findings) {
    const k = kept.get(f.id);
    const outcome = k?.doubleChecked ? 'confirmed' : k ? 'unsure' : 'rejected';
    dump.push({ repo: repo.name, label: labels.get(f.id) ?? 'incorrect', severity: f.severity, outcome, ...(rejected.has(f.id) ? { reason: rejected.get(f.id) } : {}) });
  }
  if (argv.includes('--why')) {
    for (const { finding, reason } of result.rejections) if (labels.get(finding.id) === 'useful') console.log(`\n  REAL BUG REJECTED: ${finding.title} (${finding.evidence[0]?.file}:${finding.evidence[0]?.startLine})\n    reviewer said: ${reason}`);
  }
  console.log(`kept ${row.keptUseful}/${row.useful} useful, ${row.keptIncorrect}/${row.incorrect} incorrect`);
}

const sum = (k: keyof Omit<Row, 'repo'>): number => rows.reduce((n, r) => n + r[k], 0);
const pct = (a: number, b: number): string => (b ? `${Math.round((a / b) * 100)}%` : '–');
console.log(`\nModel: ${MODEL} · second review replayed on ${sum('useful') + sum('incorrect')} judged scan findings`);
console.log('\n| Repository | Real kept | False alarms kept | Incorrect among kept |\n|---|---|---|---|');
for (const r of rows) console.log(`| ${r.repo} | ${r.keptUseful}/${r.useful} | ${r.keptIncorrect}/${r.incorrect} | ${pct(r.keptIncorrect, r.keptUseful + r.keptIncorrect)} |`);
console.log(`\nWhat a scan would show: ${sum('keptUseful')}/${sum('useful')} real bugs kept (${pct(sum('keptUseful'), sum('useful'))}), ${sum('keptIncorrect')}/${sum('incorrect')} false alarms kept (${pct(sum('keptIncorrect'), sum('incorrect'))})`);
console.log(`Incorrect rate among shown findings: ${pct(sum('keptIncorrect'), sum('keptUseful') + sum('keptIncorrect'))} (before any second review: ${pct(sum('incorrect'), sum('useful') + sum('incorrect'))})`);
console.log(`Confirmed ("Checked twice"): ${sum('confirmedUseful')} real, ${sum('confirmedIncorrect')} false alarms · input tokens ${sum('tokens').toLocaleString()}`);
const dumpTo = flag('--dump');
if (dumpTo) { (await import('node:fs')).writeFileSync(dumpTo, JSON.stringify(dump, null, 1)); console.log(`Per-finding results: ${dumpTo}`); }
process.exit(0);
