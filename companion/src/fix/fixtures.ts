import { execFileSync } from 'node:child_process';
import type { Run } from '@tracely/shared';
import { connectFolder } from '../repo/connect';
import { saveRun } from '../store/runs';
import { makeRepo } from '../../test/helpers';

export const SOURCE = 'export function applyCoupon(total, coupon) {\n  return total - coupon.amount;\n}\n';
export const FIXED_LINE = '  return coupon.expired ? total : total - coupon.amount;';
export const REPLY = { edits: [{ file: 'src/cart.ts', startLine: 2, endLine: 2, replacement: FIXED_LINE }], explanation: 'Skips expired coupons.' };

export const gitOut = (dir: string, ...args: string[]): string => execFileSync('git', args, { cwd: dir }).toString();

export function runFor(repoId: string, sha: string, file = 'src/cart.ts'): Run {
  return {
    runId: 'r-fix', repoId, symptom: 's', model: 'm', status: 'done', stage: 'ready', filesScanned: 0, error: null, startedAt: '', finishedAt: null,
    provenance: { repoId, sha, source: 'folder', provider: 'ollama', model: 'm', local: true, startedAt: '', finishedAt: '' },
    findings: [{
      id: 'f1', title: 'Expired coupons apply', summary: 's', trigger: 't', severity: 'high', severityRationale: '', confidence: 'medium', confidenceRationale: '',
      flow: { name: '', inferred: true, steps: [] }, verify: 'v',
      evidence: [{ file, startLine: 2, endLine: 2, excerpt: 'return total - coupon.amount;', type: 'model-inferred' }],
    }],
  };
}

/** A connected folder repository with one finished run and one finding. */
export async function fixture(files: Readonly<Record<string, string>> = { 'src/cart.ts': SOURCE }, file = 'src/cart.ts') {
  const dir = makeRepo(files);
  const repo = await connectFolder(dir);
  const run = runFor(repo.repoId, gitOut(dir, 'rev-parse', 'HEAD').trim(), file);
  await saveRun(run);
  return { dir: repo.path, repo, run };
}
