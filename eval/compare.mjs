#!/usr/bin/env node
// Compares models or builds over repeated runs: every (variant, repository, repeat) is its own eval/run.mjs
// process, several at a time, and the report gives means, never a single run. Costs real tokens; never run in CI.
// Usage: npm run eval:compare -- --models gpt-5.6-luna,gpt-5.6-terra [--engines a.mjs,b.mjs] [--repeat 3]
//        [--jobs 6] [--diff] [--cases <file>] [--max-scan-tokens <n>] [--max-minutes <n>] [--max-cost <dollars>] [repo ...]
// A variant is a model crossed with an engine bundle (default: the current source; make one with buildEngine(<file under engine/>) from eval/engine.mjs).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildEngine } from './engine.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const VALUE_FLAGS = ['--models', '--engines', '--repeat', '--jobs', '--cases', '--max-scan-tokens', '--max-minutes', '--max-cost'];
// A typo must not start a paid run with the defaults.
const unknown = argv.filter((a) => a.startsWith('--') && a !== '--diff' && !VALUE_FLAGS.includes(a));
if (unknown.length > 0) {
  console.error(`Unknown option ${unknown.join(', ')}. Options: --diff ${VALUE_FLAGS.join(' ')}. See the top of eval/compare.mjs.`);
  process.exit(1);
}
const flag = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const only = argv.filter((a, i) => !a.startsWith('--') && !VALUE_FLAGS.includes(argv[i - 1]));
const DIFF = argv.includes('--diff');
const CASES = flag('--cases', 'eval/cases.json');
const REPEAT = Math.max(1, Number(flag('--repeat', 3)));
const JOBS = Math.max(1, Number(flag('--jobs', 6)));
const MAX_COST = Number(flag('--max-cost', 5));
const passed = ['--max-scan-tokens', '--max-minutes'].flatMap((name) => (flag(name) ? [name, flag(name)] : []));
const cases = JSON.parse(readFileSync(join(ROOT, CASES), 'utf8'));
const models = flag('--models', cases.model.name).split(',');
const built = argv.includes('--engines') ? null : await buildEngine();
const engines = built ? [built] : flag('--engines').split(',').map((m) => resolve(m));
// Only cases with a known bug measure recall.
const repos = cases.repos.filter((r) => r.labels.real.length > 0 && (!DIFF || r.bug?.fixCommit) && (only.length === 0 || only.includes(r.name)));
const variants = models.flatMap((model) => engines.map((engine) => ({ model, engine, name: engines.length > 1 ? `${model} · ${basename(engine)}` : model })));

const scratch = mkdtempSync(join(tmpdir(), 'tracely-compare-'));
const rows = [];
let spent = 0;
let unpriced = false;
let skipped = 0;

function runOne(job) {
  const out = join(scratch, `${rows.length}-${Math.random().toString(36).slice(2)}.json`);
  const args = [join(ROOT, 'eval/run.mjs'), '--model', job.variant.model, '--cases', CASES, '--out', out, ...(DIFF ? ['--diff'] : ['--scan-only']), ...passed, job.repo];
  return new Promise((done) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, TRACELY_ENGINE: job.variant.engine }, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { tail = (tail + d).slice(-600); });
    child.on('close', () => {
      const saved = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null;
      const r = saved?.results[0];
      if (saved) { if (saved.cost === null) unpriced = true; else spent += saved.cost; }
      if (!r) { rows.push({ ...job, error: tail.trim().split('\n').at(-1) }); return done(); }
      const s = DIFF ? { ...r, model: r.shown, found: r.foundShown, foundHeldBack: r.found && !r.foundShown } : r.scan;
      rows.push({ ...job, found: s.found, heldBack: s.foundHeldBack, rejected: s.rejected, shown: s.model, wrong: s.wrong ?? 0, extra: s.extra ?? 0, coverage: s.coverage, usage: saved.usage, cost: saved.cost, secs: s.secs, titles: s.titles });
      console.log(`${String(rows.length).padStart(4)}/${jobs.length} ${job.variant.name.padEnd(28)} ${job.repo.padEnd(12)} ${s.found ? 'FOUND' : s.foundHeldBack ? 'held back' : s.rejected ? 'rejected' : '-'}  ${s.secs}s`);
      return done();
    });
  });
}

