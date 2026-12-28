import { ZStream, Z_FINISH, Z_STREAM_END, zlibInflate, zlibInflateEnd, zlibInflateInit } from 'pako';

export interface Inflated {
  readonly data: Uint8Array;
  /** Compressed bytes read, so the next object in a pack can be found. */
  readonly consumed: number;
}

/** Inflates one zlib stream whose exact output size is known, as it always is in a Git object. */
export function inflateSized(input: Uint8Array, offset: number, size: number): Inflated {
  const strm = new ZStream();
  strm.input = input;
  strm.next_in = offset;
  strm.avail_in = input.length - offset;
  zlibInflateInit(strm);
  // One spare byte: with none left, zlib can't tell "done" from "the output is full".
  strm.output = new Uint8Array(size + 1);
  strm.next_out = 0;
  strm.avail_out = size + 1;
  const status = zlibInflate(strm, Z_FINISH);
  const result = { data: strm.output.subarray(0, size), consumed: strm.next_in - offset };
  const complete = status === Z_STREAM_END && strm.total_out === size;
  zlibInflateEnd(strm);
  if (!complete) throw new Error('a compressed Git object is damaged');
  return result;
}
