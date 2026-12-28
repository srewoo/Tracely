import { basename } from '../platform/path';
import { languageOf } from '../analysis/parser';
import { isTestFile } from '../analysis/tests';
import { grepLines } from '../git/grep';
import type { Keyword } from './keywords';
import { isSecretFile } from './secrets';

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

const EXCLUDED_DIRS = new Set(['node_modules', 'dist', 'build', 'vendor', '.git', 'coverage', '.next', 'target', '__pycache__']);
/** Files a search may look in: nothing from dependency or build folders, and nothing that holds secrets. */
export const searchable = (file: string): boolean => !file.split('/').slice(0, -1).some((dir) => EXCLUDED_DIRS.has(dir)) && !isSecretFile(file);
const MAX_LINES_PER_TERM = 20;
const MAX_HITS_COUNTED = 5;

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
    for (const [file, lines] of await grepLines(repoPath, kw.term, { ignoreCase: true, untracked: true, keep: searchable })) {
      const entry = acc.get(file) ?? { score: 0, terms: 0, lines: new Set<number>() };
      entry.score += kw.weight * Math.min(lines.length, MAX_HITS_COUNTED);
      entry.terms += 1;
      for (const line of lines.slice(0, MAX_LINES_PER_TERM)) entry.lines.add(line);
      acc.set(file, entry);
    }
  }
  return rankHits(acc, keywords.map((k) => k.term));
}
