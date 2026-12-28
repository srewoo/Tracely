// Model-free ranking eval (npm run eval:rank): where each known bug's file lands in a scan's review order,
// with and without the defect-risk signals, at depth 1 (a default clone) and with 200 commits of history
// before the buggy commit (no information from the fix). No model is called and nothing is spent.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMap } from '../engine/src/analysis/map';
import { isTestFile } from '../engine/src/analysis/tests';
import { setUpNode } from '../engine/src/platform/node';
import { connectFolder } from '../engine/src/repo/connect';
import { getRun } from '../engine/src/store/runs';
import { recencyScores } from '../engine/src/scan/recency';
import { riskRanking } from '../engine/src/scan/risk';
import { rankForModel } from '../engine/src/scan/scan';
import { scopeWithFocus } from '../engine/src/scan/scope';

// Bundled to engine/.rank.mjs, so cases.json is one directory up.
const cases = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'eval', 'cases.json'), 'utf8'));
setUpNode(mkdtempSync(join(tmpdir(), 'rank-home-')));
const rows: string[] = [];
const stats: Record<string, Array<{ n: number; before: number; after: number }>> = { 'no history': [], history: [] };
for (const depth of [1, 200]) {
  for (const c of cases.repos.filter((r: { labels: { real: unknown[] } }) => r.labels.real.length > 0)) {
    const dir = mkdtempSync(join(tmpdir(), 'rank-'));
    try {
      const git = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { stdio: ['ignore', 'pipe', 'pipe'] });
      git('init', '-q'); git('remote', 'add', 'origin', c.url);
      git('fetch', '-q', '--depth', String(depth), 'origin', c.ref); git('checkout', '-q', 'FETCH_HEAD');
      const repo = await connectFolder(dir);
      const { files } = await scopeWithFocus(repo, c.scan.scope);
      const map = await buildMap(repo);
      const rules = map.staticRunId ? (await getRun(map.staticRunId)).findings : [];
      const flowFiles = new Set(map.flows.flatMap((f) => f.steps.map((s) => s.file)));
      const recent = await recencyScores(dir);
      const src = files.filter((f) => !isTestFile(f));
      const risk = await riskRanking(dir, src);
      const order = (r?: ReadonlyMap<string, number>) => rankForModel(files, rules, flowFiles, recent, r).map((x) => x.file).filter((f) => !isTestFile(f));
      const bug = c.labels.real[0].file as string;
      const pos = (o: string[]) => o.indexOf(bug) + 1;
      const before = order(), after = order(risk.scores);
      stats[depth === 1 ? 'no history' : 'history']?.push({ n: src.length, before: pos(before), after: pos(after) });
      rows.push(`${depth === 1 ? 'no history' : 'history  '} | ${c.name.padEnd(11)} | ${String(src.length).padStart(3)} files | bug file ${bug.padEnd(28)} | old #${String(pos(before)).padStart(3)} → new #${String(pos(after)).padStart(3)} | history=${risk.history}`);
    } catch (e) {
      rows.push(`${depth} ${c.name}: ${(e as Error).message.split('\n')[0]}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
console.log(rows.join('\n'));
for (const [k, v] of Object.entries(stats)) {
  const within = (share: number, key: 'before' | 'after') => v.filter((r) => r[key] <= Math.max(1, Math.ceil(r.n * share))).length;
  const pct = (key: 'before' | 'after') => Math.round((v.reduce((a, r) => a + (r[key] - 1) / Math.max(1, r.n - 1), 0) / v.length) * 100);
  console.log(`\n${k}: better ${v.filter((r) => r.after < r.before).length}, worse ${v.filter((r) => r.after > r.before).length}, same ${v.filter((r) => r.after === r.before).length} of ${v.length}`);
  console.log(`  bug file in the first 25% of files: ${within(0.25, 'before')} → ${within(0.25, 'after')} · first 50%: ${within(0.5, 'before')} → ${within(0.5, 'after')}`);
  console.log(`  mean position (0% = first, 100% = last): ${pct('before')}% → ${pct('after')}%`);
}
rmSync(process.env.TRACELY_HOME, { recursive: true, force: true });
