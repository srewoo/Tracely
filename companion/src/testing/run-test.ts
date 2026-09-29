import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { win32 } from 'node:path';
import { TracelyError, type Finding, type TestPlan, type TestResult } from '@tracely/shared';
import { redactSecretText } from '../investigate/secrets';
import { redact } from '../log';
import { getRun, saveRun } from '../store/runs';

const TIMEOUT_MS = 5 * 60_000;
const MAX_OUTPUT = 64 * 1024;

// Tests run repository code, so they get only what toolchains need to start: no API keys,
// cloud credentials, or Tracely settings from the companion's environment.
const KEEP = /^(PATH|PATHEXT|HOME|USER|USERNAME|LOGNAME|SHELL|TMPDIR|TEMP|TMP|LANG|LC_[A-Z]+|TZ|TERM|SystemRoot|SystemDrive|windir|ComSpec|APPDATA|LOCALAPPDATA|USERPROFILE|ProgramData|ProgramFiles(\(x86\))?|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|JAVA_HOME|MAVEN_HOME|M2_HOME|GRADLE_USER_HOME|GOPATH|GOROOT|GOCACHE|GOMODCACHE|GOFLAGS|NVM_DIR|NODE_PATH|PYENV_ROOT|VIRTUAL_ENV|CONDA_PREFIX|PYTHONPATH|RBENV_ROOT|GEM_HOME|GEM_PATH|BUNDLE_PATH|BUNDLE_GEMFILE|CARGO_HOME|RUSTUP_HOME|DOTNET_ROOT|COMPOSER_HOME)$/;
const SECRET_NAME = /(TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|CREDENTIAL|PRIVATE)/i;

export function testEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(source)) if (v !== undefined && KEEP.test(k) && !SECRET_NAME.test(k)) env[k] = v;
  return { ...env, CI: '1', FORCE_COLOR: '0' };
}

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
  const bases = win32.isAbsolute(cmd) ? [cmd] : /[\\/]/.test(cmd) ? [win32.join(cwd, cmd)] : (env.PATH ?? env.Path ?? '').split(win32.delimiter).filter(Boolean).map((d) => win32.join(d, cmd));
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

/** Runs the planned command with no shell. Only reached after the user confirmed the exact command. */
export function execPlan(plan: TestPlan): Promise<TestResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    let output = '';
    const append = (d: Buffer): void => { output = (output + d.toString()).slice(-MAX_OUTPUT); };
    const env = testEnv();
    let target: SpawnTarget;
    try {
      const [cmd = 'false', ...args] = plan.command;
      target = process.platform === 'win32' ? windowsSpawn(plan.command, plan.cwd, env) : { file: cmd, args };
    } catch (err) {
      resolve({ status: 'error', exitCode: null, output: err instanceof Error ? err.message : String(err), durationMs: 0, command: plan.display, cwd: plan.cwd });
      return;
    }
    const child = spawn(target.file, target.args, { cwd: plan.cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsVerbatimArguments: target.verbatim === true });
    const timer = setTimeout(() => { output += '\n[Tracely stopped the test after 5 minutes]'; child.kill('SIGKILL'); }, TIMEOUT_MS);
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    const done = (status: TestResult['status'], exitCode: number | null): void => {
      clearTimeout(timer);
      resolve({ status, exitCode, output: redact(redactSecretText(output).text), durationMs: Date.now() - started, command: plan.display, cwd: plan.cwd });
    };
    child.on('error', (err) => { output += `\n${err.message}`; done('error', null); });
    child.on('close', (code) => done(code === 0 ? 'passed' : code === null ? 'error' : 'failed', code));
  });
}

function withResult(f: Finding, file: string, result: TestResult): Finding {
  const tests = [{ file, command: result.command, status: result.status, ranAt: new Date().toISOString() }, ...(f.tests ?? [])].slice(0, 10);
  if (result.status !== 'failed') return { ...f, tests };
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
