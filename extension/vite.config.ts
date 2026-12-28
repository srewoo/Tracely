import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import preact from '@preact/preset-vite';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { GRAMMAR_FILES } from '../engine/src/analysis/grammars';

const entry = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** Ships the parser and only the grammars the engine uses. Extensions may not download code. */
function grammars(): Plugin {
  const dir = join(dirname(createRequire(import.meta.url).resolve('@vscode/tree-sitter-wasm/package.json')), 'wasm');
  return {
    name: 'tracely-grammars',
    apply: 'build',
    generateBundle() {
      const available = new Set(readdirSync(dir));
      for (const file of GRAMMAR_FILES) {
        if (!available.has(file)) this.error(`${file} is missing from @vscode/tree-sitter-wasm`);
        this.emitFile({ type: 'asset', fileName: `wasm/${file}`, source: readFileSync(join(dir, file)) });
      }
    },
  };
}

/**
 * The parser's wrapper looks for its own address, which it only knows how to find in Node and in a page, and
 * throws in a worker. The engine always says where the .wasm files are, so no address is needed. Its two
 * `eval` calls serve C code with inline JavaScript, which no grammar has and extensions forbid.
 */
function parserInWorker(): Plugin {
  const patches: ReadonlyArray<readonly [string, string, number]> = [
    ["throw new Error('Unable to determine script URL');", 'return undefined;', 1],
    ['eval(func)', 'undefined', 2],
  ];
  return {
    name: 'tracely-parser-in-worker',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      // Only the file itself: Vite also makes small modules of its own named after it, with a `?` suffix.
      if (!id.endsWith('/tree-sitter-wasm/wasm/tree-sitter.js')) return null;
      let out = code;
      for (const [from, to, times] of patches) {
        if (out.split(from).length - 1 !== times) this.error(`@vscode/tree-sitter-wasm changed: expected ${times} × ${from}`);
        out = out.replaceAll(from, to);
      }
      return { code: out, map: null };
    },
  };
}

export default defineConfig({
  plugins: [preact(), grammars(), parserInWorker()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome120',
    modulePreload: false,
    rollupOptions: {
      input: {
        panel: entry('./panel.html'), report: entry('./report.html'), engine: entry('./engine.html'),
        worker: entry('./src/engine/worker.ts'), background: entry('./src/background/index.ts'), recorder: entry('./src/recorder/recorder.ts'),
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  test: { environment: 'jsdom', server: { deps: { inline: [/@tracely\//] } } },
});
