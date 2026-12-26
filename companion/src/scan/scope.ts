import { normalize } from 'node:path';
import { TracelyError, type RepoRecord, type ScanEstimate, type ScanScope } from '@tracely/shared';
import { isSkippedPath, listSourceFiles } from '../analysis/files';
import { currentSignal } from '../cancel';
import { runGit } from '../repo/git';
import { auth } from '../repo/url';
import { loadRepoConfig, scopeFilter } from '../repo/config';
import { isTestFile } from '../analysis/tests';
import { alreadyReviewed, reviewerKey } from './ledger';
import { readRepoText } from '../repo-read';

const SAFE_REF = /^(?!-)[\w./-]{1,255}$/;
const lines = (text: string): string[] => text.split('\n').map((l) => l.trim()).filter(Boolean);

/** Changed line ranges (new side) per file, from `git diff -U0` output. */
export function parseHunks(diff: string, into = new Map<string, Array<[number, number]>>()): Map<string, Array<[number, number]>> {
  let file: string | null = null;
  for (const line of diff.split('\n')) {
    const header = /^\+\+\+ (?:b\/)?(.+)$/.exec(line);
    if (header) { file = header[1] === '/dev/null' ? null : header[1] ?? null; continue; }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk && file) {
      const start = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
      into.set(file, [...(into.get(file) ?? []), [start, start + Math.max(count, 1) - 1]]);
    }
  }
  return into;
}

/** Files changed against the base (or in the working copy), with the line ranges that changed. */
export async function changedRanges(repo: RepoRecord, base: string | undefined, token?: string): Promise<Map<string, Array<[number, number]>>> {
  if (base && !SAFE_REF.test(base)) throw new TracelyError('BAD_REQUEST', 'That base branch name is not valid.');
  const cwd = repo.path;
  const diff = (args: string[]): Promise<string> => runGit(['diff', '-U0', '--no-color', '--no-ext-diff', ...args], { cwd }).then((r) => r.stdout);
  if (repo.source === 'clone') {
    if (!base) throw new TracelyError('BAD_REQUEST', 'Pick a base branch to compare this clone against.');
    await runGit(['fetch', '--depth', '1', 'origin', base], { cwd, ...auth(repo.url ?? '', token), timeoutMs: 300_000, signal: currentSignal() });
    return parseHunks(await diff(['FETCH_HEAD', 'HEAD']));
  }
  const ranges = parseHunks(await diff(['HEAD']));
  if (base) parseHunks(await diff([`${base}...HEAD`]), ranges);
  // New, untracked files changed in full.
  for (const f of lines((await runGit(['ls-files', '--others', '--exclude-standard'], { cwd })).stdout)) ranges.set(f, [[1, Number.MAX_SAFE_INTEGER]]);
  return ranges;
}

function inDirectory(path: string): (file: string) => boolean {
  const dir = normalize(path).replace(/^\.?\/+|\/+$/g, '');
  if (dir.startsWith('..')) throw new TracelyError('BAD_REQUEST', 'The directory must be inside the repository.');
  return (file) => dir === '' || file === dir || file.startsWith(`${dir}/`);
}

export interface ScopedFiles {
  /** Supported source files in scope. */
  readonly files: string[];
  /** Changed line ranges, for a changes scope. */
  readonly focus: Map<string, Array<[number, number]>>;
  /** Whether any repository file (of any type: manifests, Dockerfiles, migrations) is in scope. */
  readonly inScope: (file: string) => boolean;
}

/** Supported source files in the chosen scope, plus the changed line ranges for a changes scope. */
export async function scopeWithFocus(repo: RepoRecord, scope: ScanScope, token?: string): Promise<ScopedFiles> {
  // The team's .tracely/config.json include/exclude applies to every scope.
  const keep = scopeFilter((await loadRepoConfig(repo.path)).config);
  const files = (await listSourceFiles(repo.path)).files.filter(keep);
  const base = (f: string): boolean => keep(f) && !isSkippedPath(f);
  if (scope.kind === 'full') return { files, focus: new Map(), inScope: base };
  if (scope.kind === 'directory') {
    const inDir = inDirectory(scope.path);
    return { files: files.filter(inDir), focus: new Map(), inScope: (f) => base(f) && inDir(f) };
  }
  const changed = await changedRanges(repo, scope.base, token);
  return { files: files.filter((f) => changed.has(f)), focus: changed, inScope: (f) => base(f) && changed.has(f) };
}

export async function scopeFiles(repo: RepoRecord, scope: ScanScope, token?: string): Promise<string[]> {
  return (await scopeWithFocus(repo, scope, token)).files;
}

/** Size of a scope; with `reviewedBy`, also how many of its files that model already reviewed, unchanged since. */
export async function estimateScope(repo: RepoRecord, scope: ScanScope, token?: string, reviewedBy?: { model: string; reviewModel?: string | undefined }): Promise<ScanEstimate> {
  const paths = await scopeFiles(repo, scope, token);
  let total = 0;
  for (const p of paths) total += ((await readRepoText(repo.path, p)) ?? '').split('\n').length;
  const reviewed = reviewedBy && scope.kind !== 'changed'
    ? (await alreadyReviewed(repo.repoId, repo.path, reviewerKey(reviewedBy.model, reviewedBy.reviewModel), paths.filter((p) => !isTestFile(p)))).size
    : undefined;
  return { files: paths.length, lines: total, paths: paths.slice(0, 50), ...(reviewed === undefined ? {} : { reviewed }) };
}

export function describeScope(scope: ScanScope): string {
  if (scope.kind === 'full') return 'Risk scan · whole repository';
  if (scope.kind === 'directory') return `Risk scan · ${scope.path}`;
  return `Risk scan · changes${scope.base ? ` vs ${scope.base}` : ' in the working copy'}`;
}
