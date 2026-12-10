import { relative, isAbsolute, sep } from 'node:path';
import { z } from 'zod';
import { OsvVulnSchema, toAdvisory, type Hit, type ParsedPackage } from './advisory';
import type { ToolRunner } from './runner';

const OutputSchema = z.object({
  results: z.array(z.object({
    source: z.object({ path: z.string() }),
    packages: z.array(z.object({
      package: z.object({ name: z.string(), version: z.string(), ecosystem: z.string() }),
      vulnerabilities: z.array(OsvVulnSchema).default([]),
      groups: z.array(z.object({ ids: z.array(z.string()), max_severity: z.union([z.string(), z.number()]).optional() })).default([]),
    })).default([]),
  })).default([]),
});

export interface ScannerResult {
  readonly hits: Hit[];
  /** Every package osv-scanner looked at, vulnerable or not. */
  readonly packages: Array<ParsedPackage & { manifest: string }>;
}

/** Maps osv-scanner JSON (v1 and v2 share this shape) to hits; paths become repository-relative. */
export function parseOsvScanner(text: string, repoPath: string): ScannerResult {
  const out = OutputSchema.parse(JSON.parse(text));
  const hits: Hit[] = [];
  const packages: ScannerResult['packages'] = [];
  for (const r of out.results) {
    const manifest = (isAbsolute(r.source.path) ? relative(repoPath, r.source.path) : r.source.path).split(sep).join('/');
    if (manifest.startsWith('..')) continue;
    for (const entry of r.packages) {
      const pkg = { ...entry.package, manifest };
      packages.push(pkg);
      const score = new Map(entry.groups.flatMap((g) => g.ids.map((id) => [id, g.max_severity] as const)));
      for (const v of entry.vulnerabilities) hits.push({ pkg, advisory: toAdvisory(v, pkg, score.get(v.id)) });
    }
  }
  return { hits, packages };
}

const isUsage = (code: number | null, stdout: string): boolean => code !== 0 && code !== 1 && !stdout.trim().startsWith('{');

/** Exit 1 means "vulnerabilities found". v2 syntax first; an old v1 binary rejects `scan source`. Null = not installed. */
export async function runOsvScanner(repoPath: string, run: ToolRunner): Promise<ScannerResult | null> {
  const v2 = await run('osv-scanner', ['scan', 'source', '-r', '--format', 'json', '.'], repoPath, 180_000);
  if (v2.missing) return null;
  // Exit 128 with no output is osv-scanner's "no supported manifests found", not a failure.
  if (v2.code === 128 && !v2.stdout.trim()) return { hits: [], packages: [] };
  if (!isUsage(v2.code, v2.stdout)) return parseOsvScanner(v2.stdout, repoPath);
  const v1 = await run('osv-scanner', ['--format', 'json', '-r', '.'], repoPath, 180_000);
  if (isUsage(v1.code, v1.stdout)) throw new Error(`osv-scanner failed (exit ${v1.code ?? 'timeout'}).`);
  return parseOsvScanner(v1.stdout, repoPath);
}
