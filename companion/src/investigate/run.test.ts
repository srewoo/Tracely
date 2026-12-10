import { afterEach, describe, expect, it } from 'vitest';
import { connectFolder } from '../repo/connect';
import { getRun } from '../store/runs';
import { COUPON_FIXTURE, collectRunEvents as collector, makeRepo, startStubOllama, startStubServer, useTempHome, type StubOllama } from '../../test/helpers';
import { cancelRun } from './controller';
import { relevant, startRun } from './run';

describe('startRun', () => {
  useTempHome();
  let stub: StubOllama | undefined;
  afterEach(async () => {
    await stub?.close();
    stub = undefined;
  });

  async function setup(replies: readonly unknown[]): Promise<{ repoId: string; endpoint: string }> {
    stub = await startStubOllama(replies);
    const repo = await connectFolder(makeRepo(COUPON_FIXTURE.files));
    return { repoId: repo.repoId, endpoint: stub.url };
  }

  it('runs every stage and persists validated, model-inferred findings', async () => {
    const { repoId, endpoint } = await setup([COUPON_FIXTURE.reply]);
    const c = collector();
    const { runId } = await startRun({ repoId, provider: { kind: 'ollama', baseUrl: endpoint }, model: 'llama3.1:8b', symptom: COUPON_FIXTURE.symptom }, c.emit);
    expect((await c.finished).type).toBe('run.done');
    const stages = c.events.filter((e) => e.type === 'run.progress').map((e) => (e.payload as { stage: string }).stage);
    expect(stages).toEqual(['updating-repository', 'selecting-files', 'analyzing', 'validating']);
    const run = await getRun(runId);
    expect(run).toMatchObject({ status: 'done', stage: 'ready', provenance: { provider: 'ollama', local: true, source: 'folder' } });
    expect(run.findings[0]?.confidence).toBe('medium');
  });

  it('retries once on unreadable model output, then reports MODEL_OUTPUT_INVALID', async () => {
    const { repoId, endpoint } = await setup(['not json', 'still not json']);
    const c = collector();
    await startRun({ repoId, provider: { kind: 'ollama', baseUrl: endpoint }, model: 'llama3.1:8b', symptom: COUPON_FIXTURE.symptom }, c.emit);
    expect(await c.finished).toMatchObject({ type: 'run.error', payload: { error: { code: 'MODEL_OUTPUT_INVALID' } } });
    expect(stub?.requests.filter((r) => r.path === '/api/chat')).toHaveLength(2);
  });

  it('stops a cancelled run and saves it as cancelled', async () => {
    const { repoId, endpoint } = await setup([COUPON_FIXTURE.reply]);
    const c = collector();
    const { runId } = await startRun({ repoId, provider: { kind: 'ollama', baseUrl: endpoint }, model: 'llama3.1:8b', symptom: COUPON_FIXTURE.symptom }, c.emit);
    expect(cancelRun(runId)).toEqual({ cancelled: true });
    expect(await c.finished).toMatchObject({ type: 'run.error', payload: { error: { code: 'CANCELLED' } } });
    expect((await getRun(runId)).status).toBe('error');
    expect(stub?.requests.filter((r) => r.path === '/api/chat')).toHaveLength(0);
    expect(cancelRun(runId)).toEqual({ cancelled: false });
  });

  it('reports NO_CANDIDATE_FILES when nothing matches the symptom', async () => {
    const { repoId, endpoint } = await setup([COUPON_FIXTURE.reply]);
    const c = collector();
    await startRun({ repoId, provider: { kind: 'ollama', baseUrl: endpoint }, model: 'llama3.1:8b', symptom: 'zebra quokka narwhal' }, c.emit);
    expect(await c.finished).toMatchObject({ payload: { error: { code: 'NO_CANDIDATE_FILES' } } });
  });

  it('rejects a non-loopback Ollama endpoint before starting', async () => {
    const { repoId } = await setup([]);
    await expect(
      startRun({ repoId, provider: { kind: 'ollama', baseUrl: 'http://10.1.1.1:11434' }, model: 'm', symptom: 'x' }, collector().emit),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('refuses a remote provider unless the user allowed sending code', async () => {
    const { repoId } = await setup([]);
    await expect(
      startRun({ repoId, provider: { kind: 'anthropic' }, apiKey: 'sk-ant', model: 'claude-opus-5', symptom: 'x' }, collector().emit),
    ).rejects.toMatchObject({ code: 'REMOTE_NOT_ALLOWED' });
  });

  it('sends the second review to the review model when one is set, and records it', async () => {
    process.env.TRACELY_ALLOW_BASE_OVERRIDE = '1';
    const verdicts = { verdicts: [{ id: 'f1', isDefect: true, intendedOrDocumented: false, reachable: 'yes', needsUnseenCode: false, reason: 'real' }] };
    const remote = await startStubServer(() => ({ body: { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(verdicts) } }] } }));
    const { repoId, endpoint } = await setup([COUPON_FIXTURE.reply]);
    try {
      const c = collector();
      const { runId } = await startRun({
        repoId, provider: { kind: 'ollama', baseUrl: endpoint }, model: 'llama3.1:8b', symptom: COUPON_FIXTURE.symptom,
        reviewModel: { name: 'gpt-5.5', provider: { kind: 'openai', baseUrl: remote.url }, apiKey: 'sk-review', allowRemote: true },
      }, c.emit);
      expect((await c.finished).type).toBe('run.done');
      const run = await getRun(runId);
      expect(run.provenance).toMatchObject({ model: 'llama3.1:8b', reviewModel: 'gpt-5.5', local: false });
      expect(run.findings[0]?.doubleChecked).toBe(true);
      // The first pass went to the local model; only the second review went to the review model.
      expect(stub?.requests.filter((r) => r.path === '/api/chat')).toHaveLength(1);
      expect(remote.calls.map((x) => (x.body as { model: string }).model)).toEqual(['gpt-5.5']);
      expect(remote.calls[0]?.headers.authorization).toBe('Bearer sk-review');
    } finally {
      delete process.env.TRACELY_ALLOW_BASE_OVERRIDE;
      await remote.close();
    }
  });

  it('refuses a remote review model without consent before anything runs', async () => {
    const { repoId, endpoint } = await setup([]);
    await expect(startRun({
      repoId, provider: { kind: 'ollama', baseUrl: endpoint }, model: 'llama3.1:8b', symptom: 'x',
      reviewModel: { name: 'gpt-5.5', provider: { kind: 'openai' }, apiKey: 'sk' },
    }, collector().emit)).rejects.toMatchObject({ code: 'REMOTE_NOT_ALLOWED' });
  });

  it('runs against a remote provider once allowed and records remote provenance', async () => {
    process.env.TRACELY_ALLOW_BASE_OVERRIDE = '1';
    const remote = await startStubServer(() => ({
      body: { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(COUPON_FIXTURE.reply) } }] },
    }));
    try {
      const repo = await connectFolder(makeRepo(COUPON_FIXTURE.files));
      const c = collector();
      const { runId } = await startRun({
        repoId: repo.repoId, provider: { kind: 'openai', baseUrl: remote.url }, apiKey: 'sk-test', allowRemote: true,
        model: 'gpt-5', symptom: COUPON_FIXTURE.symptom,
      }, c.emit);
      expect((await c.finished).type).toBe('run.done');
      const run = await getRun(runId);
      expect(run.provenance).toMatchObject({ provider: 'openai', local: false });
      expect(run.provenance?.promptTokens).toBeGreaterThan(0);
      expect(remote.calls[0]?.headers.authorization).toBe('Bearer sk-test');
    } finally {
      delete process.env.TRACELY_ALLOW_BASE_OVERRIDE;
      await remote.close();
    }
  });

  it('records a "works as intended" answer, with real cited lines, instead of a finding', async () => {
    const { repoId, endpoint } = await setup([{ findings: [], noIssue: {
      explanation: 'applyCoupon already rejects coupons past expiresAt.', evidence: [{ file: 'src/cart/pricing.ts', startLine: 1, endLine: 2 }],
    } }]);
    const c = collector();
    const { runId } = await startRun({ repoId, provider: { kind: 'ollama', baseUrl: endpoint }, model: 'llama3.1:8b', symptom: COUPON_FIXTURE.symptom }, c.emit);
    expect((await c.finished).type).toBe('run.done');
    const run = await getRun(runId);
    expect(run.findings).toEqual([]);
    expect(run.answer).toMatchObject({ explanation: 'applyCoupon already rejects coupons past expiresAt.', evidence: [{ file: 'src/cart/pricing.ts', startLine: 1 }] });
    expect(run.answer?.evidence[0]?.excerpt).toContain('export function applyCoupon');
  });

  it('keeps only files that match nearly as well as the best one, and always the top three', () => {
    const hits = [100, 90, 5, 4, 30, 1].map((score, i) => ({ file: `f${i}`, score })).sort((a, b) => b.score - a.score);
    expect(relevant(hits).map((h) => h.score)).toEqual([100, 90, 30]);
    expect(relevant([{ score: 10 }, { score: 1 }, { score: 1 }, { score: 1 }]).length).toBe(3);
  });

  it('keeps a candidate the second review rejects as disputed, explains why, and shows it the called functions', async () => {
    stub = await startStubOllama([COUPON_FIXTURE.reply, { verdicts: [{ id: 'f1', isDefect: true, intendedOrDocumented: true, needsUnseenCode: false, reason: 'applyCoupon is never called with expired coupons.' }] }]);
    const repo = await connectFolder(makeRepo({
      ...COUPON_FIXTURE.files,
      'src/cart/lookup.ts': 'export function findCoupon(code: string) {\n  return db.coupons.get(code);\n}\n',
    }));
    const c = collector();
    const { runId } = await startRun({ repoId: repo.repoId, provider: { kind: 'ollama', baseUrl: stub.url }, model: 'llama3.1:8b', symptom: COUPON_FIXTURE.symptom }, c.emit);
    expect((await c.finished).type).toBe('run.done');
    const run = await getRun(runId);
    expect(run.findings.map((f) => [f.title, f.confidence, f.disputed])).toEqual([
      ['Expired coupons still reduce the total', 'low', 'applyCoupon is never called with expired coupons.'],
    ]);
    expect(run.answer?.explanation).toBe('A second review of the likeliest candidate found no bug: applyCoupon is never called with expired coupons.');
    expect(run.provenance?.verification).toEqual({ checked: 1, confirmed: 0, rejected: 1 });
    const chats = stub.requests.filter((r) => r.path === '/api/chat');
    expect(chats).toHaveLength(2);
    expect(JSON.stringify(chats[1]?.body)).toContain('Report f1: Expired coupons still reduce the total');
  });
});

