import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Emitter } from '../host/dispatch';
import { connectFolder } from '../repo/connect';
import { getRun } from '../store/runs';
import { collectRunEvents, makeRepo, startStubOllama, useTempHome } from '../../test/helpers';
import { startScan } from './scan';
import { estimateScope } from './scope';

const FILES = {
  'src/cart.ts': 'export function applyCoupon(t: number, c: number) {\n  const off = c;\n  return t - off;\n}\n',
  'src/other.ts': 'export const x = 1;\n',
};

const finding = {
  title: 'Coupon can exceed the total', summary: 's', trigger: 't', severity: 'medium', severityRationale: 'r', confidence: 'medium',
  confidenceRationale: 'r', flowName: 'Checkout', steps: [], evidence: [{ file: 'src/cart.ts', startLine: 3, endLine: 3 }], verify: 'v', fixDirection: '', runtimeEvidence: '', category: 'bug',
};
const confirmed = { verdicts: [{ id: 'm1-f1', isDefect: true, intendedOrDocumented: false, reachable: 'yes', needsUnseenCode: false, reason: 'yes' }] };

async function runScan(repoId: string, url: string, reuse: boolean) {
  const c = collectRunEvents();
  const { runId } = await startScan({
    repoId, scope: { kind: 'full' }, maxMinutes: 5, reuse,
    model: { name: 'llama3.1:8b', provider: { kind: 'ollama', baseUrl: url } },
  }, c.emit as Emitter);
  expect((await c.finished).type).toBe('run.done');
  return getRun(runId);
}

describe('rescans', () => {
  useTempHome();

  it('continues where an earlier scan left off: unchanged files keep their reviewed findings, changed ones are reviewed again', async () => {
    const stub = await startStubOllama([{ findings: [finding] }, { findings: [] }, confirmed, { findings: [] }]);
    try {
      const dir = makeRepo(FILES);
      const repo = await connectFolder(dir);
      const first = await runScan(repo.repoId, stub.url, false);
      expect(first.scan?.scope).toEqual({ kind: 'full' });
      const chats = (): number => stub.requests.filter((r) => r.path === '/api/chat').length;
      expect(chats()).toBe(3); // two readings and the second review
      // The review asks for security and enum failures beside ordinary bugs.
      const prompt = JSON.stringify(stub.requests.find((r) => r.path === '/api/chat')?.body);
      expect(prompt).toContain('security failures');
      expect(prompt).toContain('enum and status handling');
      expect(await estimateScope(repo, { kind: 'full' }, undefined, { model: 'llama3.1:8b' })).toMatchObject({ reviewed: 2 });
      expect(await estimateScope(repo, { kind: 'full' }, undefined, { model: 'another-model' })).toMatchObject({ reviewed: 0 });

      // Nothing changed: nothing is sent, and the confirmed finding comes back from the earlier review.
      const second = await runScan(repo.repoId, stub.url, true);
      expect(chats()).toBe(3);
      const reused = second.findings.filter((f) => f.reused);
      expect(reused.map((f) => [f.title, f.doubleChecked])).toEqual([['Coupon can exceed the total', true]]);
      expect(second.scan?.reused).toEqual({ files: 2, findings: 1 });
      expect(second.findings.find((f) => f.reused)?.lifecycle).toBe('persisting');
      expect(second.resolved ?? []).toEqual([]);

      // One file changed: only it is sent; the other keeps its earlier review.
      writeFileSync(`${dir}/src/other.ts`, 'export const x = 2;\n');
      const third = await runScan(repo.repoId, stub.url, true);
      expect(chats()).toBe(5);
      expect(third.scan?.reused).toEqual({ files: 1, findings: 1 });
      expect(JSON.stringify(stub.requests.at(-1)?.body)).toContain('src/other.ts');
      expect(JSON.stringify(stub.requests.at(-1)?.body)).not.toContain('applyCoupon');

      // Rescanning from scratch reviews everything again.
      await runScan(repo.repoId, stub.url, false);
      expect(chats()).toBeGreaterThan(5);
    } finally {
      await stub.close();
    }
  });

  it('runs the checks beside the rules: infrastructure files, performance, and test gaps', async () => {
    const repo = await connectFolder(makeRepo({
      'src/orders.ts': 'export async function load(ids: string[], db: { findOne(q: unknown): Promise<unknown> }) {\n  const out = [];\n  for (const id of ids) {\n    out.push(await db.findOne({ id }));\n  }\n  try { return out; } catch (e) {}\n}\n',
      'src/price.ts': 'export const price = (n: number) => n * 2;\n',
      'src/price.test.ts': "import { price } from './price';\ntest('p', () => expect(price(1)).toBe(2));\n",
      'Dockerfile': 'FROM node:20\nCOPY . .\nCMD ["node", "index.js"]\n',
    }));
    const c = collectRunEvents();
    const { runId } = await startScan({ repoId: repo.repoId, scope: { kind: 'full' }, maxMinutes: 5 }, c.emit as Emitter);
    expect((await c.finished).type).toBe('run.done');
    const run = await getRun(runId);
    expect(run.findings.some((f) => f.category === 'security' && f.evidence[0]?.file === 'Dockerfile')).toBe(true);
    expect(run.findings.some((f) => f.category === 'performance' && f.evidence[0]?.file === 'src/orders.ts')).toBe(true);
    expect(run.findings.filter((f) => f.evidence[0]?.file === 'src/orders.ts').every((f) => f.untested)).toBe(true);
    expect(new Set(run.findings.map((f) => f.id)).size).toBe(run.findings.length);
    expect(run.scan?.report).toMatchObject({
      infra: { dockerfiles: 1 }, performance: { ruleFindings: 1 },
      tests: { testFiles: 1, sourceFiles: 2, covered: 1, riskiestUntested: ['src/orders.ts'] },
    });
    expect(run.scan?.report?.dependencies).toBeUndefined();
  });

  it('turns checks off when asked', async () => {
    const repo = await connectFolder(makeRepo({ 'src/a.ts': 'export const a = 1;\n', 'Dockerfile': 'FROM node:20\n' }));
    const c = collectRunEvents();
    const { runId } = await startScan({
      repoId: repo.repoId, scope: { kind: 'full' }, maxMinutes: 5, checks: { infra: false, tests: false, performance: false, contracts: false },
    }, c.emit as Emitter);
    expect((await c.finished).type).toBe('run.done');
    const run = await getRun(runId);
    expect(run.findings.filter((f) => f.evidence[0]?.file === 'Dockerfile')).toEqual([]);
    expect(run.scan?.report).toEqual({});
  });
});
