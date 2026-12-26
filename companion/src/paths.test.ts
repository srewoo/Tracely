import { chmodSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDir, useTempHome } from '../test/helpers';
import { securePrivateDirs } from './paths';

const mode = (path: string): number => statSync(path).mode & 0o777;

describe.skipIf(process.platform === 'win32')('data folder', () => {
  useTempHome();

  it('is created owner-only, and existing folders are tightened', async () => {
    process.env.TRACELY_HOME = join(tempDir(), 'new');
    await securePrivateDirs();
    expect(mode(process.env.TRACELY_HOME)).toBe(0o700);
    mkdirSync(join(process.env.TRACELY_HOME, 'runs'));
    chmodSync(join(process.env.TRACELY_HOME, 'runs'), 0o755);
    chmodSync(process.env.TRACELY_HOME, 0o755);
    await securePrivateDirs();
    expect([mode(process.env.TRACELY_HOME), mode(join(process.env.TRACELY_HOME, 'runs'))]).toEqual([0o700, 0o700]);
  });
});
