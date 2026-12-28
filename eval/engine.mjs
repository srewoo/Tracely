// Runs Tracely's engine inside an eval, on a temporary home folder. The engine is bundled from source each
// time, unless TRACELY_ENGINE names a bundle made earlier (to compare before and after a change).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Bundles the engine. It must stay under engine/, where Node finds the parser package. */
export async function buildEngine(outfile = join(ROOT, `engine/.eval-${process.pid}.mjs`)) {
  await build({
    entryPoints: [join(ROOT, 'eval/engine-entry.ts')], bundle: true, platform: 'node', target: 'node20', format: 'esm', outfile, logLevel: 'warning',
    external: ['@vscode/tree-sitter-wasm'],
  });
  return outfile;
}

export async function loadEngine() {
  const given = process.env.TRACELY_ENGINE;
  if (given) return import(pathToFileURL(resolve(given)).href);
  const bundle = await buildEngine();
  try { return await import(pathToFileURL(bundle).href); } finally { rmSync(bundle, { force: true }); }
}

/** Starts on a fresh home folder. One at a time: the engine keeps its settings for the whole process. */
export function startEngine(engine) {
  const home = mkdtempSync(join(tmpdir(), 'tracely-eval-'));
  engine.setUpNode(home);
  let seq = 0;
  let onRun = () => {};
  async function call(type, payload) {
    const reply = JSON.parse(JSON.stringify(await engine.send({ id: String(++seq), type, payload }, (event) => onRun(event))));
    if (reply.type === 'error') throw new Error(`${type}: ${reply.payload.code} ${reply.payload.message}`);
    return reply.payload;
  }
  async function runToEnd(type, payload) {
    const t0 = Date.now();
    const ended = new Promise((r) => { onRun = (event) => { if (event.type !== 'run.progress') r(event); }; });
    const { runId } = await call(type, payload);
    await ended;
    return { run: await call('runs.get', { runId }), secs: Math.round((Date.now() - t0) / 1000) };
  }
  async function scan(payload) {
    const { run } = await runToEnd('scan.start', payload);
    if (run.status !== 'done') throw new Error(`scan ${run.status}: ${run.error?.message ?? 'no detail'}`);
    return run;
  }
  return { home, logFile: engine.nodeLogFile(), call, runToEnd, scan, stop: () => rmSync(home, { recursive: true, force: true }) };
}
