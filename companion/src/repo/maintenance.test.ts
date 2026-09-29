import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commitFiles, makeRepo, tempDir, useTempHome } from '../../test/helpers';
import { connectClone, ensureClone, refreshClone } from './connect';
import { withLocalChanges } from './local-changes';
import { cleanupClones, cloneDepth, deepen, linkWorkingCopy } from './maintenance';
import { loadRepos, upsertRepo } from './registry';
import { repoStatus } from './status';

const head = (dir: string): string => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir }).toString().trim();

describe('repository maintenance', () => {
  useTempHome();

  it('pins a clone to a commit SHA and never moves it on refresh', async () => {
    const source = makeRepo({ 'a.txt': 'one\n' });
    const pinnedSha = head(source);
    commitFiles(source, { 'a.txt': 'two\n' });
    const rec = await connectClone({ url: `file://${source}`, ref: pinnedSha });
    await ensureClone(rec);
    expect(readFileSync(join(rec.path, 'a.txt'), 'utf8')).toBe('one\n');
    await refreshClone(rec);
    expect(await repoStatus(rec)).toMatchObject({ sha: pinnedSha, pinned: true, fresh: true });
  });

  it('fetches more history on demand', async () => {
    const source = makeRepo({ 'a.txt': '0\n' });
    for (let i = 1; i <= 5; i++) commitFiles(source, { 'a.txt': `${i}\n` });
    const rec = await connectClone({ url: `file://${source}` });
    await ensureClone(rec);
    expect(await cloneDepth(rec)).toBe(1);
    expect(await deepen(rec)).toBe(6);
  });

  it('applies uncommitted changes from a linked working copy for one run, then restores the clone', async () => {
    const source = makeRepo({ 'a.txt': 'one\n' });
    const rec = await connectClone({ url: `file://${source}` });
    await ensureClone(rec);
    const work = join(tempDir(), 'work');
    execFileSync('git', ['clone', '-q', source, work]);
    const linked = await linkWorkingCopy(rec, work);
    writeFileSync(join(work, 'a.txt'), 'edited\n');
    writeFileSync(join(work, 'new.txt'), 'brand new\n');
    const seen = await withLocalChanges(linked, async () => [readFileSync(join(rec.path, 'a.txt'), 'utf8'), existsSync(join(rec.path, 'new.txt'))]);
    expect(seen).toEqual(['edited\n', true]);
    expect(readFileSync(join(rec.path, 'a.txt'), 'utf8')).toBe('one\n');
    expect(existsSync(join(rec.path, 'new.txt'))).toBe(false);
    expect(readFileSync(join(work, 'a.txt'), 'utf8')).toBe('edited\n');
  });

  it('refuses to link a working copy of a different repository', async () => {
    const rec = await connectClone({ url: `file://${makeRepo({ 'a.txt': 'x\n' })}` });
    await expect(linkWorkingCopy(rec, makeRepo({ 'b.txt': 'y\n' }))).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('lists and removes clones unused for a while', async () => {
    const rec = await connectClone({ url: `file://${makeRepo({ 'a.txt': 'x\n' })}` });
    await ensureClone(rec);
    await upsertRepo({ ...rec, lastUsedAt: '2020-01-01T00:00:00Z' });
    expect((await cleanupClones(30, true)).map((r) => r.repoId)).toEqual([rec.repoId]);
    expect(existsSync(rec.path)).toBe(true);
    await cleanupClones(30, false);
    expect(existsSync(rec.path)).toBe(false);
    expect(await loadRepos()).toEqual([]);
  });
});
