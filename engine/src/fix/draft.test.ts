import { readFileSync, statSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { config } from '../platform/config';
import { deleteRepo } from '../repo/connect';
import { pruneRuns } from '../store/runs';
import { commitFiles, startStubOllama, useTempHome, type StubOllama } from '../../test/helpers';
import { draftFix } from './draft';
import { FIXED_LINE, REPLY, SOURCE, fixture, gitOut } from './fixtures';
import { loadDraft } from './store';

let stub: StubOllama | undefined;
const ask = async (replies: unknown[]) => {
  stub = await startStubOllama(replies);
  return { runId: 'r-fix', findingId: 'f1', model: 'llama3.1:8b', provider: { kind: 'ollama' as const, baseUrl: stub.url } };
};
const chats = () => (stub?.requests ?? []).filter((r) => r.path === '/api/chat');

describe('draftFix', () => {
  useTempHome();
  afterEach(async () => { await stub?.close(); stub = undefined; });

  it('builds a diff that applies, stores it privately, and writes nothing to the repository', async () => {
    const { dir, repo } = await fixture();
    const draft = await draftFix(await ask([REPLY]));
    expect(draft.files).toEqual(['src/cart.ts']);
    expect(draft.diff).toContain('--- a/src/cart.ts');
    expect(draft.diff).toContain(`+${FIXED_LINE}`);
    expect(draft.diff).toContain('-  return total - coupon.amount;');
    expect(readFileSync(join(dir, 'src/cart.ts'), 'utf8')).toBe(SOURCE);
    expect(gitOut(dir, 'status', '--porcelain')).toBe('');
    expect((await loadDraft(repo.repoId, 'r-fix', 'f1')).id).toBe(draft.id);
    const saved = join(config.home, 'fixes', repo.repoId, 'r-fix');
    expect(statSync(join(saved, readdirSync(saved)[0] ?? '')).mode & 0o777).toBe(0o600);
    await pruneRuns(repo.repoId, 0);
    expect(existsSync(saved)).toBe(false);
  });

  it('deletes drafts with the repository', async () => {
    const { repo } = await fixture();
    await draftFix(await ask([REPLY]));
    await deleteRepo(repo);
    await expect(loadDraft(repo.repoId, 'r-fix', 'f1')).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('retries once, then rejects an answer outside the excerpts', async () => {
    await fixture();
    const bad = { ...REPLY, edits: [{ ...REPLY.edits[0], file: 'src/other.ts' }] };
    await expect(draftFix(await ask([bad, bad]))).rejects.toMatchObject({ code: 'MODEL_OUTPUT_INVALID' });
    expect(chats()).toHaveLength(2);
  });

  const BRACE_TWICE = { ...REPLY, edits: [{ ...REPLY.edits[0], replacement: `${FIXED_LINE}\n}` }] };

  it('asks again, saying why, when the fix leaves a brace twice', async () => {
    await fixture();
    const draft = await draftFix(await ask([BRACE_TWICE, REPLY]));
    expect(draft.diff).toContain(`+${FIXED_LINE}`);
    expect(draft.diff).not.toContain('+}');
    expect(JSON.stringify(chats()[1])).toContain('breaks the syntax of src/cart.ts');
  });

  it('gives up when the second fix breaks the syntax too, and stores nothing', async () => {
    const { repo } = await fixture();
    await expect(draftFix(await ask([BRACE_TWICE, BRACE_TWICE]))).rejects.toMatchObject({ code: 'MODEL_OUTPUT_INVALID', message: expect.stringContaining('breaks the syntax') });
    await expect(loadDraft(repo.repoId, 'r-fix', 'f1')).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('never sends a secret, and refuses a fix over the redacted line', async () => {
    await fixture({ 'src/cart.ts': 'export function applyCoupon(total) {\n  const key = "sk_live_abcdefghijklmnopqrstuvwx"; return total;\n  return total - coupon.amount;\n}\n' });
    await expect(draftFix(await ask([REPLY]))).rejects.toMatchObject({ message: expect.stringContaining('redacted secret') });
    expect(JSON.stringify(chats())).not.toContain('sk_live_');
  });

  it('does not send excluded files', async () => {
    await fixture({ 'src/cart.ts': SOURCE, '.tracely/config.json': JSON.stringify({ exclude: ['src/**'] }) });
    await expect(draftFix(await ask([REPLY]))).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(chats()).toHaveLength(0);
  });

  it('refuses remote providers without consent', async () => {
    await fixture();
    const input = { runId: 'r-fix', findingId: 'f1', model: 'gpt', provider: { kind: 'openai' as const } };
    await expect(draftFix(input)).rejects.toMatchObject({ code: 'REMOTE_NOT_ALLOWED' });
  });

  it('refuses when the file was committed again since the analysis', async () => {
    const { dir } = await fixture();
    commitFiles(dir, { 'src/cart.ts': `// moved on\n${SOURCE}` });
    await expect(draftFix(await ask([REPLY]))).rejects.toMatchObject({ message: expect.stringContaining('changed since this analysis') });
  });

  it('includes uncommitted edits of a folder repository in the patch base', async () => {
    const { dir } = await fixture();
    writeFileSync(join(dir, 'src/cart.ts'), `${SOURCE}// wip\n`);
    expect((await draftFix(await ask([REPLY]))).diff).toContain(`+${FIXED_LINE}`);
  });
});
