import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Many tests run dozens of real git commands: a few seconds alone, over 20 on a machine that is busy or runs antivirus.
  test: { setupFiles: ['./test/setup.ts'], testTimeout: 60_000, server: { deps: { inline: [/@tracely\/shared/] } } },
});
