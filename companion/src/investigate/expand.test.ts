import { describe, expect, it } from 'vitest';
import type { MappedFlow } from '@tracely/shared';
import { connectFolder } from '../repo/connect';
import { getRun } from '../store/runs';
import { collectRunEvents, makeRepo, startStubOllama, useTempHome } from '../../test/helpers';
import { flowNeighbors, needsExpansion } from './expand';
import { startRun } from './run';

const flow = (steps: Array<[string, number]>): MappedFlow => ({
  id: 'f', name: 'POST /checkout', entry: { file: steps[0]?.[0] ?? '', line: 1 }, tests: [], inferred: true,
  steps: steps.map(([file, line]) => ({ label: file, file, line })),
});

describe('query expansion', () => {
  useTempHome();

  it('expands only symptoms made of plain words, or ones that matched nothing', () => {
    expect(needsExpansion([{ term: 'checkout', weight: 1 }, { term: 'slow', weight: 1 }], [{ file: 'a', score: 1, lines: [] }])).toBe(true);
    expect(needsExpansion([{ term: 'applyCoupon', weight: 2 }], [{ file: 'a', score: 1, lines: [] }])).toBe(false);
    expect(needsExpansion([{ term: 'applyCoupon', weight: 2 }], [])).toBe(true);
  });

  it('follows mapped flows from the best hits to the files they call', () => {
    const flows = [flow([['routes/checkout.ts', 3], ['services/orders.ts', 10], ['db/orders.ts', 20], ['orders.test.ts', 1]]), flow([['other.ts', 1], ['more.ts', 2]])];
    const n = flowNeighbors(flows, [{ file: 'routes/checkout.ts', score: 10, lines: [3] }]);
    expect(n.map((h) => h.file)).toEqual(['services/orders.ts', 'db/orders.ts']);
    expect(n[0]).toMatchObject({ score: 5, lines: [10] });
  });

  it('turns a plain-words symptom into code terms and reaches the service the symptom never names', async () => {
    const files = {
      'src/routes/checkout.ts': 'import { placeOrder } from "../services/orders";\nexport const checkout = (req) => placeOrder(req.body.items);\n',
      'src/services/orders.ts': 'export async function placeOrder(items) {\n  for (const i of items) {\n    await db.query("select * from stock where id = " + i.id);\n  }\n}\n',
      'src/unrelated.ts': 'export const x = 1;\n',
    };
    const finding = { findings: [{
      title: 'One stock query per cart item', summary: 's', trigger: 'Large carts', severity: 'medium', severityRationale: 'r', confidence: 'medium',
      confidenceRationale: 'r', flowName: 'Checkout', steps: [], evidence: [{ file: 'src/services/orders.ts', startLine: 2, endLine: 4 }], verify: 'v', fixDirection: '', runtimeEvidence: '',
    }] };
    const stub = await startStubOllama([
      { terms: ['placeOrder', 'db.query'], files: ['src/services/orders.ts', 'src/not-real.ts'] },
      finding,
      { verdicts: [{ id: 'f1', isDefect: true, intendedOrDocumented: false, needsUnseenCode: false, reason: 'N+1 queries.' }] },
    ]);
    try {
      const repo = await connectFolder(makeRepo(files));
      const c = collectRunEvents();
      const { runId } = await startRun({ repoId: repo.repoId, provider: { kind: 'ollama', baseUrl: stub.url }, model: 'llama3.1:8b', symptom: 'checkout page is slow sometimes' }, c.emit);
      expect((await c.finished).type).toBe('run.done');
      const chats = stub.requests.filter((r) => r.path === '/api/chat').map((r) => JSON.stringify(r.body));
      expect(chats[0]).toContain('src/services/orders.ts'); // the path list
      expect(chats[0]).not.toContain('db.query("select'); // no code in the expansion request
      expect(chats[1]).toContain('await db.query'); // the service code reached the analysis
      const run = await getRun(runId);
      expect(run.findings[0]?.evidence[0]?.file).toBe('src/services/orders.ts');
    } finally {
      await stub.close();
    }
  });
});
