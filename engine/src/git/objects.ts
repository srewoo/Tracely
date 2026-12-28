import { bytesToHex, sha1 } from '../platform/hash';

export type ObjectType = 'commit' | 'tree' | 'blob' | 'tag';

export interface GitObject {
  readonly type: ObjectType;
  readonly data: Uint8Array;
}

export interface TreeEntry {
  readonly name: string;
  readonly mode: number;
  readonly id: string;
}

export interface Commit {
  readonly tree: string;
  readonly parents: readonly string[];
  /** Committer time in seconds. */
  readonly time: number;
  readonly subject: string;
}

export const MODE_TREE = 0o40000;
export const MODE_LINK = 0o120000;
export const MODE_SUBMODULE = 0o160000;

const text = new TextDecoder();
const encoder = new TextEncoder();

export function objectId(type: ObjectType, data: Uint8Array): string {
  return bytesToHex(sha1.create().update(encoder.encode(`${type} ${data.length}\0`)).update(data).digest());
}

export const blobId = (data: Uint8Array): string => objectId('blob', data);

export function parseTree(data: Uint8Array): TreeEntry[] {
  const entries: TreeEntry[] = [];
  for (let at = 0; at < data.length;) {
    const space = data.indexOf(0x20, at);
    const nul = data.indexOf(0, space);
    if (space < 0 || nul < 0) throw new Error('a Git tree is damaged');
    entries.push({
      mode: parseInt(text.decode(data.subarray(at, space)), 8),
      name: text.decode(data.subarray(space + 1, nul)),
      id: bytesToHex(data.subarray(nul + 1, nul + 21)),
    });
    at = nul + 21;
  }
  return entries;
}

export function parseCommit(data: Uint8Array): Commit {
  const raw = text.decode(data);
  const end = raw.indexOf('\n\n');
  const headers = (end < 0 ? raw : raw.slice(0, end)).split('\n');
  const values = (name: string): string[] => headers.filter((h) => h.startsWith(`${name} `)).map((h) => h.slice(name.length + 1));
  const message = end < 0 ? '' : raw.slice(end + 2).replace(/^\n+/, '');
  return {
    tree: values('tree')[0] ?? '',
    parents: values('parent'),
    time: Number(/ (\d+) [+-]\d+$/.exec(values('committer')[0] ?? '')?.[1] ?? 0),
    // Git's subject is the whole first paragraph on one line.
    subject: (message.split(/\n[ \t]*\n/)[0] ?? '').trim().replace(/\n/g, ' '),
  };
}

/** The commit or tree an annotated tag points at. */
export const tagTarget = (data: Uint8Array): string => /^object ([0-9a-f]{40})/.exec(text.decode(data))?.[1] ?? '';

/** Rebuilds an object from the older object it was stored as a difference from. */
export function applyDelta(base: Uint8Array, delta: Uint8Array): Uint8Array {
  let at = 0;
  const size = (): number => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = delta[at++] ?? 0;
      value += (byte & 0x7f) * 2 ** shift;
      if (!(byte & 0x80)) return value;
    }
  };
  if (size() !== base.length) throw new Error('a Git delta does not match its base');
  const out = new Uint8Array(size());
  let filled = 0;
  while (at < delta.length) {
    const op = delta[at++] ?? 0;
    if (op & 0x80) {
      let offset = 0;
      let length = 0;
      for (let i = 0; i < 4; i++) if (op & (1 << i)) offset += (delta[at++] ?? 0) * 2 ** (8 * i);
      for (let i = 0; i < 3; i++) if (op & (0x10 << i)) length += (delta[at++] ?? 0) * 2 ** (8 * i);
      if (length === 0) length = 0x10000;
      if (offset + length > base.length || filled + length > out.length) throw new Error('a Git delta is damaged');
      out.set(base.subarray(offset, offset + length), filled);
      filled += length;
    } else {
      if (op === 0 || at + op > delta.length || filled + op > out.length) throw new Error('a Git delta is damaged');
      out.set(delta.subarray(at, at + op), filled);
      at += op;
      filled += op;
    }
  }
  if (filled !== out.length) throw new Error('a Git delta is damaged');
  return out;
}
