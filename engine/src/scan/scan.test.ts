import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Emitter } from '../host/dispatch';
import { connectFolder } from '../repo/connect';
import { getRun, reviewFinding } from '../store/runs';
import { collectRunEvents, makeRepo, startStubOllama, useTempHome } from '../../test/helpers';
import { startScan } from './scan';
import { cancelRun } from '../investigate/controller';
import { estimateScope } from './scope';

const FILES = {
  'src/cart.ts': 'export function applyCoupon(t, c) {\n  try {\n    return t - c;\n  } catch (e) {\n  }\n}\n',
  'src/other.ts': 'export const x = 1;\n',
  'lib/util.py': 'def f():\n    try:\n        g()\n    except Exception:\n        pass\n',
};

describe('scans', () => {
  useTempHome();

  it('estimates scope size and limits changed-files scope to working-copy changes', async () => {
    const dir = makeRepo(FILES);
    const repo = await connectFolder(dir);
    expect(await estimateScope(repo, { kind: 'full' })).toMatchObject({ files: 3 });
    expect(await estimateScope(repo, { kind: 'directory', path: 'src' })).toMatchObject({ files: 2 });
    expect(await estimateScope(repo, { kind: 'changed' })).toMatchObject({ files: 0 });
    writeFileSync(`${dir}/src/other.ts`, 'export const x = 2;\n');
    expect((await estimateScope(repo, { kind: 'changed' })).paths).toEqual(['src/other.ts']);
    await expect(estimateScope(repo, { kind: 'directory', path: '../etc' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('runs a static-only scan without any model', async () => {
    const repo = await connectFolder(makeRepo(FILES));
    const c = collectRunEvents();
    const { runId } = await startScan({ repoId: repo.repoId, scope: { kind: 'directory', path: 'src' }, maxMinutes: 5 }, c.emit as Emitter);
    expect((await c.finished).type).toBe('run.done');
    const run = await getRun(runId);
    expect(run).toMatchObject({ kind: 'scan', model: 'built-in rules', provenance: null, symptom: 'Risk scan · src', scan: { outcome: 'rules-only' } });
    expect(run.findings.map((f) => f.evidence[0]?.file)).toEqual(['src/cart.ts']);
  });

  it("skips what the repository's .tracely/config.json excludes, and hides the team's dismissals", async () => {
    const repo = await connectFolder(makeRepo({
      ...FILES,
      'src/legacy/old.ts': 'export function old() {\n  try { run(); } catch (e) {}\n}\n',
      '.tracely/config.json': JSON.stringify({ exclude: ['src/legacy/**'], dismissed: [{ path: 'src/cart.ts', title: 'silently ignored', reason: 'best-effort cache warm-up' }] }),
    }));
    const c = collectRunEvents();
    const { runId } = await startScan({ repoId: repo.repoId, scope: { kind: 'full' }, maxMinutes: 5 }, c.emit as Emitter);
    expect((await c.finished).type).toBe('run.done');
    const run = await getRun(runId);
    expect(run.findings.some((f) => f.evidence[0]?.file === 'src/legacy/old.ts')).toBe(false);
    expect(run.findings.filter((f) => f.evidence[0]?.file === 'src/cart.ts').every((f) => f.suppressed)).toBe(true);
    expect(run.scan).toMatchObject({ outcome: 'rules-only', repoConfig: { status: 'loaded', rules: 1 } });
  });

  it('skips a batch the provider fails on and keeps reviewing the rest', async () => {
    const big = (name: string): string => Array.from({ length: 260 }, (_, i) => `export function ${name}${i}(a: number) { return a + ${i}; }`).join('\n');
    const finding = { findings: [{
      title: 'Off by one', summary: 's', trigger: 't', severity: 'low', severityRationale: 'r', confidence: 'medium',
      confidenceRationale: 'r', flowName: 'x', steps: [], evidence: [{ file: 'src/b.ts', startLine: 1, endLine: 1 }], verify: 'v', fixDirection: '', runtimeEvidence: '',
    }] };
    const stub = await startStubOllama([{ stubStatus: 503 }, finding, finding]);
    try {
      const repo = await connectFolder(makeRepo({ 'src/a.ts': big('a'), 'src/b.ts': big('b') }));
      const c = collectRunEvents();
      const { runId } = await startScan({
        repoId: repo.repoId, scope: { kind: 'full' }, maxMinutes: 5,
        model: { name: 'llama3.1:8b', provider: { kind: 'ollama', baseUrl: stub.url } },
      }, c.emit as Emitter);
      expect((await c.finished).type).toBe('run.done');
      const coverage = (await getRun(runId)).provenance?.coverage;
      expect(coverage?.failedBatches).toBe(1);
      expect(coverage?.batches).toBeGreaterThanOrEqual(1);
    } finally {
      await stub.close();
    }
  });

  it('adds model findings over the riskiest files when a model is given', async () => {
    const stub = await startStubOllama([{ findings: [{
      title: 'Subtraction ignores negative totals', summary: 's', trigger: 't', severity: 'medium', severityRationale: 'r', confidence: 'medium',
      confidenceRationale: 'r', flowName: 'Checkout', steps: [], evidence: [{ file: 'src/cart.ts', startLine: 3, endLine: 3 }], verify: 'v', fixDirection: '', runtimeEvidence: '',
    }] }]);
    try {
      const repo = await connectFolder(makeRepo(FILES));
      const c = collectRunEvents();
      const { runId } = await startScan({
        repoId: repo.repoId, scope: { kind: 'full' }, maxMinutes: 5,
        model: { name: 'llama3.1:8b', provider: { kind: 'ollama', baseUrl: stub.url } },
      }, c.emit as Emitter);
      expect((await c.finished).type).toBe('run.done');
      const run = await getRun(runId);
      expect(run.findings.map((f) => f.evidence[0]?.type)).toEqual(['static', 'static', 'model-inferred']);
      expect(run.provenance).toMatchObject({ provider: 'ollama', local: true });
      expect(run.scan).toMatchObject({ outcome: 'findings', ranking: { history: false }, unreviewed: [] });
    } finally {
      await stub.close();
    }
  });

  it('tells the next scan what the user rejected, so the model does not repeat it', async () => {
    const reply = { findings: [{
      title: 'Subtraction ignores negative totals', summary: 's', trigger: 't', severity: 'medium', severityRationale: 'r', confidence: 'medium',
      confidenceRationale: 'r', flowName: 'Checkout', steps: [], evidence: [{ file: 'src/cart.ts', startLine: 3, endLine: 3 }], verify: 'v', fixDirection: '', runtimeEvidence: '',
    }] };
    const stub = await startStubOllama([reply]);
    try {
      const repo = await connectFolder(makeRepo(FILES));
      const model = { name: 'llama3.1:8b', provider: { kind: 'ollama' as const, baseUrl: stub.url } };
      const first = collectRunEvents();
      const { runId } = await startScan({ repoId: repo.repoId, scope: { kind: 'full' }, maxMinutes: 5, model }, first.emit as Emitter);
      await first.finished;
      const found = (await getRun(runId)).findings.find((f) => f.evidence[0]?.type === 'model-inferred');
      await reviewFinding(runId, found?.id ?? '', { verdict: 'incorrect', reason: 'intended-behavior', note: 'negative totals are refunds' });
      const before = stub.requests.length;
      const second = collectRunEvents();
      await startScan({ repoId: repo.repoId, scope: { kind: 'full' }, maxMinutes: 5, model }, second.emit as Emitter);
      await second.finished;
      const prompt = JSON.stringify(stub.requests.slice(before).find((r) => r.path === '/api/chat')?.body);
      expect(prompt).toContain('Already judged NOT to be bugs');
      expect(prompt).toContain('Subtraction ignores negative totals');
      expect(prompt).toContain('negative totals are refunds');
    } finally {
      await stub.close();
    }
  });

  it('keeps what the review found so far when a scan is cancelled, unchecked and at low confidence', async () => {
    const big = (n: number) => Array.from({ length: 120 }, (_, i) => `export const value${n}_${i} = compute(${i}, 'padding padding');`).join('\n');
    const files = Object.fromEntries(Array.from({ length: 6 }, (_, n) => [`src/f${n}.ts`, big(n)]));
    const hit = {
      title: 'value0_0 uses the wrong index', summary: 's', trigger: 't', severity: 'medium', severityRationale: '', confidence: 'medium', confidenceRationale: '',
      flowName: '', steps: [], evidence: [{ file: 'src/f0.ts', startLine: 1, endLine: 1 }], verify: 'v', fixDirection: '', runtimeEvidence: '',
    };
    const stub = await startStubOllama([{ findings: [hit], noIssue: { explanation: '', evidence: [] } }, { findings: [] }]);
    try {
      const repo = await connectFolder(makeRepo(files));
      const model = { name: 'llama3.1:8b', provider: { kind: 'ollama' as const, baseUrl: stub.url } };
      const events = collectRunEvents();
      let runId = '';
      // Cancel as the second batch starts, after the first one's findings are in.
      const emit: Emitter = (type, id, payload) => {
        events.emit(type, id, payload);
        const p = payload as { stage?: string; filesScanned?: number };
        if (type === 'run.progress' && p.stage === 'analyzing' && (p.filesScanned ?? 0) > 0) cancelRun(runId);
      };
      ({ runId } = await startScan({ repoId: repo.repoId, scope: { kind: 'full' }, maxMinutes: 5, model }, emit));
      expect((await events.finished).type).toBe('run.done');
      const run = await getRun(runId);
      expect(run.provenance?.coverage).toMatchObject({ stoppedBy: 'cancelled', of: 6 });
      expect(run.provenance?.coverage?.files).toBeLessThan(6);
      expect(run.findings.map((f) => [f.title, f.confidence])).toEqual([['value0_0 uses the wrong index', 'low']]);
      // No second batch and no second review were sent after the cancel.
      expect(stub.requests.filter((r) => r.path === '/api/chat')).toHaveLength(1);
    } finally {
      await stub.close();
    }
  });

  it('reviews every file in batches until the scope is covered, or stops at the token limit', async () => {
    const big = (n: number) => Array.from({ length: 120 }, (_, i) => `export const value${n}_${i} = compute(${i}, 'padding padding');`).join('\n');
    const files = Object.fromEntries(Array.from({ length: 6 }, (_, n) => [`src/f${n}.ts`, big(n)]));
    const stub = await startStubOllama([{ findings: [] }]);
    try {
      const repo = await connectFolder(makeRepo(files));
      const model = { name: 'llama3.1:8b', provider: { kind: 'ollama' as const, baseUrl: stub.url } };
      const full = collectRunEvents();
      const { runId } = await startScan({ repoId: repo.repoId, scope: { kind: 'full' }, maxMinutes: 5, model }, full.emit as Emitter);
      expect((await full.finished).type).toBe('run.done');
      const coverage = (await getRun(runId)).provenance?.coverage;
      expect(coverage).toMatchObject({ files: 6, of: 6, traced: 6 });
      expect(coverage?.stoppedBy).toBeUndefined();
      expect(coverage?.batches).toBeGreaterThan(1);
      const sent = stub.requests.filter((r) => r.path === '/api/chat').map((r) => JSON.stringify(r.body));
      expect(sent).toHaveLength((coverage?.batches ?? 0) * 2); // every batch is read twice
      for (let n = 0; n < 6; n++) expect(sent.some((b) => b.includes(`value${n}_119`))).toBe(true); // last line of every file

      const capped = collectRunEvents();
      const second = await startScan({ repoId: repo.repoId, scope: { kind: 'full' }, maxMinutes: 5, maxScanTokens: 4096, model }, capped.emit as Emitter);
      expect((await capped.finished).type).toBe('run.done');
      const partial = (await getRun(second.runId)).provenance?.coverage;
      expect(partial).toMatchObject({ stoppedBy: 'tokens', of: 6 });
      expect(partial?.files).toBeLessThan(6);
    } finally {
      await stub.close();
    }
  });

  it('double-checks model findings: drops rejected ones, marks confirmed ones, and lowers the rest', async () => {
    const f = (title: string, line: number) => ({
      title, summary: 's', trigger: 't', severity: 'medium', severityRationale: 'r', confidence: 'medium', confidenceRationale: 'r',
      flowName: 'Checkout', steps: [], evidence: [{ file: 'src/cart.ts', startLine: line, endLine: line }], verify: 'v', fixDirection: '', runtimeEvidence: '',
    });
    const stub = await startStubOllama([
      { findings: [f('Real bug', 3), f('Imagined bug', 2), f('Unanswered', 4), f('Depends on callers', 2)], noIssue: { explanation: '', evidence: [] } },
      { findings: [] },
      { verdicts: [
        { id: 'm1-f1', isDefect: true, intendedOrDocumented: false, reachable: 'yes', needsUnseenCode: false, reason: 'yes' },
        { id: 'm1-f2', isDefect: true, intendedOrDocumented: true, needsUnseenCode: false, reason: 'correct API use' },
        { id: 'm1-f4', isDefect: true, intendedOrDocumented: false, reachable: 'unknown', needsUnseenCode: false, reason: 'callers not shown' },
      ] },
    ]);
    try {
      const repo = await connectFolder(makeRepo({ ...FILES, 'src/cart.test.ts': "test('x', () => {});\n" }));
      const c = collectRunEvents();
      const { runId } = await startScan({
        repoId: repo.repoId, scope: { kind: 'directory', path: 'src' }, maxMinutes: 5,
        model: { name: 'llama3.1:8b', provider: { kind: 'ollama', baseUrl: stub.url } },
      }, c.emit as Emitter);
      expect((await c.finished).type).toBe('run.done');
      const run = await getRun(runId);
      const model = run.findings.filter((x) => x.evidence[0]?.type === 'model-inferred');
      // Could not confirm: hidden by default (unconfirmed). No answer at all: unchecked, still shown.
      expect(model.map((x) => [x.title, x.confidence, x.doubleChecked ?? false, x.unconfirmed ?? false]).sort()).toEqual([
        ['Depends on callers', 'low', false, true], ['Real bug', 'high', true, false], ['Unanswered', 'low', false, false],
      ]);
      expect(run.provenance?.verification).toEqual({ checked: 3, confirmed: 1, rejected: 1 });
      const chats = stub.requests.filter((r) => r.path === '/api/chat').map((r) => JSON.stringify(r.body));
      expect(chats).toHaveLength(3);
      expect(chats[0]).not.toContain('cart.test.ts'); // tests are not reviewed by the model
      expect(chats[2]).toContain('Report m1-f2: Imagined bug');
    } finally {
      await stub.close();
    }
  });

  it('shows what the second review could not confirm in a changes scan, at low confidence with the reason', async () => {
    const found = {
      title: 'Discount is unchecked', summary: 's', trigger: 't', severity: 'medium', severityRationale: 'r', confidence: 'medium', confidenceRationale: 'r',
      flowName: '', steps: [], evidence: [{ file: 'src/cart.ts', startLine: 2, endLine: 2 }], verify: 'v', fixDirection: '', runtimeEvidence: '',
    };
    const unsure = { isDefect: true, intendedOrDocumented: false, reachable: 'unknown', needsUnseenCode: false, example: 'x', reason: 'callers are not shown' };
    const stub = await startStubOllama([{ findings: [found], noIssue: { explanation: '', evidence: [] } }, { findings: [] }, { verdicts: [{ id: 'm1-f1', ...unsure }] }]);
    try {
      const dir = makeRepo(FILES);
      const repo = await connectFolder(dir);
      writeFileSync(join(dir, 'src/cart.ts'), `${FILES['src/cart.ts']}// changed\n`);
      const c = collectRunEvents();
      const { runId } = await startScan({ repoId: repo.repoId, scope: { kind: 'changed' }, maxMinutes: 5, model: { name: 'llama3.1:8b', provider: { kind: 'ollama', baseUrl: stub.url } } }, c.emit as Emitter);
      expect((await c.finished).type).toBe('run.done');
      const finding = (await getRun(runId)).findings.find((f) => f.title === 'Discount is unchecked');
      expect(finding).toMatchObject({ confidence: 'low', confidenceRationale: expect.stringContaining('callers are not shown') });
      expect(finding?.unconfirmed).toBeUndefined();
    } finally {
      await stub.close();
    }
  });
});
