import { chmod, mkdir, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function tracelyHome(): string {
  return process.env.TRACELY_HOME ?? join(homedir(), '.tracely');
}

/** Creates the data folder owner-only, and tightens one an earlier version left readable. */
export async function securePrivateDirs(): Promise<void> {
  const home = tracelyHome();
  await mkdir(home, { recursive: true, mode: 0o700 });
  const inside = (await readdir(home, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => join(home, e.name));
  for (const dir of [home, ...inside]) await chmod(dir, 0o700);
}

export const paths = {
  clones: (): string => join(tracelyHome(), 'clones'),
  runs: (): string => join(tracelyHome(), 'runs'),
  logs: (): string => join(tracelyHome(), 'logs'),
  repos: (): string => join(tracelyHome(), 'repos.json'),
  askpass: (): string => join(tracelyHome(), 'bin', 'askpass.sh'),
};
