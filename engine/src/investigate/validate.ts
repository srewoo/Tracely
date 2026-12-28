import { z } from 'zod';
import { SCAN_MAX_FINDINGS, SeveritySchema, TracelyError, type Evidence, type Finding, type Run } from '@tracely/shared';
import type { FileWindow } from './windows';

const MAX_EXCERPT_LINES = 12;
const text = (max: number) => z.string().max(max);

const RawFindingSchema = z.object({
  title: z.string().min(1).max(200),
  summary: text(4000),
  trigger: text(2000),
  severity: SeveritySchema,
  severityRationale: text(2000),
  confidence: z.enum(['low', 'medium', 'high']),
  confidenceRationale: text(2000),
  flowName: text(200),
  steps: z.array(z.object({ label: text(400), file: z.string(), line: z.number().int() })).max(20),
  evidence: z.array(z.object({ file: z.string(), startLine: z.number().int(), endLine: z.number().int() })).max(10),
  verify: text(4000),
  fixDirection: text(4000).optional(),
  runtimeEvidence: text(1000).optional(),
  // Optional and forgiving: older prompts and providers without structured output may omit or misspell it.
  category: z.enum(['bug', 'security', 'performance']).optional().catch(undefined),
});
const RawEvidenceSchema = z.object({ file: z.string(), startLine: z.number().int(), endLine: z.number().int() });
export const RawOutputSchema = z.object({
  findings: z.array(RawFindingSchema).max(SCAN_MAX_FINDINGS),
  // Optional so providers without structured output, and older prompts, still validate.
  noIssue: z.object({ explanation: text(4000), evidence: z.array(RawEvidenceSchema).max(10) }).optional(),
});
type RawFinding = z.infer<typeof RawFindingSchema>;

const cleanPath = (file: string): string => file.trim().replace(/^\.\//, '');

function inWindows(file: string, line: number, windows: readonly FileWindow[]): boolean {
  return windows.some((w) => w.file === file && line >= w.startLine && line <= w.endLine);
}

function toEvidence(e: RawFinding['evidence'][number], windows: readonly FileWindow[]): Evidence[] {
  const file = cleanPath(e.file);
  const w = windows.find((x) => x.file === file && e.startLine <= e.endLine && e.startLine >= x.startLine && e.endLine <= x.endLine);
  if (!w) return [];
  const endLine = Math.min(e.endLine, e.startLine + MAX_EXCERPT_LINES - 1);
  const excerpt = w.lines.slice(e.startLine - w.startLine, endLine - w.startLine + 1).join('\n');
  return [{ file, startLine: e.startLine, endLine, excerpt, type: 'model-inferred' }];
}

/** A quote counts only if it really appears in what the browser captured. */
function verifiedRuntime(quote: string | undefined, runtime: string | undefined): string | undefined {
  const q = quote?.trim();
  return q && q.length >= 8 && runtime?.includes(q) ? q : undefined;
}

function toFinding(raw: RawFinding, index: number, windows: readonly FileWindow[], runtime?: string): Finding | null {
  const evidence = raw.evidence.flatMap((e) => toEvidence(e, windows));
  if (evidence.length === 0) return null;
  const steps = raw.steps
    .map((s) => ({ ...s, file: cleanPath(s.file) }))
    .filter((s) => inWindows(s.file, s.line, windows));
  const observed = verifiedRuntime(raw.runtimeEvidence, runtime);
  return {
    id: `f${index + 1}`,
    title: raw.title,
    summary: raw.summary,
    trigger: raw.trigger,
    severity: raw.severity,
    severityRationale: raw.severityRationale,
    confidence: raw.confidence === 'high' && !observed ? 'medium' : raw.confidence,
    confidenceRationale: raw.confidenceRationale,
    flow: { name: raw.flowName, inferred: true, steps },
    evidence,
    verify: raw.verify,
    ...(raw.fixDirection ? { fixDirection: raw.fixDirection } : {}),
    ...(observed ? { runtimeEvidence: observed } : {}),
    ...(raw.category && raw.category !== 'bug' ? { category: raw.category } : {}),
  };
}

export interface Normalized {
  readonly findings: Finding[];
  /** Set only when there are no findings and the model cited real lines showing the code is correct. */
  readonly answer?: NonNullable<Run['answer']>;
}

export function normalizeOutput(raw: unknown, windows: readonly FileWindow[], runtime?: string): Normalized {
  const parsed = RawOutputSchema.safeParse(raw);
  if (!parsed.success) throw new TracelyError('MODEL_OUTPUT_INVALID');
  const findings = parsed.data.findings
    .map((f, i) => toFinding(f, i, windows, runtime))
    .filter((f): f is Finding => f !== null);
  const explanation = parsed.data.noIssue?.explanation.trim() ?? '';
  const evidence = (parsed.data.noIssue?.evidence ?? []).flatMap((e) => toEvidence(e, windows));
  return findings.length === 0 && explanation && evidence.length > 0 ? { findings, answer: { explanation, evidence } } : { findings };
}

export const normalizeFindings = (raw: unknown, windows: readonly FileWindow[], runtime?: string): Finding[] =>
  normalizeOutput(raw, windows, runtime).findings;
