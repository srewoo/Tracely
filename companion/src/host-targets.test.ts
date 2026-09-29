import { describe, expect, it } from 'vitest';
import { hostTargets } from './host-targets';

const base = { tracelyHome: '/home/me/.tracely', node: '/usr/bin/node', mainJs: '/src/tracely/companion/dist/main.js', hostName: 'com.tracely.companion' };

describe('hostTargets', () => {
  it('writes manifests only for installed Chrome-family browsers on Linux', () => {
    const t = hostTargets({ ...base, platform: 'linux', home: '/home/me', installed: (d) => d.endsWith('google-chrome') || d.endsWith('chromium') });
    expect(t.manifestPaths).toEqual([
      '/home/me/.config/google-chrome/NativeMessagingHosts/com.tracely.companion.json',
      '/home/me/.config/chromium/NativeMessagingHosts/com.tracely.companion.json',
    ]);
    expect(t.launcher.body).toBe("#!/bin/sh\nexec '/usr/bin/node' '/src/tracely/companion/dist/main.js' \"$@\"\n");
    expect(t.registryKeys).toEqual([]);
  });

  it('uses the macOS Application Support folders', () => {
    const t = hostTargets({ ...base, platform: 'darwin', home: '/Users/me', installed: (d) => d.endsWith('Google/Chrome') });
    expect(t.manifestPaths).toEqual(['/Users/me/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.tracely.companion.json']);
  });

  it('registers a .cmd launcher and HKCU keys on Windows', () => {
    const t = hostTargets({ ...base, platform: 'win32', home: 'C:\\Users\\me', localAppData: 'C:\\Users\\me\\AppData\\Local', node: 'C:\\node\\node.exe', mainJs: 'C:\\tracely\\main.js', installed: () => true });
    expect(t.launcher.path).toBe('C:\\Users\\me\\AppData\\Local\\Tracely\\tracely-host.cmd');
    expect(t.launcher.body).toBe('@echo off\r\n"C:\\node\\node.exe" "C:\\tracely\\main.js" %*\r\n');
    expect(t.registryKeys).toEqual([
      'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.tracely.companion',
      'HKCU\\Software\\Chromium\\NativeMessagingHosts\\com.tracely.companion',
    ]);
  });

  it('quotes paths with spaces and apostrophes for the shell', () => {
    const t = hostTargets({ ...base, mainJs: "/Users/o'neil/My Code/main.js", platform: 'darwin', home: '/Users/me', installed: () => false });
    expect(t.launcher.body).toContain("'/Users/o'\\''neil/My Code/main.js'");
  });
});
