import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commitFiles, git, makeRepo } from '../../test/helpers';
import { changedSince, uncommittedRanges, type Ranges } from './changes';
import { countFilesWith, grepLines } from './grep';
import { countCommits, mergeBase, recentCommits } from './history';
import { openRepo, resolveCommit } from './repo';
import { allFiles, changedFiles, newFiles, trackedFiles } from './worktree';

/** Every answer here is compared with what the real `git` says about the same repository. */
const ask = (dir: string, ...args: string[]): string => execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: dir, stdio: 'pipe' }).toString();
const lines = (text: string): string[] => text.split('\n').filter(Boolean);

function hunks(diff: string): Array<[string, Array<[number, number]>]> {
  const out = new Map<string, Array<[number, number]>>();
  let file = '';
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) file = line.slice(4).replace(/\t$/, '').replace(/^b\//, '');
    const m = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!m || file === '/dev/null') continue;
    const [start, count] = [Number(m[1]), Number(m[2] ?? 1)];
    out.set(file, [...(out.get(file) ?? []), [start, count === 0 ? start : start + count - 1]]);
  }
  return [...out].sort(([a], [b]) => (a < b ? -1 : 1));
}
const sorted = (r: Ranges) => [...r].sort(([a], [b]) => (a < b ? -1 : 1));
const numbered = (n: number, edit: (i: number) => string | null = () => null): string => Array.from({ length: n }, (_, i) => edit(i) ?? `const v${i} = ${i % 7};`).join('\n') + '\n';

