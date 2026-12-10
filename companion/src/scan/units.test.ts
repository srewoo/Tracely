import { describe, expect, it } from 'vitest';
import { makeRepo } from '../../test/helpers';
import { renderWindow } from '../investigate/windows';
import { parseHunks } from './scope';
import { unitBatches } from './units';

const collect = async (gen: AsyncGenerator<{ windows: readonly { file: string; startLine: number; endLine: number; role?: string }[] }>) => {
  const out = [];
  for await (const b of gen) out.push(...b.windows);
  return out;
};

describe('unitBatches', () => {
  const files = {
    'lib/cart.js': [
      "const TAX = 0.2; // module-level setup that should still be reviewed",
      "const a = 1;", "const b = 2;", "const c = 3;", "const d = 4;",
      'function total(items) {',
      '  function inner() { return 1; }',
      '  return round(sum(items)) + inner();',
      '}',
      'function other() { return 2; }',
    ].join('\n'),
    'lib/math.js': 'function sum(xs) {\n  return xs.reduce((a, b) => a + b, 0);\n}\nfunction round(x) {\n  return Math.round(x);\n}\n',
  };

  it('reviews each top-level function with its callees as context, plus module-level code', async () => {
    const windows = await collect(unitBatches(makeRepo(files), ['lib/cart.js'], 10_000));
    const labels = windows.map((w) => `${w.file}:${w.startLine}-${w.endLine}${w.role ? ` (${w.role})` : ''}`);
    expect(labels).toEqual([
      'lib/cart.js:1-5',
      'lib/cart.js:6-9',
      'lib/math.js:4-6 (context)',
      'lib/math.js:1-3 (context)',
      'lib/cart.js:10-10',
    ]);
    expect(renderWindow(windows[2] as never)).toContain('context: called by the code under review');
  });

  it('sends each function with a call site, so the model can see what inputs arrive', async () => {
    const repo = makeRepo({
      'lib/price.js': 'function applyDiscount(total, pct) {\n  return total - total * pct;\n}\n',
      'lib/cart.js': 'function checkout(cart) {\n  if (!cart.pct) return cart.total;\n  return applyDiscount(cart.total, cart.pct);\n}\n',
    });
    const windows = await collect(unitBatches(repo, ['lib/price.js'], 10_000));
    const caller = windows.find((w) => w.role === 'caller');
    expect(caller).toMatchObject({ file: 'lib/cart.js', startLine: 1 });
    expect(renderWindow(caller as never)).toContain('context: calls the code under review');
  });

  it('puts changed files and changed functions first in a diff-focused scan', async () => {
    const windows = await collect(unitBatches(makeRepo(files), ['lib/math.js', 'lib/cart.js'], 10_000, new Map([['lib/cart.js', [[10, 10]]]])));
    expect(windows[0]).toMatchObject({ file: 'lib/cart.js', startLine: 10 });
  });
});

describe('parseHunks', () => {
  it('reads new-side changed ranges per file', () => {
    const diff = ['+++ b/a.js', '@@ -3,0 +4,2 @@', '@@ -10 +12 @@', '+++ /dev/null', '@@ -1,5 +0,0 @@', '+++ b/c.py', '@@ -7,2 +7,0 @@'].join('\n');
    expect([...parseHunks(diff)]).toEqual([['a.js', [[4, 5], [12, 12]]], ['c.py', [[7, 7]]]]);
  });
});
