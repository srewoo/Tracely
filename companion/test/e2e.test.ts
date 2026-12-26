import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EnvelopeSchema, RepoRecordSchema, RunSchema, RunStartedSchema, type Envelope, VERSION } from '@tracely/shared';
import { FrameDecoder, encodeFrame } from '../src/host/framing';
import { COUPON_FIXTURE, makeRepo, startStubOllama, tempDir, type StubOllama } from './helpers';

class HostClient {
  readonly frames: Envelope[] = [];
  private readonly decoder = new FrameDecoder();
  private waiters: Array<() => void> = [];

  constructor(private readonly child: ChildProcessWithoutNullStreams) {
    child.stdout.on('data', (chunk: Buffer) => {
      for (const frame of this.decoder.push(chunk)) this.frames.push(EnvelopeSchema.parse(frame));
      for (const waiter of this.waiters) waiter();
    });
  }

  next(match: (f: Envelope) => boolean, timeoutMs = 15_000): Promise<Envelope> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for a frame')), timeoutMs);
      const check = (): void => {
        const frame = this.frames.find(match);
        if (!frame) return;
        clearTimeout(timer);
        this.waiters = this.waiters.filter((w) => w !== check);
        resolve(frame);
      };
      this.waiters.push(check);
      check();
    });
  }

  call(id: string, type: string, payload: unknown): Promise<Envelope> {
    this.child.stdin.write(encodeFrame({ id, type, payload }));
    return this.next((f) => f.id === id && (f.type === `${type}.ok` || f.type === 'error'));
  }
}

describe('companion over stdio', () => {
  let stub: StubOllama;
  let child: ChildProcessWithoutNullStreams;
  let client: HostClient;

  beforeAll(async () => {
    const bundle = join(tempDir('tracely-build-'), 'main.mjs');
    await build({
      entryPoints: [fileURLToPath(new URL('../src/main.ts', import.meta.url))],
      bundle: true, platform: 'node', target: 'node20', format: 'esm', outfile: bundle, logLevel: 'silent',
      external: ['@vscode/tree-sitter-wasm'],
    });
    stub = await startStubOllama([COUPON_FIXTURE.reply]);
    child = spawn(process.execPath, [bundle], {
      env: { ...process.env, TRACELY_HOME: tempDir('tracely-home-'), TRACELY_ALLOW_FILE_URLS: '1' },
    });
    client = new HostClient(child);
  });

  afterAll(async () => {
    child.kill();
    await stub.close();
  });

  it('connects a clone, investigates, and serves the persisted run', async () => {
    const source = makeRepo(COUPON_FIXTURE.files);
    expect((await client.call('1', 'hello', { extVersion: VERSION })).type).toBe('hello.ok');

    const connected = await client.call('2', 'repo.connect', { kind: 'clone', url: `file://${source}` });
    const { repoId } = RepoRecordSchema.parse(connected.payload);

    const started = await client.call('3', 'run.start', {
      repoId, symptom: COUPON_FIXTURE.symptom, model: 'llama3.1:8b', provider: { kind: 'ollama', baseUrl: stub.url },
    });
    const { runId } = RunStartedSchema.parse(started.payload);
    const finished = await client.next((f) => f.id === runId && (f.type === 'run.done' || f.type === 'run.error'));
    expect(finished.type).toBe('run.done');
    expect(client.frames.some((f) => f.type === 'run.progress' && f.id === runId)).toBe(true);

    const run = RunSchema.parse((await client.call('4', 'runs.get', { runId })).payload);
    expect(run.provenance).toMatchObject({ provider: 'ollama', local: true, source: 'clone' });
    expect(run.findings[0]).toMatchObject({ confidence: 'medium', evidence: [{ file: 'src/cart/pricing.ts' }] });
  });

  it('answers unknown message types with BAD_REQUEST and keeps running', async () => {
    const reply = await client.call('5', 'does.not.exist', {});
    expect(reply).toMatchObject({ type: 'error', payload: { code: 'BAD_REQUEST' } });
    expect((await client.call('6', 'hello', { extVersion: VERSION })).type).toBe('hello.ok');
  });
});
