import type { Envelope } from '@tracely/shared';

export const MAX_OUTBOUND_BYTES = 1024 * 1024;
const MAX_INBOUND_BYTES = 64 * 1024 * 1024;
const ENVELOPE_OVERHEAD = 512;

export function encodeFrame(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  return Buffer.concat([header, body]);
}

export class FrameDecoder {
  private buffer: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): unknown[] {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const messages: unknown[] = [];
    while (this.buffer.length >= 4) {
      const length = this.buffer.readUInt32LE(0);
      if (length > MAX_INBOUND_BYTES) throw new Error(`frame too large: ${length} bytes`);
      if (this.buffer.length < 4 + length) break;
      messages.push(JSON.parse(this.buffer.subarray(4, 4 + length).toString('utf8')));
      this.buffer = this.buffer.subarray(4 + length);
    }
    return messages;
  }
}

export function splitEnvelope(env: Envelope, maxBytes = MAX_OUTBOUND_BYTES): Envelope[] {
  if (Buffer.byteLength(JSON.stringify(env)) <= maxBytes) return [env];
  const data = Buffer.from(JSON.stringify(env.payload), 'utf8').toString('base64');
  const size = maxBytes - ENVELOPE_OVERHEAD;
  const parts = Math.ceil(data.length / size);
  return Array.from({ length: parts }, (_, part) => ({
    id: env.id,
    type: env.type,
    part,
    parts,
    payload: data.slice(part * size, (part + 1) * size),
  }));
}
