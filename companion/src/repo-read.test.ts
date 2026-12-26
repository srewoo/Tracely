import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeRepo, tempDir, useTempHome } from '../test/helpers';
import { readSource } from './analysis/files';
import { LineReader } from './deps/evidence';
import { buildWindows, readInsideRepo, windowAround } from './investigate/windows';
import { isSecretFile } from './investigate/secrets';
import { repoIndex } from './scan/units';
import { contentHash } from './scan/ledger';
import { insideRepo, readRepoText } from './repo-read';
import { connectClone, ensureClone } from './repo/connect';
import { withLocalChanges } from './repo/local-changes';

/** A repository with a committed file under lib/, whose folder is then swapped for a link leading outside. */
function escaped(): { repo: string; outside: string } {
  const repo = makeRepo({ 'lib/a.js': 'export const inside = 1;\n' });
  const outside = tempDir('tracely-outside-');
  writeFileSync(join(outside, 'a.js'), 'export const stolen = 1;\n');
  rmSync(join(repo, 'lib'), { recursive: true });
  symlinkSync(outside, join(repo, 'lib'));
  return { repo, outside };
}

describe('repository files are read only when they are inside the repository', () => {
  useTempHome();

  it('refuses a symlinked parent folder everywhere a file is read', async () => {
    const { repo } = escaped();
    expect(await insideRepo(repo, 'lib/a.js')).toBeNull();
    expect(await readRepoText(repo, 'lib/a.js')).toBeNull();
    expect(await readSource(repo, 'lib/a.js')).toBeNull();
    expect(await readInsideRepo(repo, 'lib/a.js')).toBeNull();
    expect(await windowAround(repo, 'lib/a.js', 1, 1)).toBeNull();
    expect(await contentHash(repo, 'lib/a.js')).toBeNull();
    expect(await new LineReader(repo).lines('lib/a.js')).toEqual([]);
    expect(await readRepoText(repo, '../x')).toBeNull();
  });

  it('never copies an untracked symlink, or writes through a linked folder, from a working copy', async () => {
    const source = makeRepo({ 'a.txt': 'x\n' });
    const clone = await connectClone({ url: `file://${source}` });
    await ensureClone(clone);
    const local = join(tempDir(), 'local');
    execFileSync('git', ['clone', '-q', source, local]);
    const secret = join(tempDir(), 'secret');
    writeFileSync(secret, 'outside');
    symlinkSync(secret, join(local, 'link.txt'));
    writeFileSync(join(local, 'new.txt'), 'new');
    await withLocalChanges({ ...clone, localPath: local }, async () => {
      expect(existsSync(join(clone.path, 'new.txt'))).toBe(true);
      expect(existsSync(join(clone.path, 'link.txt'))).toBe(false);
    });
  });
});

describe('files that usually hold secrets', () => {
  useTempHome();

  it('are never read for a model, by investigations or scans', async () => {
    for (const name of ['.env', 'a/.env.local', 'x.pem', 'config/secrets.ts', '.npmrc', 'ci/kubeconfig', 'u/.kube/config', 'aws-credentials.json']) {
      expect(isSecretFile(name), name).toBe(true);
    }
    for (const name of ['secretsManager.ts', 'environment.ts', 'src/keys.ts', 'kube.go']) expect(isSecretFile(name), name).toBe(false);
    const repo = makeRepo({ 'config/secrets.ts': 'export function key() { return 1; }\n', 'a.ts': 'export const a = 1;\n' });
    mkdirSync(join(repo, 'x'));
    expect(await readInsideRepo(repo, 'config/secrets.ts')).toBeNull();
    expect(await buildWindows(repo, [{ file: 'config/secrets.ts', lines: [1], score: 1 }], 1000)).toEqual([]);
    expect([...(await repoIndex(repo)).byFile.keys()]).toEqual(['a.ts']);
  });
});