describe('startRun secret handling', () => {
  useTempHome();

  it('never sends secrets from code or context to the model, and records how many were removed', async () => {
    const stub = await startStubOllama([COUPON_FIXTURE.reply]);
    try {
      const files = { ...COUPON_FIXTURE.files, 'src/cart/config.ts': 'export const couponApiKey = "sk_live_abcdefghijklmnopqrstuvwx"; // applyCoupon\n', '.env': 'COUPON=ghp_abcdefghijklmnopqrstuvwxyz0123456789 applyCoupon\n' };
      const repo = await connectFolder(makeRepo(files));
      const c = collector();
      const { runId } = await startRun({
        repoId: repo.repoId, provider: { kind: 'ollama', baseUrl: stub.url }, model: 'llama3.1:8b', symptom: COUPON_FIXTURE.symptom,
        context: { errorText: 'Authorization: Bearer abc.def.ghi token="supersecretvalue"' },
      }, c.emit);
      await c.finished;
      const sent = JSON.stringify(stub.requests.filter((r) => r.path === '/api/chat').map((r) => r.body));
      for (const leak of ['sk_live_', 'ghp_', 'supersecretvalue']) expect(sent).not.toContain(leak);
      expect(sent).not.toContain('.env');
      expect((await getRun(runId)).provenance?.redactions).toBeGreaterThan(0);
    } finally {
      await stub.close();
    }
  });
});
