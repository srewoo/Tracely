import { describe, expect, it } from 'vitest';
import { FrameDecoder, encodeFrame, splitEnvelope } from './framing';

describe('framing', () => {
  it('round-trips a message', () => {
    const decoder = new FrameDecoder();
    expect(decoder.push(encodeFrame({ id: '1', type: 'hello', payload: { a: 'é' } }))).toEqual([
      { id: '1', type: 'hello', payload: { a: 'é' } },
    ]);
  });

  it('reassembles frames split across chunks and handles several per chunk', () => {
    const decoder = new FrameDecoder();
    const both = Buffer.concat([encodeFrame({ n: 1 }), encodeFrame({ n: 2 })]);
    expect(decoder.push(both.subarray(0, 3))).toEqual([]);
    expect(decoder.push(both.subarray(3, 8))).toEqual([]);
    expect(decoder.push(both.subarray(8))).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it('rejects absurd frame lengths', () => {
    const header = Buffer.alloc(4);
    header.writeUInt32LE(100 * 1024 * 1024, 0);
    expect(() => new FrameDecoder().push(header)).toThrow(/frame too large/);
  });

  it('splits large envelopes into base64 parts under the limit', () => {
    const payload = { text: 'x'.repeat(5000) };
    const parts = splitEnvelope({ id: 'r', type: 'runs.get.ok', payload }, 2048);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(Buffer.byteLength(JSON.stringify(part))).toBeLessThanOrEqual(2048);
    const joined = parts.map((p) => String(p.payload)).join('');
    expect(JSON.parse(Buffer.from(joined, 'base64').toString('utf8'))).toEqual(payload);
    expect(parts.map((p) => p.part)).toEqual(parts.map((_, i) => i));
  });

  it('leaves small envelopes whole', () => {
    const env = { id: 'a', type: 'hello.ok', payload: {} };
    expect(splitEnvelope(env)).toEqual([env]);
  });
});
