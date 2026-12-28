import { isNotFound } from '../fsutil';
import { readFile, stat } from '../platform/fs';
import { join } from '../platform/path';
import { isBinary } from './changes';
import { Lru } from './lru';
import { allFiles, frozenId, mapLimit, trackedFiles } from './worktree';

export interface GrepOptions {
  readonly ignoreCase?: boolean;
  /** The match must not be part of a longer word. */
  readonly word?: boolean;
  /** Also search new files that are not committed yet. */
  readonly untracked?: boolean;
  /** Files this returns false for are not searched. */
  readonly keep: (file: string) => boolean;
}

interface Content { readonly key: string; readonly seen: number | undefined; readonly text: string; readonly binary: boolean }

const PARALLEL = 32;
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
/** Text already read, so a scan's many searches don't read every file again. Characters, at up to two bytes each. */
const contents = new Lru<string, Content>(256 * 1024 * 1024);

async function contentOf(repoPath: string, file: string): Promise<Content | null> {
  const full = join(repoPath, file);
  const seen = frozenId(repoPath);
  const hit = contents.get(full);
  if (hit && seen !== undefined && hit.seen === seen) return hit;
  try {
    const info = await stat(full);
    if (info.kind !== 'file') return null;
    const key = `${info.mtimeMs}:${info.size}`;
    let content: Content;
    if (hit?.key === key) content = { ...hit, seen };
    else {
      const data = await readFile(full);
      content = { key, seen, text: decoder.decode(data), binary: isBinary(data) };
    }
    contents.set(full, content, content.text.length + 100);
    return content;
  } catch (err) {
    if (isNotFound(err)) return null; // deleted but still tracked
    throw err;
  }
}

const escaped = (term: string): string => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A search for exactly this text. */
export function literalPattern(term: string, opts: Pick<GrepOptions, 'ignoreCase' | 'word'>): RegExp {
  const body = opts.word ? `(?<![A-Za-z0-9_])${escaped(term)}(?![A-Za-z0-9_])` : escaped(term);
  return new RegExp(body, opts.ignoreCase ? 'gi' : 'g');
}

function matchingLines(text: string, pattern: RegExp): number[] {
  const lines: number[] = [];
  let line = 1;
  let at = 0;
  pattern.lastIndex = 0;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    for (let nl = text.indexOf('\n', at); nl !== -1 && nl < m.index; nl = text.indexOf('\n', at)) { line++; at = nl + 1; }
    lines.push(line);
    const end = text.indexOf('\n', m.index);
    if (end === -1) break;
    pattern.lastIndex = end + 1; // one hit per line is enough
  }
  return lines;
}

async function search<T>(repoPath: string, opts: GrepOptions, look: (content: Content) => T | null): Promise<Map<string, T>> {
  const files = (opts.untracked ? (await allFiles(repoPath)).sort() : await trackedFiles(repoPath)).filter(opts.keep);
  const hits = await mapLimit(files, PARALLEL, async (file) => {
    const content = await contentOf(repoPath, file);
    return content ? look(content) : null;
  });
  const out = new Map<string, T>();
  files.forEach((file, n) => { const hit = hits[n]; if (hit !== null && hit !== undefined) out.set(file, hit); });
  return out;
}

/** The lines that match, per file, in Git's file order. Binary files are skipped. */
export function grepLines(repoPath: string, pattern: string | RegExp, opts: GrepOptions): Promise<Map<string, number[]>> {
  const re = typeof pattern === 'string' ? literalPattern(pattern, opts) : pattern;
  return search(repoPath, opts, ({ text, binary }) => {
    const lines = binary ? [] : matchingLines(text, new RegExp(re.source, re.flags));
    return lines.length > 0 ? lines : null;
  });
}

/** How many files contain this text, counting no further than `limit`. Binary files count too, as in `git grep -l`. */
export async function countFilesWith(repoPath: string, term: string, limit: number, opts: GrepOptions): Promise<number> {
  const re = literalPattern(term, opts);
  let found = 0;
  await search(repoPath, opts, ({ text }) => {
    re.lastIndex = 0;
    if (found < limit && (opts.ignoreCase || text.includes(term)) && re.test(text)) found++;
    return null;
  });
  return found;
}
