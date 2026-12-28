import { afterEach, describe, expect, it } from 'vitest';
import { RepoRecordSchema, RunSchema, RunStartedSchema, type Envelope } from '@tracely/shared';
import { handlers } from '../src/handlers';
import { dispatch } from '../src/host/dispatch';
import { COUPON_FIXTURE, collectRunEvents, makeRepo, serveRepo, startStubOllama, useTempHome } from './helpers';

describe('the engine, driven by messages alone', () => {
  useTempHome();
  const open: Array<{ close(): Promise<void> }> = [];
  afterEach(async () => { await Promise.all(open.splice(0).map((s) => s.close())); });

  it('connects a clone, investigates, and serves the persisted run', async () => {
    const stub = await startStubOllama([COUPON_FIXTURE.reply]);
    const server = await serveRepo(makeRepo(COUPON_FIXTURE.files));
    open.push(stub, server);
    const { emit, events, finished } = collectRunEvents();
    const call = (type: string, payload: unknown): Promise<Envelope> => dispatch({ id: type, type, payload }, handlers, emit);

    const { repoId } = RepoRecordSchema.parse((await call('repo.connect', { kind: 'clone', url: server.url })).payload);
    const started = await call('run.start', {
      repoId, symptom: COUPON_FIXTURE.symptom, model: 'llama3.1:8b', provider: { kind: 'ollama', baseUrl: stub.url },
    });
    const { runId } = RunStartedSchema.parse(started.payload);
    expect((await finished).type).toBe('run.done');
    expect(events.some((e) => e.type === 'run.progress')).toBe(true);

    const run = RunSchema.parse((await call('runs.get', { runId })).payload);
    expect(run.provenance).toMatchObject({ provider: 'ollama', local: true, source: 'clone' });
    expect(run.findings[0]).toMatchObject({ confidence: 'medium', evidence: [{ file: 'src/cart/pricing.ts' }] });
  });

  it('answers unknown message types with BAD_REQUEST', async () => {
    expect(await dispatch({ id: '5', type: 'does.not.exist', payload: {} }, handlers, () => undefined)).toMatchObject({ type: 'error', payload: { code: 'BAD_REQUEST' } });
  });
});
