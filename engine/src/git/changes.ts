import { TracelyError } from '@tracely/shared';
import { readFile } from '../platform/fs';
import { join } from '../platform/path';
import { mergeBase } from './history';
import { diffLines, splitLines } from './line-diff';
import { openRepo, readHead, resolveCommit, type Repo } from './repo';
import { diffTrees } from './tree';
import { changedFiles, mapLimit, withoutCarriageReturns } from './worktree';

export type LineRange = [number, number];
export type Ranges = Map<string, LineRange[]>;

/** A file that differs, with ids so an unchanged one that only moved can be recognised. */
interface Side { readonly path: string; readonly id: string; readonly read: () => Promise<Uint8Array> }
interface Pair { readonly path: string; readonly before: Side | null; readonly after: Side | null }

const text = new TextDecoder('utf-8', { ignoreBOM: true });
const RENAME_SCORE = 0.5;
/** Comparing every deleted file with every added one gets slow; Git stops at a similar size. */
const MAX_RENAME_PAIRS = 250_000;

export const isBinary = (data: Uint8Array): boolean => data.subarray(0, 8000).includes(0);

/** Bytes in lines both files have, as a share of the larger file. */
function similarity(a: Uint8Array, b: Uint8Array): number {
  const larger = Math.max(a.length, b.length);
  if (larger === 0 || Math.min(a.length, b.length) < larger * RENAME_SCORE) return 0;
  const counts = new Map<string, number>();
  for (const line of splitLines(text.decode(a))) counts.set(line, (counts.get(line) ?? 0) + 1);
  let shared = 0;
  for (const line of splitLines(text.decode(b))) {
    const left = counts.get(line) ?? 0;
    if (left > 0) { shared += line.length; counts.set(line, left - 1); }
  }
  return shared / larger;
}

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** Pairs added files with the deleted ones they came from, so only the lines edited in a moved file count. */
async function pairRenames(pairs: readonly Pair[]): Promise<Pair[]> {
  const gone = pairs.flatMap((p) => (p.before && !p.after ? [p.before] : []));
  const added = pairs.flatMap((p) => (p.after && !p.before ? [p.after] : []));
  if (gone.length === 0 || added.length === 0) return [...pairs];
  const from = new Map<string, Side>();
  const free = new Set(gone);
  for (const to of added) {
    const same = [...free].filter((g) => g.id === to.id);
    const match = same.find((g) => baseName(g.path) === baseName(to.path)) ?? same[0];
    if (match) { from.set(to.path, match); free.delete(match); }
  }
  const left = added.filter((a) => !from.has(a.path));
  if (free.size * left.length > 0 && free.size * left.length <= MAX_RENAME_PAIRS) {
    const content = new Map<Side, Uint8Array>();
    for (const side of [...free, ...left]) content.set(side, await side.read().catch(() => new Uint8Array(0)));
    const scored = left.flatMap((to) => [...free].map((g) => ({ to, g, score: similarity(content.get(g) ?? new Uint8Array(0), content.get(to) ?? new Uint8Array(0)) })))
      .filter((s) => s.score >= RENAME_SCORE)
      .sort((a, b) => b.score - a.score || Number(baseName(b.g.path) === baseName(b.to.path)) - Number(baseName(a.g.path) === baseName(a.to.path)));
    for (const { to, g } of scored) if (free.has(g) && !from.has(to.path)) { from.set(to.path, g); free.delete(g); }
  }
  return pairs.map((p) => (p.after && !p.before ? { ...p, before: from.get(p.after.path) ?? null } : p));
}

/** Changed lines on the new side, 1-based. A pure deletion counts as the line it happened after. */
export function rangesOf(before: Uint8Array, after: Uint8Array): LineRange[] {
  if (isBinary(before) || isBinary(after)) return [];
  return diffLines(splitLines(text.decode(before)), splitLines(text.decode(after)))
    .map(({ newAt, newCount }) => (newCount === 0 ? [newAt, newAt] : [newAt + 1, newAt + newCount]));
}

async function rangesIn(pairs: readonly Pair[]): Promise<Ranges> {
  const out: Ranges = new Map();
  const found = await mapLimit((await pairRenames(pairs)).filter((p) => p.after), 8, async ({ path, before, after }) => {
    if (!after || before?.id === after.id) return null;
    const ranges = rangesOf(before ? await before.read().catch(() => new Uint8Array(0)) : new Uint8Array(0), await after.read());
    return ranges.length > 0 ? { path, ranges } : null;
  });
  for (const f of found) if (f) out.set(f.path, f.ranges);
  return out;
}

const blobSide = (repo: Repo, path: string, id: string): Side => ({ path, id, read: () => repo.store.blob(id) });

/** Lines changed between two commits. */
async function rangesBetween(repo: Repo, before: string, after: string): Promise<Ranges> {
  const [a, b] = await Promise.all([repo.store.commit(before), repo.store.commit(after)]);
  return rangesIn((await diffTrees(repo, a.tree, b.tree)).map((c) => ({
    path: c.path,
    before: c.before ? blobSide(repo, c.path, c.before.id) : null,
    after: c.after ? blobSide(repo, c.path, c.after.id) : null,
  })));
}

/** Lines changed from `base`'s own content to HEAD. For a clone, which has no history to find where they parted. */
export async function changedSince(repoPath: string, base: string): Promise<Ranges> {
  const repo = await openRepo(repoPath);
  return rangesBetween(repo, base, (await readHead(repo)).sha);
}

/** Lines this branch changed since it left `base`: what a pull request shows. */
export async function changedOnBranch(repoPath: string, base: string): Promise<Ranges> {
  const repo = await openRepo(repoPath);
  const from = await resolveCommit(repo, base);
  if (!from) throw new TracelyError('BAD_REQUEST', `This repository has no branch, tag or commit named "${base}".`);
  const head = (await readHead(repo)).sha;
  const shared = await mergeBase(repo, from, head);
  if (!shared) throw new TracelyError('BAD_REQUEST', `"${base}" and the current branch have no commit in common.`);
  return rangesBetween(repo, shared, head);
}

/** The file on disk, without carriage returns the committed version doesn't have: on Windows, Git adds them on checkout. */
async function readForDiff(repo: Repo, path: string, head: string | null): Promise<Uint8Array> {
  const data = await readFile(join(repo.path, path));
  const old = head ? await repo.store.blob(head).catch(() => null) : null;
  return old && !old.includes(13) ? withoutCarriageReturns(data) : data;
}

/** Lines edited in tracked files and not committed yet. */
export async function uncommittedRanges(repoPath: string): Promise<Ranges> {
  const repo = await openRepo(repoPath);
  const pairs = (await changedFiles(repoPath)).filter((f) => f.head !== f.now).map((f): Pair => ({
    path: f.path,
    before: f.head ? blobSide(repo, f.path, f.head) : null,
    after: f.now ? { path: f.path, id: f.now, read: () => readForDiff(repo, f.path, f.head) } : null,
  }));
  return rangesIn(pairs);
}

/** A file's blob id at a commit, or null when it isn't there. */
export async function fileIdAt(repoPath: string, commit: string, file: string): Promise<string | null> {
  const repo = await openRepo(repoPath);
  const full = await resolveCommit(repo, commit);
  if (!full) return null;
  let id = (await repo.store.commit(full)).tree;
  for (const name of file.split('/')) {
    const entry = (await repo.store.tree(id)).find((e) => e.name === name);
    if (!entry) return null;
    id = entry.id;
  }
  return id;
}
