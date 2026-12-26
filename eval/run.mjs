#!/usr/bin/env node
// Real-model eval: runs the built companion against pinned public repos and scores the results
// against hand-checked labels in cases.json. Costs real tokens (each run prints what it billed); never run in CI.
// Key: OPENAI_API_KEY from the environment or the repo's .env (never printed). Usage: npm run eval:real [-- <repo>]
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { costOf, readUsage, usageLine } from './usage.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MAIN = join(ROOT, 'companion/dist/main.js');
// Usage: node eval/run.mjs [--model <name>] [--cases <file>] [--diff] [--scan-only] [--why] [--repeat <n>] [repo ...]
const argv = process.argv.slice(2);
const VALUE_FLAGS = ['--model', '--cases', '--repeat'];
const flagValue = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
// --cases: another case file in the same shape, e.g. eval/cases-heldout.json (bugs no prompt was tuned on).
const CASES_FILE = flagValue('--cases') ?? 'eval/cases.json';
const cases = JSON.parse(readFileSync(join(ROOT, CASES_FILE), 'utf8'));
const MODEL = flagValue('--model') ?? cases.model.name;
// --diff: review only the change that introduced each known bug (a simulated pull request), with a changed-files scan.
const DIFF = argv.includes('--diff');
// --scan-only: skip the investigation. --why: print why the second review dropped or held back each finding.
const SCAN_ONLY = argv.includes('--scan-only');
const WHY = argv.includes('--why');
// --repeat N: run everything N times. One run of a dozen cases swings by several either way (the same
// code scored 2 to 5 of 12 on diff reviews), so compare means over repeats, never single runs.
const REPEAT = Math.max(1, Number(flagValue('--repeat') ?? 1));
const only = argv.filter((a, i) => !a.startsWith('--') && !VALUE_FLAGS.includes(argv[i - 1]));

function envKey() {
  if (process.env.OPENAI_API_KEY) return process.env.OPENAI_API_KEY;
  const file = join(ROOT, '.env');
  if (!existsSync(file)) return undefined;
  const line = readFileSync(file, 'utf8').split('\n').find((l) => /^\s*OPENAI_API_KEY\s*=/.test(l));
  return line?.replace(/^\s*OPENAI_API_KEY\s*=\s*/, '').trim().replace(/^['"]|['"]$/g, '');
}
const KEY = envKey();
if (!KEY) { console.error('Set OPENAI_API_KEY (environment or .env) to run the eval.'); process.exit(1); }
if (!existsSync(MAIN)) { console.error('Run npm run build first.'); process.exit(1); }
const scrub = (s) => String(s).replaceAll(KEY, '<key>');

const home = mkdtempSync(join(tmpdir(), 'tracely-eval-'));
const child = spawn(process.execPath, [MAIN], { env: { ...process.env, TRACELY_HOME: home } });
child.stderr.on('data', () => {});
function printWhy() {
  const file = join(home, 'logs/companion.log');
  if (!WHY || !existsSync(file)) return;
  console.log('\nSecond review, per finding it did not confirm:');
  for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const entry = JSON.parse(line);
    if (entry.message.startsWith('second review ')) console.log(`  ${entry.message.replace('second review ', '')}: ${entry.detail ?? ''}`);
  }
}
const stop = (code) => { printWhy(); child.kill(); rmSync(home, { recursive: true, force: true }); process.exit(code); };
process.on('unhandledRejection', (e) => { console.error('eval failed:', scrub(e?.message ?? e)); stop(1); });

// Native messaging framing: 4-byte little-endian length, then JSON.
const frame = (o) => { const b = Buffer.from(JSON.stringify(o)); const h = Buffer.alloc(4); h.writeUInt32LE(b.length); return Buffer.concat([h, b]); };
let buf = Buffer.alloc(0);
const waiting = new Map();
let onRun = () => {};
child.stdout.on('data', (d) => {
  buf = Buffer.concat([buf, d]);
  while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
    const len = buf.readUInt32LE(0);
    const msg = JSON.parse(buf.subarray(4, 4 + len).toString());
    buf = buf.subarray(4 + len);
    if (['run.progress', 'run.done', 'run.error'].includes(msg.type)) { onRun(msg); continue; }
    waiting.get(msg.id)?.(msg);
    waiting.delete(msg.id);
  }
});
let seq = 0;
async function call(type, payload) {
  const id = String(++seq);
  const msg = await new Promise((r) => { waiting.set(id, r); child.stdin.write(frame({ id, type, payload })); });
  if (msg.type === 'error') throw new Error(`${type}: ${msg.payload.code} ${msg.payload.message}`);
  return msg.payload;
}
async function runToEnd(type, payload) {
  const t0 = Date.now();
  const ended = new Promise((r) => { onRun = (m) => { if (m.type !== 'run.progress') r(m); }; });
  const { runId } = await call(type, payload);
  await ended;
  return { run: await call('runs.get', { runId }), secs: Math.round((Date.now() - t0) / 1000) };
}

