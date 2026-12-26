import { basename, dirname, join, relative } from 'node:path';
import { TracelyError, type TestPlan } from '@tracely/shared';
import { isTestFile } from '../analysis/tests';
import { exists, isNotFound } from '../fsutil';
import { describeSandbox, findSandbox } from './sandbox';
import { insideRepo, readRepoText } from '../repo-read';

type RunnerPlan = Omit<TestPlan, 'sandbox'>;

async function readJson(repo: string, path: string): Promise<Record<string, unknown> | null> {
  try {
    const text = await readRepoText(repo, path);
    if (text === null) return null;
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  } catch (err) {
    if (isNotFound(err)) return null;
    throw new TracelyError('BAD_REQUEST', `Could not read ${basename(path)}.`);
  }
}

/** Nearest directory at or above `from` (inside the repo) that contains `marker`. */
async function nearest(repo: string, from: string, marker: string): Promise<string | null> {
  for (let dir = from; dir.startsWith(repo); dir = dirname(dir)) {
    if (await exists(join(dir, marker))) return dir;
    if (dir === repo) break;
  }
  return null;
}

const deps = (pkg: Record<string, unknown>): Record<string, unknown> => ({
  ...(typeof pkg.dependencies === 'object' ? pkg.dependencies as Record<string, unknown> : {}),
  ...(typeof pkg.devDependencies === 'object' ? pkg.devDependencies as Record<string, unknown> : {}),
});

async function jsPlan(repo: string, file: string): Promise<RunnerPlan> {
  const dir = (await nearest(repo, dirname(join(repo, file)), 'package.json')) ?? repo;
  const pkg = (await readJson(repo, relative(repo, join(dir, 'package.json')))) ?? {};
  const rel = relative(dir, join(repo, file));
  const d = deps(pkg);
  const command = 'vitest' in d ? ['npx', 'vitest', 'run', rel]
    : 'jest' in d ? ['npx', 'jest', rel]
    : 'mocha' in d ? ['npx', 'mocha', rel]
    : ['npm', 'test', '--', rel];
  return { command, cwd: dir, runner: command[1] === 'test' ? 'npm test' : command[1] ?? 'npm', display: command.join(' ') };
}

async function javaPlan(repo: string, file: string): Promise<RunnerPlan> {
  const cls = basename(file, '.java');
  if (await exists(join(repo, 'pom.xml'))) return { command: ['mvn', '-q', `-Dtest=${cls}`, 'test'], cwd: repo, runner: 'maven', display: `mvn -q -Dtest=${cls} test` };
  const wrapper = process.platform === 'win32' ? 'gradlew.bat' : 'gradlew';
  const gradle = (await exists(join(repo, wrapper))) ? (process.platform === 'win32' ? wrapper : './gradlew') : 'gradle';
  return { command: [gradle, 'test', '--tests', cls], cwd: repo, runner: 'gradle', display: `${gradle} test --tests ${cls}` };
}

/** Integration tests in <crate>/tests/foo.rs run as `cargo test --test foo`; anything else runs the crate's tests. */
async function rustPlan(repo: string, file: string): Promise<RunnerPlan> {
  const dir = (await nearest(repo, dirname(join(repo, file)), 'Cargo.toml')) ?? repo;
  const rel = relative(dir, join(repo, file));
  const command = /^tests\/[^/]+\.rs$/.test(rel) ? ['cargo', 'test', '--test', basename(rel, '.rs')] : ['cargo', 'test'];
  return { command, cwd: dir, runner: 'cargo test', display: command.join(' ') };
}

/** How to run one test file, decided from the project's own configuration. Nothing runs here. */
export async function planTest(repoPath: string, file: string): Promise<TestPlan> {
  return { ...(await runnerPlan(repoPath, file)), sandbox: describeSandbox(findSandbox(), false) };
}

async function runnerPlan(repoPath: string, file: string): Promise<RunnerPlan> {
  if (file.includes('..') || file.startsWith('/') || !isTestFile(file)) throw new TracelyError('BAD_REQUEST', 'Only test files inside the repository can be run.');
  if (!(await insideRepo(repoPath, file))) throw new TracelyError('BAD_REQUEST', 'That test file does not exist in this checkout.');
  if (/\.[cm]?[jt]sx?$/.test(file)) return jsPlan(repoPath, file);
  if (file.endsWith('.py')) {
    // Windows installs python.exe (and the py launcher), not python3.
    const python = process.platform === 'win32' ? 'python' : 'python3';
    return { command: [python, '-m', 'pytest', file, '-q'], cwd: repoPath, runner: 'pytest', display: `${python} -m pytest ${file} -q` };
  }
  if (file.endsWith('.go')) {
    const pkg = `./${dirname(file)}`;
    return { command: ['go', 'test', pkg], cwd: repoPath, runner: 'go test', display: `go test ${pkg}` };
  }
  if (file.endsWith('.java')) return javaPlan(repoPath, file);
  if (file.endsWith('.rb')) {
    const bundler = await exists(join(repoPath, 'Gemfile'));
    const command = bundler ? ['bundle', 'exec', 'rspec', file] : ['ruby', '-Itest', file];
    return { command, cwd: repoPath, runner: bundler ? 'rspec' : 'ruby', display: command.join(' ') };
  }
  if (file.endsWith('.cs')) {
    const cls = basename(file, '.cs');
    return { command: ['dotnet', 'test', '--filter', `FullyQualifiedName~${cls}`], cwd: repoPath, runner: 'dotnet test', display: `dotnet test --filter FullyQualifiedName~${cls}` };
  }
  if (file.endsWith('.php')) {
    const phpunit = (await exists(join(repoPath, 'vendor/bin/phpunit'))) ? 'vendor/bin/phpunit' : 'phpunit';
    return { command: [phpunit, file], cwd: repoPath, runner: 'phpunit', display: `${phpunit} ${file}` };
  }
  if (file.endsWith('.rs')) return rustPlan(repoPath, file);
  if (/\.(c|cc|cpp|cxx)$/.test(file) && (await exists(join(repoPath, 'CMakeLists.txt')))) {
    // CTest runs tests the CMake build registered; the name filter is the test file's base name.
    const name = basename(file).replace(/\.[^.]+$/, '');
    const command = ['ctest', '--test-dir', 'build', '-R', name, '--output-on-failure'];
    return { command, cwd: repoPath, runner: 'ctest', display: command.join(' ') };
  }
  throw new TracelyError('BAD_REQUEST', 'Tracely does not know how to run this kind of test yet.');
}
