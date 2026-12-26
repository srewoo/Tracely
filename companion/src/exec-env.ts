import { existsSync, statSync } from 'node:fs';
import { posix, win32 } from 'node:path';

export const NULL_DEVICE = process.platform === 'win32' ? 'NUL' : '/dev/null';

// What git, the scanners and their toolchains need to start. API keys and cloud credentials are not on it.
const KEEP = /^(PATH|Path|PATHEXT|HOME|USER|USERNAME|LOGNAME|SHELL|TMPDIR|TEMP|TMP|LANG|LC_[A-Z]+|TZ|TERM|SystemRoot|SystemDrive|windir|ComSpec|APPDATA|LOCALAPPDATA|USERPROFILE|HOMEDRIVE|HOMEPATH|ProgramData|ProgramFiles(\(x86\))?|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|DEVELOPER_DIR|XDG_[A-Z_]+|(https?|HTTPS?|no|NO|all|ALL)_(proxy|PROXY)|SSL_CERT_(FILE|DIR))$/;
// Where git finds its settings and certificates. Scanners get these too, for the git they run.
const GIT_KEEP = /^(GIT_SSL_CAINFO|GIT_SSL_CAPATH|GIT_EXEC_PATH|GIT_CONFIG_GLOBAL|GIT_CONFIG_SYSTEM|GIT_CONFIG_NOSYSTEM|GIT_CEILING_DIRECTORIES)$/;
// SSH access is for Tracely's own git only: a scanner has no use for the user's SSH agent.
const SSH_KEEP = /^(SSH_AUTH_SOCK|SSH_AGENT_PID|GIT_SSH|GIT_SSH_COMMAND)$/;
const TOOL_KEEP = /^(GOPATH|GOROOT|GOCACHE|GOMODCACHE|GOFLAGS|GOPROXY|GOSUMDB|GONOSUMDB|GOPRIVATE|GOTOOLCHAIN|GOENV|JAVA_HOME|VIRTUAL_ENV|PYTHONPATH|PYENV_ROOT|NVM_DIR)$/;

const separator = (platform: NodeJS.Platform): string => (platform === 'win32' ? win32.delimiter : posix.delimiter);
const absoluteDirs = (path: string, platform: NodeJS.Platform): string[] =>
  path.split(separator(platform)).filter((d) => (platform === 'win32' ? win32 : posix).isAbsolute(d));

function pick(source: NodeJS.ProcessEnv, keep: readonly RegExp[]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(source)) {
    if (v === undefined || !keep.some((re) => re.test(k))) continue;
    // A relative PATH entry would let a repository supply its own programs.
    env[k] = /^path$/i.test(k) ? absoluteDirs(v, process.platform).join(separator(process.platform)) : v;
  }
  return env;
}

export const gitBaseEnv = (source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => pick(source, [KEEP, GIT_KEEP, SSH_KEEP]);

/** For scanners. Git run by them gets the same overrides Tracely's own git calls do. */
export function toolEnv(extra: NodeJS.ProcessEnv = {}, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = pick(source, [KEEP, GIT_KEEP, TOOL_KEEP]);
  return {
    ...env,
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false',
    GIT_CONFIG_KEY_1: 'core.hooksPath', GIT_CONFIG_VALUE_1: NULL_DEVICE,
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_LAZY_FETCH: '1',
    SEMGREP_ENABLE_VERSION_CHECK: '0',
    GOFLAGS: `${env.GOFLAGS ?? ''} -buildvcs=false`.trim(),
    ...extra,
  };
}

const isFile = (path: string): boolean => existsSync(path) && statSync(path).isFile();

/**
 * The absolute path of a program, from absolute PATH entries only, so the current directory (a
 * repository) is never searched. The Windows behaviour is untested.
 */
export function which(name: string, path = process.env.PATH ?? process.env.Path ?? '', platform: NodeJS.Platform = process.platform, exists: (p: string) => boolean = isFile): string | null {
  const join = platform === 'win32' ? win32.join : posix.join;
  const names = platform === 'win32' ? [`${name}.exe`, `${name}.com`] : [name];
  return absoluteDirs(path, platform).flatMap((dir) => names.map((n) => join(dir, n))).find(exists) ?? null;
}
