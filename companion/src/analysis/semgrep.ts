import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { z } from 'zod';
import { toolEnv, which } from '../exec-env';
import { exists } from '../fsutil';
import { log } from '../log';
import { assertSafeRepoConfig } from '../repo/repo-config';
import type { StaticIssue } from './rules';

const CONFIGS = ['.semgrep.yml', '.semgrep.yaml', '.semgrep'];
const ResultSchema = z.object({
  results: z.array(z.object({
    check_id: z.string(),
    path: z.string(),
    start: z.object({ line: z.number() }),
    end: z.object({ line: z.number() }),
    extra: z.object({ message: z.string().default(''), severity: z.string().default('WARNING') }),
  })).default([]),
});

export type SemgrepOutcome = { readonly status: 'used'; readonly issues: StaticIssue[] } | { readonly status: 'not-installed' | 'no-config' | 'failed'; readonly issues: [] };

function run(cmd: string, args: readonly string[], cwd: string, timeoutMs: number): Promise<{ code: number | null; stdout: string; missing: boolean }> {
  return new Promise((resolve) => {
    execFile(cmd, [...args], { cwd, timeout: timeoutMs, maxBuffer: 50 * 1024 * 1024, env: toolEnv({ SEMGREP_SEND_METRICS: 'off' }) }, (err, stdout) => {
      const missing = typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT';
      const code = err && 'code' in err && typeof err.code === 'number' ? err.code : err ? null : 0;
      resolve({ code, stdout: String(stdout), missing });
    });
  });
}

const SEVERITY: Readonly<Record<string, StaticIssue['severity']>> = { ERROR: 'high', WARNING: 'medium', INFO: 'low' };

/**
 * Runs Semgrep only when it is already installed and the repository ships its own rules.
 * Tracely never downloads rules from the Semgrep registry, and metrics are off.
 */
export async function runSemgrep(repoPath: string): Promise<SemgrepOutcome> {
  const config = (await Promise.all(CONFIGS.map(async (c) => ((await exists(join(repoPath, c))) ? c : null)))).find(Boolean);
  if (!config) return { status: 'no-config', issues: [] };
  const bin = which('semgrep');
  if (!bin) return { status: 'not-installed', issues: [] };
  // Semgrep runs git to list files.
  await assertSafeRepoConfig(repoPath);
  const version = await run(bin, ['--version'], repoPath, 10_000);
  if (version.missing) return { status: 'not-installed', issues: [] };
  const scan = await run(bin, ['scan', '--config', config, '--json', '--metrics=off', '--quiet', '--timeout', '30'], repoPath, 180_000);
  const parsed = ResultSchema.safeParse((() => { try { return JSON.parse(scan.stdout) as unknown; } catch { return null; } })());
  if (!parsed.success) {
    log('warn', `semgrep failed (exit ${scan.code ?? 'timeout'})`);
    return { status: 'failed', issues: [] };
  }
  return {
    status: 'used',
    issues: parsed.data.results.map((r) => ({
      rule: `semgrep:${r.check_id}`, title: r.extra.message.split('\n')[0]?.slice(0, 120) || r.check_id,
      summary: r.extra.message, trigger: `Matched Semgrep rule ${r.check_id}`, severity: SEVERITY[r.extra.severity] ?? 'medium',
      file: r.path, line: r.start.line, endLine: r.end.line,
      verify: 'Review the matched code against the rule\'s intent.', fix: 'Follow the rule\'s guidance for this pattern.',
    })),
  };
}
