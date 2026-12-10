import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const EXCERPT_MAX = 300;
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Reads each file once; an unreadable file yields no lines so evidence falls back to line 1. */
export class LineReader {
  private readonly cache = new Map<string, Promise<string[]>>();
  constructor(private readonly repoPath: string) {}

  lines(file: string): Promise<string[]> {
    let hit = this.cache.get(file);
    if (!hit) {
      hit = readFile(join(this.repoPath, file), 'utf8').then((t) => t.split('\n'), () => []);
      this.cache.set(file, hit);
    }
    return hit;
  }

  /** 1-based line and excerpt of the line declaring `name`@`version`, preferring a line that has both. */
  async locate(file: string, name: string, version: string): Promise<{ line: number; excerpt: string }> {
    const lines = await this.lines(file);
    const byName = new RegExp(`(?<![\\w.-])${escapeRe(name)}(?![\\w.-])`);
    const named = lines.flatMap((l, i) => (byName.test(l) ? [i] : []));
    const both = named.find((i) => lines[i]?.includes(version));
    const idx = both ?? named[0] ?? 0;
    return { line: idx + 1, excerpt: (lines[idx] ?? '').trim().slice(0, EXCERPT_MAX) };
  }

  async at(file: string, line: number): Promise<string> {
    return ((await this.lines(file))[line - 1] ?? '').trim().slice(0, EXCERPT_MAX);
  }
}
