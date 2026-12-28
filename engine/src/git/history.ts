import { openRepo, readHead, shallowCommits, type Repo } from './repo';
import { MissingObject } from './store';
import { diffTrees } from './tree';
import type { Commit } from './objects';

interface Node { readonly id: string; readonly commit: Commit }

/** Newest first, the order Git lists commits in. */
class DateQueue {
  private readonly items: Node[] = [];
  get size(): number { return this.items.length; }
  get all(): readonly Node[] { return this.items; }

  push(node: Node): void {
    let [low, high] = [0, this.items.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((this.items[mid]?.commit.time ?? 0) >= node.commit.time) low = mid + 1;
      else high = mid;
    }
    this.items.splice(low, 0, node);
  }

  shift(): Node | undefined { return this.items.shift(); }
}

/** Reads commits of one repository, treating commits a shallow clone left out as the start of history. */
async function commitReader(repo: Repo): Promise<(id: string) => Promise<Commit | null>> {
  const shallow = await shallowCommits(repo);
  return async (id) => {
    try {
      const commit = await repo.store.commit(id);
      return shallow.has(id) ? { ...commit, parents: [] } : commit;
    } catch (err) {
      if (err instanceof MissingObject) return null;
      throw err;
    }
  };
}

async function* walk(repo: Repo, since: number): AsyncGenerator<Node> {
  const read = await commitReader(repo);
  const seen = new Set<string>();
  const queue = new DateQueue();
  const add = async (id: string): Promise<void> => {
    if (seen.has(id)) return;
    seen.add(id);
    const commit = await read(id);
    if (commit) queue.push({ id, commit });
  };
  await add((await readHead(repo)).sha);
  for (let node = queue.shift(); node; node = queue.shift()) {
    if (node.commit.time < since) continue;
    for (const parent of node.commit.parents) await add(parent);
    yield node;
  }
}

/** How many commits HEAD has behind it, itself included, counting no further than `limit`. */
export async function countCommits(repoPath: string, limit: number): Promise<number> {
  const repo = await openRepo(repoPath);
  const read = await commitReader(repo);
  const seen = new Set<string>([(await readHead(repo)).sha]);
  let count = 0;
  for (const id of seen) {
    const commit = await read(id);
    if (!commit) continue;
    if (++count >= limit) break;
    for (const parent of commit.parents) seen.add(parent);
  }
  return count;
}

export async function headTime(repoPath: string): Promise<number> {
  const repo = await openRepo(repoPath);
  return (await repo.store.commit((await readHead(repo)).sha)).time;
}

export interface CommitFiles {
  readonly subject: string;
  /** Empty for a merge. */
  readonly files: readonly string[];
}

/** The newest commits and the files each one changed. */
export async function recentCommits(repoPath: string, limit: number, opts: { since?: number; skipMerges?: boolean } = {}): Promise<CommitFiles[]> {
  const repo = await openRepo(repoPath);
  const out: CommitFiles[] = [];
  for await (const { commit } of walk(repo, opts.since ?? 0)) {
    const merge = commit.parents.length > 1;
    if (merge && opts.skipMerges) continue;
    out.push({ subject: commit.subject, files: merge ? [] : await filesChanged(repo, commit) });
    if (out.length >= limit) break;
  }
  return out;
}

async function filesChanged(repo: Repo, commit: Commit): Promise<string[]> {
  try {
    const parent = commit.parents[0];
    const before = parent ? (await repo.store.commit(parent)).tree : null;
    return (await diffTrees(repo, before, commit.tree)).map((c) => c.path);
  } catch (err) {
    if (err instanceof MissingObject) return []; // a partial clone without older folders
    throw err;
  }
}

/** The newest commit both sides share, where a pull request's changes start. Null when the histories never meet. */
export async function mergeBase(repo: Repo, one: string, two: string): Promise<string | null> {
  const read = await commitReader(repo);
  const [ONE, TWO, STALE] = [1, 2, 4];
  const flags = new Map<string, number>();
  const queue = new DateQueue();
  const paint = async (id: string, flag: number): Promise<void> => {
    const old = flags.get(id) ?? 0;
    if ((old & flag) === flag) return;
    flags.set(id, old | flag);
    const commit = await read(id);
    if (commit) queue.push({ id, commit });
  };
  await paint(one, ONE);
  await paint(two, TWO);
  const common: Node[] = [];
  while (queue.all.some((n) => !((flags.get(n.id) ?? 0) & STALE))) {
    const node = queue.shift();
    if (!node) break;
    let flag = flags.get(node.id) ?? 0;
    if ((flag & (ONE | TWO)) === (ONE | TWO)) {
      if (!(flag & STALE) && !common.some((c) => c.id === node.id)) common.push(node);
      flag |= STALE;
    }
    for (const parent of node.commit.parents) await paint(parent, flag);
  }
  return common.find((c) => !((flags.get(c.id) ?? 0) & STALE))?.id ?? null;
}
