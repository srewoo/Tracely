import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { win32 } from 'node:path';
import { TracelyError, type Finding, type TestPlan, type TestResult } from '@tracely/shared';
import { redactSecretText } from '../investigate/secrets';
import { redact } from '../log';
import { assertSafeRepoConfig } from '../repo/repo-config';
import { watchNestedGit, type GitCheck } from './nested-git';
import { privateTmp, removeTmp, runEnv } from './run-env';
import { getRun, saveRun } from '../store/runs';
import { SANDBOX_HINT, describeSandbox, findSandbox, launchFailed, sandboxHint, sandboxed } from './sandbox';
import { hostContext } from './sandbox-policy';

export { testEnv } from './run-env';

const TIMEOUT_MS = 5 * 60_000;
const MAX_OUTPUT = 64 * 1024;

// Arguments cmd.exe passes through literally: no & | < > ^ % ! quotes or spaces.
const CMD_SAFE = /^[\w@+=:,./\\~-]+$/;

/**
 * On Windows, npx, npm, mvn and gradlew are .cmd files, which Node only starts through cmd.exe.
 * They go through cmd.exe only when no argument could be read as shell syntax; .exe files start directly.
 */
export interface SpawnTarget { readonly file: string; readonly args: readonly string[]; readonly verbatim?: boolean }

export function windowsSpawn(command: readonly string[], cwd: string, env: NodeJS.ProcessEnv, exists: (p: string) => boolean = existsSync): SpawnTarget {
  const [cmd = '', ...args] = command;
  const exts = (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map((e) => e.toLowerCase());
  const bases = win32.isAbsolute(cmd) ? [cmd] : /[\\/]/.test(cmd) ? [win32.join(cwd, cmd)] : (env.PATH ?? env.Path ?? '').split(win32.delimiter).filter((d) => win32.isAbsolute(d)).map((d) => win32.join(d, cmd));
  const hasExt = /\.[a-z0-9]+$/i.test(cmd);
  const found = bases.flatMap((b) => (hasExt ? [b] : exts.map((e) => b + e))).find((p) => exists(p));
  if (!found) return { file: cmd, args }; // spawn reports "not found" in the output.
  if (!/\.(cmd|bat)$/i.test(found)) return { file: found, args };
  // The tool's own path may hold spaces (C:\\Program Files\\…), so it is quoted; arguments must need no quoting.
  if (/["%!&|<>^]/.test(found) || !args.every((a) => CMD_SAFE.test(a))) {
    throw new TracelyError('BAD_REQUEST', 'This test command has characters that are not safe to pass to cmd.exe. Run it yourself from a terminal.');
  }
  return { file: env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `""${found}" ${args.join(' ')}"`], verbatim: true };
}

export interface ExecOptions {
  /** The checkout the sandbox lets the test write to. */
  readonly repoRoot: string;
  readonly allowNetwork?: boolean;
}

/** The process to start: the planned command (through cmd.exe on Windows), inside the sandbox when there is one. */
function launchTarget(plan: TestPlan, env: NodeJS.ProcessEnv, tmp: string, { repoRoot, allowNetwork = false }: ExecOptions): SpawnTarget {
  if (process.platform === 'win32') return windowsSpawn(plan.command, plan.cwd, env);
  const [cmd = 'false', ...args] = plan.command;
  return sandboxed(findSandbox(), { file: cmd, args }, repoRoot, allowNetwork, hostContext(tmp));
}

/** Says what was renamed; anything left unsafe turns the result into an error. */
function withGitCheck(result: TestResult, check: GitCheck): TestResult {
  const notes = [
    check.renamed.length ? `[Tracely: this test created or changed Git settings inside the repository. Tracely renamed them so nothing reads them; check them before restoring: ${check.renamed.join(', ')}]` : '',
    check.problems.length ? `[Tracely: FAILED SAFETY CHECK. This run left the repository in a state Tracely could not make safe: ${check.problems.join('; ')}]` : '',
  ].filter(Boolean);
  if (notes.length === 0) return result;
  const output = redact(`${result.output}\n${notes.join('\n')}`);
  return { ...result, output, ...(check.problems.length ? { status: 'error' as const } : {}) };
}

/** Runs the planned command with no shell. Only reached after the user confirmed the exact command. */
export async function execPlan(plan: TestPlan, options: ExecOptions): Promise<TestResult> {
  // The sandbox setup asks git about this folder, so the same gate applies as for every other git call.
  await assertSafeRepoConfig(options.repoRoot);
  const sandboxed = findSandbox().kind !== 'none';
  const check = sandboxed ? watchNestedGit(options.repoRoot) : null;
  const result = await runCommand(plan, options);
  return check ? withGitCheck(result, check()) : result;
}

function runCommand(plan: TestPlan, options: ExecOptions): Promise<TestResult> {
  const started = Date.now();
  const tmp = privateTmp();
  const env = runEnv(tmp, findSandbox().kind !== 'none');
  const sandbox = describeSandbox(findSandbox(), options.allowNetwork === true);
  const base = { command: plan.display, cwd: plan.cwd, sandbox };
  return new Promise((resolve) => {
    let output = '';
    const append = (d: Buffer): void => { output = (output + d.toString()).slice(-MAX_OUTPUT); };
    let target: SpawnTarget;
    try {
      target = launchTarget(plan, env, tmp, options);
    } catch (err) {
      removeTmp(tmp);
      resolve({ ...base, status: 'error', exitCode: null, output: err instanceof Error ? err.message : String(err), durationMs: 0 });
      return;
    }
    const child = spawn(target.file, target.args, { cwd: plan.cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsVerbatimArguments: target.verbatim === true });
    const timer = setTimeout(() => { output += '\n[Tracely stopped the test after 5 minutes]'; child.kill('SIGKILL'); }, TIMEOUT_MS);
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    const done = (status: TestResult['status'], exitCode: number | null): void => {
      clearTimeout(timer);
      removeTmp(tmp);
      if (status !== 'passed') output += sandboxHint(sandbox, output);
      resolve({ ...base, status, exitCode, output: redact(redactSecretText(output).text), durationMs: Date.now() - started });
    };
    child.on('error', (err) => { output += `\n${err.message}`; done('error', null); });
    child.on('close', (code) => done(code === 0 ? 'passed' : code === null || launchFailed(sandbox, output) ? 'error' : 'failed', code));
  });
}

function withResult(f: Finding, file: string, result: TestResult): Finding {
  const tests = [{ file, command: result.command, status: result.status, ranAt: new Date().toISOString() }, ...(f.tests ?? [])].slice(0, 10);
  // A failure the sandbox may have caused says nothing about the finding.
  if (result.status !== 'failed' || result.output.includes(SANDBOX_HINT)) return { ...f, tests };
  const tail = result.output.split('\n').filter(Boolean).slice(-12).join('\n');
  return {
    ...f, tests, confidence: 'high',
    confidenceRationale: `The related test ${file} fails. Check that it fails for the reason this finding describes.`,
    evidence: [...f.evidence.filter((e) => !(e.type === 'test' && e.file === file)), { file, startLine: 1, endLine: 1, excerpt: tail, type: 'test' }],
  };
}

/** Records a test result on a finding; a failing related test raises it to high confidence. */
export async function linkResult(runId: string, findingId: string, file: string, result: TestResult): Promise<void> {
  const run = await getRun(runId);
  await saveRun({ ...run, findings: run.findings.map((f) => (f.id === findingId ? withResult(f, file, result) : f)) });
}
