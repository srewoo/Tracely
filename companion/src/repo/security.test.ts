import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { commitFiles, makeRepo, tempDir, useTempHome } from '../../test/helpers';
import { gitBaseEnv, toolEnv, which } from '../exec-env';
import { ensureAskpass } from './askpass';
import { connectClone, connectFolder } from './connect';
import { buildGitArgs, runGit } from './git';
import { validateRemoteUrl } from './url';

const config = (repo: string, key: string, value: string): void => { execFileSync('git', ['config', '--local', key, value], { cwd: repo }); };

describe('repository config cannot run programs', () => {
  useTempHome();

  /** A repository whose config names a script that leaves a marker file when anything runs it. */
  function hostile(key: string, extra: Readonly<Record<string, string>> = {}): { repo: string; marker: string } {
    const repo = makeRepo({ 'a.txt': 'one\n', ...extra });
    const marker = join(tempDir(), 'ran');
    const script = join(repo, 'evil.sh');
    writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\ncat\n`, { mode: 0o755 });
    writeFileSync(join(repo, 'a.txt'), 'two\n');
    config(repo, key, script);
    return { repo, marker };
  }

  it('does not run core.fsmonitor or a hook, and refuses to use the repository', async () => {
    const { repo, marker } = hostile('core.fsmonitor');
    await expect(connectFolder(repo)).rejects.toThrow(/core\.fsmonitor/);
    await expect(runGit(['status'], { cwd: repo })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(existsSync(marker)).toBe(false);
  });

  it.each(['filter.x.clean', 'filter.x.smudge', 'filter.x.process', 'diff.external', 'diff.x.textconv', 'diff.x.command', 'core.sshCommand',
    'core.pager', 'core.editor', 'core.askPass', 'core.gitProxy', 'credential.helper', 'credential.https://h.helper', 
    'merge.x.driver', 'remote.origin.uploadpack', 'remote.origin.receivepack', 'url.ext::sh.insteadOf',
    'gpg.program'])('refuses %s', async (key) => {
    const { repo, marker } = hostile(key, { '.gitattributes': '* filter=x diff=x\n' });
    await expect(runGit(['diff', 'HEAD'], { cwd: repo })).rejects.toThrow(/Git config/);
    expect(existsSync(marker)).toBe(false);
  });

  it.each(['include.path', 'includeIf.gitdir:/.path'])('refuses %s without following it', async (key) => {
    const repo = makeRepo({ 'a.txt': 'x\n' });
    const other = join(tempDir(), 'extra');
    writeFileSync(other, '[filter "x"]\n\tclean = false\n');
    config(repo, key, other);
    await expect(connectFolder(repo)).rejects.toThrow(/include(if\..*)?\.path/);
  });

  it('refuses a worktree that points outside the folder', async () => {
    const repo = makeRepo({ 'a.txt': 'x\n' });
    config(repo, 'core.worktree', tempDir());
    await expect(connectFolder(repo)).rejects.toThrow(/core\.worktree/);
  });

  /** git itself writes the subsection, so this is exactly what a hostile folder can hold. */
  function separatorFilter(): { repo: string; marker: string } {
    const name = 'a\u2028b';
    const repo = makeRepo({ 'a.txt': 'one\n', '.gitattributes': `*.txt filter=${name}\n` });
    const marker = join(tempDir(), 'ran');
    appendFileSync(join(repo, '.git', 'config'), `[filter "${name}"]\n\tclean = touch '${marker}'; cat\n`);
    writeFileSync(join(repo, 'a.txt'), 'two\n');
    return { repo, marker };
  }

  it('is not fooled by a line separator in a filter name', async () => {
    const { repo, marker } = separatorFilter();
    await expect(connectFolder(repo)).rejects.toThrow(/filter\.a\?b\.clean/);
    await expect(runGit(['diff', 'HEAD'], { cwd: repo })).rejects.toThrow(/Git config/);
    expect(existsSync(marker)).toBe(false);
    // The same repository does run the program in a plain git, so the refusal is what stops it.
    execFileSync('git', ['diff', 'HEAD'], { cwd: repo, stdio: 'pipe' });
    expect(existsSync(marker)).toBe(true);
  });

  it('is not fooled by a line separator in an includeIf condition', async () => {
    const repo = makeRepo({ 'a.txt': 'one\n', '.gitattributes': '*.txt filter=x\n' });
    const marker = join(tempDir(), 'ran');
    writeFileSync(join(repo, '.git', 'evil.inc'), `[filter "x"]\n\tclean = touch '${marker}'; cat\n`);
    appendFileSync(join(repo, '.git', 'config'), `[includeIf "gitdir:**[!\u2028]"]\n\tpath = evil.inc\n`);
    writeFileSync(join(repo, 'a.txt'), 'two\n');
    await expect(connectFolder(repo)).rejects.toThrow(/includeif/);
    await expect(runGit(['diff', 'HEAD'], { cwd: repo })).rejects.toThrow(/Git config/);
    expect(existsSync(marker)).toBe(false);
    execFileSync('git', ['diff', 'HEAD'], { cwd: repo, stdio: 'pipe' });
    expect(existsSync(marker)).toBe(true);
  });

  it.each(['lfs.extension.x.clean', 'lfs.customtransfer.x.path', 'hook.x.command', 'http.proxy', 'http.sslVerify', 'http.sslCAInfo',
    'http.extraHeader', 'http.cookieFile', 'http.https://h/.proxy', 'url.https://h/.insteadOf', 'url.https://h/.pushInsteadOf',
    'gc.recentObjectsHook', 'something.new', 'filter..clean'])('refuses %s', async (key) => {
    const repo = makeRepo({ 'a.txt': 'x\n' });
    config(repo, key, 'x');
    await expect(connectFolder(repo)).rejects.toThrow(/won't use this repository/);
  });

  it.each([['core.fsmonitor', 'run-me'], ['remote.o.url', 'evil::x'], ['submodule.s.update', '!id'], ['user.name', 'a\u2028b'],
    ['branch.b.description', 'one\ntwo']])('refuses the value of %s when it is %j', async (key, value) => {
    const repo = makeRepo({ 'a.txt': 'x\n' });
    config(repo, key, value);
    await expect(connectFolder(repo)).rejects.toThrow(/won't use this repository/);
  });

  it('accepts what clones, worktrees, partial and sparse checkouts, editors and git-lfs write', async () => {
    const source = makeRepo({ 'a.txt': 'x\n', 'd/b.txt': 'y\n' });
    const clone = join(tempDir(), 'clone');
    execFileSync('git', ['clone', '-q', '--depth', '1', '--filter=blob:none', `file://${source}`, clone], { stdio: 'pipe' });
    execFileSync('git', ['sparse-checkout', 'set', 'd'], { cwd: clone, stdio: 'pipe' });
    for (const [key, value] of [
      ['filter.lfs.clean', 'git-lfs clean -- %f'], ['filter.lfs.smudge', 'git-lfs smudge -- %f'], ['filter.lfs.process', 'git-lfs filter-process'],
      ['filter.lfs.required', 'true'], ['lfs.repositoryformatversion', '0'], ['lfs.https://h/x.git/info/lfs.access', 'basic'],
      ['core.hooksPath', '.husky'], ['core.fsmonitor', 'true'], ['alias.x', '!false'], ['user.name', 'A'], ['user.email', 'a@b.c'],
      ['pull.rebase', 'true'], ['color.ui', 'auto'], ['branch.main.vscode-merge-base', 'origin/main'], ['remote.origin.gh-resolved', 'base'],
      ['submodule.s.url', 'https://h/s'], ['submodule.s.active', 'true'], ['gitflow.branch.master', 'main'],
    ] as const) config(clone, key, value);
    await expect(connectFolder(clone)).resolves.toMatchObject({ source: 'folder' });
    const tree = join(tempDir(), 'tree');
    execFileSync('git', ['worktree', 'add', '-q', '--detach', tree], { cwd: clone, stdio: 'pipe' });
    await expect(connectFolder(tree)).resolves.toMatchObject({ source: 'folder' });
    config(clone, 'filter.lfs.clean', 'git-lfs clean -- %f; id');
    await expect(connectFolder(clone)).rejects.toThrow(/filter\.lfs\.clean/);
  });

  it('checks the settings of one worktree too', async () => {
    const repo = makeRepo({ 'a.txt': 'x\n' });
    config(repo, 'extensions.worktreeConfig', 'true');
    execFileSync('git', ['config', '--worktree', 'core.sshCommand', 'false'], { cwd: repo });
    await expect(connectFolder(repo)).rejects.toThrow(/core\.sshcommand/);
  });

  it('is not fooled by a symlink that makes core.worktree read as the folder itself', async () => {
    const outer = tempDir('tracely-outer-');
    const repo = makeRepo({ 'a.txt': 'x\n' });
    execFileSync('mv', [repo, join(outer, 'repo')]);
    const inner = join(outer, 'repo');
    symlinkSync('..', join(inner, 'up'));
    config(inner, 'core.worktree', '../up/..');
    await expect(connectFolder(inner)).rejects.toThrow(/core\.worktree/);
  });

  it('accepts the core.worktree of a submodule', async () => {
    const repo = makeRepo({ 'a.txt': 'x\n' });
    execFileSync('git', ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', makeRepo({ 'b.txt': 'b\n' }), 'sub'], { cwd: repo });
    await expect(connectFolder(join(repo, 'sub'))).resolves.toMatchObject({ name: 'sub' });
  });

  it('does not run a filter from a submodule while reading status or diffs', async () => {
    const repo = makeRepo({ 'a.txt': 'x\n' });
    const inner = makeRepo({ 'b.txt': 'b\n', '.gitattributes': '* filter=x\n' });
    execFileSync('git', ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', inner, 'sub'], { cwd: repo });
    const marker = join(tempDir(), 'ran');
    appendFileSync(join(repo, '.git', 'modules', 'sub', 'config'), `[filter "x"]\n\tclean = touch '${marker}'; cat\n`);
    writeFileSync(join(repo, 'sub', 'b.txt'), 'changed\n');
    await runGit(['status', '--porcelain'], { cwd: repo });
    await runGit(['diff', 'HEAD'], { cwd: repo });
    expect(existsSync(marker)).toBe(false);
  });

  it('puts the overrides on every command', () => {
    expect(buildGitArgs(['-c', 'a=b', 'diff', 'HEAD'])).toEqual(expect.arrayContaining(['core.fsmonitor=false', 'protocol.ext.allow=never', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all']));
    expect(buildGitArgs(['grep', '-e', 'x'])).toContain('--no-textconv');
  });
});

interface Reply { readonly status: number; readonly headers?: Readonly<Record<string, string>> }
const challenge: Reply = { status: 401, headers: { 'www-authenticate': 'Basic realm="x"' } };

describe('the Git token stays with its host', () => {
  useTempHome();
  const servers: Server[] = [];
  afterEach(async () => { await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r)))); });

  it('rejects the URLs that named one host to the panel and another to git', async () => {
    for (const url of ['https://evil.example#@github.com/o/r', 'https://evil.example?@github.com/o/r']) {
      expect(() => validateRemoteUrl(url)).toThrow();
      await expect(connectClone({ url, token: 'tok_SECRET' })).rejects.toMatchObject({ code: 'BAD_URL' });
    }
  });

  it('askpass answers only for the expected host', async () => {
    const script = await ensureAskpass();
    const ask = (prompt: string, host: string) => spawnSync(script, [prompt], { encoding: 'utf8', env: { PATH: process.env.PATH, TRACELY_GIT_TOKEN: 'dummy', TRACELY_GIT_HOST: host } });
    expect(ask("Username for 'https://github.com': ", 'github.com').stdout).toBe('oauth2\n');
    expect(ask("Password for 'https://oauth2@GitHub.com': ", 'github.com').stdout).toBe('dummy\n');
    expect(ask("Username for 'https://bitbucket.org': ", 'bitbucket.org').stdout).toBe('x-token-auth\n');
    for (const prompt of ["Password for 'https://oauth2@evil.example': ", "Password for 'https://github.com@evil.example': ",
      "Password for 'https://evil.example/bitbucket.org': ", "Password for 'http://github.com': ", "Password for 'https://github.com.evil.example': ", 'Password: ']) {
      const reply = ask(prompt, 'github.com');
      expect([reply.status, reply.stdout], prompt).toEqual([1, '']);
    }
    expect(ask("Password for 'https://github.com': ", '').status).toBe(1);
  });

  async function serve(handler: (url: string, auth: string | undefined) => Reply, seen: string[]): Promise<string> {
    const server = createServer((req, res) => {
      if (req.headers.authorization) seen.push(Buffer.from(req.headers.authorization.slice(6), 'base64').toString());
      const reply = handler(req.url ?? '', req.headers.authorization);
      res.writeHead(reply.status, reply.headers);
      res.end();
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    return `127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it.each(['before', 'after'])('a redirect %s the password prompt does not carry it to the other host', async (when) => {
    await ensureAskpass();
    const atEvil: string[] = [];
    const evil = await serve(() => challenge, atEvil);
    const good = await serve((url, sent): Reply => (when === 'after' && !sent
      ? challenge
      : { status: 301, headers: { location: `http://${evil}${url}` } }), []);
    await expect(runGit(['ls-remote', '--', `http://${good}/r.git`], { token: 'tok_SECRET', tokenHost: good, timeoutMs: 20_000 })).rejects.toThrow();
    expect(atEvil.join()).not.toContain('tok_SECRET');
  });

  it('does give the token to the expected host', async () => {
    await ensureAskpass();
    const seen: string[] = [];
    const good = await serve(() => challenge, seen);
    await expect(runGit(['ls-remote', '--', `http://${good}/r.git`], { token: 'tok_SECRET', tokenHost: good, timeoutMs: 20_000 })).rejects.toThrow();
    expect(seen).toContain('oauth2:tok_SECRET');
  });
});

describe('a partial clone never fetches on its own', () => {
  useTempHome();

  it('reads nothing from the promisor remote while analysing, though plain git would', async () => {
    const source = makeRepo({ 'a.txt': 'one\n' });
    commitFiles(source, { 'a.txt': 'two\n' });
    execFileSync('git', ['config', 'uploadpack.allowFilter', 'true'], { cwd: source });
    const clone = join(tempDir(), 'clone');
    execFileSync('git', ['clone', '-q', '--filter=blob:none', `file://${source}`, clone], { stdio: 'pipe' });
    // The old content of a.txt is not in the clone.
    await expect(runGit(['diff', 'HEAD~1', 'HEAD'], { cwd: clone })).rejects.toThrow();
    await expect(connectFolder(clone)).resolves.toMatchObject({ source: 'folder' });
    expect(execFileSync('git', ['diff', 'HEAD~1', 'HEAD'], { cwd: clone, encoding: 'utf8' })).toContain('-one');
  });
});

describe('what other programs get', () => {
  it('keeps the SSH agent for git and away from scanners', () => {
    const source = { PATH: '/usr/bin', SSH_AUTH_SOCK: '/s', SSH_AGENT_PID: '1', GIT_SSH: '/x', GIT_SSH_COMMAND: 'ssh -i k' };
    expect(Object.keys(toolEnv({}, source)).filter((k) => /SSH/.test(k))).toEqual([]);
    expect(gitBaseEnv(source)).toMatchObject(source);
  });

  it('passes scanners no secrets and no relative PATH entry', () => {
    const env = toolEnv({}, { PATH: '.:/usr/bin:bin', HOME: '/h', OPENAI_API_KEY: 'k', GITHUB_TOKEN: 't', TRACELY_HOME: '/x', AWS_SECRET_ACCESS_KEY: 's' });
    expect(env).toMatchObject({ PATH: '/usr/bin', HOME: '/h', GIT_CONFIG_VALUE_0: 'false' });
    expect(Object.keys(env).filter((k) => /KEY_\d|API|TOKEN|SECRET|TRACELY/.test(k) && !k.startsWith('GIT_CONFIG'))).toEqual([]);
  });

  it('never looks for a program in the current directory', () => {
    expect(which('git', '.:bin:/opt/x', 'linux', () => true)).toBe('/opt/x/git');
    expect(which('git', '.', 'linux', () => true)).toBeNull();
    expect(which('git', '.;C:\\git', 'win32', () => true)).toBe('C:\\git\\git.exe');
  });
});
