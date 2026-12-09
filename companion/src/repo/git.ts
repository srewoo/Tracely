import { spawn } from 'node:child_process';
import { TracelyError, type ErrorCode } from '@tracely/shared';
import { redact } from '../log';
import { paths } from '../paths';

export interface GitOptions {
  readonly cwd?: string;
  readonly token?: string;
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

export function buildGitArgs(args: readonly string[], token?: string): string[] {
  const credential = token ? ['-c', 'credential.helper='] : [];
  return ['-c', 'core.hooksPath=/dev/null', ...credential, ...args];
}

export function gitEnv(token?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1' };
  delete env.TRACELY_GIT_TOKEN;
  if (token) {
    env.GIT_ASKPASS = paths.askpass();
    env.TRACELY_GIT_TOKEN = token;
  }
  return env;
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

export function runGit(args: readonly string[], opts: GitOptions = {}): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', buildGitArgs(args, opts.token), {
      cwd: opts.cwd,
      env: gitEnv(opts.token),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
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
  const { stdout } = await runGit(['ls-remote', '--', url, ref ?? 'HEAD'], { token, timeoutMs: 30_000 });
  const rows = stdout.split('\n').filter(Boolean).map((line) => line.split('\t'));
  const peeled = rows.find(([, name]) => name?.endsWith('^{}'));
  return (peeled ?? rows[0])?.[0] ?? null;
}
