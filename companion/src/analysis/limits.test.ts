import { describe, expect, it } from 'vitest';
import { clientCallsIn } from './client-calls';
import { parse, type Lang } from './parser';
import { joinPath, trimTrailingSlashes } from './route-helpers';
import { MAX_PREFIXES, MAX_ROUTES, applyMounts } from './route-mounts';
import { mountsIn, routesIn } from './routes';
import { checkFile } from './rules';
import { definitionsIn } from './symbols';

const route = { method: 'GET', path: '/x', framework: 'express', file: 'a', line: 1, scope: 'a' };

describe('hostile source cannot exhaust the companion', () => {
  it('caps cross-mounted routers and the number of routes', () => {
    const mounts = Array.from({ length: 2000 }, (_, i) => [{ scope: 'a', from: 'b', prefix: `/a${i}` }, { scope: 'b', from: 'a', prefix: `/b${i}` }]).flat();
    const started = Date.now();
    expect(applyMounts([route], mounts).length).toBeLessThanOrEqual(MAX_PREFIXES);
    expect(applyMounts(Array.from({ length: MAX_ROUTES * 2 }, (_, i) => ({ ...route, path: `/r${i}` })), [])).toHaveLength(MAX_ROUTES);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('trims long runs of slashes in linear time', () => {
    const path = `${'/'.repeat(200_000)}a`;
    const started = Date.now();
    expect(trimTrailingSlashes(path)).toBe(path);
    expect(joinPath(path, '/b')).toBe(`${path}/b`);
    expect(Date.now() - started).toBeLessThan(200);
    expect(trimTrailingSlashes('///', 1)).toBe('/');
  });

  const sum = (piece: string): string => Array.from({ length: 6000 }, () => piece).join(' + ');
  it.each<[string, Lang, string, string]>([
    ['a long SQL concatenation', 'javascript', 'a.js', `db.query("SELECT " + ${sum('x')});`],
    ['deeply nested arrays', 'javascript', 'b.js', `const a = ${'['.repeat(6000)}${']'.repeat(6000)};`],
    ['a long URL concatenation', 'javascript', 'c.js', `fetch('/a/' + ${sum("'b'")});`],
    ['deeply nested Rails blocks', 'ruby', 'config/routes.rb', `${'namespace :a do\n'.repeat(3000)}get '/x'\n${'end\n'.repeat(3000)}`],
  ])('analyses %s without overflowing the stack', async (_name, lang, file, text) => {
    const tree = await parse(lang, text);
    if (!tree) throw new Error('did not parse');
    try {
      const started = Date.now();
      routesIn(tree.root, file, lang);
      mountsIn(tree.root, file, lang);
      clientCallsIn(tree.root, file);
      definitionsIn(tree.root, file, lang);
      checkFile({ path: file, lang, text }, tree.root);
      expect(Date.now() - started).toBeLessThan(20_000);
    } finally {
      tree.delete();
    }
  }, 60_000);
});
