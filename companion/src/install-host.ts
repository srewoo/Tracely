import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NATIVE_HOST } from '@tracely/shared';
import { exists } from './fsutil';
import { hostTargets } from './host-targets';
import { which } from './exec-env';
import { tracelyHome } from './paths';

function regAdd(key: string, manifest: string): Promise<void> {
  return new Promise((ok, fail) => {
    execFile(which('reg') ?? 'reg', ['add', key, '/ve', '/t', 'REG_SZ', '/d', manifest, '/f'], (err) => (err ? fail(err) : ok()));
  });
}

/** The unpacked build's fixed ID, plus the Web Store ID once the listing exists (extension/store-id.txt). */
export async function allowedOrigins(root: string): Promise<string[]> {
  const ids: string[] = [];
  for (const name of ['extension-id.txt', 'store-id.txt']) {
    const path = join(root, 'extension', name);
    if (!(await exists(path))) continue;
    const id = (await readFile(path, 'utf8')).trim();
    if (!/^[a-p]{32}$/.test(id)) throw new Error(`extension/${name} does not hold a valid ID: "${id}"`);
    ids.push(id);
  }
  if (ids.length === 0) throw new Error('extension/extension-id.txt is missing.');
  return ids.map((id) => `chrome-extension://${id}/`);
}

const hostManifest = (launcher: string, origins: readonly string[]) => ({
  name: NATIVE_HOST, description: 'Tracely companion service', path: launcher, type: 'stdio', allowed_origins: origins,
});

async function main(): Promise<void> {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  // `--manifest <launcher>` prints the host manifest for an installer to place; it installs nothing.
  if (process.argv[2] === '--manifest' && process.argv[3]) {
    process.stdout.write(`${JSON.stringify(hostManifest(process.argv[3], await allowedOrigins(root)), null, 2)}\n`);
    return;
  }
  const mainJs = join(root, 'companion', 'dist', 'main.js');
  if (!(await exists(mainJs))) throw new Error('companion/dist/main.js is missing. Run npm run build first.');
  const origins = await allowedOrigins(root);

  const targets = hostTargets({
    platform: process.platform, home: homedir(), tracelyHome: tracelyHome(), node: process.execPath, mainJs, hostName: NATIVE_HOST,
    ...(process.env.LOCALAPPDATA ? { localAppData: process.env.LOCALAPPDATA } : {}),
    installed: (dir) => existsSync(dir),
  });
  if (targets.manifestPaths.length === 0) throw new Error('No Chrome or Chromium profile was found for this user.');

  await mkdir(dirname(targets.launcher.path), { recursive: true, mode: 0o700 });
  await writeFile(targets.launcher.path, targets.launcher.body, { mode: targets.launcher.mode });
  if (process.platform !== 'win32') await chmod(targets.launcher.path, targets.launcher.mode);

  const manifest = hostManifest(targets.launcher.path, origins);
  for (const path of targets.manifestPaths) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
    process.stdout.write(`Registered ${NATIVE_HOST} at ${path}\n`);
  }
  const [manifestPath] = targets.manifestPaths;
  for (const key of targets.registryKeys) {
    if (manifestPath) await regAdd(key, manifestPath);
    process.stdout.write(`Registry: ${key}\n`);
  }
  process.stdout.write(`Allowed: ${origins.join(', ')}\nLauncher: ${targets.launcher.path}\n`);
}

main().catch((err: unknown) => {
  process.stderr.write(`install-host failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
