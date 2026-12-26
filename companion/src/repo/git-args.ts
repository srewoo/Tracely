import { NULL_DEVICE, gitBaseEnv } from '../exec-env';
import { paths } from '../paths';

// Command-line settings outrank the repository's own config, and reach the git processes git starts.
const ALWAYS = ['core.fsmonitor=false', `core.hooksPath=${NULL_DEVICE}`, 'protocol.ext.allow=never',
  'submodule.recurse=false', 'log.showSignature=false', 'safe.bareRepository=explicit'];

const NO_PROGRAMS = ['--no-ext-diff', '--no-textconv'];
// Submodules have their own config, so status and diff never look inside them.
const PER_COMMAND: Readonly<Record<string, readonly string[]>> = {
  diff: [...NO_PROGRAMS, '--ignore-submodules=all'],
  log: NO_PROGRAMS,
  show: NO_PROGRAMS,
  status: ['--ignore-submodules=all'],
  grep: ['--no-textconv'],
};

/** Where the subcommand is, past git's own options. */
function commandIndex(args: readonly string[]): number {
  let i = 0;
  while (args[i]?.startsWith('-')) i += args[i] === '-c' || args[i] === '-C' ? 2 : 1;
  return i;
}

export function buildGitArgs(args: readonly string[], token?: string): string[] {
  // "initial" is git's default; stated so a config can't widen it. The askpass host check covers redirects.
  const auth = token ? ['-c', 'credential.helper=', '-c', 'http.followRedirects=initial'] : [];
  const at = commandIndex(args);
  const extra = PER_COMMAND[args[at] ?? ''] ?? [];
  return [...ALWAYS.flatMap((c) => ['-c', c]), ...auth, ...args.slice(0, at + 1), ...extra, ...args.slice(at + 1)];
}

// Only these are meant to use the network.
const NETWORK = new Set(['clone', 'fetch', 'ls-remote']);

/**
 * A partial clone fetches missing objects by itself, from wherever its config says, when any command
 * needs one. Other commands therefore get no transport at all; GIT_NO_LAZY_FETCH says the same to newer git.
 */
export const offlineEnv = (args: readonly string[]): NodeJS.ProcessEnv =>
  (NETWORK.has(args[commandIndex(args)] ?? '') ? {} : { GIT_ALLOW_PROTOCOL: 'none', GIT_NO_LAZY_FETCH: '1' });

/** The token is handed over only together with the host it may be sent to. */
export function gitEnv(token?: string, tokenHost?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...gitBaseEnv(), GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1' };
  if (token && tokenHost) {
    env.GIT_ASKPASS = paths.askpass();
    env.TRACELY_GIT_TOKEN = token;
    env.TRACELY_GIT_HOST = tokenHost;
  }
  return env;
}
