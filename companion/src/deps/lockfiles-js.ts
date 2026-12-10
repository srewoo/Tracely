import { z } from 'zod';
import type { ParsedPackage } from './advisory';

const NPM = 'npm';
const pkg = (name: string, version: string): ParsedPackage => ({ name, version, ecosystem: NPM });

const LockV1Dep: z.ZodType<{ version?: string; dependencies?: Record<string, unknown> }> = z.lazy(() =>
  z.object({ version: z.string().optional(), dependencies: z.record(z.string(), LockV1Dep).optional() }));
const PackageLockSchema = z.object({
  packages: z.record(z.string(), z.object({ version: z.string().optional(), link: z.boolean().optional() })).optional(),
  dependencies: z.record(z.string(), LockV1Dep).optional(),
});

function walkV1(deps: Record<string, unknown> | undefined, out: ParsedPackage[]): void {
  for (const [name, raw] of Object.entries(deps ?? {})) {
    const dep = raw as { version?: string; dependencies?: Record<string, unknown> };
    if (dep.version && /^\d/.test(dep.version)) out.push(pkg(name, dep.version));
    walkV1(dep.dependencies, out);
  }
}

/** v2/v3 `packages` map keyed "node_modules/<name>" (nested keys end in the real name); v1 `dependencies` tree. */
export function parsePackageLock(text: string): ParsedPackage[] {
  const parsed = PackageLockSchema.parse(JSON.parse(text));
  const out: ParsedPackage[] = [];
  for (const [key, entry] of Object.entries(parsed.packages ?? {})) {
    const at = key.lastIndexOf('node_modules/');
    if (key === '' || at < 0 || entry.link || !entry.version) continue;
    out.push(pkg(key.slice(at + 'node_modules/'.length), entry.version));
  }
  if (!parsed.packages) walkV1(parsed.dependencies, out);
  return out;
}

/** yarn.lock v1 and berry: a header line of `name@range` specs, then an indented `version`. */
export function parseYarnLock(text: string): ParsedPackage[] {
  const out: ParsedPackage[] = [];
  let name: string | null = null;
  for (const line of text.split('\n')) {
    if (/^\S.*:\s*$/.test(line) && !line.startsWith('#')) {
      const spec = line.replace(/:\s*$/, '').split(',')[0]?.trim().replace(/^"|"$/g, '') ?? '';
      const at = spec.lastIndexOf('@');
      name = at > 0 && !spec.startsWith('__metadata') ? spec.slice(0, at).replace(/^npm:/, '') : null;
      continue;
    }
    const m = /^\s+version:?\s+"?([^"\s]+)"?\s*$/.exec(line);
    if (m?.[1] && name) { out.push(pkg(name, m[1])); name = null; }
  }
  return out;
}

/** Keys under `packages:` — `/name@1.2.3` (v6), `name@1.2.3` (v9) or `/name/1.2.3` (v5). Best effort. */
export function parsePnpmLock(text: string): ParsedPackage[] {
  const seen = new Set<string>();
  const out: ParsedPackage[] = [];
  let inPackages = false;
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) { inPackages = line.startsWith('packages:'); continue; }
    if (!inPackages) continue;
    const m = /^ {2}'?\/?((?:@[^@/\s']+\/)?[^@/\s']+)@(\d[^:'()\s_]*)/.exec(line)
      ?? /^ {2}'?\/((?:@[^/\s']+\/)?[^/\s']+)\/(\d[^:'()\s_]*)/.exec(line);
    if (!m?.[1] || !m[2] || !/:\s*$/.test(line)) continue;
    const key = `${m[1]}@${m[2]}`;
    if (!seen.has(key)) { seen.add(key); out.push(pkg(m[1], m[2])); }
  }
  return out;
}
