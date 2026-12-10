import { z } from 'zod';
import type { ParsedPackage } from './advisory';

const p = (ecosystem: string, name: string, version: string): ParsedPackage => ({ name, version, ecosystem });

/** `require` lines (single or block). Versions lose `+incompatible`; OSV wants plain semver. */
export function parseGoMod(text: string): ParsedPackage[] {
  const out: ParsedPackage[] = [];
  let inBlock = false;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (/^require\s*\(/.test(line)) { inBlock = true; continue; }
    if (inBlock && line === ')') { inBlock = false; continue; }
    const m = (inBlock ? /^(\S+)\s+(v\S+)$/ : /^require\s+(\S+)\s+(v\S+)$/).exec(line);
    if (m?.[1] && m[2]) out.push(p('Go', m[1], m[2].replace(/^v/, '').replace(/\+incompatible$/, '')));
  }
  return out;
}

/** Only exact pins (`name==1.2.3`) are known versions; ranges are skipped on purpose. */
export function parseRequirements(text: string): ParsedPackage[] {
  const out: ParsedPackage[] = [];
  for (const raw of text.split('\n')) {
    const m = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*==\s*([A-Za-z0-9.+!_-]+)\s*(?:;.*|#.*|\\)?\s*$/.exec(raw);
    if (m?.[1] && m[2]) out.push(p('PyPI', m[1], m[2]));
  }
  return out;
}

const PipfileLockSchema = z.object({
  default: z.record(z.string(), z.object({ version: z.string().optional() })).optional(),
  develop: z.record(z.string(), z.object({ version: z.string().optional() })).optional(),
});
export function parsePipfileLock(text: string): ParsedPackage[] {
  const lock = PipfileLockSchema.parse(JSON.parse(text));
  return [...Object.entries(lock.default ?? {}), ...Object.entries(lock.develop ?? {})]
    .flatMap(([name, e]) => (e.version?.startsWith('==') ? [p('PyPI', name, e.version.slice(2))] : []));
}

/** poetry.lock and Cargo.lock share `[[package]]` tables with name/version. Cargo's own crates have no `source`. */
export function parseTomlPackages(text: string, ecosystem: 'PyPI' | 'crates.io'): ParsedPackage[] {
  const out: ParsedPackage[] = [];
  for (const block of text.split(/^\[\[package\]\]\s*$/m).slice(1)) {
    const field = (k: string): string | undefined => new RegExp(`^${k}\\s*=\\s*"([^"]*)"`, 'm').exec(block)?.[1];
    const name = field('name');
    const version = field('version');
    if (name && version && (ecosystem === 'PyPI' || field('source'))) out.push(p(ecosystem, name, version));
  }
  return out;
}

/** Gemfile.lock `specs:` entries sit at exactly four spaces: `    name (1.2.3)`. */
export function parseGemfileLock(text: string): ParsedPackage[] {
  const out: ParsedPackage[] = [];
  for (const line of text.split('\n')) {
    const m = /^ {4}([A-Za-z0-9._-]+) \(([^)\s,]+)\)\s*$/.exec(line);
    if (m?.[1] && m[2]) out.push(p('RubyGems', m[1], m[2]));
  }
  return out;
}

const ComposerSchema = z.object({
  packages: z.array(z.object({ name: z.string(), version: z.string() })).optional(),
  'packages-dev': z.array(z.object({ name: z.string(), version: z.string() })).optional(),
});
export function parseComposerLock(text: string): ParsedPackage[] {
  const lock = ComposerSchema.parse(JSON.parse(text));
  return [...(lock.packages ?? []), ...(lock['packages-dev'] ?? [])]
    .map((x) => p('Packagist', x.name, x.version.replace(/^v/, '')));
}
