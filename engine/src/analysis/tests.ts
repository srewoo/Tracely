import { basename, dirname, join, normalize } from '../platform/path';
import type { TestLink } from '@tracely/shared';
import type { SourceFile } from './files';

const TEST_FILE = /(\.(test|spec)\.[cm]?[jt]sx?$)|(_test\.go$)|((^|\/)test_[^/]+\.py$)|(_test\.py$)|(_spec\.rb$)|(Tests?\.(java|cs|php)$)|(_(test|unittest)\.(c|cc|cpp|cxx)$)|((^|\/)test_[^/]+\.(c|cc|cpp|cxx)$)|((^|\/)(__tests__|tests?|spec)\/)/;

export const isTestFile = (path: string): boolean => TEST_FILE.test(path);

const JS_EXT = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '/index.ts', '/index.js'];

function jsImports(file: SourceFile, known: ReadonlySet<string>): string[] {
  const found: string[] = [];
  for (const m of file.text.matchAll(/(?:from\s+|require\(\s*|import\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const base = normalize(join(dirname(file.path), m[1] ?? ''));
    const hit = JS_EXT.map((ext) => base + ext).find((p) => known.has(p));
    if (hit) found.push(hit);
  }
  return found;
}

function pythonImports(file: SourceFile, known: ReadonlySet<string>): string[] {
  const found: string[] = [];
  for (const m of file.text.matchAll(/^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+))/gm)) {
    const module = (m[1] ?? m[2] ?? '').replace(/\./g, '/');
    const hit = [`${module}.py`, `${module}/__init__.py`, `src/${module}.py`].find((p) => known.has(p));
    if (hit) found.push(hit);
  }
  return found;
}

/** Test files named after their subject: foo_test.go → foo.go, FooTest.java → Foo.java, foo_spec.rb → foo.rb. */
function namedSubject(path: string, byName: ReadonlyMap<string, readonly string[]>): string[] {
  const name = basename(path);
  const subject = name
    .replace(/_test\.go$/, '.go')
    .replace(/Tests?\.(java|cs|php)$/, '.$1')
    .replace(/_spec\.rb$/, '.rb')
    .replace(/^test_(.+\.py)$/, '$1')
    .replace(/_test\.py$/, '.py')
    .replace(/_(test|unittest)\.(c|cc|cpp|cxx)$/, '.$2')
    .replace(/^test_(.+\.(c|cc|cpp|cxx))$/, '$1')
    .replace(/\.(test|spec)(\.[cm]?[jt]sx?)$/, '$2');
  return subject === name ? [] : [...(byName.get(subject) ?? [])];
}

/**
 * A Go test lives in the package it tests and can call any of its files, and is rarely named after one; on
 * one real service, linking by name found tests for 8 of 328 files while 134 test files existed.
 */
function goPackage(test: string, known: ReadonlySet<string>): string[] {
  const dir = dirname(test);
  return [...known].filter((p) => p.endsWith('.go') && dirname(p) === dir);
}

/** Which source files each test appears to exercise, from its imports and naming (Go: its package). */
export function linkTests(files: readonly SourceFile[]): TestLink[] {
  const known = new Set(files.map((f) => f.path));
  const byName = new Map<string, string[]>();
  for (const f of files) if (!isTestFile(f.path)) byName.set(basename(f.path), [...(byName.get(basename(f.path)) ?? []), f.path]);
  return files.filter((f) => isTestFile(f.path)).map((f) => {
    const imports = f.lang === 'python' ? pythonImports(f, known) : /[jt]sx?$/.test(f.path) ? jsImports(f, known) : f.lang === 'go' ? goPackage(f.path, known) : [];
    const covers = [...new Set([...imports, ...namedSubject(f.path, byName)])].filter((p) => !isTestFile(p));
    return { test: f.path, covers };
  });
}
