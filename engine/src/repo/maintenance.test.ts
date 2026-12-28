import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { commitFiles, makeRepo, serveRepo, tempDir, useTempHome, type GitServer } from '../../test/helpers';
import type { RepoRecord } from '@tracely/shared';
import { allFiles } from '../git/worktree';
import { readRepoText } from '../repo-read';
import { connectClone, ensureClone, refreshClone } from './connect';
import { localCopy } from './local-copy';
import { cleanupClones, cloneDepth, deepen, linkWorkingCopy } from './maintenance';
import { loadRepos, upsertRepo } from './registry';
import { repoStatus } from './status';

const head = (dir: string): string => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir }).toString().trim();

describe('repository maintenance', () => {
  useTempHome();
  const servers: GitServer[] = [];
  afterEach(async () => { await Promise.all(servers.splice(0).map((s) => s.close())); });

  const connected = async (source: string, ref?: string): Promise<RepoRecord> => {
    const server = await serveRepo(source);
    servers.push(server);
    return connectClone({ url: server.url, ref });
  };
  const cloned = async (source: string, ref?: string): Promise<RepoRecord> => {
    const rec = await connected(source, ref);
    await ensureClone(rec);
    return rec;
  };

  it('pins a clone to a commit SHA and never moves it on refresh', async () => {
    const source = makeRepo({ 'a.txt': 'one\n' });
    const pinnedSha = head(source);
    commitFiles(source, { 'a.txt': 'two\n' });
    const rec = await cloned(source, pinnedSha);
    expect(await readRepoText(rec.path, 'a.txt')).toBe('one\n');
    await refreshClone(rec);
    expect(await repoStatus(rec)).toMatchObject({ sha: pinnedSha, pinned: true, fresh: true });
  });

  it('fetches more history on demand', async () => {
    const source = makeRepo({ 'a.txt': '0\n' });
    for (let i = 1; i <= 5; i++) commitFiles(source, { 'a.txt': `${i}\n` });
    const rec = await cloned(source);
    expect(await cloneDepth(rec)).toBe(1);
    expect(await deepen(rec)).toBe(6);
  });

  it('analyses the linked working copy, uncommitted changes included, and only at the same commit', async () => {
    const source = makeRepo({ 'a.txt': 'one\n' });
    const rec = await cloned(source);
    const work = join(tempDir(), 'work');
    execFileSync('git', ['clone', '-q', source, work]);
    execFileSync('git', ['remote', 'set-url', 'origin', rec.url ?? ''], { cwd: work });
    const linked = await linkWorkingCopy(rec, work);
    writeFileSync(join(work, 'a.txt'), 'edited\n');
    writeFileSync(join(work, 'new.txt'), 'brand new\n');
    const local = await localCopy(linked);
    expect([await readRepoText(local.path, 'a.txt'), (await allFiles(local.path)).includes('new.txt')]).toEqual(['edited\n', true]);
    expect(await readRepoText(rec.path, 'a.txt')).toBe('one\n');
    commitFiles(work, { 'a.txt': 'later\n' });
    await expect(localCopy(linked)).rejects.toThrow(/Refresh the clone or check out the same commit/);
  });

  it('refuses to link a working copy of a different repository', async () => {
    const rec = await connected(makeRepo({ 'a.txt': 'x\n' }));
    await expect(linkWorkingCopy(rec, makeRepo({ 'b.txt': 'y\n' }))).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('lists and removes clones unused for a while', async () => {
    const rec = await cloned(makeRepo({ 'a.txt': 'x\n' }));
    await upsertRepo({ ...rec, lastUsedAt: '2020-01-01T00:00:00Z' });
    expect((await cleanupClones(30, true)).map((r) => r.repoId)).toEqual([rec.repoId]);
    expect(existsSync(rec.path)).toBe(true);
    await cleanupClones(30, false);
    expect(existsSync(rec.path)).toBe(false);
    expect(await loadRepos()).toEqual([]);
  });
});
