import { bytesToHex } from '../platform/hash';
import { readFile, readRange, stat } from '../platform/fs';
import { inflateSized } from './inflate';
import { Lru } from './lru';
import type { ObjectType } from './objects';

const TYPES: Readonly<Record<number, ObjectType>> = { 1: 'commit', 2: 'tree', 3: 'blob', 4: 'tag' };
export const OFS_DELTA = 6;
export const REF_DELTA = 7;

export interface PackEntryHeader {
  readonly kind: number;
  readonly size: number;
  /** Where the compressed data starts, relative to the start of the entry. */
  readonly dataAt: number;
  /** For an offset delta: how far back the base starts. */
  readonly back: number;
  /** For a reference delta: the base's id. */
  readonly base: string;
}

/** The variable-length header before each object in a pack. */
export function entryHeader(buf: Uint8Array, start: number): PackEntryHeader {
  let at = start;
  let byte = buf[at++] ?? 0;
  const kind = (byte >> 4) & 7;
  let size = byte & 15;
  for (let shift = 4; byte & 0x80; shift += 7) {
    byte = buf[at++] ?? 0;
    size += (byte & 0x7f) * 2 ** shift;
  }
  let back = 0;
  let base = '';
  if (kind === OFS_DELTA) {
    byte = buf[at++] ?? 0;
    back = byte & 0x7f;
    while (byte & 0x80) {
      byte = buf[at++] ?? 0;
      back = (back + 1) * 128 + (byte & 0x7f);
    }
  } else if (kind === REF_DELTA) {
    base = bytesToHex(buf.subarray(at, at + 20));
    at += 20;
  }
  return { kind, size, dataAt: at - start, back, base };
}

export const typeOf = (kind: number): ObjectType => {
  const type = TYPES[kind];
  if (!type) throw new Error(`unknown Git object type ${kind}`);
  return type;
};

const PAGE = 256 * 1024;
const pages = new Lru<string, Uint8Array>(64 * 1024 * 1024);

/** One `.idx` and its `.pack`. The index is held in memory; the pack is read a page at a time. */
export class PackFile {
  private constructor(readonly path: string, private readonly idx: DataView, private readonly bytes: Uint8Array, private readonly packSize: number, private readonly sorted: Float64Array) {}

  static async open(idxPath: string): Promise<PackFile> {
    const bytes = await readFile(idxPath);
    const idx = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 1032 || idx.getUint32(0) !== 0xff744f63 || idx.getUint32(4) !== 2) throw new Error('this Git pack index version is not supported');
    const path = idxPath.replace(/\.idx$/, '.pack');
    const { size } = await stat(path);
    const count = idx.getUint32(8 + 255 * 4);
    const sorted = new Float64Array(count);
    const pack = new PackFile(path, idx, bytes, size, sorted);
    for (let n = 0; n < count; n++) sorted[n] = pack.offsetAt(n);
    sorted.sort();
    return pack;
  }

  get count(): number { return this.sorted.length; }

  private idAt(n: number): number { return 1032 + n * 20; }

  private offsetAt(n: number): number {
    const table = 1032 + this.count * 24;
    const small = this.idx.getUint32(table + n * 4);
    if (!(small & 0x80000000)) return small;
    const large = table + this.count * 4 + (small & 0x7fffffff) * 8;
    return this.idx.getUint32(large) * 2 ** 32 + this.idx.getUint32(large + 4);
  }

  /** Where an object starts in the pack, or null when it isn't in this pack. */
  find(id: string): number | null {
    const first = parseInt(id.slice(0, 2), 16);
    let low = first === 0 ? 0 : this.idx.getUint32(8 + (first - 1) * 4);
    let high = this.idx.getUint32(8 + first * 4) - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const at = this.idAt(mid);
      const here = bytesToHex(this.bytes.subarray(at, at + 20));
      if (here === id) return this.offsetAt(mid);
      if (here < id) low = mid + 1;
      else high = mid - 1;
    }
    return null;
  }

  /** Ids starting with `prefix`, at most two: enough to tell a unique one from an ambiguous one. */
  matching(prefix: string): string[] {
    const first = parseInt(prefix.slice(0, 2), 16);
    const out: string[] = [];
    for (let n = first === 0 ? 0 : this.idx.getUint32(8 + (first - 1) * 4); n < this.idx.getUint32(8 + first * 4) && out.length < 2; n++) {
      const id = bytesToHex(this.bytes.subarray(this.idAt(n), this.idAt(n) + 20));
      if (id.startsWith(prefix)) out.push(id);
    }
    return out;
  }

  /** The object's own bytes end where the next object starts. */
  private endOf(offset: number): number {
    let low = 0;
    let high = this.sorted.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((this.sorted[mid] ?? 0) <= offset) low = mid + 1;
      else high = mid;
    }
    return this.sorted[low] ?? this.packSize - 20;
  }

  private async page(n: number): Promise<Uint8Array> {
    const key = `${this.path}#${n}`;
    const hit = pages.get(key);
    if (hit) return hit;
    const data = await readRange(this.path, n * PAGE, (n + 1) * PAGE);
    pages.set(key, data, data.length);
    return data;
  }

  private async slice(start: number, end: number): Promise<Uint8Array> {
    const first = Math.floor(start / PAGE);
    const last = Math.floor((end - 1) / PAGE);
    if (first === last) return (await this.page(first)).subarray(start - first * PAGE, end - first * PAGE);
    if (last - first > 8) return readRange(this.path, start, end);
    const out = new Uint8Array(end - start);
    for (let n = first; n <= last; n++) {
      const from = Math.max(start, n * PAGE);
      out.set((await this.page(n)).subarray(from - n * PAGE, Math.min(end, (n + 1) * PAGE) - n * PAGE), from - start);
    }
    return out;
  }

  async entry(offset: number): Promise<{ header: PackEntryHeader; data: Uint8Array }> {
    const raw = await this.slice(offset, this.endOf(offset));
    const header = entryHeader(raw, 0);
    return { header, data: inflateSized(raw, header.dataAt, header.size).data };
  }
}
