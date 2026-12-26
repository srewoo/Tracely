import { describe, expect, it } from 'vitest';
import type { Run } from '@tracely/shared';
import { buildMap } from '../analysis/map';
import { connectFolder } from '../repo/connect';
import { getRun, saveRun } from '../store/runs';
import { makeRepo, startStubOllama, useTempHome } from '../../test/helpers';
import { draftTest } from './draft';
import { planTest } from './plan';
import { execPlan, linkResult, testEnv, windowsSpawn } from './run-test';

describe('test planning', () => {
  it('picks the runner from project configuration', async () => {
    const js = makeRepo({ 'package.json': JSON.stringify({ devDependencies: { vitest: '^2' } }), 'src/a.test.ts': '' });
    expect((await planTest(js, 'src/a.test.ts')).display).toBe('npx vitest run src/a.test.ts');
    const jest = makeRepo({ 'web/package.json': JSON.stringify({ devDependencies: { jest: '^29' } }), 'web/src/b.spec.js': '' });
    expect(await planTest(jest, 'web/src/b.spec.js')).toMatchObject({ display: 'npx jest src/b.spec.js' });
    const py = makeRepo({ 'tests/test_cart.py': '' });
    expect((await planTest(py, 'tests/test_cart.py')).command).toEqual(['python3', '-m', 'pytest', 'tests/test_cart.py', '-q']);
    const go = makeRepo({ 'svc/cart_test.go': '' });
    expect((await planTest(go, 'svc/cart_test.go')).display).toBe('go test ./svc');
    const java = makeRepo({ 'pom.xml': '<project/>', 'src/test/java/CartTest.java': '' });
    expect((await planTest(java, 'src/test/java/CartTest.java')).display).toBe('mvn -q -Dtest=CartTest test');
    const rb = makeRepo({ Gemfile: '', 'spec/cart_spec.rb': '' });
    expect((await planTest(rb, 'spec/cart_spec.rb')).display).toBe('bundle exec rspec spec/cart_spec.rb');
    const cs = makeRepo({ 'Shop.Tests/CartTests.cs': '' });
    expect((await planTest(cs, 'Shop.Tests/CartTests.cs')).display).toBe('dotnet test --filter FullyQualifiedName~CartTests');
    const php = makeRepo({ 'vendor/bin/phpunit': '', 'tests/CartTest.php': '' });
    expect((await planTest(php, 'tests/CartTest.php')).command).toEqual(['vendor/bin/phpunit', 'tests/CartTest.php']);
    const rs = makeRepo({ 'shop/Cargo.toml': '', 'shop/tests/cart.rs': '' });
    expect(await planTest(rs, 'shop/tests/cart.rs')).toMatchObject({ display: 'cargo test --test cart', cwd: expect.stringMatching(/shop$/) });
  });

  it('refuses anything that is not a test file inside the repository', async () => {
    const repo = makeRepo({ 'src/a.ts': '', 'src/a.test.ts': '' });
    for (const bad of ['src/a.ts', '../x.test.ts', '/etc/passwd.test.js', 'src/missing.test.ts']) {
      await expect(planTest(repo, bad)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    }
  });
});

describe('running tests', () => {
  useTempHome();

  it('runs the planned command, redacts output, and raises a linked finding to high on failure', async () => {
    const dir = makeRepo({
      'package.json': JSON.stringify({ scripts: { test: 'node' } }),
      'src/cart.test.js': 'console.log("token=\\"abcdefghsecret\\""); process.exit(1);\n',
    });
    const plan = await planTest(dir, 'src/cart.test.js');
    const result = await execPlan(plan, { repoRoot: dir });
    expect(result).toMatchObject({ status: 'failed', exitCode: 1, command: 'npm test -- src/cart.test.js' });
    expect(result.output).not.toContain('abcdefghsecret');

    const run: Run = {
      runId: 'r-t', repoId: 'abcdef012345', symptom: 's', model: 'm', status: 'done', stage: 'ready', filesScanned: 0, provenance: null, error: null,
      startedAt: '', finishedAt: null,
      findings: [{ id: 'f1', title: 't', summary: '', trigger: '', severity: 'high', severityRationale: '', confidence: 'medium', confidenceRationale: '',
        flow: { name: '', inferred: true, steps: [] }, evidence: [{ file: 'src/cart.js', startLine: 1, endLine: 1, excerpt: '', type: 'model-inferred' }], verify: '' }],
    };
    await saveRun(run);
    await linkResult('r-t', 'f1', 'src/cart.test.js', result);
    const updated = (await getRun('r-t')).findings[0];
    expect(updated).toMatchObject({ confidence: 'high', tests: [{ file: 'src/cart.test.js', status: 'failed' }] });
    expect(updated?.evidence.at(-1)).toMatchObject({ type: 'test', file: 'src/cart.test.js' });
  });

  it('drafts a failing test with the model and returns it without writing anything', async () => {
    const stub = await startStubOllama([{ path: 'src/cart.test.ts', code: 'test("expired", () => { expect(applyCoupon(10, expired)).toBe(10); });', explanation: 'Fails today.' }]);
    try {
      const dir = makeRepo({ 'src/cart.ts': 'export const key = "sk_live_abcdefghijklmnopqrstuvwx";\nexport function applyCoupon(t, c) { return t - c.amount; }\n' });
      const repo = await connectFolder(dir);
      await buildMap(repo);
      await saveRun({
        runId: 'r-d', repoId: repo.repoId, symptom: 's', model: 'm', status: 'done', stage: 'ready', filesScanned: 0, provenance: null, error: null, startedAt: '', finishedAt: null,
        findings: [{ id: 'f1', title: 'Expired coupons apply', summary: 's', trigger: 't', severity: 'high', severityRationale: '', confidence: 'medium', confidenceRationale: '',
          flow: { name: '', inferred: true, steps: [] }, evidence: [{ file: 'src/cart.ts', startLine: 2, endLine: 2, excerpt: '', type: 'model-inferred' }], verify: 'v' }],
      });
      const draft = await draftTest({ runId: 'r-d', findingId: 'f1', model: 'llama3.1:8b', provider: { kind: 'ollama', baseUrl: stub.url } });
      expect(draft.path).toBe('src/cart.test.ts');
      expect(JSON.stringify(stub.requests.filter((r) => r.path === '/api/chat'))).not.toContain('sk_live_');
      const { existsSync } = await import('node:fs');
      expect(existsSync(`${dir}/src/cart.test.ts`)).toBe(false);
    } finally {
      await stub.close();
    }
  });
});

describe('test environment', () => {
  it('keeps toolchain variables and drops credentials', () => {
    const env = testEnv({
      PATH: '/usr/bin', HOME: '/h', JAVA_HOME: '/j', LC_ALL: 'C',
      ANTHROPIC_API_KEY: 'sk-x', AWS_SECRET_ACCESS_KEY: 'a', GITHUB_TOKEN: 'g', AWS_PROFILE: 'p', TRACELY_HOME: '/t', GIT_ASKPASS: '/a',
    });
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/h', JAVA_HOME: '/j', LC_ALL: 'C', CI: '1', FORCE_COLOR: '0' });
  });
});

describe('Windows test commands', () => {
  const env = { PATH: 'C:\\Program Files\\nodejs;C:\\Windows', PATHEXT: '.COM;.EXE;.BAT;.CMD', ComSpec: 'C:\\Windows\\cmd.exe' };
  const on = (...files: string[]) => (p: string): boolean => files.includes(p);

  it('starts .exe tools directly and .cmd tools through cmd.exe with the tool path quoted', () => {
    const exe = windowsSpawn(['go', 'test', './svc'], 'C:\\r', env, on('C:\\Windows\\go.exe'));
    expect(exe).toEqual({ file: expect.stringMatching(/go\.exe$/), args: ['test', './svc'] });
    const npx = windowsSpawn(['npx', 'vitest', 'run', 'src/a.test.ts'], 'C:\\r', env, on('C:\\Program Files\\nodejs\\npx.cmd'));
    expect(npx.file).toBe('C:\\Windows\\cmd.exe');
    expect(npx.verbatim).toBe(true);
    expect(npx.args.slice(0, 3)).toEqual(['/d', '/s', '/c']);
    expect(npx.args[3]).toMatch(/^""C:.Program Files.nodejs.npx\.cmd" vitest run src\/a\.test\.ts"$/);
  });

  it('refuses to hand cmd.exe an argument it could read as shell syntax', () => {
    expect(() => windowsSpawn(['npx', 'jest', 'a&calc.test.js'], 'C:\\r', env, on('C:\\Program Files\\nodejs\\npx.cmd'))).toThrow(/not safe/);
  });

  it('leaves unknown commands alone so spawn reports them as missing', () => {
    expect(windowsSpawn(['cargo', 'test'], 'C:\\r', env, () => false)).toEqual({ file: 'cargo', args: ['test'] });
  });
});
