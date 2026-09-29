import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commitFiles, makeRepo, tempDir, useTempHome } from '../../test/helpers';
import { connectClone, connectFolder, deleteRepo, ensureClone, refreshClone } from './connect';
import { loadRepos } from './registry';
import { repoStatus } from './status';

describe('repositories', () => {
  useTempHome();

  it('connects a folder at its top level', async () => {
    const repo = makeRepo({ 'src/a.ts': 'x\n' });
    const rec = await connectFolder(join(repo, 'src'));
    expect(rec).toMatchObject({ source: 'folder', path: realpathSync(repo) });
    expect(await loadRepos()).toHaveLength(1);
    const status = await repoStatus(rec);
    expect(status).toMatchObject({ cloned: true, ref: 'main', fresh: null });
    expect(status.sha).toMatch(/^[0-9a-f]{40}$/);
  });

  it('rejects relative paths and non-repositories', async () => {
    await expect(connectFolder('relative/path')).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(connectFolder(tempDir())).rejects.toMatchObject({ code: 'NOT_A_REPO' });
  });

  it('registers a clone, clones on demand, tracks freshness, refreshes, and deletes', async () => {
    const source = makeRepo({ 'a.txt': 'one\n' });
    const rec = await connectClone({ url: `file://${source}` });
    expect((await repoStatus(rec)).cloned).toBe(false);

    await ensureClone(rec);
    const first = await repoStatus(rec);
    expect(first).toMatchObject({ cloned: true, fresh: true });
    expect(first.sizeBytes).toBeGreaterThan(0);

    commitFiles(source, { 'a.txt': 'two\n' });
    expect((await repoStatus(rec)).fresh).toBe(false);

    await refreshClone(rec);
    expect((await repoStatus(rec)).fresh).toBe(true);
    expect(readFileSync(join(rec.path, 'a.txt'), 'utf8')).toBe('two\n');

    await deleteRepo(rec);
    expect(existsSync(rec.path)).toBe(false);
    expect(await loadRepos()).toEqual([]);
  });

  it('reports a missing branch at connect time', async () => {
    const source = makeRepo({ 'a.txt': 'x\n' });
    await expect(connectClone({ url: `file://${source}`, ref: 'nope' })).rejects.toMatchObject({ code: 'CLONE_NOT_FOUND' });
  });

  it('rejects disallowed URLs before touching the network', async () => {
    await expect(connectClone({ url: 'http://example.com/r.git' })).rejects.toMatchObject({ code: 'BAD_URL' });
  });
});
