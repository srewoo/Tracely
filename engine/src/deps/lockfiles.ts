import { basename } from '../platform/path';
import type { ParsedPackage } from './advisory';
import { parsePackageLock, parsePnpmLock, parseYarnLock } from './lockfiles-js';
import {
  parseComposerLock, parseGemfileLock, parseGoMod, parsePipfileLock, parseRequirements, parseTomlPackages,
} from './lockfiles-other';

export const MANIFEST_NAME = /^(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|go\.mod|Pipfile\.lock|poetry\.lock|Cargo\.lock|Gemfile\.lock|composer\.lock|requirements[\w.-]*\.txt)$/;

/** Throws on a malformed file; the caller reports it without failing the other manifests. */
export function parseManifest(file: string, text: string): ParsedPackage[] {
  const name = basename(file);
  switch (name) {
    case 'package-lock.json': return parsePackageLock(text);
    case 'yarn.lock': return parseYarnLock(text);
    case 'pnpm-lock.yaml': return parsePnpmLock(text);
    case 'go.mod': return parseGoMod(text);
    case 'Pipfile.lock': return parsePipfileLock(text);
    case 'poetry.lock': return parseTomlPackages(text, 'PyPI');
    case 'Cargo.lock': return parseTomlPackages(text, 'crates.io');
    case 'Gemfile.lock': return parseGemfileLock(text);
    case 'composer.lock': return parseComposerLock(text);
    default: return /^requirements/.test(name) ? parseRequirements(text) : [];
  }
}
