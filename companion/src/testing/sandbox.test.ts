import { describe, expect, it } from 'vitest';
import { describeSandbox, findSandbox, launchFailed, sandboxHint, sandboxed } from './sandbox';
import { sandboxPolicy, type PolicyContext } from './sandbox-policy';
import { bwrapArgs, quoted, sandboxExecProfile } from './sandbox-profile';

const context: PolicyContext = { platform: 'linux', env: { TRACELY_HOME: '/h/.tracely', GOPATH: '/', CARGO_HOME: '/h', GRADLE_USER_HOME: '/h/big/gradle', PATH: '/h/bin:/usr/bin:rel' }, home: '/h', tmp: '/t/trc-x' };
const all = { exists: () => true, isDirectory: (p: string) => !p.endsWith('.json') };

describe('sandbox policy', () => {
  it('hides credentials, opens only narrow folders for reading, and writes nowhere but the run folder', () => {
    const policy = sandboxPolicy('/h/code/shop', context);
    expect(policy.hidden).toEqual(expect.arrayContaining(['/h/.ssh', '/h/.aws', '/h/.docker/config.json', '/h/.npmrc', '/h/.tracely', '/h/.mozilla', '/h/.m2/settings.xml']));
    expect(policy.readable).toEqual(expect.arrayContaining(['/h/.npm', '/h/.cargo', '/h/big/gradle', '/h/bin']));
    for (const wide of ['/', '/h', 'rel', '/usr/bin']) expect(policy.readable).not.toContain(wide);
    expect(policy.gitDirs).toContain('/h/code/shop/.git');
    const args = bwrapArgs(policy, false, all).join(' ');
    expect(args).toContain('--tmpfs /tmp --tmpfs /var/tmp --tmpfs /h --ro-bind');
    expect(args).toContain('--bind /t/trc-x /t/trc-x');
    expect(args).not.toContain('--bind /h/.npm');
    expect(args.indexOf('--ro-bind /h/code/shop/.git /h/code/shop/.git')).toBeGreaterThan(args.indexOf('--bind /h/code/shop /h/code/shop'));
  });

  it('empties /run on Linux, binding back only toolchains and, with the network on, resolver files', () => {
    const policy = sandboxPolicy('/h/code/shop', context);
    const off = bwrapArgs(policy, false, all).join(' ');
    expect(off).toContain('--tmpfs /run --ro-bind /run/current-system /run/current-system --tmpfs /tmp');
    expect(off).not.toContain('resolv');
    expect(off).toContain('--remount-ro /run');
    const on = bwrapArgs(policy, true, all).join(' ');
    expect(on).toContain('--ro-bind /run/systemd/resolve/resolv.conf /run/systemd/resolve/resolv.conf');
    expect(on).not.toMatch(/--(ro-)?bind \/run\/(user|docker|containerd|systemd\/resolve )/);
  });

  it('refuses a repository that holds the whole home folder', () => {
    expect(() => sandboxPolicy('/h', context)).toThrow(/home folder/);
  });

  it('keeps a managed clone usable although it is inside the hidden Tracely folder', () => {
    const policy = sandboxPolicy('/h/.tracely/clones/abc', context);
    expect(policy.hiddenAround).toEqual(['/h/.tracely']);
    const profile = sandboxExecProfile(policy, false);
    expect(profile.indexOf('(deny file-read* (subpath "/h") (subpath "/h/.tracely"))')).toBeLessThan(profile.indexOf('(allow file-read* (subpath "/t/trc-x") (subpath "/h/.tracely/clones/abc")'));
    const args = bwrapArgs(policy, false, all).join(' ');
    expect(args.indexOf('--tmpfs /h/.tracely')).toBeLessThan(args.indexOf('--bind /h/.tracely/clones/abc'));
  });
});

describe('sandbox commands', () => {
  it('escapes quotes and backslashes in profile paths and refuses control characters', () => {
    expect(quoted('/a/"x")(allow default)\\')).toBe('"/a/\\"x\\")(allow default)\\\\"');
    expect(() => quoted('/a\nb')).toThrow(/control characters/);
  });

  it('denies the network unless the run allows it, on both tools', () => {
    const policy = sandboxPolicy('/h/code/shop', context);
    expect(sandboxExecProfile(policy, false)).toContain('(deny network*)');
    expect(sandboxExecProfile(policy, true)).not.toContain('(deny network*)');
    expect(sandboxExecProfile(policy, true)).toContain('(deny network-outbound (remote unix-socket))');
    expect(bwrapArgs(policy, false, all)).toContain('--unshare-net');
    expect(bwrapArgs(policy, true, all)).not.toContain('--unshare-net');
  });

  it('picks the tool for the platform and only trusts absolute PATH entries', () => {
    expect(findSandbox('darwin', '', () => true).kind).toBe('sandbox-exec');
    expect(findSandbox('linux', '.:/usr/bin', () => true)).toEqual({ kind: 'bwrap', bin: '/usr/bin/bwrap' });
    expect(findSandbox('linux', '.', () => true).kind).toBe('none');
    expect(findSandbox('win32', 'C:\\', () => true).kind).toBe('none');
    const command = { file: 'go', args: ['test', './x'] };
    expect(sandboxed({ kind: 'none', bin: '' }, command, '/r', false, context)).toBe(command);
    expect(sandboxed({ kind: 'bwrap', bin: '/usr/bin/bwrap' }, command, '/h/r', false, context).args.slice(-4)).toEqual(['--', 'go', 'test', './x']);
    expect(describeSandbox({ kind: 'none', bin: '' }, false)).toEqual({ kind: 'none', network: true });
  });

  it('adds a hint only to sandboxed runs that look blocked', () => {
    const on = { kind: 'sandbox-exec', network: false } as const;
    expect(sandboxHint(on, 'Error: connect EPERM 127.0.0.1')).toContain('allow network access');
    expect(sandboxHint({ ...on, network: true }, 'open: operation not permitted')).not.toContain('allow network');
    expect(sandboxHint(on, 'expected 1 to be 2')).toBe('');
    expect(sandboxHint({ kind: 'none', network: true }, 'EPERM')).toBe('');
    expect(launchFailed(on, "sandbox-exec: execvp() of 'mvn' failed: No such file or directory")).toBe(true);
  });
});

