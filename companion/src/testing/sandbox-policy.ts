import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { TracelyError } from '@tracely/shared';
import { tracelyHome } from '../paths';
import { nestedGitEntries } from './nested-git';
import { gitDirs } from './sandbox-git';
import { TOOL_CREDENTIALS, toolFolders } from './sandbox-reads';

export interface SandboxPolicy {
  readonly repoRoot: string;
  /** Nothing under it is readable except what is listed below. */
  readonly home: string;
  /** This run's private temp folder, the only writable place besides the repository. */
  readonly tmp: string;
  /** Toolchain and cache folders under home: readable only. */
  readonly readable: readonly string[];
  /** Credential locations that contain the repository (a managed clone under ~/.tracely). */
  readonly hiddenAround: readonly string[];
  /** Credential locations that can be neither read nor written. */
  readonly hidden: readonly string[];
  /** The repository's git directories: readable, but writing them would run code outside the sandbox later. */
  readonly gitDirs: readonly string[];
  /** .git entries nested in the checkout when the run starts (Linux mounts them read-only). */
  readonly nestedGit: readonly string[];
}

export interface PolicyContext {
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  readonly home: string;
  readonly tmp: string;
}

export const hostContext = (tmp: string): PolicyContext => ({ platform: process.platform, env: process.env, home: homedir(), tmp });

const CREDENTIALS = [
  '.ssh', '.aws', '.gnupg', '.kube', '.docker/config.json', '.netrc', '.npmrc', '.pypirc', '.git-credentials',
  '.config/git/credentials', '.config/gh', '.config/gcloud', '.azure', ...TOOL_CREDENTIALS,
];
const MAC_PRIVATE = ['Library/Keychains', 'Library/Cookies', 'Library/Safari', 'Library/Containers/com.apple.Safari',
  ...['Google/Chrome', 'Google/Chrome Beta', 'Google/Chrome Canary', 'Chromium', 'Firefox', 'BraveSoftware', 'Microsoft Edge', 'Arc']
    .map((d) => `Library/Application Support/${d}`),
];
const LINUX_PRIVATE = ['.config/google-chrome', '.config/chromium', '.config/BraveSoftware', '.config/microsoft-edge',
  '.mozilla', 'snap/firefox', 'snap/chromium', '.local/share/keyrings'];
/** The path with symlinks resolved, also when its last parts don't exist yet. */
export function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(realPath(parent), basename(path));
  }
}

export const contains = (dir: string, path: string): boolean => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);

/** Both spellings, because a rule on a symlink alone does not cover its target. */
const spellings = (paths: readonly string[]): string[] => [...new Set(paths.flatMap((p) => [resolve(p), realPath(resolve(p))]))];

/** An environment variable must not be able to open up the whole home folder or disk. */
const narrow = (home: string) => (path: string): boolean => isAbsolute(path) && !contains(realPath(resolve(path)), realPath(home));

export function sandboxPolicy(repoRoot: string, context: PolicyContext): SandboxPolicy {
  const { platform, home, env, tmp } = context;
  const root = realPath(resolve(repoRoot));
  if (contains(root, realPath(home))) {
    throw new TracelyError('BAD_REQUEST', "This repository contains your whole home folder, so Tracely can't sandbox its tests.");
  }
  const hidden = spellings([
    ...[...CREDENTIALS, ...(platform === 'darwin' ? MAC_PRIVATE : LINUX_PRIVATE)].map((p) => join(home, p)),
    env.TRACELY_HOME ?? tracelyHome(),
  ]);
  return {
    repoRoot: root,
    home: realPath(home),
    tmp: realPath(tmp),
    readable: spellings(toolFolders(home, env, platform).filter(narrow(home)).filter((p) => contains(realPath(home), realPath(p)))),
    hiddenAround: hidden.filter((p) => contains(p, root)),
    hidden: hidden.filter((p) => !contains(p, root)),
    gitDirs: spellings(gitDirs(root)),
    nestedGit: platform === 'linux' ? nestedGitEntries(root) : [],
  };
}