// Repeats outermost, so a run stopped by the cost cap still has whole repeats of every variant.
const jobs = Array.from({ length: REPEAT }, (_, rep) => repos.flatMap((r) => variants.map((variant) => ({ rep, repo: r.name, variant })))).flat();
const queue = [...jobs];
await Promise.all(Array.from({ length: JOBS }, async () => {
  for (let job = queue.shift(); job; job = queue.shift()) {
    if (spent >= MAX_COST) { skipped++; continue; }
    await runOne(job);
  }
}));

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const summary = variants.map((variant) => {
  const mine = rows.filter((r) => r.variant === variant && !r.error);
  // Only repeats that covered every repository: one cut short by the cost cap would look like a bad run.
  const perRun = Array.from({ length: REPEAT }, (_, rep) => mine.filter((r) => r.rep === rep)).filter((r) => r.length === repos.length);
  const count = (k) => perRun.map((run) => run.filter((r) => r[k]).length);
  const total = (k) => mean(perRun.map((run) => run.reduce((n, r) => n + (r[k] ?? 0), 0)));
  const shown = total('shown');
  return {
    variant: variant.name, of: repos.length, found: count('found'), mean: mean(count('found')), heldBack: mean(count('heldBack')), rejected: mean(count('rejected')),
    shown, wrong: total('wrong'), extra: total('extra'), cost: total('cost'), failedBatches: mine.reduce((n, r) => n + (r.coverage?.failedBatches ?? 0), 0),
    partial: mine.filter((r) => r.coverage && r.coverage.files < r.coverage.of).length, errors: rows.filter((r) => r.variant === variant && r.error).length,
  };
});
console.log(`\n${DIFF ? 'Diff reviews' : 'Whole-scope scans'} · ${CASES} · ${REPEAT} repeats\n`);
console.log('| Variant | Known bugs shown (per run) | Mean | Held back | Rejected | Findings shown | Known-wrong | Other verified | Cost per run | Failed batches | Partial scans | Errors |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const s of summary) console.log(`| ${s.variant} | ${s.found.join(', ')} of ${s.of} | ${s.mean.toFixed(1)} | ${s.heldBack.toFixed(1)} | ${s.rejected.toFixed(1)} | ${s.shown.toFixed(0)} | ${s.wrong.toFixed(1)} | ${s.extra.toFixed(1)} | $${s.cost.toFixed(2)} | ${s.failedBatches} | ${s.partial} | ${s.errors} |`);
console.log('\nKnown bug shown, by repository:');
for (const r of repos) console.log(`  ${r.name.padEnd(12)} ${variants.map((v) => { const m = rows.filter((x) => x.variant === v && x.repo === r.name && !x.error); return `${m.filter((x) => x.found).length}/${m.length}`.padEnd(6); }).join(' ')}`);
for (const r of rows.filter((x) => x.error)) console.log(`FAILED ${r.variant.name} ${r.repo}: ${r.error}`);
if (skipped) console.log(`Stopped at the $${MAX_COST} cost cap: ${skipped} runs not started. The means leave out repeats that did not cover every repository; the list above counts them.`);
console.log(`\nSpent $${spent.toFixed(2)}${unpriced ? ' plus models with no price in the case file' : ''}`);
mkdirSync(join(ROOT, 'eval/results'), { recursive: true });
const out = join(ROOT, 'eval/results', `compare-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
writeFileSync(out, `${JSON.stringify({ diff: DIFF, cases: CASES, repeat: REPEAT, summary, spent, rows: rows.map((r) => ({ ...r, variant: r.variant.name })) }, null, 2)}\n`);
console.log(`Saved ${out.replace(`${ROOT}/`, '')}`);
rmSync(scratch, { recursive: true, force: true });
if (built) rmSync(built, { force: true });
