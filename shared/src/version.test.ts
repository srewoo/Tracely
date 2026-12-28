import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VERSION } from './version';

describe('VERSION', () => {
  const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

  it.each(['extension/public/manifest.json', 'extension/package.json', 'engine/package.json', 'shared/package.json'])('matches %s', (path) => {
    expect(JSON.parse(read(path))).toMatchObject({ version: VERSION });
  });

  it('matches the README', () => {
    expect(read('README.md')).toContain(`**Version ${VERSION}.**`);
  });
});
