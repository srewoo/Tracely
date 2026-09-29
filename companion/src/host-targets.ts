import { join, win32 } from 'node:path';

export interface HostTargets {
  /** Script Chrome launches; it runs the companion with this machine's Node. */
  readonly launcher: { readonly path: string; readonly body: string; readonly mode: number };
  /** Where the host manifest JSON is written. */
  readonly manifestPaths: readonly string[];
  /** Windows registry keys whose default value must point at the manifest. */
  readonly registryKeys: readonly string[];
}

const shellQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

const MAC_BROWSERS = ['Google/Chrome', 'Google/Chrome Beta', 'Google/Chrome Canary', 'Chromium'];
const LINUX_BROWSERS = ['google-chrome', 'google-chrome-beta', 'google-chrome-unstable', 'chromium'];
const WIN_BROWSERS = ['Google\\Chrome', 'Chromium'];

/**
 * Where Chrome looks for a native messaging host, per OS. `installed` filters browser config
 * directories to the ones that exist, so we don't create folders for browsers the user doesn't have.
 */
export function hostTargets(opts: {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly tracelyHome: string;
  readonly node: string;
  readonly mainJs: string;
  readonly hostName: string;
  readonly localAppData?: string;
  readonly installed: (dir: string) => boolean;
}): HostTargets {
  const { platform, home, tracelyHome, node, mainJs, hostName, installed } = opts;
  if (platform === 'win32') {
    const base = opts.localAppData ?? win32.join(home, 'AppData', 'Local');
    const dir = win32.join(base, 'Tracely');
    return {
      launcher: { path: win32.join(dir, 'tracely-host.cmd'), body: `@echo off\r\n"${node}" "${mainJs}" %*\r\n`, mode: 0o755 },
      manifestPaths: [win32.join(dir, `${hostName}.json`)],
      registryKeys: WIN_BROWSERS.map((b) => `HKCU\\Software\\${b}\\NativeMessagingHosts\\${hostName}`),
    };
  }
  const launcher = { path: join(tracelyHome, 'bin', 'tracely-host'), body: `#!/bin/sh\nexec ${shellQuote(node)} ${shellQuote(mainJs)} "$@"\n`, mode: 0o755 };
  const roots = platform === 'darwin'
    ? MAC_BROWSERS.map((b) => join(home, 'Library', 'Application Support', b))
    : LINUX_BROWSERS.map((b) => join(home, '.config', b));
  const dirs = roots.filter(installed).map((r) => join(r, 'NativeMessagingHosts', `${hostName}.json`));
  return { launcher, manifestPaths: dirs, registryKeys: [] };
}
