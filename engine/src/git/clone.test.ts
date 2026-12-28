import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { commitFiles, git, makeRepo, serveRepo, tempDir, useTempHome, type GitServer } from '../../test/helpers';
import { paths } from '../paths';
import { readText } from '../platform/fs';
import { changedSince } from './changes';
import { downloadBase, downloadCommit, downloadHistory, remoteHead } from './clone';
import { countCommits } from './history';
import { indexPack } from './pack-index';
import { allFiles } from './worktree';

const out = (dir: string, ...args: string[]): string => execFileSync('git', args, { cwd: dir, stdio: 'pipe' }).toString().trim();
let server: GitServer | undefined;

/** Six commits on main, with similar files so the server sends deltas. */
function source(): string {
  const body = (n: number): string => Array.from({ length: 300 }, (_, i) => `line ${i} ${i === n ? 'changed' : ''}`).join('\n');
  const dir = makeRepo({ 'src/big.txt': body(0), 'src/copy.txt': body(1), 'a.txt': '0\n', 'ünï.txt': 'é\n' });
  for (let i = 1; i <= 5; i++) commitFiles(dir, { 'a.txt': `${i}\n`, 'src/big.txt': body(i * 10) });
  return dir;
}

describe.each([2, 0] as const)('downloading from a Git host, protocol %i', (protocol) => {
  useTempHome();
  afterEach(async () => { await server?.close(); server = undefined; });
  const clonePath = (): string => join(paths.clones(), 'aaaaaaaaaaaa');

  it('downloads one commit that git itself accepts as a sound repository', async () => {
    const dir = source();
    server = await serveRepo(dir, { protocol });
    await downloadCommit(clonePath(), server.url, {}, {});
    expect(out(clonePath(), 'rev-parse', 'HEAD')).toBe(out(dir, 'rev-parse', 'HEAD'));
    expect(out(clonePath(), 'fsck', '--full')).toBe('');
    expect(out(clonePath(), 'rev-list', '--count', 'HEAD')).toBe('1');
    expect(await allFiles(clonePath())).toEqual(['a.txt', 'src/big.txt', 'src/copy.txt', 'ünï.txt']);
    expect(await readText(join(clonePath(), 'src/big.txt'))).toBe(readFileSync(join(dir, 'src/big.txt'), 'utf8'));
  });

  it('fetches more history, keeping what it has', async () => {
    server = await serveRepo(source(), { protocol });
    await downloadCommit(clonePath(), server.url, {}, {});
    await downloadHistory(clonePath(), server.url, 3, {});
    expect(await countCommits(clonePath(), Infinity)).toBe(4);
    await downloadHistory(clonePath(), server.url, 50, {});
    expect(await countCommits(clonePath(), Infinity)).toBe(6);
    expect(out(clonePath(), 'fsck', '--full')).toBe('');
  });

  it('fetches the branch to compare against', async () => {
    const dir = source();
    git(dir, 'checkout', '-q', '-b', 'feature', 'HEAD~2');
    commitFiles(dir, { 'new.txt': 'mine\n' });
    server = await serveRepo(dir, { protocol });
    await downloadCommit(clonePath(), server.url, { ref: 'feature' }, {});
    const base = await downloadBase(clonePath(), server.url, 'main', {});
    expect(base).toBe(out(dir, 'rev-parse', 'main'));
    expect([...(await changedSince(clonePath(), base)).keys()].sort()).toEqual(out(dir, 'diff', '--name-only', 'main', 'feature').split('\n'));
  });

  it('follows a branch, a tag, and a commit id, and reports a missing one', async () => {
    const dir = source();
    git(dir, 'tag', '-a', 'v1', '-m', 'v1', 'HEAD~1');
    server = await serveRepo(dir, { protocol });
    expect((await remoteHead(server.url, undefined, {}))?.sha).toBe(out(dir, 'rev-parse', 'main'));
    expect((await remoteHead(server.url, 'v1', {}))?.sha).toBe(out(dir, 'rev-parse', 'main~1'));
    expect(await remoteHead(server.url, 'nope', {})).toBeNull();
    const old = out(dir, 'rev-parse', 'main~3');
    await downloadCommit(clonePath(), server.url, { commit: old }, {});
    expect(await readText(join(clonePath(), 'a.txt'))).toBe('2\n');
  });

  it('sends the token to its host, and stores it nowhere', async () => {
    server = await serveRepo(source(), { protocol, token: 'tok_SECRET' });
    await expect(remoteHead(server.url, undefined, {})).rejects.toMatchObject({ code: 'CLONE_AUTH' });
    await expect(remoteHead(server.url, undefined, { token: 'wrong' })).rejects.toMatchObject({ code: 'CLONE_AUTH' });
    await downloadCommit(clonePath(), server.url, {}, { token: 'tok_SECRET' });
    expect(() => execFileSync('grep', ['-r', 'tok_SECRET', paths.clones()])).toThrow();
  });

  it('stops when cancelled, leaving nothing that looks like a clone', async () => {
    server = await serveRepo(source(), { protocol });
    await expect(downloadCommit(clonePath(), server.url, {}, { signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(() => readFileSync(join(clonePath(), '.git/HEAD'))).toThrow();
  });
});

describe('a Git host that misbehaves', () => {
  useTempHome();

  it('never carries the token to another host through a redirect', async () => {
    const seen: string[] = [];
    const listen = async (handler: Parameters<typeof createServer>[1]) => {
      const s = createServer(handler);
      await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
      return { port: (s.address() as AddressInfo).port, close: () => new Promise<void>((r) => { s.close(() => r()); s.closeAllConnections(); }) };
    };
    const evil = await listen((req, res) => { seen.push(req.headers.authorization ?? 'none'); res.writeHead(401).end(); });
    const good = await listen((req, res) => { res.writeHead(301, { location: `http://127.0.0.1:${evil.port}${req.url}` }).end(); });
    await expect(remoteHead(`http://127.0.0.1:${good.port}/r.git`, undefined, { token: 'tok_SECRET' })).rejects.toThrow();
    expect(seen.join()).not.toContain('Basic');
    await Promise.all([evil.close(), good.close()]);
  });

  it.each([[404, 'CLONE_NOT_FOUND'], [403, 'CLONE_AUTH'], [500, 'CLONE_NETWORK']])('maps HTTP %i to %s', async (status, code) => {
    const s = createServer((_req, res) => { res.writeHead(status).end('someone@example.com'); });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    const error: unknown = await remoteHead(`http://127.0.0.1:${(s.address() as AddressInfo).port}/r.git`, undefined, {}).catch((e: unknown) => e);
    expect(error).toMatchObject({ code });
    expect(String(error)).not.toContain('example.com');
    await new Promise<void>((r) => { s.close(() => r()); s.closeAllConnections(); });
  });
});

describe('indexPack', () => {
  it('writes the same index as git, for a pack full of deltas', () => {
    const dir = source();
    git(dir, 'repack', '-adfq', '--depth=50');
    const folder = join(dir, '.git/objects/pack');
    const pack = readdirSync(folder).find((f) => f.endsWith('.pack')) ?? '';
    const copy = join(tempDir(), 'x.pack');
    execFileSync('cp', [join(folder, pack), copy]);
    execFileSync('git', ['index-pack', '--index-version=2', copy], { cwd: dir, stdio: 'pipe' });
    const mine = indexPack(new Uint8Array(readFileSync(copy)));
    expect(Buffer.from(mine.idx).equals(readFileSync(copy.replace('.pack', '.idx')))).toBe(true);
  });

  it('refuses a damaged pack', () => {
    const dir = source();
    git(dir, 'repack', '-adq');
    const folder = join(dir, '.git/objects/pack');
    const pack = new Uint8Array(readFileSync(join(folder, readdirSync(folder).find((f) => f.endsWith('.pack')) ?? '')));
    pack[Math.floor(pack.length / 2)] = (pack[Math.floor(pack.length / 2)] ?? 0) ^ 0xff;
    expect(() => indexPack(pack)).toThrow();
  });
});
