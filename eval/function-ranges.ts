// One-off helper: for each labeled line range in cases.json, record the enclosing function's range,
// so the eval credits a finding in the same function as the fix. Run: npm run eval:ranges
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { languageOf, parse } from '../engine/src/analysis/parser';
import { definitionsIn } from '../engine/src/analysis/symbols';
import { setUpNode } from '../engine/src/platform/node';

setUpNode(tmpdir());
const root = process.cwd();
const file = join(root, 'eval/cases.json');
const cases = JSON.parse(readFileSync(file, 'utf8'));

function source(url: string, ref: string, path: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'tracely-ranges-'));
  try {
    execFileSync('git', ['init', '-q', dir]);
    execFileSync('git', ['-C', dir, 'fetch', '-q', '--depth', '1', '--filter=blob:none', url, ref]);
    return execFileSync('git', ['-C', dir, 'show', `FETCH_HEAD:${path}`], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const c of cases.repos) {
  for (const label of [...c.labels.real, ...c.labels.wrong]) {
    const lang = languageOf(label.file);
    if (!lang) continue;
    const tree = await parse(lang, source(c.url, c.ref, label.file));
    if (!tree) continue;
    const [start, end] = label.lines;
    // The function overlapping the labeled range the most (ranges can spill a line or two past a function).
    const overlap = (d: { line: number; endLine: number }): number => Math.min(end, d.endLine) - Math.max(start, d.line) + 1;
    const fn = definitionsIn(tree.root, label.file, lang)
      .filter((d) => overlap(d) > 0)
      .sort((a, b) => overlap(b) - overlap(a) || (a.endLine - a.line) - (b.endLine - b.line))[0];
    tree.delete();
    if (fn) label.function = [fn.line, fn.endLine];
    console.log(`${c.name.padEnd(12)} ${label.file}:${start}-${end} → ${fn ? `${fn.name}() ${fn.line}-${fn.endLine}` : 'no enclosing function'}`);
  }
}
writeFileSync(file, `${JSON.stringify(cases, null, 2)}\n`);
