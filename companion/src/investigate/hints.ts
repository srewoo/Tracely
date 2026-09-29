import type { RepoMap, Run } from '@tracely/shared';
import type { FileWindow } from './windows';

/** Known entry points and rule hits for the files being sent, so the model can build on mapped facts. */
export function mapHints(map: RepoMap | null, staticRun: Run | null, windows: readonly FileWindow[]): string {
  if (!map) return '';
  const files = new Set(windows.map((w) => w.file));
  const flows = map.flows.filter((f) => f.steps.some((s) => files.has(s.file))).slice(0, 8);
  const issues = (staticRun?.findings ?? []).filter((f) => files.has(f.evidence[0]?.file ?? '')).slice(0, 10);
  const parts: string[] = [];
  if (flows.length > 0) {
    parts.push('Known flows through these files (from static mapping):', ...flows.map((f) => `- ${f.name}: ${f.steps.map((s) => `${s.label} (${s.file}:${s.line})`).join(' → ')}`));
  }
  if (issues.length > 0) {
    parts.push('Static checks flagged:', ...issues.map((f) => `- ${f.evidence[0]?.file}:${f.evidence[0]?.startLine} ${f.title}`));
  }
  return parts.join('\n');
}
