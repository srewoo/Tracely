import { existsSync } from 'node:fs';
import { posix } from 'node:path';
import type { Sandbox } from '@tracely/shared';
import { sandboxPolicy, type PolicyContext } from './sandbox-policy';
import { bwrapArgs, sandboxExecProfile } from './sandbox-profile';

const SANDBOX_EXEC = '/usr/bin/sandbox-exec';

export interface SandboxTool { readonly kind: Sandbox['kind']; readonly bin: string }

export function findSandbox(platform: NodeJS.Platform = process.platform, path = process.env.PATH ?? '', exists: (p: string) => boolean = existsSync): SandboxTool {
  if (platform === 'darwin' && exists(SANDBOX_EXEC)) return { kind: 'sandbox-exec', bin: SANDBOX_EXEC };
  if (platform === 'linux') {
    // Relative PATH entries would let the repository supply its own "bwrap".
    const bin = path.split(':').filter((d) => posix.isAbsolute(d)).map((d) => posix.join(d, 'bwrap')).find(exists);
    if (bin) return { kind: 'bwrap', bin };
  }
  return { kind: 'none', bin: '' };
}

/** What a run will do. Without a sandbox the test has the network, whatever was asked. */
export const describeSandbox = (tool: SandboxTool, allowNetwork: boolean): Sandbox => ({ kind: tool.kind, network: tool.kind === 'none' || allowNetwork });

export interface Command { readonly file: string; readonly args: readonly string[] }

/** The same command run through the sandbox, as an argument array (no shell). */
export function sandboxed(tool: SandboxTool, command: Command, repoRoot: string, allowNetwork: boolean, context: PolicyContext): Command {
  if (tool.kind === 'none') return command;
  const policy = sandboxPolicy(repoRoot, context);
  const wrap = tool.kind === 'sandbox-exec' ? ['-p', sandboxExecProfile(policy, allowNetwork)] : [...bwrapArgs(policy, allowNetwork), '--'];
  return { file: tool.bin, args: [...wrap, command.file, ...command.args] };
}

export const SANDBOX_HINT = '[Tracely: the test sandbox may have blocked this run.';
const BLOCKED = /\bEPERM\b|\bEACCES\b|\bEROFS\b|operation not permitted|permission denied|read-only file system|\bENETUNREACH\b|network is unreachable|\bENOTFOUND\b|\bEAI_AGAIN\b|could not resolve host|temporary failure in name resolution/i;
const LAUNCH_FAILED = /^(sandbox-exec|bwrap): /m;

/** The sandbox tool itself could not start the command, so no test ran. */
export const launchFailed = (sandbox: Sandbox, output: string): boolean => sandbox.kind !== 'none' && LAUNCH_FAILED.test(output);

/** One line added to a failed sandboxed run that looks like the sandbox's doing. Never a retry. */
export function sandboxHint(sandbox: Sandbox, output: string): string {
  if (sandbox.kind === 'none' || !(BLOCKED.test(output.slice(-8000)) || launchFailed(sandbox, output))) return '';
  return `\n${SANDBOX_HINT}${sandbox.network ? '' : ' You can allow network access and run it again.'}]`;
}
