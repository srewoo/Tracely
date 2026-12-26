import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TracelyError } from '@tracely/shared';
import { commitFiles, makeRepo, tempDir, useTempHome } from '../../test/helpers';
import { ensureAskpass } from './askpass';
import { buildGitArgs, classifyGitError, cloneArgs, gitEnv, remoteHead, runGit } from './git';

describe('git runner', () => {
  useTempHome();

  it('builds shallow clone args with an option terminator', () => {
    expect(cloneArgs('https://h/r.git', '/d', 'main')).toEqual([
      'clone', '--depth', '1', '--single-branch', '--branch', 'main', '--no-recurse-submodules', '--', 'https://h/r.git', '/d',
    ]);
  });

  it('never puts the token in argv and disables hooks', () => {
    const args = buildGitArgs(['fetch'], 'tok_SECRET');
    expect(args.join(' ')).not.toContain('tok_SECRET');
    expect(args).toContain('core.hooksPath=/dev/null');
    expect(args).toContain('credential.helper=');
  });

  it('passes the token only through the askpass environment', () => {
    const env = gitEnv('tok_SECRET', 'github.com');
    expect(env.TRACELY_GIT_HOST).toBe('github.com');
    expect(gitEnv('tok_SECRET').TRACELY_GIT_TOKEN).toBeUndefined();
    expect(env.TRACELY_GIT_TOKEN).toBe('tok_SECRET');
    expect(env.GIT_TERMINAL_PROMPT).toBe('0');
    expect(env.GIT_LFS_SKIP_SMUDGE).toBe('1');
    expect(env.GIT_ASKPASS).toMatch(/askpass\.sh$/);
    expect(gitEnv().TRACELY_GIT_TOKEN).toBeUndefined();
  });

  it('classifies common git failures', () => {
    expect(classifyGitError("fatal: Authentication failed for 'https://h/'")).toBe('CLONE_AUTH');
    expect(classifyGitError("fatal: could not read Username for 'https://h': terminal prompts disabled")).toBe('CLONE_AUTH');
    expect(classifyGitError("remote: Repository not found.\nfatal: repository 'https://h/x/' not found")).toBe('CLONE_NOT_FOUND');
    expect(classifyGitError("fatal: unable to access 'https://h/': Could not resolve host: h")).toBe('CLONE_NETWORK');
    expect(classifyGitError('fatal: write error: No space left on device')).toBe('DISK');
    expect(classifyGitError('fatal: not a git repository (or any of the parent directories): .git')).toBe('NOT_A_REPO');
    expect(classifyGitError('fatal: something odd')).toBe('INTERNAL');
  });

  it('shallow-clones with depth 1 and keeps the token out of .git/config', async () => {
    await ensureAskpass();
    const source = makeRepo({ 'a.txt': 'one\n' });
    commitFiles(source, { 'a.txt': 'two\n' });
    const dest = join(tempDir(), 'clone');
    await runGit(cloneArgs(`file://${source}`, dest), { token: 'tok_SECRET' });
    expect(readFileSync(join(dest, 'a.txt'), 'utf8')).toBe('two\n');
    expect(readFileSync(join(dest, '.git', 'config'), 'utf8')).not.toContain('tok_SECRET');
    expect((await runGit(['rev-list', '--count', 'HEAD'], { cwd: dest })).stdout.trim()).toBe('1');
  });

  it('resolves remote heads and returns null for unknown refs', async () => {
    const source = makeRepo({ 'a.txt': 'x\n' });
    expect(await remoteHead(`file://${source}`, undefined)).toMatch(/^[0-9a-f]{40}$/);
    expect(await remoteHead(`file://${source}`, 'missing-branch')).toBeNull();
  });

  it('redacts the token from error messages', async () => {
    const run = runGit(['clone', '--', 'file:///nonexistent/tok_SECRET', join(tempDir(), 'x')], { token: 'tok_SECRET' });
    await expect(run).rejects.toSatisfy((e: unknown) => e instanceof TracelyError && !e.message.includes('tok_SECRET'));
  });
});

describe('git error wording', () => {
  it('never surfaces git stderr for auth failures, which can contain usernames or emails', async () => {
    const run = runGit(['ls-remote', '--', 'https://someone%40example.com@127.0.0.1:1/r.git'], { timeoutMs: 10_000 });
    await expect(run).rejects.toSatisfy((e: unknown) => e instanceof TracelyError && !e.message.includes('example.com'));
  });
});
