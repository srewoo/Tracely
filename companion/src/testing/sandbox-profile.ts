import { existsSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { TracelyError } from '@tracely/shared';
import type { SandboxPolicy } from './sandbox-policy';

/** A sandbox profile string literal. Repository paths are user-controlled. */
export function quoted(path: string): string {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(path)) throw new TracelyError('BAD_REQUEST', 'This folder path has control characters, so the test sandbox cannot be set up.');
  return `"${path.replace(/[\\"]/g, '\\$&')}"`;
}

const subpaths = (paths: readonly string[]): string => paths.map((p) => `(subpath ${quoted(p)})`).join(' ');
const rule = (action: string, filters: string): string[] => (filters ? [`(${action} ${filters})`] : []);

function ancestors(path: string): string[] {
  const parent = dirname(path);
  return parent === path ? [] : [parent, ...ancestors(parent)];
}

// Name lookups go through this socket, so a run with the network on needs it.
const DNS_SOCKET = '/private/var/run/mDNSResponder';

/**
 * Unix sockets reach daemons outside the sandbox (tmux, ssh-agent, Docker), so only the repository's and
 * this run's own are usable, with or without the network.
 */
function networkRules(writable: readonly string[], network: boolean): string[] {
  const sockets = (side: string): string => writable.map((p) => `(${side} unix-socket (subpath ${quoted(p)}))`).join(' ');
  if (network) {
    return ['(deny network-outbound (remote unix-socket))', `(allow network-outbound ${sockets('remote')} (remote unix-socket (path-literal ${quoted(DNS_SOCKET)})))`];
  }
  return ['(deny network*)', `(allow network-bind ${sockets('local')})`, `(allow network-inbound ${sockets('local')})`,
    `(allow network-outbound ${sockets('remote')})`];
}

/** Home is closed except for the listed folders. Ancestors stay visible to stat, so paths resolve. */
function readRules(policy: SandboxPolicy): string[] {
  const open = [policy.repoRoot, ...policy.gitDirs, ...policy.readable];
  const above = [...new Set([policy.tmp, ...open].flatMap(ancestors))];
  return [
    ...rule('deny file-read*', subpaths([policy.home, ...policy.hiddenAround])),
    ...rule('allow file-read*', subpaths([policy.tmp, ...open])),
    `(allow file-read-metadata ${above.map((p) => `(literal ${quoted(p)})`).join(' ')})`,
  ];
}

// Ways to have a process outside the sandbox act: LaunchServices ("open"), Apple events, launchd jobs, the Keychain daemon.
const NO_ESCAPE = [
  '(deny appleevent-send)',
  '(deny job-creation)',
  '(deny mach-lookup (global-name "com.apple.coreservices.launchservicesd") (global-name "com.apple.coreservices.quarantine-resolver") (global-name "com.apple.lsd.mapdb") (global-name "com.apple.lsd.modifydb") (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc") (global-name "com.apple.pasteboard.1"))',
];

/**
 * No .git anywhere in the checkout may be created or changed: a nested one (a submodule, a vendored
 * repository) is read by the next git or shell prompt run there. Any spelling: macOS ignores case.
 */
const nestedGit = (repoRoot: string): string => `(deny file-write* (require-all (subpath ${quoted(repoRoot)}) (regex #"/[.][gG][iI][tT](/|$)")))`;

// A test must not change the user's preferences or signal their processes.
const NO_REACH = ['(deny user-preference-write)', '(deny signal)', '(allow signal (target same-sandbox))'];

/** macOS sandbox-exec profile. Later rules win over earlier ones. */
export function sandboxExecProfile(policy: SandboxPolicy, network: boolean): string {
  const writable = [policy.repoRoot, policy.tmp];
  return [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    `(allow file-write* ${subpaths(writable)} (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty") (literal "/dev/dtracehelper") (subpath "/dev/fd"))`,
    ...rule('deny file-write*', subpaths(policy.hiddenAround)),
    `(allow file-write* (subpath ${quoted(policy.repoRoot)}))`,
    ...readRules(policy),
    ...rule('deny file-read* file-write*', subpaths(policy.hidden)),
    ...rule('deny file-write*', subpaths(policy.gitDirs)),
    nestedGit(policy.repoRoot),
    ...NO_ESCAPE,
    ...NO_REACH,
    ...networkRules(writable, network),
  ].join('\n');
}

export interface Probe { readonly exists: (p: string) => boolean; readonly isDirectory: (p: string) => boolean }
const PROBE: Probe = { exists: existsSync, isDirectory: (p) => statSync(p).isDirectory() };

// /run holds daemons' sockets, so it starts empty. Back come the toolchains some systems keep there and,
// with the network on, the resolver files /etc/resolv.conf points to (files, not the sockets beside them).
const RUN_TOOLS = ['/run/current-system'];
const RUN_RESOLVERS = ['/run/systemd/resolve/resolv.conf', '/run/systemd/resolve/stub-resolv.conf', '/run/NetworkManager/resolv.conf', '/run/resolvconf/resolv.conf'];

/**
 * bubblewrap arguments up to the command. Mounts apply in order; only paths that exist can be mounted.
 * Home, /run, /tmp and /var/tmp become empty, then the allowed folders are mounted back.
 */
export function bwrapArgs(policy: SandboxPolicy, network: boolean, probe: Probe = PROBE): string[] {
  const bind = (flag: string, paths: readonly string[]): string[] => paths.filter(probe.exists).flatMap((p) => [flag, p, p]);
  const dirs = (paths: readonly string[]): string[] => paths.filter((p) => probe.exists(p) && probe.isDirectory(p));
  const files = (paths: readonly string[]): string[] => paths.filter((p) => probe.exists(p) && !probe.isDirectory(p));
  const mask = (paths: readonly string[]): string[] => [
    ...dirs(paths).flatMap((p) => ['--tmpfs', p]),
    ...files(paths).flatMap((p) => ['--ro-bind', '/dev/null', p]),
  ];
  const seal = (paths: readonly string[]): string[] => dirs(paths).flatMap((p) => ['--remount-ro', p]);
  return [
    '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc',
    // A private PID namespace also hides the companion's /proc entries, environment included.
    '--unshare-pid', '--unshare-ipc', '--die-with-parent', '--new-session',
    ...(network ? [] : ['--unshare-net']),
    '--tmpfs', '/run', ...bind('--ro-bind', [...RUN_TOOLS, ...(network ? RUN_RESOLVERS : [])]),
    '--tmpfs', '/tmp', '--tmpfs', '/var/tmp', '--tmpfs', policy.home,
    ...bind('--ro-bind', policy.readable),
    ...mask(policy.hiddenAround),
    '--bind', policy.tmp, policy.tmp,
    '--bind', policy.repoRoot, policy.repoRoot,
    ...mask(policy.hidden), ...seal(policy.hidden),
    // Mounted last: a mount point can't be written, renamed, or replaced.
    ...bind('--ro-bind', [...policy.gitDirs, ...policy.nestedGit]),
    ...seal([...policy.hiddenAround, policy.home]), '--remount-ro', '/run',
  ];
}
