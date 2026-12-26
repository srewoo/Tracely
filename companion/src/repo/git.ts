import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { TracelyError, type ErrorCode } from '@tracely/shared';
import { redact } from '../log';
import { which } from '../exec-env';
import { tracelyHome } from '../paths';
import { buildGitArgs, gitEnv, offlineEnv } from './git-args';
import { assertSafeRepoConfig } from './repo-config';
import { auth } from './url';

export { buildGitArgs, gitEnv };

export interface GitOptions {
  readonly cwd?: string;
  readonly token?: string;
  /** The only host the token may be sent to (see auth() in url.ts). Without it the token is not passed on. */
  readonly tokenHost?: string;
  readonly timeoutMs?: number;
  readonly okCodes?: readonly number[];
  /** Kills git when aborted. Only for network operations: local restores must always finish. */
  readonly signal?: AbortSignal | undefined;
}

export interface GitResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export function classifyGitError(stderr: string): ErrorCode {
  const s = stderr.toLowerCase();
  if (/authentication failed|could not read (username|password)|permission denied|returned error: 40[13]|terminal prompts disabled/.test(s)) return 'CLONE_AUTH';
  if (/repository not found|' not found|does not appear to be a git repository|couldn't find remote ref|remote branch .* not found/.test(s)) return 'CLONE_NOT_FOUND';
  if (/no space left/.test(s)) return 'DISK';
  if (/could not resolve host|unable to access|connection (refused|timed out)|network is unreachable|early eof/.test(s)) return 'CLONE_NETWORK';
  if (/not a git repository/.test(s)) return 'NOT_A_REPO';
  return 'INTERNAL';
}

function summary(stderr: string): string | undefined {
  const lines = stderr.split('\n').map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => l.startsWith('fatal:')) ?? lines[0];
  return line ? line.replace(/^fatal:\s*/, '').slice(0, 300) : undefined;
}

/** Where git runs when there is no repository yet (clone, ls-remote): no repository's config applies. */
async function outsideAnyRepo(): Promise<{ cwd: string; env: NodeJS.ProcessEnv }> {
  const cwd = tracelyHome();
  await mkdir(cwd, { recursive: true, mode: 0o700 });
  return { cwd, env: { GIT_CEILING_DIRECTORIES: dirname(cwd) } };
}

export async function runGit(args: readonly string[], opts: GitOptions = {}): Promise<GitResult> {
  if (opts.cwd) await assertSafeRepoConfig(opts.cwd);
  const bin = which('git');
  if (!bin) throw new TracelyError('INTERNAL', 'git was not found on PATH.');
  const place = opts.cwd ? { cwd: opts.cwd, env: {} } : await outsideAnyRepo();
  const env = { ...gitEnv(opts.token, opts.tokenHost), ...offlineEnv(args), ...place.env };
  return spawnGit(bin, args, { ...opts, cwd: place.cwd }, env);
}

function spawnGit(bin: string, args: readonly string[], opts: GitOptions, env: NodeJS.ProcessEnv): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, buildGitArgs(args, opts.token), { cwd: opts.cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs ?? 120_000);
    let aborted = false;
    const onAbort = (): void => { aborted = true; child.kill('SIGKILL'); };
    if (opts.signal?.aborted) onAbort();
    else opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString(); });
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString(); });
    child.on('error', (err) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      reject(new TracelyError('INTERNAL', `git could not start: ${err.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      if (aborted) { reject(new TracelyError('CANCELLED')); return; }
      const clean = redact(stderr, opts.token ? [opts.token] : []);
      const exit = code ?? -1;
      if (exit === 0 || opts.okCodes?.includes(exit)) resolve({ code: exit, stdout, stderr: clean });
      else {
        // Known failures get our own wording: git's text can include usernames or emails from the user's config.
        const errorCode = classifyGitError(clean);
        reject(new TracelyError(errorCode, errorCode === 'INTERNAL' || errorCode === 'NOT_A_REPO' ? summary(clean) : undefined));
      }
    });
  });
}

export function cloneArgs(url: string, dir: string, ref?: string): string[] {
  const branch = ref ? ['--branch', ref] : [];
  return ['clone', '--depth', '1', '--single-branch', ...branch, '--no-recurse-submodules', '--', url, dir];
}

/** The commit a remote ref points to (peeled for annotated tags), or null if the ref doesn't exist. */
export async function remoteHead(url: string, ref: string | undefined, token?: string): Promise<string | null> {
  const { stdout } = await runGit(['ls-remote', '--', url, ref ?? 'HEAD'], { ...auth(url, token), timeoutMs: 30_000 });
  const rows = stdout.split('\n').filter(Boolean).map((line) => line.split('\t'));
  const peeled = rows.find(([, name]) => name?.endsWith('^{}'));
  return (peeled ?? rows[0])?.[0] ?? null;
}
