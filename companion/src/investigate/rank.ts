import { basename } from 'node:path';
import { languageOf } from '../analysis/parser';
import { isTestFile } from '../analysis/tests';
import { runGit } from '../repo/git';
import type { Keyword } from './keywords';
import { SECRET_FILE_EXCLUDES } from './secrets';

export interface FileHits {
  readonly file: string;
  readonly score: number;
  readonly lines: readonly number[];
}

export interface GrepAccumulator {
  score: number;
  terms: number;
  lines: Set<number>;
}

const EXCLUDED_DIRS = ['node_modules', 'dist', 'build', 'vendor', '.git', 'coverage', '.next', 'target', '__pycache__'];
export const EXCLUDES = [...EXCLUDED_DIRS.map((dir) => `:(exclude,glob)**/${dir}/**`), ...SECRET_FILE_EXCLUDES];
const MAX_LINES_PER_TERM = 20;
const MAX_HITS_COUNTED = 5;

// ponytail: a path containing ":<digits>:" would be mis-split. Switch to `git grep -z` if that ever shows up.
export function parseGrep(stdout: string): Map<string, number[]> {
  const perFile = new Map<string, number[]>();
  for (const line of stdout.split('\n')) {
    const m = /^(.+?):(\d+):/.exec(line);
    if (!m?.[1] || !m[2]) continue;
    const lines = perFile.get(m[1]) ?? [];
    lines.push(Number(m[2]));
    perFile.set(m[1], lines);
  }
  return perFile;
}

// Docs and tests often repeat a symptom's words more than the code that causes it does.
const DOC_WEIGHT = 0.2;
const TEST_WEIGHT = 0.6;
const PATH_BONUS = 0.5;

function fileWeight(file: string, terms: readonly string[]): number {
  const base = languageOf(file) === null ? DOC_WEIGHT : isTestFile(file) ? TEST_WEIGHT : 1;
  // A file named after a symptom term (MapTypeAdapterFactory for "Map") is a strong signal.
  const name = basename(file).toLowerCase();
  const named = terms.filter((t) => /^[a-z]{3,}$/i.test(t) && name.includes(t.toLowerCase())).length;
  return base * (1 + PATH_BONUS * named);
}

export function rankHits(acc: ReadonlyMap<string, GrepAccumulator>, terms: readonly string[] = []): FileHits[] {
  return [...acc]
    .map(([file, a]) => ({
      file,
      score: a.score * (1 + 0.5 * (a.terms - 1)) * fileWeight(file, terms),
      lines: [...a.lines].sort((x, y) => x - y),
    }))
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
}

export async function grepFiles(repoPath: string, keywords: readonly Keyword[]): Promise<FileHits[]> {
  const acc = new Map<string, GrepAccumulator>();
  for (const kw of keywords) {
    const { stdout } = await runGit(
      ['grep', '-n', '-I', '-i', '-F', '--untracked', '--no-color', '-e', kw.term, '--', '.', ...EXCLUDES],
      { cwd: repoPath, okCodes: [1] },
    );
    for (const [file, lines] of parseGrep(stdout)) {
      const entry = acc.get(file) ?? { score: 0, terms: 0, lines: new Set<number>() };
      entry.score += kw.weight * Math.min(lines.length, MAX_HITS_COUNTED);
      entry.terms += 1;
      for (const line of lines.slice(0, MAX_LINES_PER_TERM)) entry.lines.add(line);
      acc.set(file, entry);
    }
  }
  return rankHits(acc, keywords.map((k) => k.term));
}
