#!/usr/bin/env node
// No-model eval of what Tracely finds by itself: routes and UI links, contracts between two repositories,
// infrastructure, N+1 and security rules, and lockfile parsing, on public repositories pinned to a commit
// and scored against hand-checked labels in static-cases.json. A report, not a gate: it exits 0.
// Cloned code is only read, never run. Usage: npm run eval:static [-- <case> ...]
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { startCompanion } from './static-companion.mjs';
import { CHECKS, newTally, scoreContracts, scoreFindings, scoreLinks, scoreLockfile, scoreRoutes, tableOf } from './static-score.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// TRACELY_MAIN scores another build of the companion, to compare before and after a change.
const MAIN = process.env.TRACELY_MAIN ?? join(ROOT, 'companion/dist/main.js');
const cases = JSON.parse(readFileSync(join(ROOT, 'eval/static-cases.json'), 'utf8'));
const only = process.argv.slice(2);
const chosen = (c) => only.length === 0 || only.includes(c.name);
const NO_CHECKS = { dependencies: false, infra: false, performance: false, tests: false, contracts: false };
const RULE_CHECKS = { ...NO_CHECKS, infra: true, performance: true };

if (!existsSync(MAIN)) { console.log('Run npm run build first.'); process.exit(0); }
const version = JSON.parse(readFileSync(join(ROOT, 'companion/package.json'), 'utf8')).version;
const scratch = mkdtempSync(join(tmpdir(), 'tracely-static-parser-'));

/** The lockfile parser, bundled from source: the dependency check itself would call a vulnerability database. */
async function lockfileParser() {
  const outfile = join(scratch, 'lockfiles.mjs');
  await build({ entryPoints: [join(ROOT, 'companion/src/deps/lockfiles.ts')], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'warning' });
  return (await import(pathToFileURL(outfile).href)).parseManifest;
}

const connect = (companion, c) => companion.call('repo.connect', { kind: 'clone', url: c.url, ref: c.ref });
const scanRules = (companion, repoId, scope, checks) => companion.scan({ repoId, scope, maxMinutes: 30, checks });

function scoreLockfiles(tally, c, repoPath, parse) {
  for (const label of c.lockfiles ?? []) {
    const got = [...new Set(parse(label.file, readFileSync(join(repoPath, label.file), 'utf8')).map((p) => `${p.name}@${p.version}`))].sort();
    scoreLockfile(tally, c, label, got, createHash('sha256').update(got.join('\n')).digest('hex'));
  }
}

async function ruleCase(companion, tally, c, parse) {
  const repo = await connect(companion, c);
  try {
    const map = await companion.call('repo.map', { repoId: repo.repoId });
    scoreRoutes(tally, { ...c, routes: c.routes ?? [] }, c.routes ? map : { routes: [] });
    scoreLinks(tally, c, map);
    const run = await scanRules(companion, repo.repoId, c.scope, RULE_CHECKS);
    if (run.scan?.outcome !== 'rules-only') throw new Error(`expected a rules-only scan, got ${run.scan?.outcome}`);
    scoreFindings(tally, c, run.findings);
    scoreLockfiles(tally, c, repo.path, parse);
  } finally {
    await companion.call('repo.delete', { repoId: repo.repoId });
  }
}

async function contractCase(companion, tally, pair) {
  const backend = await connect(companion, pair.backend);
  const frontend = await connect(companion, pair.frontend);
  try {
    await companion.call('repo.map', { repoId: backend.repoId });
    const map = await companion.call('repo.map', { repoId: frontend.repoId });
    const run = await scanRules(companion, frontend.repoId, { kind: 'full' }, { ...NO_CHECKS, contracts: true });
    scoreContracts(tally, pair, map.calls ?? [], run.findings, run.scan?.report?.contracts);
  } finally {
    for (const r of [frontend, backend]) await companion.call('repo.delete', { repoId: r.repoId });
  }
}

/** One companion per case, so a crash or a leftover repository cannot affect the next one. */
async function runCase(failed, name, work) {
  process.stdout.write(`${name}... `);
  const companion = startCompanion(MAIN);
  try {
    await companion.call('hello', { extVersion: version });
    await work(companion);
    console.log('done');
  } catch (err) {
    failed.push(name);
    console.log(`FAILED: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    companion.stop();
  }
}

function printList(title, items) {
  if (items.length === 0) return;
  console.log(`\n${title} (${items.length})`);
  for (const item of items) console.log(`  ${item}`);
}

function report(tally, failed) {
  const table = tableOf(tally);
  console.log(`\n${table.text}\n`);
  printList('Missed', tally.missed);
  printList('False positives', tally.wrong);
  printList('Unlabelled findings (not counted above; label them)', tally.unlabelled);
  printList('Out of scope by rule design (not counted)', tally.outOfScope);
  printList('Notes', tally.notes);
  console.log(`\nFindings not scored (error-handling rules, and hadolint when installed): ${tally.notScored.length} (listed in the results file)`);
  console.log('');
  for (const r of table.rows.filter((x) => CHECKS.includes(x.check))) console.log(`${r.check}: precision ${r.precision}, recall ${r.recall} (TP ${r.tp}, FP ${r.fp}, missed ${r.missed})`);
  if (failed.length) console.log(`Could not run: ${failed.join(', ')}`);
  mkdirSync(join(ROOT, 'eval/results'), { recursive: true });
  const out = join(ROOT, 'eval/results', `static-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(out, `${JSON.stringify({ table: table.rows, failed, only, ...tally }, null, 2)}\n`);
  console.log(`Saved ${out.replace(`${ROOT}/`, '')}`);
}

const tally = newTally();
const failed = [];
const parse = await lockfileParser();
for (const c of cases.repos.filter(chosen)) await runCase(failed, c.name, (companion) => ruleCase(companion, tally, c, parse));
for (const pair of cases.contracts.filter(chosen)) await runCase(failed, pair.name, (companion) => contractCase(companion, tally, pair));
report(tally, failed);
rmSync(scratch, { recursive: true, force: true });
process.exit(0);
