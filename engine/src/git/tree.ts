import { MODE_SUBMODULE, MODE_TREE } from './objects';
import type { Repo } from './repo';

export interface TreeFile {
  readonly path: string;
  readonly mode: number;
  readonly id: string;
}

/** Every file under a tree, in Git's order. */
export async function listTree(repo: Repo, treeId: string, prefix = ''): Promise<TreeFile[]> {
  const out: TreeFile[] = [];
  for (const e of await repo.store.tree(treeId)) {
    const path = prefix + e.name;
    if (e.mode === MODE_TREE) for (const f of await listTree(repo, e.id, `${path}/`)) out.push(f);
    else out.push({ path, mode: e.mode, id: e.id });
  }
  return out;
}

export interface TreeChange {
  readonly path: string;
  /** Null when the file was added. */
  readonly before: TreeFile | null;
  /** Null when the file was deleted. */
  readonly after: TreeFile | null;
}

const isFile = (f: TreeFile): boolean => f.mode !== MODE_SUBMODULE;

/** What differs between two trees. Folders with the same id are skipped without being read. */
export async function diffTrees(repo: Repo, beforeId: string | null, afterId: string | null, prefix = ''): Promise<TreeChange[]> {
  if (beforeId === afterId) return [];
  const [before, after] = await Promise.all([beforeId ? repo.store.tree(beforeId) : [], afterId ? repo.store.tree(afterId) : []]);
  const old = new Map(before.map((e) => [e.name, e]));
  const now = new Map(after.map((e) => [e.name, e]));
  const out: TreeChange[] = [];
  for (const name of [...new Set([...old.keys(), ...now.keys()])].sort()) {
    const [a, b] = [old.get(name), now.get(name)];
    if (a?.id === b?.id && a?.mode === b?.mode) continue;
    const path = prefix + name;
    const [aDir, bDir] = [a?.mode === MODE_TREE, b?.mode === MODE_TREE];
    if (aDir || bDir) out.push(...(await diffTrees(repo, aDir && a ? a.id : null, bDir && b ? b.id : null, `${path}/`)));
    const [fileA, fileB] = [a && !aDir ? { path, mode: a.mode, id: a.id } : null, b && !bDir ? { path, mode: b.mode, id: b.id } : null];
    const change = { path, before: fileA && isFile(fileA) ? fileA : null, after: fileB && isFile(fileB) ? fileB : null };
    if (change.before || change.after) out.push(change);
  }
  // `lib/x` sorts after `lib-y`, as Git has it, although the folder's own name sorts first.
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
