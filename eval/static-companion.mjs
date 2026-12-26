// Drives the built companion over the native-messaging protocol (the same framing eval/run.mjs uses),
// with TRACELY_HOME in a temporary folder. No model and no API key.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PUSHED = ['run.progress', 'run.done', 'run.error'];

// Native messaging framing: 4-byte little-endian length, then JSON.
function frame(message) {
  const body = Buffer.from(JSON.stringify(message));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  return Buffer.concat([head, body]);
}

/** Calls `onMessage` for each whole message; large answers arrive as base64 parts of one JSON text. */
function reader(onMessage) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
      const len = buf.readUInt32LE(0);
      onMessage(JSON.parse(buf.subarray(4, 4 + len).toString()));
      buf = buf.subarray(4 + len);
    }
  };
}

export function startCompanion(main) {
  const home = mkdtempSync(join(tmpdir(), 'tracely-static-'));
  const child = spawn(process.execPath, [main], { env: { ...process.env, TRACELY_HOME: home } });
  child.stderr.on('data', () => {});
  const waiting = new Map();
  let onRun = () => {};
  child.stdout.on('data', reader((msg) => {
    if (PUSHED.includes(msg.type)) { onRun(msg); return; }
    waiting.get(msg.id)?.(msg);
    waiting.delete(msg.id);
  }));
  child.on('exit', (code) => { for (const done of waiting.values()) done({ type: 'error', payload: { code: 'EXIT', message: `companion exited (${code})` } }); });
  let seq = 0;
  async function call(type, payload) {
    const id = String(++seq);
    const msg = await new Promise((r) => { waiting.set(id, r); child.stdin.write(frame({ id, type, payload })); });
    if (msg.type === 'error') throw new Error(`${type}: ${msg.payload.code} ${msg.payload.message}`);
    return msg.payload;
  }
  async function scan(payload) {
    const ended = new Promise((r) => { onRun = (m) => { if (m.type !== 'run.progress') r(m); }; });
    const { runId } = await call('scan.start', payload);
    await ended;
    const run = await call('runs.get', { runId });
    if (run.status !== 'done') throw new Error(`scan ${run.status}: ${run.error?.message ?? 'no detail'}`);
    return run;
  }
  const stop = () => { child.kill(); rmSync(home, { recursive: true, force: true }); };
  return { call, scan, stop };
}
