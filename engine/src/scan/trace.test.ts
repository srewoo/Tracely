import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../platform/config';
import type { Finding } from '@tracely/shared';
import { makeRepo, startStubServer, useTempHome, type StubServer } from '../../test/helpers';
import type { RunControl } from '../investigate/controller';
import { connectFolder } from '../repo/connect';
import { retryPolicy } from '../providers/http';
import { batchedReview } from './review';
import { sameBug, traceReview } from './trace';

const FILES = { 'src/cart.ts': 'export function applyCoupon(total: number, off: number) {\n  return total - off;\n}\n' };
const raw = (title: string, summary: string) => ({
  title, summary, trigger: 't', severity: 'medium', severityRationale: 'r', confidence: 'medium', confidenceRationale: 'r', category: 'bug',
  flowName: '', steps: [], evidence: [{ file: 'src/cart.ts', startLine: 2, endLine: 2 }], verify: 'v', fixDirection: '', runtimeEvidence: '',
});
const reply = (...findings: unknown[]) => ({ body: { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ findings, noIssue: { explanation: '', evidence: [] } }) } }] } });
const NEGATIVE = raw('Total goes negative', 'A coupon larger than the total returns a negative total.');
const NEGATIVE_AGAIN = raw('Negative total for a large coupon', 'The total becomes negative when the coupon is larger.');
const NOT_A_NUMBER = raw('NaN discount spreads', 'Passing NaN makes every later price NaN.');

describe('the second reading of a scan', () => {
  let stub: StubServer | undefined;
  const delays = retryPolicy.delaysMs;
  useTempHome();
  beforeEach(() => { config.allowBaseOverride = true; retryPolicy.delaysMs = [0, 0]; });
  afterEach(async () => { config.allowBaseOverride = false; retryPolicy.delaysMs = delays; await stub?.close(); });

  async function scan(second: Parameters<typeof startStubServer>[0], maxScanTokens?: number) {
    stub = await startStubServer((call, i) => (i === 0 ? reply(NEGATIVE) : second(call, i)));
    const repo = await connectFolder(makeRepo(FILES));
    const ctl = { signal: new AbortController().signal, stage: async () => undefined } as unknown as RunControl;
    const req = { repoId: repo.repoId, symptom: 'scan', model: 'gpt-5', provider: { kind: 'openai' as const, baseUrl: stub.url }, apiKey: 'k', allowRemote: true };
    const files = Object.keys(FILES);
    const opts = { deadline: Date.now() + 60_000 };
    const first = await batchedReview(ctl, repo, req, files, opts);
    const both = await traceReview(ctl, repo, req, files, { ...opts, maxScanTokens: maxScanTokens ?? 500_000 }, first);
    return { first, both, calls: stub.calls };
  }

  it('asks the tracing question and adds only what the first reading missed', async () => {
    const { first, both, calls } = await scan(() => reply(NEGATIVE_AGAIN, NOT_A_NUMBER));
    expect(both.findings.map((f) => f.title)).toEqual(['Total goes negative', 'NaN discount spreads']);
    expect(both.findings[1]?.id).toMatch(/^t/);
    expect(both.coverage).toMatchObject({ files: 1, of: 1, traced: 1 });
    expect(both.promptTokens).toBeGreaterThan(first.promptTokens);
    expect(JSON.stringify(calls[1]?.body)).toContain('Test each function shown in your head');
  });

  it('keeps the first reading when the second one fails', async () => {
    const { first, both } = await scan(() => ({ body: { choices: [{ message: { content: 'not json' } }] } }));
    expect(both).toEqual(first);
  });

  it('is skipped when the first reading used up the token limit', async () => {
    const { first, both, calls } = await scan(() => reply(NOT_A_NUMBER), 1);
    expect(both).toBe(first);
    expect(calls).toHaveLength(1);
  });
});

describe('sameBug', () => {
  const at = (title: string, line: number, file = 'a.ts'): Finding => ({ title, summary: '', evidence: [{ file, startLine: line, endLine: line }] } as unknown as Finding);
  it('needs both the place and the words to match', () => {
    expect(sameBug(at('Negative total after coupon', 10), at('Coupon gives negative total', 12))).toBe(true);
    expect(sameBug(at('Negative total after coupon', 10), at('Coupon gives negative total', 40))).toBe(false);
    expect(sameBug(at('Negative total after coupon', 10), at('Coupon gives negative total', 10, 'b.ts'))).toBe(false);
    expect(sameBug(at('Negative total after coupon', 10), at('Password written into logs', 10))).toBe(false);
  });
});
