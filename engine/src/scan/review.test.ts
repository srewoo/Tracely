import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../platform/config';
import { makeRepo, startStubServer, useTempHome } from '../../test/helpers';
import type { RunControl } from '../investigate/controller';
import { connectFolder } from '../repo/connect';
import { batchedReview } from './review';

describe('parallel review requests', () => {
  useTempHome();
  beforeEach(() => { config.allowBaseOverride = true; });
  afterEach(() => { config.allowBaseOverride = false; });

  it('stay within the token limit although progress is saved between choosing a batch and sending it', async () => {
    const big = (n: number) => Array.from({ length: 120 }, (_, i) => `export const value${n}_${i} = compute(${i}, 'padding padding');`).join('\n');
    const files = Object.fromEntries(Array.from({ length: 30 }, (_, n) => [`src/f${n}.ts`, big(n)]));
    const stub = await startStubServer(() => ({ body: { choices: [{ finish_reason: 'stop', message: { content: '{"findings":[],"noIssue":{"explanation":"","evidence":[]}}' } }] } }));
    try {
      const repo = await connectFolder(makeRepo(files));
      // Saving progress takes a moment, which is when the other workers look at the remaining room.
      const ctl = { signal: new AbortController().signal, stage: () => new Promise<void>((done) => setTimeout(done, 50)) } as unknown as RunControl;
      const req = { repoId: repo.repoId, symptom: 'scan', model: 'gpt-5', provider: { kind: 'openai' as const, baseUrl: stub.url }, apiKey: 'k', allowRemote: true };
      const maxScanTokens = 13_000;
      const result = await batchedReview(ctl, repo, req, Object.keys(files), { deadline: Date.now() + 60_000, maxScanTokens });
      expect(result.coverage.stoppedBy).toBe('tokens');
      expect(stub.calls.filter((c) => c.path.endsWith('/chat/completions'))).toHaveLength(1);
    } finally {
      await stub.close();
    }
  });
});
