import { bytesToHex, sha1 } from '../platform/hash';
import { inflateSized } from './inflate';
import { applyDelta, objectId, type GitObject } from './objects';
import { OFS_DELTA, REF_DELTA, entryHeader, typeOf } from './pack-file';

interface Entry { readonly offset: number; readonly end: number; readonly kind: number; readonly baseAt: number; readonly baseId: string; id: string }

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of data) c = (CRC[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Objects waiting for their base are rebuilt from it here, deepest chains included, without recursion. */
function resolve(pack: Uint8Array, entries: readonly Entry[], whole: ReadonlyMap<number, string>): void {
  const children = new Map<string, Entry[]>();
  const waitFor = (key: string, e: Entry): void => { children.set(key, [...(children.get(key) ?? []), e]); };
  for (const e of entries) {
    if (e.kind === OFS_DELTA) waitFor(`@${e.baseAt}`, e);
    else if (e.kind === REF_DELTA) waitFor(e.baseId, e);
  }
  const contentAt = (e: Entry): Uint8Array => {
    const h = entryHeader(pack, e.offset);
    return inflateSized(pack, e.offset + h.dataAt, h.size).data;
  };
  for (const root of entries) {
    if (!whole.has(root.offset)) continue;
    const waiting = (e: Entry): Entry[] => [...(children.get(`@${e.offset}`) ?? []), ...(children.get(e.id) ?? [])];
    if (waiting(root).length === 0) continue;
    const stack: Array<{ object: GitObject; next: Entry[] }> = [{ object: { type: typeOf(root.kind), data: contentAt(root) }, next: waiting(root) }];
    for (let top = stack.at(-1); top; top = stack.at(-1)) {
      const child = top.next.pop();
      if (!child) { stack.pop(); continue; }
      const object = { type: top.object.type, data: applyDelta(top.object.data, contentAt(child)) };
      child.id = objectId(object.type, object.data);
      stack.push({ object, next: waiting(child) });
    }
  }
}

/** Checks a downloaded pack and writes the index Git itself would (version 2). */
export function indexPack(pack: Uint8Array): { name: string; idx: Uint8Array; count: number } {
  const view = new DataView(pack.buffer, pack.byteOffset, pack.byteLength);
  if (pack.length < 32 || view.getUint32(0) !== 0x5041434b || view.getUint32(4) !== 2) throw new Error('the downloaded pack is not valid');
  const trailer = pack.subarray(pack.length - 20);
  if (bytesToHex(sha1(pack.subarray(0, pack.length - 20))) !== bytesToHex(trailer)) throw new Error('the downloaded pack is damaged');
  const count = view.getUint32(8);
  const entries: Entry[] = [];
  const whole = new Map<number, string>();
  let at = 12;
  for (let n = 0; n < count; n++) {
    const h = entryHeader(pack, at);
    const { data, consumed } = inflateSized(pack, at + h.dataAt, h.size);
    const end = at + h.dataAt + consumed;
    const entry: Entry = { offset: at, end, kind: h.kind, baseAt: at - h.back, baseId: h.base, id: '' };
    if (h.kind !== OFS_DELTA && h.kind !== REF_DELTA) {
      entry.id = objectId(typeOf(h.kind), data);
      whole.set(at, entry.id);
    }
    entries.push(entry);
    at = end;
  }
  if (at !== pack.length - 20) throw new Error('the downloaded pack has extra data');
  resolve(pack, entries, whole);
  if (entries.some((e) => !e.id)) throw new Error('the downloaded pack is missing objects it builds on');
  return { name: bytesToHex(trailer), idx: writeIdx(pack, entries, trailer), count };
}

function writeIdx(pack: Uint8Array, entries: readonly Entry[], trailer: Uint8Array): Uint8Array {
  const sorted = [...entries].sort((a, b) => (a.id < b.id ? -1 : 1));
  const n = sorted.length;
  const out = new Uint8Array(1032 + n * 28 + 40);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0xff744f63);
  view.setUint32(4, 2);
  let seen = 0;
  for (let first = 0; first < 256; first++) {
    while (seen < n && parseInt((sorted[seen]?.id ?? '').slice(0, 2), 16) <= first) seen++;
    view.setUint32(8 + first * 4, seen);
  }
  sorted.forEach((e, i) => {
    for (let b = 0; b < 20; b++) out[1032 + i * 20 + b] = parseInt(e.id.slice(b * 2, b * 2 + 2), 16);
    view.setUint32(1032 + n * 20 + i * 4, crc32(pack.subarray(e.offset, e.end)));
    // Packs are limited to 1 GB, so every offset fits the 31-bit table.
    view.setUint32(1032 + n * 24 + i * 4, e.offset);
  });
  out.set(trailer, out.length - 40);
  out.set(sha1(out.subarray(0, out.length - 20)), out.length - 20);
  return out;
}
