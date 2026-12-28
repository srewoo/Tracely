import { config } from '../platform/config';
import { FileError, type DirEntry, type FileInfo, type FileSystem } from '../platform/fs';
import { MODE_LINK, MODE_SUBMODULE, MODE_TREE, type TreeEntry } from './objects';
import { openRepo, readHead, type Repo } from './repo';

/**
 * Tracely's own clones hold only Git's data. This shows their files anyway, read straight from the last
 * commit, so nothing is unpacked to disk and nothing can be written into a clone by mistake.
 */
interface Place { readonly repoPath: string; readonly file: string }

function placeOf(path: string): Place | null {
  const root = `${config.home}/clones/`;
  if (!path.startsWith(root)) return null;
  const [id = '', ...rest] = path.slice(root.length).split('/');
  if (!id || rest[0] === '.git') return null;
  return { repoPath: root + id, file: rest.join('/') };
}

const kindOf = (mode: number): FileInfo['kind'] => (mode === MODE_LINK ? 'symlink' : mode === MODE_TREE || mode === MODE_SUBMODULE ? 'directory' : 'file');

const trees = new WeakMap<Repo, Promise<ReadonlyMap<string, TreeEntry>>>();

/** Every file and folder of the last commit. A clone's commit only changes by a download, which reopens the repository. */
function entriesOf(repo: Repo): Promise<ReadonlyMap<string, TreeEntry>> {
  const load = async (): Promise<ReadonlyMap<string, TreeEntry>> => {
    const root = (await repo.store.commit((await readHead(repo)).sha)).tree;
    const out = new Map<string, TreeEntry>([['', { name: '', mode: MODE_TREE, id: root }]]);
    const add = async (id: string, prefix: string): Promise<void> => {
      for (const e of await repo.store.tree(id)) {
        out.set(prefix + e.name, e);
        if (e.mode === MODE_TREE) await add(e.id, `${prefix}${e.name}/`);
      }
    };
    await add(root, '');
    return out;
  };
  const known = trees.get(repo) ?? load();
  trees.set(repo, known);
  return known;
}

/** `base` with every managed clone's files showing. The top folder of a clone that was never downloaded is `base`'s. */
export function withCloneTrees(base: FileSystem): FileSystem {
  const open = async (path: string): Promise<{ repo: Repo; entry: TreeEntry } | null> => {
    const place = placeOf(path);
    if (!place) return null;
    if (place.file === '' && !(await base.stat(`${place.repoPath}/.git/HEAD`).then(() => true, () => false))) return null;
    const repo = await openRepo(place.repoPath);
    const entry = (await entriesOf(repo)).get(place.file);
    if (!entry) throw new FileError('ENOENT', path);
    return { repo, entry };
  };
  const read = async (path: string): Promise<Uint8Array | null> => {
    const at = await open(path);
    if (!at) return null;
    if (kindOf(at.entry.mode) !== 'file') throw new FileError('ENOENT', path);
    return at.repo.store.blob(at.entry.id);
  };
  return {
    readFile: async (path) => (await read(path)) ?? base.readFile(path),
    readRange: async (path, start, end) => (await read(path))?.subarray(start, end) ?? base.readRange(path, start, end),
    stat: async (path) => {
      const at = await open(path);
      if (!at) return base.stat(path);
      const kind = kindOf(at.entry.mode);
      // The id says whether content changed, which is what times are used for; a constant would hide a refresh.
      return { kind, size: kind === 'file' ? (await at.repo.store.blob(at.entry.id)).length : 0, mtimeMs: parseInt(at.entry.id.slice(0, 12), 16) };
    },
    readdir: async (path) => {
      const at = await open(path);
      if (!at) return base.readdir(path);
      if (at.entry.mode === MODE_SUBMODULE) return [];
      const entries = (await at.repo.store.tree(at.entry.id)).map((e): DirEntry => ({ name: e.name, kind: kindOf(e.mode) }));
      return placeOf(path)?.file === '' ? [...entries, { name: '.git', kind: 'directory' }] : entries;
    },
    realpath: async (path) => ((await open(path)) ? path : base.realpath(path)),
    writeFile: (path, data) => {
      if (placeOf(path)) throw new FileError('EROFS', path);
      return base.writeFile(path, data);
    },
    // Removing a whole clone is allowed; a file inside one isn't there to remove.
    remove: (path) => {
      if (placeOf(path)?.file) throw new FileError('EROFS', path);
      return base.remove(path);
    },
  };
}
