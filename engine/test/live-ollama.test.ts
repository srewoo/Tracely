import { describe, expect, it } from 'vitest';
import { startRun } from '../src/investigate/run';
import { connectFolder } from '../src/repo/connect';
import { getRun } from '../src/store/runs';
import { COUPON_FIXTURE, collectRunEvents, makeRepo, useTempHome } from './helpers';

const MODEL = process.env.TRACELY_LIVE_OLLAMA;

describe.skipIf(!MODEL)('live Ollama smoke test', () => {
  useTempHome();

  it('investigates the coupon fixture with a real local model', async () => {
    const repo = await connectFolder(makeRepo(COUPON_FIXTURE.files));
    const c = collectRunEvents();
    const { runId } = await startRun(
      { repoId: repo.repoId, provider: { kind: 'ollama' }, model: MODEL ?? '', symptom: COUPON_FIXTURE.symptom },
      c.emit,
    );
    const finished = await c.finished;
    const run = await getRun(runId);
    process.stdout.write(`${JSON.stringify({ status: run.status, error: run.error, findings: run.findings }, null, 2)}\n`);
    expect(finished.type).toBe('run.done');
    for (const f of run.findings) {
      expect(f.evidence.length).toBeGreaterThan(0);
      expect(f.confidence).not.toBe('high');
    }
  }, 300_000);
});
