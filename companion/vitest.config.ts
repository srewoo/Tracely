import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { testTimeout: 20_000, server: { deps: { inline: [/@tracely\/shared/] } } },
});
