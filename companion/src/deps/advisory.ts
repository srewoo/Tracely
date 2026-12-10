import { z } from 'zod';
import type { Severity } from '@tracely/shared';

/** One package we checked, and where it is declared. */
export interface ParsedPackage {
  readonly name: string;
  readonly version: string;
  /** OSV ecosystem name: npm, PyPI, Go, crates.io, RubyGems, Packagist. */
  readonly ecosystem: string;
}
export interface DepPackage extends ParsedPackage {
  /** Repository-relative manifest or lockfile. */
  readonly manifest: string;
}

export interface Advisory {
  readonly id: string;
  readonly aliases: readonly string[];
  readonly summary: string;
  readonly severity: Severity;
  /** Lowest fixed version above the installed one, when the advisory names one. */
  readonly fixed?: string;
}

/** A symbol-level call found by govulncheck: your code reaches the vulnerable function. */
export interface CalledAt {
  readonly symbol: string;
  readonly file: string;
  readonly line: number;
}

export interface Hit {
  readonly pkg: DepPackage;
  readonly advisory: Advisory;
  readonly called?: CalledAt;
}

// External data: every field is optional and falls back rather than failing the whole advisory.
const opt = <T extends z.ZodType>(t: T) => t.optional().catch(undefined);
export const OsvVulnSchema = z.object({
  id: z.string(),
  aliases: opt(z.array(z.string())),
  summary: opt(z.string()),
  details: opt(z.string()),
  database_specific: opt(z.object({ severity: opt(z.string()) })),
  affected: opt(z.array(z.object({
    package: opt(z.object({ name: opt(z.string()) })),
    ranges: opt(z.array(z.object({ events: opt(z.array(z.object({ fixed: opt(z.string()) }))) }))),
  }))),
});
export type OsvVuln = z.infer<typeof OsvVulnSchema>;

const RANK: Readonly<Record<Severity, number>> = { low: 0, medium: 1, high: 2, critical: 3 };
export const maxSeverity = (a: Severity, b: Severity): Severity => (RANK[b] > RANK[a] ? b : a);

export function severityFromWord(word: string | undefined): Severity | undefined {
  switch (word?.toUpperCase()) {
    case 'CRITICAL': return 'critical';
    case 'HIGH': return 'high';
    case 'MODERATE': case 'MEDIUM': return 'medium';
    case 'LOW': return 'low';
    default: return undefined;
  }
}

/** CVSS base score bands (osv-scanner reports a numeric max_severity). */
export function severityFromScore(score: string | number | undefined): Severity | undefined {
  const n = typeof score === 'number' ? score : Number.parseFloat(score ?? '');
  if (!Number.isFinite(n)) return undefined;
  if (n >= 9) return 'critical';
  if (n >= 7) return 'high';
  if (n >= 4) return 'medium';
  return 'low';
}

/** Numeric-aware dot compare; good enough to pick "the next fixed version", not a full semver. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string): string[] => v.replace(/^v/i, '').split(/[.+-]/);
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '0';
    const y = pb[i] ?? '0';
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) { if (Number(x) !== Number(y)) return Number(x) - Number(y); }
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

function fixedVersion(osv: OsvVuln, name: string, installed: string): string | undefined {
  const all = osv.affected ?? [];
  const same = all.filter((a) => a.package?.name?.toLowerCase() === name.toLowerCase());
  const fixes = (same.length > 0 ? same : all)
    .flatMap((a) => (a.ranges ?? []).flatMap((r) => (r.events ?? []).map((e) => e.fixed)))
    .filter((f): f is string => typeof f === 'string' && compareVersions(f, installed) > 0)
    .sort(compareVersions);
  return fixes[0];
}

/** `score` is osv-scanner's group max_severity, used only when the advisory has no severity word. */
export function toAdvisory(osv: OsvVuln, pkg: ParsedPackage, score?: string | number): Advisory {
  const summary = (osv.summary ?? osv.details?.split('\n')[0] ?? `See https://osv.dev/${osv.id}`).trim().slice(0, 300);
  const fixed = fixedVersion(osv, pkg.name, pkg.version);
  return {
    id: osv.id,
    aliases: osv.aliases ?? [],
    summary,
    severity: severityFromWord(osv.database_specific?.severity) ?? severityFromScore(score) ?? 'medium',
    ...(fixed ? { fixed } : {}),
  };
}

/** Prefer the CVE number people search for; fall back to the database id. */
export const displayId = (a: Advisory): string => a.aliases.find((x) => x.startsWith('CVE-')) ?? a.id;
