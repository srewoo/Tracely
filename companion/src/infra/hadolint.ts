import { execFile } from 'node:child_process';
import { z } from 'zod';
import { toolEnv, which } from '../exec-env';
import { assertSafeRepoConfig } from '../repo/repo-config';
import type { InfraIssue } from './types';

/** Outcome of one hadolint run. `missing` means the binary is not installed (ENOENT). */
export type HadolintResult = { readonly status: 'missing' } | { readonly status: 'ran'; readonly stdout: string };
export type HadolintRunner = (absFile: string, cwd: string) => Promise<HadolintResult>;

const OutputSchema = z.array(z.object({
  code: z.string(),
  level: z.string(),
  line: z.number().int().positive(),
  message: z.string(),
}));

/** hadolint exits 1 when it has findings, so only ENOENT and a timeout count as "did not run". */
export const runHadolint: HadolintRunner = async (absFile, cwd) => {
  // The same gate as for git: nothing else is pointed at a repository Tracely would refuse.
  await assertSafeRepoConfig(cwd);
  return execHadolint(absFile, cwd);
};

const execHadolint: HadolintRunner = (absFile, cwd) => new Promise((resolve) => {
  const bin = which('hadolint');
  if (!bin) return resolve({ status: 'missing' });
  execFile(bin, ['--format', 'json', absFile], { cwd, env: toolEnv(), timeout: 30_000, maxBuffer: 10 * 1024 * 1024 }, (err, stdout) => {
    const code = typeof err === 'object' && err !== null && 'code' in err ? err.code : undefined;
    resolve(code === 'ENOENT' ? { status: 'missing' } : { status: 'ran', stdout: String(stdout) });
  });
});

const LEVELS: Readonly<Record<string, InfraIssue['severity']>> = { error: 'medium', warning: 'low' };

/**
 * hadolint rules that point at a container that misbehaves (signals not reaching the app, failures hidden in a
 * pipe, a broken instruction), not at hygiene. On nine real services the pinning and tidiness rules (DL3008
 * "pin apt versions", DL3020 "COPY not ADD", DL3042 "pip cache", ...) made up nearly all hadolint output;
 * Tracely leaves those to the team's own linter. ShellCheck (SC) errors are kept: they are broken shell.
 */
const KEPT = new Set(['DL3000', 'DL3002', 'DL3004', 'DL3011', 'DL3012', 'DL3021', 'DL3022', 'DL3023', 'DL3024', 'DL3025', 'DL3029', 'DL3044', 'DL3045', 'DL4003', 'DL4004', 'DL4005', 'DL4006']);
const kept = (code: string, level: string): boolean => KEPT.has(code) || (code.startsWith('SC') && level === 'error');

/** Error and warning results of the rules above; unparseable output yields nothing. */
export function hadolintIssues(stdout: string, lines: readonly string[]): InfraIssue[] {
  let json: unknown;
  try { json = JSON.parse(stdout); } catch { return []; }
  const parsed = OutputSchema.safeParse(json);
  if (!parsed.success) return [];
  return parsed.data.flatMap((r) => {
    const severity = LEVELS[r.level];
    if (!severity || !kept(r.code, r.level)) return [];
    return [{
      rule: `hadolint:${r.code}`, title: `${r.code}: ${r.message}`.slice(0, 160),
      summary: `hadolint reports: ${r.message}`, trigger: `hadolint rule ${r.code} matched this line.`,
      severity, category: 'infra' as const, line: r.line, endLine: r.line, excerpt: (lines[r.line - 1] ?? '').trim().slice(0, 400),
      verify: `Read https://github.com/hadolint/hadolint/wiki/${r.code} and check whether it applies here.`,
      fix: 'Follow the hadolint rule guidance for this instruction.',
    }];
  });
}
