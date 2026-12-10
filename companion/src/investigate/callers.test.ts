import { describe, expect, it } from 'vitest';
import type { Definition } from '../analysis/symbols';
import { makeRepo } from '../../test/helpers';
import { grepCallSites, indexedCallSites, isGenericName } from './callers';

const def = (name: string, file: string, line: number, endLine: number, calls: string[] = []): Definition => ({ name, file, line, endLine, calls });

describe('call sites', () => {
  it('finds where a function is called, other files first, never tests or its own body or definition', async () => {
    const files: Record<string, string[]> = {
      'src/price.ts': ['export function applyDiscount(total, pct) {', '  return applyDiscount2(total) - pct;', '}'],
      'src/cart.ts': ['export function checkout(cart) {', '  if (!cart.coupon) return cart.total;', '  return applyDiscount(cart.total, cart.coupon.pct);', '}'],
      'src/cart.test.ts': ['applyDiscount(1, 2);'],
    };
    const sites = await indexedCallSites(def('applyDiscount', 'src/price.ts', 1, 3), [def('checkout', 'src/cart.ts', 1, 4, ['applyDiscount']), def('t', 'src/cart.test.ts', 1, 1, ['applyDiscount'])],
      async (f) => files[f] ?? null);
    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({ file: 'src/cart.ts', role: 'caller', startLine: 1 });
    expect(sites[0]?.lines.join('\n')).toContain('if (!cart.coupon)');
  });

  it('skips names so generic that a call site says nothing', async () => {
    expect(isGenericName('get')).toBe(true);
    expect(isGenericName('applyDiscount')).toBe(false);
    expect(await indexedCallSites(def('update', 'a.ts', 1, 2), [def('x', 'b.ts', 1, 3, ['update'])], async () => ['update(1)'])).toEqual([]);
  });

  it('finds call sites by grep for the second review', async () => {
    const repo = makeRepo({
      'svc/handler.go': 'package svc\nfunc Handle(r Req) {\n  if r.ID == "" { return }\n  loadOrder(r.ID)\n}\n',
      'svc/order.go': 'package svc\nfunc loadOrder(id string) Order {\n  return db[id]\n}\n',
    });
    const { readFile } = await import('node:fs/promises');
    const sites = await grepCallSites(repo, 'loadOrder', { file: 'svc/order.go', start: 2, end: 4 }, async (f) => (await readFile(`${repo}/${f}`, 'utf8')).split('\n'));
    expect(sites.map((s) => s.file)).toEqual(['svc/handler.go']);
    expect(sites[0]?.lines.join('\n')).toContain('if r.ID == ""');
  });
});