// A citation counts if it lands in the function the label is in (when that function is small enough to
// be specific), or within a few lines of the labeled lines otherwise.
const MAX_FUNCTION_SPAN = 60;
function near(e, label) {
  if (e.file !== label.file) return false;
  const fn = label.function;
  if (fn && fn[1] - fn[0] < MAX_FUNCTION_SPAN && e.startLine <= fn[1] && e.endLine >= fn[0]) return true;
  const pad = fn ? 15 : 5;
  return e.startLine >= label.lines[0] - pad && e.startLine <= label.lines[1] + pad;
}
// A known bug also needs its words: every keyword group must have one match in the title or summary,
// so a different bug in the same function isn't credited.
const mentions = (f, label) => (label.keywords ?? []).every((group) => group.some((k) => `${f.title} ${f.summary}`.toLowerCase().includes(k)));
const matches = (f, labels) => labels.find((l) => f.evidence.some((e) => near(e, l)) && mentions(f, l));

const provider = { kind: cases.model.provider };
const { maxRequestTokens, maxScanTokens, maxMinutes } = cases.limits;
const results = [];
/** Everything billed so far, over all repeats. */
function billed() {
  const usage = readUsage(join(home, 'logs/companion.log'));
  return { usage, cost: costOf(usage, cases.prices?.[MODEL]) };
}
await call('hello', { extVersion: JSON.parse(readFileSync(join(ROOT, 'companion/package.json'), 'utf8')).version });
await call('provider.check', { provider, model: MODEL, apiKey: KEY });

const failed = [];
const selected = cases.repos.filter((r) => (only.length === 0 || only.includes(r.name)) && (!DIFF || r.bug?.fixCommit));
const foundPerRun = [];
for (let rep = 1; rep <= REPEAT; rep++) {
  if (rep > 1) results.length = 0; // The tables show the last run; the summary line shows every run.
  for (const c of selected) {
    process.stdout.write(`${REPEAT > 1 ? `run ${rep}: ` : ''}${c.name}… `);
    try { await (DIFF ? diffCase(c) : evalCase(c)); console.log('done'); } catch (err) { failed.push(c.name); console.log(`FAILED: ${scrub(err?.message ?? err)}`); }
  }
  foundPerRun.push(results.filter((r) => (DIFF ? r.found : r.scan.found)).length);
}
const repeatLine = () => (REPEAT > 1 ? `Known bugs found per run: ${foundPerRun.join(', ')} · mean ${(foundPerRun.reduce((a, b) => a + b, 0) / REPEAT).toFixed(1)}` : '');

/**
 * A folder at the fixed commit with the buggy file restored as an uncommitted change: the working-copy
 * diff is exactly the change that introduces the bug, and a changed-files scan reviews it.
 */
