import { inflate } from 'pako';
import { isNotFound } from '../fsutil';
import { FileError, readFile, readdir } from '../platform/fs';
import { join } from '../platform/path';
import { Lru } from './lru';
import { applyDelta, parseCommit, parseTree, tagTarget, type Commit, type GitObject, type ObjectType, type TreeEntry } from './objects';
import { OFS_DELTA, PackFile, REF_DELTA, typeOf } from './pack-file';

const text = new TextDecoder();
const TYPES = new Set<string>(['commit', 'tree', 'blob', 'tag']);
const isType = (t: string): t is ObjectType => TYPES.has(t);

/** An object this repository refers to but doesn't hold: a shallow or partial clone, or borrowed storage. */
export class MissingObject extends Error {
  constructor(readonly id: string) {
    super(`Git object ${id} is not in this repository`);
    this.name = 'MissingObject';
  }
}

interface Found { readonly pack: PackFile; readonly offset: number }

/** Reads objects from one repository's `.git/objects`, loose or packed. */
export class ObjectStore {
  private packs: PackFile[] = [];
  private listing = '';
  private readonly cache = new Lru<string, GitObject>(48 * 1024 * 1024);

  constructor(private readonly gitDir: string) {}

  /** Opens packs that appeared since the last look and forgets ones that are gone. */
  async refresh(): Promise<void> {
    const dir = join(this.gitDir, 'objects', 'pack');
    const names = (await readdir(dir).catch((err: unknown) => { if (isNotFound(err)) return []; throw err; }))
      .map((e) => e.name).filter((n) => /^pack-[0-9a-f]+\.idx$/.test(n)).sort();
    if (names.join() === this.listing) return;
    const open = new Map(this.packs.map((p) => [p.path, p]));
    this.packs = await Promise.all(names.map((n) => open.get(join(dir, n.replace(/\.idx$/, '.pack'))) ?? PackFile.open(join(dir, n))));
    this.listing = names.join();
  }

  private locate(id: string): Found | null {
    for (const pack of this.packs) {
      const offset = pack.find(id);
      if (offset !== null) return { pack, offset };
    }
    return null;
  }

  private async loose(id: string): Promise<GitObject | null> {
    let raw: Uint8Array;
    try {
      raw = await readFile(join(this.gitDir, 'objects', id.slice(0, 2), id.slice(2)));
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
    const data = inflate(raw);
    const nul = data.indexOf(0);
    const type = text.decode(data.subarray(0, nul)).split(' ')[0] ?? '';
    if (nul < 0 || !isType(type)) throw new Error(`Git object ${id} is damaged`);
    return { type, data: data.subarray(nul + 1) };
  }

  /** Follows the chain of deltas down to a whole object, then rebuilds upwards. */
  private async packed({ pack, offset }: Found): Promise<GitObject> {
    const deltas: Array<{ key: string; data: Uint8Array }> = [];
    let at = offset;
    let base: GitObject | undefined;
    while (!base) {
      const key = `${pack.path}@${at}`;
      base = this.cache.get(key);
      if (base) break;
      const { header, data } = await pack.entry(at);
      if (header.kind === OFS_DELTA) {
        deltas.push({ key, data });
        at -= header.back;
      } else if (header.kind === REF_DELTA) {
        deltas.push({ key, data });
        const inPack = pack.find(header.base);
        if (inPack === null) base = await this.read(header.base);
        else at = inPack;
      } else {
        base = { type: typeOf(header.kind), data };
        this.cache.set(key, base, data.length);
      }
    }
    for (const delta of deltas.reverse()) {
      base = { type: base.type, data: applyDelta(base.data, delta.data) };
      this.cache.set(delta.key, base, base.data.length);
    }
    return base;
  }

  async has(id: string): Promise<boolean> {
    await this.refresh();
    if (this.locate(id)) return true;
    return (await this.loose(id)) !== null;
  }

  async read(id: string): Promise<GitObject> {
    if (!/^[0-9a-f]{40}$/.test(id)) throw new MissingObject(id);
    let found = this.locate(id);
    if (!found) {
      const loose = await this.loose(id);
      if (loose) return loose;
      await this.refresh();
      found = this.locate(id);
    }
    if (!found) throw new MissingObject(id);
    try {
      return await this.packed(found);
    } catch (err) {
      // Git repacked between our listing and this read: look again once.
      if (!(err instanceof FileError || isNotFound(err))) throw err;
      this.listing = '';
      this.packs = [];
      await this.refresh();
      const again = this.locate(id);
      if (!again) throw new MissingObject(id);
      return this.packed(again);
    }
  }

  private async readAs(id: string, type: ObjectType): Promise<Uint8Array> {
    const object = await this.read(id);
    if (object.type !== type) throw new Error(`Git object ${id} is a ${object.type}, not a ${type}`);
    return object.data;
  }

  async commit(id: string): Promise<Commit> { return parseCommit(await this.readAs(id, 'commit')); }
  async tree(id: string): Promise<TreeEntry[]> { return parseTree(await this.readAs(id, 'tree')); }
  blob(id: string): Promise<Uint8Array> { return this.readAs(id, 'blob'); }

  /** The commit an id stands for, following annotated tags. */
  async peel(id: string): Promise<string> {
    let current = id;
    for (let depth = 0; depth < 10; depth++) {
      const object = await this.read(current);
      if (object.type !== 'tag') return current;
      current = tagTarget(object.data);
    }
    throw new Error('a Git tag points at itself');
  }

  /** The one object whose id starts with `prefix`, or null when there is none or more than one. */
  async expand(prefix: string): Promise<string | null> {
    if (prefix.length === 40) return prefix;
    await this.refresh();
    const ids = new Set(this.packs.flatMap((p) => p.matching(prefix)));
    const loose = await readdir(join(this.gitDir, 'objects', prefix.slice(0, 2))).catch(() => []);
    for (const e of loose) if (`${prefix.slice(0, 2)}${e.name}`.startsWith(prefix)) ids.add(prefix.slice(0, 2) + e.name);
    const [only, other] = [...ids];
    return only && !other ? only : null;
  }
}
