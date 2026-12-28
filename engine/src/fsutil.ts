import { readdir, stat, writeFile } from './platform/fs';
import { join } from './platform/path';

export function isNotFound(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT';
}

export async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (err) {
    if (isNotFound(err)) return false;
    throw err;
  }
}

export async function dirSize(root: string): Promise<number> {
  let total = 0;
  const stack = [root];
  for (let dir = stack.pop(); dir !== undefined; dir = stack.pop()) {
    for (const entry of await readdir(dir)) {
      const path = join(dir, entry.name);
      if (entry.kind === 'directory') stack.push(path);
      else if (entry.kind === 'file') total += (await stat(path)).size;
    }
  }
  return total;
}

/** The file system replaces the file in one step, so a reader never sees half of it. */
export async function writeJson(path: string, data: unknown): Promise<void> {
  await writeFile(path, JSON.stringify(data, null, 2));
}
