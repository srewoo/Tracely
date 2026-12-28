import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { paths } from '../paths';
import { upsertRepo } from '../repo/registry';
import { getRun } from '../store/runs';
import { commitFiles, startStubOllama, tempDir, useTempHome, type StubOllama } from '../../test/helpers';
import { applyFix } from './apply';
import { draftFix } from './draft';
import { FIXED_LINE, REPLY, SOURCE, fixture, gitOut } from './fixtures';
import { checkPath } from './safety';
import { loadDraft, saveDraft } from './store';

let stub: StubOllama | undefined;

async function drafted() {
  const setup = await fixture();
  stub = await startStubOllama([REPLY]);
  const draft = await draftFix({ runId: 'r-fix', findingId: 'f1', model: 'llama3.1:8b', provider: { kind: 'ollama', baseUrl: stub.url } });
  return { ...setup, input: { runId: 'r-fix', findingId: 'f1', draftId: draft.id, confirmed: true as const } };
}
const content = (dir: string): string => readFileSync(join(dir, 'src/cart.ts'), 'utf8');

/** A user checkout of the same content, linked to a managed-clone record. */
async function linkCopy(dir: string, repo: Awaited<ReturnType<typeof fixture>>['repo']): Promise<string> {
  const copy = tempDir('tracely-copy-');
  execFileSync('git', ['clone', '-q', dir, copy]);
  await upsertRepo({ ...repo, source: 'clone', url: 'https://example.com/shop.git', localPath: copy });
  return copy;
}

describe('applyFix', () => {
  useTempHome();
  afterEach(async () => { await stub?.close(); stub = undefined; });

  it('changes only the working tree and records it on the finding', async () => {
    const { dir, input } = await drafted();
    const head = gitOut(dir, 'rev-parse', 'HEAD');
    const applied = await applyFix(input);
    expect(applied).toMatchObject({ path: dir, files: ['src/cart.ts'] });
    expect(content(dir)).toContain(FIXED_LINE);
    expect(gitOut(dir, 'status', '--porcelain')).toBe(' M src/cart.ts\n');
    expect(gitOut(dir, 'rev-parse', 'HEAD')).toBe(head);
    expect(gitOut(dir, 'stash', 'list')).toBe('');
    expect((await getRun('r-fix')).findings[0]?.fixApplied).toEqual(applied);
  });

  it('writes to the linked working copy, never the clone', async () => {
    const { dir, repo, input } = await drafted();
    const copy = await linkCopy(dir, repo);
    await applyFix(input);
    expect(content(copy)).toContain(FIXED_LINE);
    expect(content(dir)).toBe(SOURCE);
  });

  it('refuses a managed clone with no linked copy, or linked into the clones directory', async () => {
    const { dir, repo, input } = await drafted();
    await upsertRepo({ ...repo, source: 'clone', url: 'https://example.com/shop.git' });
    await expect(applyFix(input)).rejects.toMatchObject({ message: expect.stringContaining('no linked working copy') });
    const inside = join(paths.clones(), repo.repoId);
    execFileSync('git', ['clone', '-q', dir, inside]);
    await upsertRepo({ ...repo, source: 'clone', url: 'https://example.com/shop.git', localPath: inside });
    await expect(applyFix(input)).rejects.toMatchObject({ message: expect.stringContaining('managed clones') });
    expect(content(inside)).toBe(SOURCE);
  });

  it('refuses a file with uncommitted or staged changes', async () => {
    const { dir, input } = await drafted();
    writeFileSync(join(dir, 'src/cart.ts'), `${SOURCE}// mine\n`);
    await expect(applyFix(input)).rejects.toMatchObject({ message: expect.stringContaining('uncommitted changes') });
    gitOut(dir, 'add', 'src/cart.ts');
    await expect(applyFix(input)).rejects.toMatchObject({ message: expect.stringContaining('Copy patch') });
    expect(content(dir)).toBe(`${SOURCE}// mine\n`);
  });

  it('refuses when the committed content differs from what the patch was built on', async () => {
    const { dir, input } = await drafted();
    commitFiles(dir, { 'src/cart.ts': `${SOURCE}// newer\n` });
    await expect(applyFix(input)).rejects.toMatchObject({ message: expect.stringContaining('differs from the version') });
  });

  it('refuses a symlinked target and a different draft id', async () => {
    const { dir, input } = await drafted();
    await expect(applyFix({ ...input, draftId: 'a'.repeat(64) })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    const outside = join(tempDir(), 'cart.ts');
    writeFileSync(outside, SOURCE);
    rmSync(join(dir, 'src/cart.ts'));
    symlinkSync(outside, join(dir, 'src/cart.ts'));
    await expect(applyFix(input)).rejects.toMatchObject({ message: expect.stringContaining('symlink') });
    expect(readFileSync(outside, 'utf8')).toBe(SOURCE);
  });

  it('refuses a stored patch that touches other paths or creates files', async () => {
    const { dir, repo, input } = await drafted();
    const stored = await loadDraft(repo.repoId, 'r-fix', 'f1');
    const extra = 'diff --git a/new.sh b/new.sh\nnew file mode 100755\n--- /dev/null\n+++ b/new.sh\n@@ -0,0 +1 @@\n+echo\n';
    await saveDraft('r-fix', 'f1', { ...stored, diff: stored.diff + extra });
    await expect(applyFix(input)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(content(dir)).toBe(SOURCE);
  });

  it.each(['../out.ts', '/etc/hosts', 'src/../../x', '.git/config', 'a//b'])('refuses the path %s', async (path) => {
    await expect(checkPath(tempDir(), path)).rejects.toMatchObject({ message: expect.stringContaining('unsafe path') });
  });

  it('refuses a path through a symlinked folder', async () => {
    const root = tempDir();
    const outside = tempDir();
    writeFileSync(join(outside, 'x.ts'), '');
    symlinkSync(outside, join(root, 'src'));
    await expect(checkPath(root, 'src/x.ts')).rejects.toMatchObject({ message: expect.stringContaining('leads outside') });
  });
});
