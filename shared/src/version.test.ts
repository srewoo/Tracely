import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VERSION, compareVersions } from './version';

describe('compareVersions', () => {
  it('compares numerically by major, minor, patch', () => {
    expect(compareVersions('0.1.0', '0.1.0')).toBe(0);
    expect(compareVersions('0.2.0', '0.10.0')).toBe(-1);
    expect(compareVersions('1.0.0', '0.9.9')).toBe(1);
  });
});

describe('VERSION', () => {
  const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

  it.each(['extension/public/manifest.json', 'extension/package.json', 'companion/package.json', 'shared/package.json'])('matches %s', (path) => {
    expect(JSON.parse(read(path))).toMatchObject({ version: VERSION });
  });

  it('matches the README', () => {
    expect(read('README.md')).toContain(`**Version ${VERSION}.**`);
  });
});
