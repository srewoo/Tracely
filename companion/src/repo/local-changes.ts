import { copyFile, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { TracelyError, type RepoRecord } from '@tracely/shared';
import { log } from '../log';
import { insideRepo } from '../repo-read';
import { tracelyHome } from '../paths';
import { runGit } from './git';

async function sameCommit(rec: RepoRecord, localPath: string): Promise<void> {
  const [local, clone] = await Promise.all([
    runGit(['rev-parse', 'HEAD'], { cwd: localPath }),
    runGit(['rev-parse', 'HEAD'], { cwd: rec.path }),
  ]);
  if (local.stdout.trim() !== clone.stdout.trim()) {
    throw new TracelyError('BAD_REQUEST', `Your working copy is on ${local.stdout.trim().slice(0, 7)} but Tracely's clone is on ${clone.stdout.trim().slice(0, 7)}. Refresh the clone or check out the same commit.`);
  }
}

/** Whether the nearest folder of `dir` that exists is really inside `root`. */
async function staysInside(root: string, dir: string): Promise<boolean> {
  const real = await realpath(dir).catch(() => null);
  if (real === null) return staysInside(root, dirname(dir));
  const top = await realpath(root);
  return real === top || real.startsWith(top + sep);
}

async function copyUntracked(localPath: string, clonePath: string): Promise<void> {
  const files = (await runGit(['ls-files', '--others', '--exclude-standard'], { cwd: localPath })).stdout.split('\n').filter(Boolean);
  const root = resolve(clonePath);
  for (const file of files.slice(0, 500)) {
    const target = resolve(clonePath, file);
    // A symlink, or a symlinked folder on either side, would read or write outside the repository.
    const source = await insideRepo(localPath, file);
    if (!source || !target.startsWith(root + sep) || !(await staysInside(root, dirname(target)))) continue;
    await mkdir(dirname(target), { recursive: true });
    await copyFile(source, target);
  }
}

/**
 * Runs `work` with the user's uncommitted changes applied to the managed clone, then restores the clone.
 * The user's working copy is only read, never written.
 */
export async function withLocalChanges<T>(rec: RepoRecord, work: () => Promise<T>): Promise<T> {
  const localPath = rec.localPath;
  if (rec.source !== 'clone' || !localPath) throw new TracelyError('BAD_REQUEST', 'Link your working copy to this repository first.');
  await sameCommit(rec, localPath);
  const patch = (await runGit(['diff', 'HEAD', '--binary'], { cwd: localPath })).stdout;
  const patchFile = join(tracelyHome(), `local-${rec.repoId}.patch`);
  try {
    if (patch) {
      await writeFile(patchFile, patch, { mode: 0o600 });
      await runGit(['apply', '--whitespace=nowarn', patchFile], { cwd: rec.path });
    }
    await copyUntracked(localPath, rec.path);
    return await work();
  } finally {
    await runGit(['reset', '-q', '--hard', 'HEAD'], { cwd: rec.path }).catch((err: unknown) => log('error', 'could not restore the clone', err));
    await runGit(['clean', '-q', '-fd'], { cwd: rec.path }).catch((err: unknown) => log('error', 'could not clean the clone', err));
    await rm(patchFile, { force: true });
  }
}
