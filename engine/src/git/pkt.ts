/** Git's wire format: each packet starts with its length in four hex digits; 0000 to 0002 are separators. */
export type Packet = { readonly kind: 'data'; readonly data: Uint8Array } | { readonly kind: 'flush' | 'delimiter' | 'end' };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const pkt = (line: string): string => (encoder.encode(line).length + 4).toString(16).padStart(4, '0') + line;
export const FLUSH = '0000';
export const DELIMITER = '0001';

export const lineOf = (p: Packet): string => (p.kind === 'data' ? decoder.decode(p.data).replace(/\n$/, '') : '');

/** Splits a response into packets as it arrives. */
export async function* readPackets(chunks: AsyncIterable<Uint8Array>): AsyncGenerator<Packet> {
  let held: Uint8Array = new Uint8Array(0);
  for await (const chunk of chunks) {
    const joined = new Uint8Array(held.length + chunk.length);
    joined.set(held);
    joined.set(chunk, held.length);
    let at = 0;
    while (joined.length - at >= 4) {
      const size = parseInt(decoder.decode(joined.subarray(at, at + 4)), 16);
      if (Number.isNaN(size) || size === 3) throw new Error('not a Git server response');
      if (size < 4) {
        yield { kind: size === 0 ? 'flush' : size === 1 ? 'delimiter' : 'end' };
        at += 4;
        continue;
      }
      if (joined.length - at < size) break;
      yield { kind: 'data', data: joined.slice(at + 4, at + size) };
      at += size;
    }
    held = joined.slice(at);
  }
  if (held.length > 0) throw new Error('the response from the Git server was cut off');
}
