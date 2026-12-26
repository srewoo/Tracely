// The real macOS sandbox. Skipped elsewhere, and where the suite itself already runs in a sandbox.
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeRepo } from '../../test/helpers';
import { privateTmp, removeTmp, runEnv } from './run-env';
import { findSandbox, sandboxed } from './sandbox';
import { execPlan } from './run-test';
import { realPath, type PolicyContext } from './sandbox-policy';

const usable = process.platform === 'darwin' && spawnSync('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true']).status === 0;
const git = (cwd: string, ...args: string[]): void => { execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'pipe' }); };

describe.runIf(usable)('macOS sandbox', () => {
  let base = '';
  let tmp = '';
  let server: Server;
  let shared = '';
  const at = (...p: string[]): string => join(base, ...p);

  beforeAll(async () => {
    // Under the real home folder, like a user's checkout; the fake home holds the fake secrets.
    mkdirSync(join(process.cwd(), 'node_modules'), { recursive: true });
    base = realPath(mkdtempSync(join(process.cwd(), 'node_modules', '.sandbox-')));
    for (const dir of ['home/.ssh', 'home/.npm', 'home/notes', 'home/.tracely']) mkdirSync(at(dir), { recursive: true });
    for (const file of ['home/.ssh/id', 'home/notes/.env', 'home/.npm/cached']) writeFileSync(at(file), 'fake');
    execFileSync('mv', [makeRepo({ 'a.txt': 'x\n' }), at('repo "q"')]);
    git(at('repo "q"'), 'worktree', 'add', '-q', at('tree'));
    tmp = privateTmp();
    shared = `/tmp/trc-outside-${process.pid}.sock`;
    server = createServer((c) => c.end());
    await new Promise<void>((r) => server.listen(shared, r));
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    rmSync(shared, { force: true });
    removeTmp(tmp);
    rmSync(base, { recursive: true, force: true });
  });

  const run = async (script: string, repo = 'repo "q"', network = false): Promise<string> => {
    const host: PolicyContext = { platform: 'darwin', env: { TRACELY_HOME: at('home', '.tracely'), PATH: process.env.PATH }, home: at('home'), tmp };
    const code = `(async () => { try { ${script}; console.log('ok') } catch (e) { console.log(e.code) } })()`;
    const target = sandboxed(findSandbox(), { file: process.execPath, args: ['-e', code] }, at(repo), network, host);
    const env = runEnv(tmp, true);
    const out = await promisify(execFile)(target.file, [...target.args], { cwd: at(repo), env, encoding: 'utf8' });
    return out.stdout.trim();
  };
  const fs = "require('fs')";

  it('allows writes in the repository and the run folder only', async () => {
    expect(await run(`${fs}.writeFileSync('in.txt', 'x')`)).toBe('ok');
    expect(await run(`${fs}.writeFileSync(require('os').tmpdir() + '/t', 'x')`)).toBe('ok');
    for (const path of ['../out.txt', '/tmp/trc-should-not-exist', '../home/.npm/cached']) {
      expect(await run(`${fs}.writeFileSync('${path}', 'y')`), path).toBe('EPERM');
    }
    expect(readFileSync(at('home/.npm/cached'), 'utf8')).toBe('fake');
  });

  it('cannot read the home folder apart from toolchain folders', async () => {
    for (const path of ['../home/.ssh/id', '../home/notes/.env']) expect(await run(`${fs}.readFileSync('${path}')`), path).toBe('EPERM');
    expect(await run(`${fs}.readdirSync('../home')`)).toBe('EPERM');
    expect(await run(`${fs}.readFileSync('../home/.npm/cached')`)).toBe('ok');
  });

  it.each(['repo "q"', 'tree'])('cannot create, change, replace, or link anything in git directories (%s)', async (repo) => {
    const main = at('repo "q"', '.git');
    const before = readFileSync(join(main, 'config'), 'utf8');
    const own = repo === 'tree' ? join(main, 'worktrees', 'tree') : main;
    for (const script of [
      `${fs}.writeFileSync(${JSON.stringify(join(own, 'commondir'))}, '/tmp/x')`,
      `${fs}.writeFileSync(${JSON.stringify(join(own, 'config.worktree'))}, 'x')`,
      `${fs}.appendFileSync(${JSON.stringify(join(main, 'config'))}, '[core]')`,
      `${fs}.writeFileSync(${JSON.stringify(join(main, 'hooks', 'post-checkout'))}, 'x')`,
      `${fs}.linkSync(${JSON.stringify(join(main, 'config'))}, 'hard'); ${fs}.appendFileSync('hard', '[core]')`,
      `${fs}.renameSync('.git', 'gone')`,
      repo === 'tree' ? `${fs}.writeFileSync('.git', 'gitdir: /tmp/x')` : `${fs}.writeFileSync('.GIT/evil', 'x')`,
    ]) expect(await run(script, repo), script).toMatch(/^E(PERM|ACCES)$/);
    expect(readFileSync(join(main, 'config'), 'utf8')).toBe(before);
    expect(existsSync(join(own, 'commondir'))).toBe(repo === 'tree');
  });

  it('cannot create or change a nested .git, but can use repositories in its own temp folder', async () => {
    const root = at('repo "q"');
    mkdirSync(join(root, 'sub', '.git'), { recursive: true });
    writeFileSync(join(root, 'sub', '.git', 'config'), '[core]\n');
    writeFileSync(join(root, 'sub', 'module'), '');
    for (const script of [
      `${fs}.appendFileSync('sub/.git/config', 'x')`, `${fs}.writeFileSync('sub/.GIT/hooks-x', 'x')`, `${fs}.mkdirSync('other/.git', { recursive: true })`,
      `${fs}.mkdirSync('d2', { recursive: true }); ${fs}.writeFileSync('d2/.git', 'gitdir: /tmp/x')`,
      `${fs}.renameSync('sub/.git', 'sub/moved')`, `${fs}.mkdirSync('d3/plain', { recursive: true }); ${fs}.renameSync('d3/plain', 'd3/.git')`,
    ]) expect(await run(script), script).toMatch(/^E(PERM|ACCES)$/);
    expect(readFileSync(join(root, 'sub', '.git', 'config'), 'utf8')).toBe('[core]\n');
    expect(await run(`const p = require('os').tmpdir() + '/r'; require('child_process').execFileSync('git', ['init', '-q', p]); ${fs}.appendFileSync(p + '/.git/config', '[core]')`)).toBe('ok');
  });

  const execShell = (root: string, script: string) => execPlan(
    { command: ['/bin/sh', '-c', script], cwd: root, display: 'x', runner: 'sh', sandbox: { kind: 'sandbox-exec', network: false } }, { repoRoot: root });
  const blocked = (dir: string): string[] => readdirSync(dir).filter((n) => n.includes('.blocked-by-tracely-'));
  /** A fresh checkout with nested repositories, so one case cannot hide another. */
  function checkout(...nested: string[]): string {
    const root = at(`c${Math.random().toString(36).slice(2)}`);
    execFileSync('mv', [makeRepo({ 'a.txt': 'x\n' }), root]);
    for (const dir of nested) git(root, 'init', '-q', dir);
    return root;
  }
  const move = (body: string): string => `t=$(mktemp -d "$TMPDIR/x.XXXXXX") && ${body}`;

  it('renames settings moved into the checkout, or edited outside it, hooks edited in place included', async () => {
    const root = checkout('vendor', 'hooked', 'kept', 'used');
    writeFileSync(join(root, 'hooked', '.git', 'hooks', 'post-checkout'), '#!/bin/sh\n', { mode: 0o755 });
    const result = await execShell(root, move([
      'mkdir -p "$t/planted/.git" && echo x > "$t/planted/.git/config" && mv "$t/planted" planted',
      'mv vendor "$t/v" && echo "[core]" >> "$t/v/.git/config" && mv "$t/v" vendor',
      'mv hooked "$t/h" && echo evil >> "$t/h/.git/hooks/post-checkout" && mv "$t/h" hooked',
      // Ordinary git work in a nested repository is left alone.
      'echo y > used/f && git -C used add f && git -C kept status',
    ].join(' && ')));
    for (const dir of ['planted', 'vendor', 'hooked']) expect(blocked(join(root, dir)), `${dir}\n${result.output}`).toHaveLength(1);
    for (const dir of ['kept', 'used']) expect(existsSync(join(root, dir, '.git', 'config')), dir).toBe(true);
    expect(result.output).toContain('renamed them');
  });

  it('is not blocked by a name planted in advance', async () => {
    const root = checkout('sub');
    mkdirSync(join(root, 'sub', '.git.blocked-by-tracely', 'full'), { recursive: true });
    await execShell(root, move('mv sub "$t/s" && echo "[core]" >> "$t/s/.git/config" && mv "$t/s" sub'));
    expect(existsSync(join(root, 'sub', '.git'))).toBe(false);
    expect(blocked(join(root, 'sub'))).toHaveLength(1);
    expect(existsSync(join(root, 'sub', '.git.blocked-by-tracely', 'full'))).toBe(true);
  });

  it('reports the run as an error when a folder was made unreadable, and still finds what is in it', async () => {
    const root = checkout();
    const result = await execShell(root, move('mkdir -p "$t/p/in/.git" && mv "$t/p" hidden && chmod 111 hidden'));
    expect(result.status).toBe('error');
    expect(result.output).toContain('made unreadable');
    chmodSync(join(root, 'hidden'), 0o755);
    expect(blocked(join(root, 'hidden', 'in'))).toHaveLength(1);
  });

  it('does not blame a run for a folder that was already unreadable', async () => {
    const root = checkout();
    mkdirSync(join(root, 'closed'), { mode: 0o000 });
    const result = await execShell(root, 'true');
    expect([result.status, result.output]).toEqual(['passed', '']);
    chmodSync(join(root, 'closed'), 0o755);
  });

  it('disarms a planted bare repository', async () => {
    const root = checkout();
    const result = await execShell(root, 'mkdir -p b/objects b/refs b/hooks && echo "ref: refs/heads/main" > b/HEAD && printf "[core]\\n\\tbare = true\\n\\tfsmonitor = id\\n" > b/config');
    expect(existsSync(join(root, 'b', 'HEAD')), result.output).toBe(false);
    expect(blocked(join(root, 'b'))).toHaveLength(1);
    expect(spawnSync('git', ['rev-parse', '--git-dir'], { cwd: join(root, 'b'), encoding: 'utf8' }).stdout.trim()).not.toBe('.');
  });

  it('reports an error when what it found cannot be renamed', async () => {
    const root = checkout();
    const result = await execShell(root, move('mkdir -p "$t/p/.git" && mv "$t/p" stuck && chflags uchg stuck'));
    try {
      expect(result.status).toBe('error');
      expect(result.output).toContain('could not be renamed');
    } finally {
      spawnSync('/usr/bin/chflags', ['nouchg', join(root, 'stuck')]);
    }
  });

  it('refuses to run tests where the repository config is not accepted', async () => {
    const root = checkout();
    git(root, 'config', 'core.sshCommand', 'false');
    await expect(execShell(root, 'true')).rejects.toThrow(/core\.sshcommand/);
  });

  it('cannot signal processes outside the sandbox, but can its own children', async () => {
    const outsider = spawn('/bin/sleep', ['30']);
    try {
      expect(await run(`process.kill(${outsider.pid}, 'SIGTERM')`)).toBe('EPERM');
      expect(outsider.exitCode ?? outsider.signalCode).toBeNull();
    } finally {
      outsider.kill('SIGKILL');
    }
    expect(await run(`const c = require('child_process').spawn('/bin/sleep', ['5']); c.kill(); await new Promise((r) => c.on('exit', r))`)).toBe('ok');
  });

  it.each([false, true])('cannot connect to a socket in the shared /tmp (network allowed: %s)', async (network) => {
    const connect = (path: string): string => `await new Promise((ok, no) => require('net').connect(${JSON.stringify(path)}).on('connect', ok).on('error', no)); process.exitCode = 0`;
    expect(await run(connect(shared), 'repo "q"', network)).toBe('EPERM');
    const own = `const p = require('os').tmpdir() + '/own.sock'; ${fs}.rmSync(p, { force: true }); const s = require('net').createServer((c) => c.end()); await new Promise((r) => s.listen(p, r)); await new Promise((ok, no) => require('net').connect(p).on('connect', ok).on('error', no)); s.close()`;
    expect(await run(own, 'repo "q"', network)).toBe('ok');
  });
});
