import { bytesToHex } from '../platform/hash';

/** One file Git tracks, as recorded in `.git/index`. */
export interface IndexEntry {
  readonly path: string;
  readonly mode: number;
  readonly id: string;
  readonly size: number;
  readonly mtimeMs: number;
  /** 0, or 1 to 3 while a merge conflict is open. */
  readonly stage: number;
  /** A sparse checkout left this file out of the folder on purpose. */
  readonly skipWorktree: boolean;
}

const text = new TextDecoder();
const FIXED = 62;

/** The offset-style number version 4 uses to say how much of the previous path to drop. */
function varint(buf: Uint8Array, start: number): { value: number; at: number } {
  let at = start;
  let byte = buf[at++] ?? 0;
  let value = byte & 0x7f;
  while (byte & 0x80) {
    byte = buf[at++] ?? 0;
    value = (value + 1) * 128 + (byte & 0x7f);
  }
  return { value, at };
}

/** Reads index versions 2, 3 and 4. */
export function parseIndex(buf: Uint8Array): IndexEntry[] {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.length < 12 || text.decode(buf.subarray(0, 4)) !== 'DIRC') throw new Error("this repository's Git index is damaged");
  const version = view.getUint32(4);
  if (version < 2 || version > 4) throw new Error(`Git index version ${version} is not supported`);
  const count = view.getUint32(8);
  const entries: IndexEntry[] = [];
  let previous: Uint8Array = new Uint8Array(0);
  let at = 12;
  for (let n = 0; n < count; n++) {
    const start = at;
    const flags = view.getUint16(start + 60);
    const extended = version >= 3 && (flags & 0x4000) !== 0;
    const more = extended ? view.getUint16(start + FIXED) : 0;
    at = start + FIXED + (extended ? 2 : 0);
    let name: Uint8Array;
    if (version === 4) {
      const strip = varint(buf, at);
      const nul = buf.indexOf(0, strip.at);
      const keep = previous.subarray(0, previous.length - strip.value);
      name = new Uint8Array(keep.length + nul - strip.at);
      name.set(keep);
      name.set(buf.subarray(strip.at, nul), keep.length);
      at = nul + 1;
    } else {
      const nul = buf.indexOf(0, at);
      name = buf.subarray(at, nul);
      // Entries are padded with 1 to 8 zero bytes to a multiple of eight.
      at = start + Math.ceil((nul - start + 1) / 8) * 8;
    }
    previous = name;
    entries.push({
      path: text.decode(name), mode: view.getUint32(start + 24), id: bytesToHex(buf.subarray(start + 40, start + 60)),
      size: view.getUint32(start + 36), mtimeMs: view.getUint32(start + 8) * 1000 + view.getUint32(start + 12) / 1e6,
      stage: (flags >> 12) & 3, skipWorktree: (more & 0x4000) !== 0,
    });
  }
  if (hasExtension(buf, view, at, 'link')) throw new Error('this repository uses a split Git index, which Tracely cannot read. Run "git update-index --no-split-index" in it');
  return entries;
}

function hasExtension(buf: Uint8Array, view: DataView, start: number, name: string): boolean {
  for (let at = start; at + 8 <= buf.length - 20; at += 8 + view.getUint32(at + 4)) {
    if (text.decode(buf.subarray(at, at + 4)) === name) return true;
  }
  return false;
}
