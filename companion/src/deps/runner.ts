import { execFile } from 'node:child_process';
import { TracelyError } from '@tracely/shared';
import { currentSignal, isCancelled } from '../cancel';
import { toolEnv, which } from '../exec-env';
import { assertSafeRepoConfig } from '../repo/repo-config';

export interface RunResult {
  /** null when the process was killed (timeout). */
  readonly code: number | null;
  readonly stdout: string;
  /** The executable is not installed. */
  readonly missing: boolean;
}
export type ToolRunner = (cmd: string, args: readonly string[], cwd: string, timeoutMs: number) => Promise<RunResult>;

export const defaultRunner: ToolRunner = async (cmd, args, cwd, timeoutMs) => {
  const bin = which(cmd);
  if (!bin) return { code: null, stdout: '', missing: true };
  // These tools may run git in the repository themselves.
  await assertSafeRepoConfig(cwd);
  return execTool(bin, args, cwd, timeoutMs);
};

const execTool = (cmd: string, args: readonly string[], cwd: string, timeoutMs: number): Promise<RunResult> => new Promise((resolve, reject) => {
  const signal = currentSignal();
  execFile(cmd, [...args], { cwd, timeout: timeoutMs, maxBuffer: 200 * 1024 * 1024, ...(signal ? { signal } : {}), env: toolEnv() }, (err, stdout) => {
    if (isCancelled()) { reject(new TracelyError('CANCELLED')); return; }
    const e = err as (NodeJS.ErrnoException & { code?: string | number }) | null;
    resolve({
      code: e ? (typeof e.code === 'number' ? e.code : null) : 0,
      stdout: String(stdout),
      missing: e?.code === 'ENOENT',
    });
  });
});
