import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NULL_DEVICE } from '../exec-env';
import { log } from '../log';

// Tests run repository code, so they get only what toolchains need to start: no API keys,
// cloud credentials, or Tracely settings from the companion's environment.
const KEEP = /^(PATH|PATHEXT|HOME|USER|USERNAME|LOGNAME|SHELL|TMPDIR|TEMP|TMP|LANG|LC_[A-Z]+|TZ|TERM|SystemRoot|SystemDrive|windir|ComSpec|APPDATA|LOCALAPPDATA|USERPROFILE|ProgramData|ProgramFiles(\(x86\))?|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|JAVA_HOME|MAVEN_HOME|M2_HOME|GRADLE_USER_HOME|GOPATH|GOROOT|GOCACHE|GOMODCACHE|GOFLAGS|NVM_DIR|NODE_PATH|PYENV_ROOT|VIRTUAL_ENV|CONDA_PREFIX|PYTHONPATH|RBENV_ROOT|GEM_HOME|GEM_PATH|BUNDLE_PATH|BUNDLE_GEMFILE|CARGO_HOME|RUSTUP_HOME|DOTNET_ROOT|COMPOSER_HOME)$/;
const SECRET_NAME = /(TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|CREDENTIAL|PRIVATE)/i;

export function testEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(source)) if (v !== undefined && KEEP.test(k) && !SECRET_NAME.test(k)) env[k] = v;
  return { ...env, CI: '1', FORCE_COLOR: '0' };
}

/**
 * A folder for this run only, mode 0700. Directly under /tmp because Unix socket paths must stay short.
 */
export const privateTmp = (): string => realpathSync(mkdtempSync(join(process.platform === 'win32' ? tmpdir() : '/tmp', 'trc-')));

export function removeTmp(dir: string): void {
  try {
    // Go makes its module cache read-only; maxRetries covers files still being closed.
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch (err) {
    log('warn', 'could not remove a test run temp folder', err);
  }
}

/** Temp files go to the run's folder; in a sandbox, so do caches, since the usual ones are read-only. */
export function runEnv(tmp: string, sandbox: boolean, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...testEnv(source), TMPDIR: tmp, TMP: tmp, TEMP: tmp };
  if (!sandbox) return env;
  return {
    ...env,
    // Unreadable in the sandbox, and git stops on a config file it can't read.
    GIT_CONFIG_GLOBAL: NULL_DEVICE,
    npm_config_cache: join(tmp, 'npm'),
    npm_config_update_notifier: 'false',
    GOCACHE: join(tmp, 'go-build'),
    PIP_CACHE_DIR: join(tmp, 'pip'),
    // Java takes its temp folder from the system, not from TMPDIR.
    JAVA_TOOL_OPTIONS: `-Djava.io.tmpdir=${tmp}`,
  };
}
