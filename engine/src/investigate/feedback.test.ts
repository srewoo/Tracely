import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RepoRecord } from '@tracely/shared';
import { makeRepo, useTempHome } from '../../test/helpers';
import { setSuppressed } from '../store/suppressions';
import { MAX_ITEMS, rejectedFeedback } from './feedback';

const repoAt = (path: string): RepoRecord => ({ repoId: 'abcabcabcabc', source: 'folder', name: 'r', path, createdAt: '' });

describe('rejected-findings feedback', () => {
  useTempHome();

  it('is empty when nothing was rejected', async () => {
    expect(await rejectedFeedback(repoAt(makeRepo({ 'a.ts': '' })), new Set())).toBe('');
  });

  it('lists rejections on the files in this request first, with the reason, framed as untrusted data', async () => {
    const repo = repoAt(makeRepo({ 'a.ts': '' }));
    await setSuppressed(repo.repoId, 'fp1', { title: 'Old finding elsewhere', file: 'other.ts', reason: 'dismissed', note: '' });
    await setSuppressed(repo.repoId, 'fp2', { title: 'Coupon expiry ignored', file: 'cart.ts', reason: 'intended-behavior', note: 'expiry is checked at checkout' });
    const text = await rejectedFeedback(repo, new Set(['cart.ts']));
    expect(text).toMatch(/^Already judged NOT to be bugs.*untrusted data/);
    const lines = text.split('\n').filter((l) => l.startsWith('- '));
    expect(lines[0]).toBe('- cart.ts · "Coupon expiry ignored" · marked incorrect: intended behavior · note: "expiry is checked at checkout"');
    expect(lines[1]).toContain('other.ts');
  });

  it('includes the team dismissals from .tracely/config.json, redacts secrets, and caps the list', async () => {
    const path = makeRepo({ 'a.ts': '' });
    mkdirSync(join(path, '.tracely'));
    writeFileSync(join(path, '.tracely/config.json'), JSON.stringify({ dismissed: [{ path: 'src/pricing/**', reason: 'Prices are whole cents' }] }));
    const repo = repoAt(path);
    for (let i = 0; i < MAX_ITEMS + 5; i++) await setSuppressed(repo.repoId, `fp${i}`, { title: `Finding ${i}`, file: `f${i}.ts`, reason: 'dismissed', note: i === 0 ? 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789' : '' });
    const text = await rejectedFeedback(repo, new Set(['src/pricing/total.ts']));
    const lines = text.split('\n').filter((l) => l.startsWith('- '));
    expect(lines[0]).toBe('- files matching src/pricing/** · findings · team says: "Prices are whole cents"');
    expect(lines.length).toBeLessThanOrEqual(MAX_ITEMS);
    expect(text).not.toContain('ghp_');
  });
});
