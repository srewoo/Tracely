import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeRepo, tempDir } from '../../test/helpers';
import { dismissalFor, globToRegExp, loadRepoConfig, scopeFilter } from './config';

const finding = (title: string, file: string) => ({ title, evidence: [{ file, startLine: 1, endLine: 1, excerpt: '', type: 'model-inferred' as const }] });

function withConfig(json: unknown): string {
  const repo = makeRepo({ 'src/a.ts': 'export const a = 1;\n' });
  mkdirSync(join(repo, '.tracely'), { recursive: true });
  writeFileSync(join(repo, '.tracely/config.json'), typeof json === 'string' ? json : JSON.stringify(json));
  return repo;
}

describe('repository config', () => {
  it('matches globs gitignore-style', () => {
    expect(globToRegExp('legacy/**').test('legacy/old/x.ts')).toBe(true);
    expect(globToRegExp('legacy/').test('legacy/x.ts')).toBe(true);
    expect(globToRegExp('**/*.generated.ts').test('src/api/client.generated.ts')).toBe(true);
    expect(globToRegExp('*.generated.ts').test('deep/a.generated.ts')).toBe(true);
    expect(globToRegExp('src/*.ts').test('src/deep/a.ts')).toBe(false);
    expect(globToRegExp('src/a?.ts').test('src/ab.ts')).toBe(true);
    expect(globToRegExp('a.b').test('axb')).toBe(false);
  });

  it('scopes files with include, then exclude', () => {
    const keep = scopeFilter({ include: ['src/**'], exclude: ['src/legacy/**'], dismissed: [] });
    expect(['src/a.ts', 'src/legacy/b.ts', 'tools/c.ts'].filter(keep)).toEqual(['src/a.ts']);
  });

  it('finds the team dismissal a finding falls under, by path and title words', () => {
    const config = { include: [], exclude: [], dismissed: [{ path: 'src/pricing/**', title: 'Rounding', reason: 'whole cents' }] };
    expect(dismissalFor(config, finding('Price rounding loses a cent', 'src/pricing/total.ts'))?.reason).toBe('whole cents');
    expect(dismissalFor(config, finding('Price rounding loses a cent', 'src/cart.ts'))).toBeUndefined();
    expect(dismissalFor(config, finding('Overflow on large totals', 'src/pricing/total.ts'))).toBeUndefined();
  });

  it('loads a valid file, and ignores an invalid one entirely', async () => {
    expect(await loadRepoConfig(makeRepo({ 'a.ts': '' }))).toMatchObject({ status: 'none' });
    expect(await loadRepoConfig(withConfig({ exclude: ['vendor/**'], dismissed: [{ title: 'timeout', reason: 'retries upstream' }] })))
      .toMatchObject({ status: 'loaded', config: { exclude: ['vendor/**'], include: [] } });
    // Unknown keys are refused: nothing in this file may ask for more than globs and reasons.
    expect(await loadRepoConfig(withConfig({ exclude: [], run: 'rm -rf /' }))).toMatchObject({ status: 'invalid', config: { exclude: [] } });
    expect(await loadRepoConfig(withConfig({ dismissed: [{ reason: 'no target' }] }))).toMatchObject({ status: 'invalid' });
    expect(await loadRepoConfig(withConfig('{not json'))).toMatchObject({ status: 'invalid' });
  });

  it('refuses a config that is a symlink, so it cannot point outside the repository', async () => {
    const outside = join(tempDir(), 'secret.json');
    writeFileSync(outside, JSON.stringify({ exclude: [] }));
    const repo = makeRepo({ 'a.ts': '' });
    mkdirSync(join(repo, '.tracely'));
    symlinkSync(outside, join(repo, '.tracely/config.json'));
    expect(await loadRepoConfig(repo)).toMatchObject({ status: 'invalid' });
  });
});