function awkward(): string {
  const dir = makeRepo({
    'src/a.ts': numbered(120), 'src/b.ts': numbered(60), 'src-x.ts': 'x\n', 'src.ts': 'y\n', 'with space/ü.py': 'print("é")\n',
    '.gitignore': '# comment\nbuild/\n*.log\n!keep.log\n/only-top.txt\ndocs/**/draft.md\n\\#odd\ntrail \nfoo[0-9]?.txt\n', 'docs/.gitignore': 'local\n!/kept.log\n',
    'crlf.txt': 'one\r\ntwo\r\n', 'bin.dat': 'a\0b', 'gone.ts': 'bye\n', 'no-newline.txt': 'end',
  });
  commitFiles(dir, { 'src/a.ts': numbered(120, (i) => (i === 40 ? 'changed();' : null)) }, 'fix: a');
  git(dir, 'checkout', '-q', '-b', 'side', 'HEAD~1');
  commitFiles(dir, { 'side.ts': 'side\n' }, 'side work');
  git(dir, 'checkout', '-q', 'main');
  commitFiles(dir, { 'src/c.ts': numbered(20) }, 'subject line\n\nbody\n');
  git(dir, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side');
  git(dir, 'mv', 'src/b.ts', 'src/renamed.ts');
  commitFiles(dir, { 'src/renamed.ts': numbered(61, (i) => (i === 3 ? 'edited();' : null)) }, 'rename');
  return dir;
}

function dirty(dir: string): void {
  writeFileSync(join(dir, 'src/a.ts'), numbered(118, (i) => (i > 9 && i < 14 ? `new${i}();` : null)));
  writeFileSync(join(dir, 'staged.ts'), 'staged\n');
  git(dir, 'add', 'staged.ts');
  rmSync(join(dir, 'gone.ts'));
  chmodSync(join(dir, 'src.ts'), 0o755);
  for (const f of ['x.log', 'keep.log', 'only-top.txt', 'docs/only-top.txt', 'docs/a/b/draft.md', 'docs/local', 'docs/kept.log', 'build/out.js', 'sub/build/o.js',
    '#odd', 'trail', 'foo12.txt', 'foo1.txt', 'new file.ts', 'deep/er/n.ts']) {
    mkdirSync(join(dir, f, '..'), { recursive: true });
    writeFileSync(join(dir, f), 'const v1 = 1;\n');
  }
  symlinkSync('src/a.ts', join(dir, 'link.ts'));
}

describe('agreement with git', () => {
  it('lists the same files, honouring every ignore rule', async () => {
    const dir = awkward();
    dirty(dir);
    appendFileSync(join(dir, '.git/info/exclude'), 'deep/er\n');
    expect(await trackedFiles(dir)).toEqual(lines(ask(dir, 'ls-files')));
    expect(await newFiles(dir)).toEqual(lines(ask(dir, 'ls-files', '--others', '--exclude-standard')));
    expect(await allFiles(dir)).toHaveLength(new Set(await allFiles(dir)).size);
  });

  it('reads the same with packed objects, packed refs and a version 4 index', async () => {
    const dir = awkward();
    git(dir, 'tag', '-a', 'v1', '-m', 'v1', 'HEAD~1');
    git(dir, 'gc', '-q');
    git(dir, 'update-index', '--index-version', '4');
    const repo = await openRepo(dir);
    for (const name of ['main', 'side', 'v1', ask(dir, 'rev-parse', '--short', 'HEAD~1').trim()]) {
      expect(await resolveCommit(repo, name), name).toBe(ask(dir, 'rev-parse', `${name}^{commit}`).trim());
    }
    expect(await trackedFiles(dir)).toEqual(lines(ask(dir, 'ls-files')));
  });

  it('walks the same history, merges included', async () => {
    const dir = awkward();
    const log = ask(dir, 'log', '--no-merges', '--no-renames', '--name-only', '--format=%x01%s').split('\x01').slice(1)
      .map((c) => { const [subject = '', ...files] = c.split('\n'); return { subject, files: files.filter(Boolean) }; });
    const byName = (a: { subject: string }, b: { subject: string }): number => (a.subject < b.subject ? -1 : 1);
    expect([...(await recentCommits(dir, 100, { skipMerges: true }))].sort(byName)).toEqual(log.sort(byName));
    expect(await countCommits(dir, Infinity)).toBe(Number(ask(dir, 'rev-list', '--count', 'HEAD')));
    const [one, two] = ['side', 'HEAD~2'].map((r) => ask(dir, 'rev-parse', r).trim()) as [string, string];
    expect(await mergeBase(await openRepo(dir), one, two)).toBe(ask(dir, 'merge-base', one, two).trim());
  });

  it('finds the same changed lines, between commits and in the working tree', async () => {
    const dir = awkward();
    for (const base of ['HEAD~1', 'HEAD~2', 'HEAD~3']) {
      const sha = ask(dir, 'rev-parse', base).trim();
      expect(sorted(await changedSince(dir, sha)), base).toEqual(hunks(ask(dir, 'diff', '-U0', '-M', sha, 'HEAD')));
    }
    dirty(dir);
    expect((await changedFiles(dir)).filter((f) => f.now !== f.head).map((f) => f.path)).toEqual(lines(ask(dir, 'diff', '--name-only', '--no-renames', 'HEAD')).filter((f) => f !== 'src.ts'));
    const mine = new Map(sorted(await uncommittedRanges(dir)));
    for (const [file, ranges] of hunks(ask(dir, 'diff', '-U0', '-M', 'HEAD'))) expect(mine.get(file), file).toEqual(ranges);
  });

  it.each([['v1', {}, []], ['V1', { ignoreCase: true }, ['-i']], ['v1', { word: true }, ['-w']], ['é', {}, []], ['a', {}, []]] as const)('greps %s %j', async (term, opts, flags) => {
    const dir = awkward();
    dirty(dir);
    const all = { ...opts, keep: () => true };
    const found = [...(await grepLines(dir, term, all))].flatMap(([file, at]) => at.map((n) => `${file}:${n}`));
    expect(found.sort()).toEqual(lines(ask(dir, 'grep', '-nI', '-F', ...flags, '-e', term)).map((l) => l.split(':').slice(0, 2).join(':')).sort());
    expect(await countFilesWith(dir, term, 1000, all)).toBe(lines(ask(dir, 'grep', '-l', '-F', ...flags, '-e', term)).length);
  });

  it('treats a checkout with Windows line endings as unchanged', async () => {
    const dir = makeRepo({ 'a.txt': 'one\ntwo\n' });
    git(dir, 'config', 'core.autocrlf', 'true');
    writeFileSync(join(dir, 'a.txt'), 'one\r\ntwo\r\n');
    expect([...(await uncommittedRanges(dir))]).toEqual([]);
  });

  it('never runs a program a hostile repository names', async () => {
    const dir = makeRepo({ 'a.txt': 'one\n', '.gitattributes': '* filter=x diff=x\n' });
    const marker = join(dir, '.git', 'ran');
    for (const key of ['core.fsmonitor', 'filter.x.clean', 'diff.external', 'diff.x.textconv']) git(dir, 'config', key, `touch '${marker}'; cat`);
    writeFileSync(join(dir, 'a.txt'), 'two\n');
    expect([...(await uncommittedRanges(dir))]).toEqual([['a.txt', [[1, 1]]]]);
    expect(lines(execFileSync('ls', [join(dir, '.git')]).toString())).not.toContain('ran');
  });

  it('explains the repositories it cannot read', async () => {
    const dir = makeRepo({ 'a.txt': 'x\n' });
    git(dir, 'worktree', 'add', '-q', '--detach', join(dir, '..', `${dir.split('/').pop()}-tree`));
    await expect(openRepo(`${dir}-tree`)).rejects.toThrow(/linked worktree/);
    const sha256 = makeRepo({ 'a.txt': 'x\n' });
    git(sha256, 'config', 'extensions.objectFormat', 'sha256');
    await expect(openRepo(sha256)).rejects.toThrow(/SHA-256/);
  });
});