async function diffCase(c) {
  const dir = mkdtempSync(join(tmpdir(), 'tracely-diff-'));
  try {
    const git = (...args) => execFileSync('git', ['-C', dir, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    git('init', '-q');
    git('remote', 'add', 'origin', c.url); // a named remote lets git fetch file contents on demand
    git('fetch', '-q', '--depth', '2', '--filter=blob:none', 'origin', c.bug.fixCommit);
    git('checkout', '-q', 'FETCH_HEAD');
    const file = c.labels.real[0].file;
    git('checkout', c.ref, '--', file);
    const repo = await call('repo.connect', { kind: 'folder', path: dir });
    const scan = await runToEnd('scan.start', { repoId: repo.repoId, scope: { kind: 'changed' }, maxMinutes, maxRequestTokens, maxScanTokens, model: { name: MODEL, provider, apiKey: KEY, allowRemote: true } });
    const modelFindings = scan.run.findings.filter((f) => f.evidence.some((e) => e.type === 'model-inferred'));
    const real = modelFindings.filter((f) => matches(f, c.labels.real));
    results.push({
      repo: c.name, diff: true, files: scan.run.filesScanned, found: real.length > 0, findings: modelFindings.length,
      titles: modelFindings.map((f) => `${matches(f, c.labels.real) ? 'REAL ' : '?    '} [${f.confidence}] ${f.title} (${f.evidence[0]?.file}:${f.evidence[0]?.startLine})`),
      tokens: scan.run.provenance?.promptTokens ?? 0, secs: scan.secs, error: scan.run.error ?? null,
    });
    await call('repo.delete', { repoId: repo.repoId });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (DIFF) {
  console.log(`\nModel: ${MODEL} · diff review (the bug-introducing change only)`);
  console.log('\n| Repo | Files in diff | Found the bug | Findings shown | Tokens |');
  console.log('|---|---|---|---|---|');
  for (const r of results) console.log(`| ${r.repo} | ${r.files} | ${r.found ? 'yes' : 'no'} | ${r.findings} | ${r.tokens.toLocaleString()} |`);
  for (const r of results) { console.log(`\n${r.repo}${r.error ? ` ERROR ${JSON.stringify(r.error)}` : ''}`); for (const t of r.titles) console.log(`  ${t}`); }
  const tokensDiff = results.reduce((n, r) => n + r.tokens, 0);
  console.log(`\nDiff reviews that found the bug: ${results.filter((r) => r.found).length}/${results.length}`);
  if (REPEAT > 1) console.log(repeatLine());
  if (failed.length) console.log(`Could not run: ${failed.join(', ')}`);
  const bill = billed();
  console.log(`Input tokens (Tracely's estimate): ${tokensDiff.toLocaleString()}`);
  console.log(usageLine(bill.usage, bill.cost, MODEL));
  mkdirSync(join(ROOT, 'eval/results'), { recursive: true });
  writeFileSync(join(ROOT, 'eval/results', `diff-${new Date().toISOString().replace(/[:.]/g, '-')}.json`), `${JSON.stringify({ model: MODEL, cases: CASES_FILE, ...bill, results }, null, 2)}\n`);
  stop(0);
}

async function evalCase(c) {
  const repo = await call('repo.connect', { kind: 'clone', url: c.url, ref: c.ref });
  const map = await call('repo.map', { repoId: repo.repoId });
  const routeNames = map.routes.map((r) => `${r.method} ${r.path}`);
  const fromTests = map.routes.filter((r) => /(^|\/)(test|tests|spec)\/|_test\.|\.test\.|\.spec\./.test(r.file)).length;
  const routesOk = (c.routes.includes ?? []).every((r) => routeNames.includes(r)) && fromTests <= (c.routes.maxFromTests ?? Infinity);
  const known = c.labels.real;

  const skipped = { run: { findings: [], provenance: null, answer: null }, secs: 0 };
  const inv = SCAN_ONLY ? skipped : await runToEnd('run.start', { repoId: repo.repoId, symptom: c.investigate.symptom, model: MODEL, provider, apiKey: KEY, allowRemote: true, maxRequestTokens });
  const top = inv.run.findings[0];
  const cites = (f) => f?.evidence.some((e) => c.investigate.files.includes(e.file));
  const noIssue = Boolean(inv.run.answer?.explanation) && inv.run.findings.every((f) => f.disputed);
  // Pinpointed: one of the top three findings cites the lines the upstream fix changed.
  const pinpointed = known.length > 0 && inv.run.findings.slice(0, 3).some((f) => matches(f, known));
  const disputedHit = known.length > 0 && inv.run.findings.some((f) => f.disputed && matches(f, known));
  const invOk = c.investigate.expect === 'no-issue' ? noIssue : c.investigate.expect === 'either' ? noIssue || cites(top) : cites(top);

  const scan = await runToEnd('scan.start', { repoId: repo.repoId, scope: c.scan.scope, maxMinutes, maxRequestTokens, maxScanTokens, model: { name: MODEL, provider, apiKey: KEY, allowRemote: true } });
  // Findings the second review could not confirm are hidden in the panel; they are scored apart from what is shown.
  const allModel = scan.run.findings.filter((f) => f.evidence.some((e) => e.type === 'model-inferred'));
  const modelFindings = allModel.filter((f) => !f.unconfirmed);
  const heldBack = allModel.filter((f) => f.unconfirmed);
  const real = modelFindings.filter((f) => matches(f, c.labels.real));
  const extra = modelFindings.filter((f) => !matches(f, c.labels.real) && matches(f, c.labels.extra ?? []));
  const wrong = modelFindings.filter((f) => matches(f, c.labels.wrong));
  const tokens = (inv.run.provenance?.promptTokens ?? 0) + (scan.run.provenance?.promptTokens ?? 0);
  results.push({
    repo: c.name, routesOk, routes: map.routes.length, fromTests,
    investigate: { ok: Boolean(invOk), pinpointed, disputedHit, findings: inv.run.findings.length, verification: inv.run.provenance?.verification ?? null, answer: inv.run.answer?.explanation ?? null, top: top?.title ?? null, tokens: inv.run.provenance?.promptTokens ?? 0, secs: inv.secs },
    scan: {
      model: modelFindings.length, heldBack: heldBack.length, foundHeldBack: heldBack.some((f) => matches(f, c.labels.real)), found: known.length > 0 ? real.length > 0 : null, real: real.length, extra: extra.length, wrong: wrong.length, unlabeled: modelFindings.length - real.length - extra.length - wrong.length,
      verification: scan.run.provenance?.verification ?? null, coverage: scan.run.provenance?.coverage ?? null,
      titles: modelFindings.map((f) => `${matches(f, c.labels.real) ? 'REAL ' : matches(f, c.labels.extra ?? []) ? 'EXTRA' : matches(f, c.labels.wrong) ? 'WRONG' : '?    '} [${f.confidence}] ${f.title} (${f.evidence[0]?.file}:${f.evidence[0]?.startLine})`),
      tokens: scan.run.provenance?.promptTokens ?? 0, secs: scan.secs,
    },
    tokens,
  });
}

const sum = (k) => results.reduce((n, r) => n + k(r), 0);
const tokens = sum((r) => r.tokens);
console.log(`\nModel: ${MODEL} · cases: ${CASES_FILE}${SCAN_ONLY ? ' · scans only' : ''}`);
console.log('\n| Repo | Investigate: right code | Pinpointed fixed lines | Scan found known bug | Scan findings shown | Known-wrong | Tokens |');
console.log('|---|---|---|---|---|---|---|');
const mark = (v) => (v === null ? '–' : v ? 'yes' : 'no');
for (const r of results) {
  const hasBug = r.scan.found !== null;
  console.log(`| ${r.repo} | ${mark(r.investigate.ok)} | ${hasBug ? mark(r.investigate.pinpointed) : '–'} | ${mark(r.scan.found)} | ${r.scan.model} | ${r.scan.wrong} | ${r.tokens.toLocaleString()} |`);
}
for (const r of results) {
  console.log(`\n${r.repo}: investigate → ${r.investigate.answer ? `no issue: ${r.investigate.answer}` : r.investigate.top ?? 'nothing'}${r.investigate.verification ? ` · second review ${JSON.stringify(r.investigate.verification)}` : ''}`);
  if (r.scan.verification) console.log(`  skeptic pass: ${JSON.stringify(r.scan.verification)}`);
  for (const t of r.scan.titles) console.log(`  ${t}`);
}
const withBug = results.filter((r) => r.scan.found !== null);
console.log(`\nInvestigations at the right code: ${results.filter((r) => r.investigate.ok).length}/${results.length}`);
console.log(`Investigations that pinpointed the fixed lines: ${withBug.filter((r) => r.investigate.pinpointed).length}/${withBug.length}`);
console.log(`Scans that found the known bug (recall): ${withBug.filter((r) => r.scan.found).length}/${withBug.length}`);
if (REPEAT > 1) console.log(repeatLine());
console.log(`Known bugs raised but held back as unconfirmed: ${withBug.filter((r) => !r.scan.found && r.scan.foundHeldBack).length} · findings held back: ${sum((r) => r.scan.heldBack)}`);
const good = sum((r) => r.scan.real + r.scan.extra);
const judged = good + sum((r) => r.scan.wrong);
console.log(`Scan findings: ${sum((r) => r.scan.real)} known bug, ${sum((r) => r.scan.extra)} other verified bug, ${sum((r) => r.scan.wrong)} known-wrong, ${sum((r) => r.scan.unlabeled)} unlabeled${judged ? ` · precision on judged findings ${Math.round((good / judged) * 100)}%` : ''}`);
if (failed.length) console.log(`Could not run: ${failed.join(', ')}`);
const bill = billed();
console.log(`Input tokens (Tracely's estimate): ${tokens.toLocaleString()}`);
console.log(usageLine(bill.usage, bill.cost, MODEL));
mkdirSync(join(ROOT, 'eval/results'), { recursive: true });
const out = join(ROOT, 'eval/results', `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
writeFileSync(out, `${JSON.stringify({ model: MODEL, cases: CASES_FILE, scanOnly: SCAN_ONLY, ...bill, results }, null, 2)}\n`);
console.log(`Saved ${out.replace(`${ROOT}/`, '')}`);
stop(0);
