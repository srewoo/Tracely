import { describe, expect, it } from 'vitest';
import { parseManifest } from './lockfiles';

const names = (file: string, text: string): string[] => parseManifest(file, text).map((p) => `${p.ecosystem}:${p.name}@${p.version}`);

describe('lockfile parsers', () => {
  it('reads package-lock v3, skipping the root and links, using the innermost nested name', () => {
    const text = JSON.stringify({ lockfileVersion: 3, packages: {
      '': { name: 'app', version: '1.0.0' },
      'node_modules/lodash': { version: '4.17.20' },
      'node_modules/a/node_modules/@scope/b': { version: '2.0.0' },
      'node_modules/linked': { link: true },
    } });
    expect(names('package-lock.json', text)).toEqual(['npm:lodash@4.17.20', 'npm:@scope/b@2.0.0']);
  });

  it('reads package-lock v1 nested dependencies', () => {
    const text = JSON.stringify({ lockfileVersion: 1, dependencies: { a: { version: '1.0.0', dependencies: { b: { version: '2.0.0' } } } } });
    expect(names('package-lock.json', text)).toEqual(['npm:a@1.0.0', 'npm:b@2.0.0']);
  });

  it('rejects malformed JSON loudly', () => {
    expect(() => parseManifest('package-lock.json', '{nope')).toThrow();
  });

  it('reads yarn.lock v1 and berry', () => {
    const v1 = '# yarn lockfile v1\n\n"@babel/core@^7.0.0", "@babel/core@^7.1.0":\n  version "7.2.0"\n  resolved "x"\n\nlodash@^4.17.0:\n  version "4.17.20"\n';
    expect(names('yarn.lock', v1)).toEqual(['npm:@babel/core@7.2.0', 'npm:lodash@4.17.20']);
    const berry = '__metadata:\n  version: 6\n\n"lodash@npm:^4.17.0":\n  version: 4.17.21\n  resolution: "lodash@npm:4.17.21"\n';
    expect(names('yarn.lock', berry)).toEqual(['npm:lodash@4.17.21']);
  });

  it('reads pnpm keys in v5, v6 and v9 styles and ignores snapshots', () => {
    const text = [
      'lockfileVersion: 9', 'importers:', '  .:', '    dependencies:', '      x: 1',
      'packages:', "  '@scope/pkg@1.2.3':", '    resolution: {}', '  /lodash@4.17.20(react@18.0.0):', '  /old/3.0.0:', '  /@s/old/2.0.0:',
      'snapshots:', '  ignored@9.9.9:',
    ].join('\n');
    expect(names('pnpm-lock.yaml', text)).toEqual(['npm:@scope/pkg@1.2.3', 'npm:lodash@4.17.20', 'npm:old@3.0.0', 'npm:@s/old@2.0.0']);
  });

  it('reads go.mod require lines and strips +incompatible', () => {
    const text = 'module m\n\ngo 1.21\n\nrequire github.com/a/b v1.2.3\n\nrequire (\n\tgithub.com/c/d v0.1.0 // indirect\n\tgithub.com/e/f v2.0.0+incompatible\n)\nreplace x => y v1.0.0\n';
    expect(names('svc/go.mod', text)).toEqual(['Go:github.com/a/b@1.2.3', 'Go:github.com/c/d@0.1.0', 'Go:github.com/e/f@2.0.0']);
  });

  it('reads only exact pins from requirements files', () => {
    const text = '# c\nDjango==3.0.0\nrequests[security]==2.0.0 ; python_version>"3"\nflask>=1.0\n-r other.txt\nnumpy==1.0.0 # why\n';
    expect(names('requirements-dev.txt', text)).toEqual(['PyPI:Django@3.0.0', 'PyPI:requests@2.0.0', 'PyPI:numpy@1.0.0']);
  });

  it('reads Pipfile.lock and ignores unpinned entries', () => {
    const text = JSON.stringify({ default: { a: { version: '==1.0' }, b: { git: 'x' } }, develop: { c: { version: '==2.0' } } });
    expect(names('Pipfile.lock', text)).toEqual(['PyPI:a@1.0', 'PyPI:c@2.0']);
  });

  it('reads poetry.lock and Cargo.lock, skipping local crates', () => {
    const poetry = '[[package]]\nname = "requests"\nversion = "2.25.0"\n\n[[package]]\nname = "idna"\nversion = "3.0"\n';
    expect(names('poetry.lock', poetry)).toEqual(['PyPI:requests@2.25.0', 'PyPI:idna@3.0']);
    const cargo = '[[package]]\nname = "me"\nversion = "0.1.0"\n\n[[package]]\nname = "time"\nversion = "0.1.43"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n';
    expect(names('Cargo.lock', cargo)).toEqual(['crates.io:time@0.1.43']);
  });

  it('reads Gemfile.lock specs but not their dependency lines', () => {
    const text = 'GEM\n  remote: https://rubygems.org/\n  specs:\n    rails (6.0.0)\n      actionpack (= 6.0.0)\n    rack (2.0.0)\n\nDEPENDENCIES\n  rails\n';
    expect(names('Gemfile.lock', text)).toEqual(['RubyGems:rails@6.0.0', 'RubyGems:rack@2.0.0']);
  });

  it('reads composer.lock and strips the leading v', () => {
    const text = JSON.stringify({ packages: [{ name: 'a/b', version: 'v1.2.3' }], 'packages-dev': [{ name: 'c/d', version: '2.0.0' }] });
    expect(names('composer.lock', text)).toEqual(['Packagist:a/b@1.2.3', 'Packagist:c/d@2.0.0']);
  });
});
