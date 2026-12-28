import { readText, stat } from '../platform/fs';
import type { Finding, InfraReport } from '@tracely/shared';
import { log } from '../log';
import { insideRepo } from '../repo-read';
import { checkDockerfile } from './dockerfile';
import { checkKubernetes, isWorkloadManifest } from './kubernetes';
import { checkMigration } from './migrations';
import { toFinding, type InfraIssue, type InfraKind } from './types';

const MAX_BYTES = 400 * 1024;
// A schema.sql or data.sql outside a migrations folder builds a database from nothing; it changes no live one.
const SNAPSHOT = /^(schema|data|structure)\.sql$/i;
const DOWN_MIGRATION = /(?:^|[._-])(?:down|rollback|revert|undo)(?:[._-]|$)|^U\d+__/i;

const base = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

function isDockerfileName(path: string): boolean {
  const name = base(path).toLowerCase();
  return name === 'dockerfile' || name.startsWith('dockerfile.') || name.endsWith('.dockerfile') || name === 'containerfile';
}

function isMigrationPath(path: string): boolean {
  if (!/\.sql$/i.test(path) || DOWN_MIGRATION.test(base(path))) return false; // down scripts drop things on purpose
  if (/migrat|flyway|liquibase/i.test(path)) return true;
  return !SNAPSHOT.test(base(path)) && /(?:^|\/)(db|schema)\//i.test(path);
}

/** Which kind of infrastructure file this is. Kubernetes needs the text: apiVersion plus a workload kind. */
export function isInfraFile(path: string, text?: string): InfraKind | null {
  if (isDockerfileName(path)) return 'dockerfile';
  if (isMigrationPath(path)) return 'migration';
  if (/\.ya?ml$/i.test(path) && text !== undefined && isWorkloadManifest(text)) return 'kubernetes';
  return null;
}

async function readCandidate(repoPath: string, rel: string): Promise<string | null> {
  try {
    const abs = await insideRepo(repoPath, rel);
    if (!abs || (await stat(abs)).size > MAX_BYTES) return null;
    return await readText(abs);
  } catch (err) {
    log('warn', `infra: cannot read ${rel}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

interface Hit { readonly kind: InfraKind; readonly file: string; readonly issue: InfraIssue }

/** Runs the Dockerfile, Kubernetes, and SQL-migration rules over the files in scope. */
export async function checkInfra(repoPath: string, files: readonly string[]): Promise<{ findings: Finding[]; report: InfraReport }> {
  const counts: Record<InfraKind, number> = { dockerfile: 0, kubernetes: 0, migration: 0 };
  const hits: Hit[] = [];
  for (const file of files) {
    const quick = isDockerfileName(file) || isMigrationPath(file) || /\.ya?ml$/i.test(file);
    const text = quick ? await readCandidate(repoPath, file) : null;
    if (text === null) continue;
    const kind = isInfraFile(file, text);
    if (!kind) continue;
    counts[kind]++;
    const issues = kind === 'dockerfile' ? checkDockerfile(text) : kind === 'kubernetes' ? checkKubernetes(text) : checkMigration(text, file);
    hits.push(...issues.map((issue) => ({ kind, file, issue })));
  }
  hits.sort((a, b) => a.file.localeCompare(b.file) || a.issue.line - b.issue.line);
  const findings = hits.map((h, i) => toFinding(`i${i + 1}`, h.kind, h.file, h.issue));
  return { findings, report: { dockerfiles: counts.dockerfile, kubernetes: counts.kubernetes, migrations: counts.migration } };
}
