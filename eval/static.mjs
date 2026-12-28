#!/usr/bin/env node
// No-model eval of what Tracely finds by itself: routes and UI links, contracts between two repositories,
// infrastructure, N+1 and security rules, and lockfile parsing, on public repositories pinned to a commit
// and scored against hand-checked labels in static-cases.json. A report, not a gate: it exits 0.
// Cloned code is only read, never run. Usage: npm run eval:static [-- <case> ...]
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEngine, startEngine } from './engine.mjs';
import { CHECKS, newTally, scoreContracts, scoreFindings, scoreLinks, scoreLockfile, scoreRoutes, tableOf } from './static-score.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const cases = JSON.parse(readFileSync(join(ROOT, 'eval/static-cases.json'), 'utf8'));
const only = process.argv.slice(2);
const chosen = (c) => only.length === 0 || only.includes(c.name);
const NO_CHECKS = { dependencies: false, infra: false, performance: false, tests: false, contracts: false };
const RULE_CHECKS = { ...NO_CHECKS, infra: true, performance: true };


const connect = (engine, c) => engine.call('repo.connect', { kind: 'clone', url: c.url, ref: c.ref });
const scanRules = (engine, repoId, scope, checks) => engine.scan({ repoId, scope, maxMinutes: 30, checks });

async function scoreLockfiles(tally, c, repoPath) {
  for (const label of c.lockfiles ?? []) {
    const got = [...new Set(tracely.parseManifest(label.file, await tracely.readText(join(repoPath, label.file))).map((p) => `${p.name}@${p.version}`))].sort();
    scoreLockfile(tally, c, label, got, createHash('sha256').update(got.join('\n')).digest('hex'));
  }
}

async function ruleCase(engine, tally, c) {
  const repo = await connect(engine, c);
  try {
    const map = await engine.call('repo.map', { repoId: repo.repoId });
    scoreRoutes(tally, { ...c, routes: c.routes ?? [] }, c.routes ? map : { routes: [] });
    scoreLinks(tally, c, map);
    const run = await scanRules(engine, repo.repoId, c.scope, RULE_CHECKS);
    if (run.scan?.outcome !== 'rules-only') throw new Error(`expected a rules-only scan, got ${run.scan?.outcome}`);
    scoreFindings(tally, c, run.findings);
    await scoreLockfiles(tally, c, repo.path);
  } finally {
    await engine.call('repo.delete', { repoId: repo.repoId });
  }
}

async function contractCase(engine, tally, pair) {
  const backend = await connect(engine, pair.backend);
  const frontend = await connect(engine, pair.frontend);
  try {
    await engine.call('repo.map', { repoId: backend.repoId });
    const map = await engine.call('repo.map', { repoId: frontend.repoId });
    const run = await scanRules(engine, frontend.repoId, { kind: 'full' }, { ...NO_CHECKS, contracts: true });
    scoreContracts(tally, pair, map.calls ?? [], run.findings, run.scan?.report?.contracts);
  } finally {
    for (const r of [frontend, backend]) await engine.call('repo.delete', { repoId: r.repoId });
  }
}

/** A fresh home folder per case, so a leftover repository cannot affect the next one. */
async function runCase(failed, name, work) {
  process.stdout.write(`${name}... `);
  const engine = startEngine(tracely);
  try {
    await work(engine);
    console.log('done');
  } catch (err) {
    failed.push(name);
    console.log(`FAILED: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    engine.stop();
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
  console.log(`\nFindings not scored (error-handling rules): ${tally.notScored.length} (listed in the results file)`);
  console.log('');
  for (const r of table.rows.filter((x) => CHECKS.includes(x.check))) console.log(`${r.check}: precision ${r.precision}, recall ${r.recall} (TP ${r.tp}, FP ${r.fp}, missed ${r.missed})`);
  const { tp, fp } = tally.high;
  if (tp + fp > 0) console.log(`Security, medium severity and up only: precision ${Math.round((tp / (tp + fp)) * 100)}% (TP ${tp}, FP ${fp})`);
  if (failed.length) console.log(`Could not run: ${failed.join(', ')}`);
  mkdirSync(join(ROOT, 'eval/results'), { recursive: true });
  const out = join(ROOT, 'eval/results', `static-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(out, `${JSON.stringify({ table: table.rows, failed, only, ...tally }, null, 2)}\n`);
  console.log(`Saved ${out.replace(`${ROOT}/`, '')}`);
}

const tracely = await loadEngine();
const tally = newTally();
const failed = [];
for (const c of cases.repos.filter(chosen)) await runCase(failed, c.name, (engine) => ruleCase(engine, tally, c));
for (const pair of cases.contracts.filter(chosen)) await runCase(failed, pair.name, (engine) => contractCase(engine, tally, pair));
report(tally, failed);
process.exit(0);
