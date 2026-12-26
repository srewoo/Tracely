import { z } from 'zod';
import { ErrorPayloadSchema } from './errors';
import { FixAppliedSchema } from './fix';
import { ProviderKindSchema } from './providers';
import { ChecksReportSchema, FindingCategorySchema, ScanChecksSchema, ScanScopeSchema } from './checks';

export const SeveritySchema = z.enum(['low', 'medium', 'high', 'critical']);
export type Severity = z.infer<typeof SeveritySchema>;

/** High is only ever set by Tracely itself, from a failing test or a captured runtime error the finding explains. */
export const ConfidenceSchema = z.enum(['low', 'medium', 'high']);
export type Confidence = z.infer<typeof ConfidenceSchema>;

export const StageSchema = z.enum([
  'queued', 'updating-repository', 'selecting-files', 'analyzing', 'validating', 'ready',
]);
export type Stage = z.infer<typeof StageSchema>;

export const EvidenceSchema = z.object({
  file: z.string(),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  excerpt: z.string(),
  /** static: found by a rule or Semgrep; test: a failing test run; model-inferred: cited by the model. */
  type: z.enum(['model-inferred', 'static', 'test']),
});
export type Evidence = z.infer<typeof EvidenceSchema>;

export const FlowStepSchema = z.object({
  label: z.string(),
  file: z.string(),
  line: z.number().int().positive(),
});

export const ReviewStatusSchema = z.enum(['open', 'investigating', 'fixed', 'dismissed', 'needs-review']);
export type ReviewStatus = z.infer<typeof ReviewStatusSchema>;
export const IncorrectReasonSchema = z.enum(['wrong-trace', 'intended-behavior', 'already-handled']);
export const ReviewSchema = z.object({
  verdict: z.enum(['useful', 'incorrect']).optional(),
  reason: IncorrectReasonSchema.optional(),
  status: ReviewStatusSchema.default('open'),
  note: z.string().max(4000).optional(),
  updatedAt: z.string().optional(),
});
export type Review = z.infer<typeof ReviewSchema>;

export const FindingSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  trigger: z.string(),
  severity: SeveritySchema,
  severityRationale: z.string(),
  confidence: ConfidenceSchema,
  confidenceRationale: z.string(),
  flow: z.object({ name: z.string(), inferred: z.literal(true), steps: z.array(FlowStepSchema) }),
  evidence: z.array(EvidenceSchema).min(1),
  verify: z.string(),
  fixDirection: z.string().optional(),
  /** A captured browser log line this finding explains, verified to appear in the capture. */
  runtimeEvidence: z.string().optional(),
  /** A second, skeptical model pass reread the cited code and agreed the failure is real. */
  doubleChecked: z.boolean().optional(),
  /** The second review disagreed, for this reason. Kept (investigations only) so a wrong rejection can't hide the cause. */
  disputed: z.string().optional(),
  review: ReviewSchema.optional(),
  /** The drafted fix the user applied to their working copy. */
  fixApplied: FixAppliedSchema.optional(),
  /** Tests the user ran for this finding, newest first. */
  tests: z.array(z.object({
    file: z.string(),
    command: z.string(),
    status: z.enum(['passed', 'failed', 'error']),
    ranAt: z.string(),
  })).optional(),
  /** Stable identity across runs: normalized title plus primary evidence file. */
  fingerprint: z.string().optional(),
  lifecycle: z.enum(['new', 'persisting']).optional(),
  /** Hidden by default because an earlier review dismissed it or marked it incorrect. */
  suppressed: z.boolean().optional(),
  /**
   * A scan's second review could not confirm it, so it is hidden by default. On 340 judged findings from
   * real services, hiding these removed about a third of the false alarms shown and 1 of 55 real bugs.
   */
  unconfirmed: z.boolean().optional(),
  /** The code this finding points at has changed and its evidence could not be found again. */
  outdated: z.boolean().optional(),
  /** Absent for code bugs. */
  category: FindingCategorySchema.optional(),
  /** No test in the repository imports or is named after the file this finding is in. */
  untested: z.boolean().optional(),
  /** Carried over from an earlier scan's review of a file that has not changed since (a continued rescan). */
  reused: z.boolean().optional(),
});
export type Finding = z.infer<typeof FindingSchema>;

export const ProvenanceSchema = z.object({
  repoId: z.string(),
  sha: z.string(),
  source: z.enum(['clone', 'folder']),
  provider: ProviderKindSchema,
  model: z.string(),
  local: z.boolean(),
  promptTokens: z.number().int().nonnegative().optional(),
  redactions: z.number().int().nonnegative().optional(),
  /** The user's uncommitted changes were applied on top of the clone for this run. */
  localChanges: z.boolean().optional(),
  /** For batched model reviews: how much of the scope the model saw, and why it stopped early if it did. */
  coverage: z.object({
    files: z.number().int().nonnegative(),
    of: z.number().int().nonnegative(),
    batches: z.number().int().nonnegative(),
    /** Batches skipped because the provider failed on them after retries. */
    failedBatches: z.number().int().nonnegative().optional(),
    stoppedBy: z.enum(['time', 'tokens', 'error', 'cancelled']).optional(),
  }).optional(),
  /** The model that ran the second review, when it differs from `model`. */
  reviewModel: z.string().optional(),
  /** The skeptic pass over a scan's model findings: how many it checked, kept, and dropped. */
  verification: z.object({
    checked: z.number().int().nonnegative(),
    confirmed: z.number().int().nonnegative(),
    rejected: z.number().int().nonnegative(),
  }).optional(),
  startedAt: z.string(),
  finishedAt: z.string(),
});
export type Provenance = z.infer<typeof ProvenanceSchema>;

/** What a scan covered and concluded, beside the model provenance (a rules-only scan has no model). */
export const ScanReportSchema = z.object({
  /** The repository's .tracely/config.json: whether it applied, and how many team dismissals it holds. */
  repoConfig: z.object({ status: z.enum(['loaded', 'invalid']), rules: z.number().int().nonnegative(), error: z.string().optional() }).optional(),
  /** What ordered the scan's review: git history (fix commits, churn) plus code signals, or code signals alone. */
  ranking: z.object({ history: z.boolean(), commits: z.number().int().nonnegative() }).optional(),
  /**
   * The scan's honest result. findings: something was found. clean: the model reviewed the whole scope and
   * found nothing. partial: nothing found, but the review stopped early, so that proves little.
   * rules-only: no model review ran.
   */
  outcome: z.enum(['findings', 'clean', 'partial', 'rules-only']).optional(),
  /** The riskiest in-scope files the model review did not reach. */
  unreviewed: z.array(z.string()).max(20).optional(),
  /** The scope scanned, so the scan can be run again. */
  scope: ScanScopeSchema.optional(),
  checks: ScanChecksSchema.optional(),
  /** A continued rescan: files whose earlier review was reused because they have not changed, and its findings. */
  reused: z.object({ files: z.number().int().nonnegative(), findings: z.number().int().nonnegative() }).optional(),
  /** Results of the checks beside the bug review. */
  report: ChecksReportSchema.optional(),
});
export type ScanReport = z.infer<typeof ScanReportSchema>;

export const RunContextSchema = z
  .object({
    route: z.string().max(2048),
    errorText: z.string().max(16384),
    steps: z.string().max(16384),
    /** Console errors and failed requests captured from a localhost page. */
    runtime: z.string().max(16384),
    /** Where the context came from, e.g. an issue URL or localhost route. */
    source: z.string().max(2048),
  })
  .partial();
export type RunContext = z.infer<typeof RunContextSchema>;

export const RunKindSchema = z.enum(['investigate', 'static', 'scan']);
export type RunKind = z.infer<typeof RunKindSchema>;

export const RunSchema = z.object({
  runId: z.string(),
  kind: RunKindSchema.optional(),
  repoId: z.string(),
  symptom: z.string(),
  context: RunContextSchema.optional(),
  model: z.string(),
  status: z.enum(['running', 'done', 'error']),
  stage: StageSchema,
  filesScanned: z.number().int().nonnegative(),
  findings: z.array(FindingSchema),
  provenance: ProvenanceSchema.nullable(),
  error: ErrorPayloadSchema.nullable(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  /** Findings from the previous run on this repository that did not come back. */
  resolved: z.array(z.object({ title: z.string(), file: z.string() })).optional(),
  /** Scans only: outcome, ranking, unreviewed files, and the repository config used. */
  scan: ScanReportSchema.optional(),
  /** When nothing is wrong: why the model thinks the code already handles the symptom, with the lines that show it. */
  answer: z.object({ explanation: z.string(), evidence: z.array(EvidenceSchema) }).optional(),
});
export type Run = z.infer<typeof RunSchema>;

export const CodeLocationSchema = z.object({ file: z.string(), line: z.number().int().positive() });

export const RouteSchema = z.object({
  method: z.string(),
  path: z.string(),
  framework: z.string(),
  file: z.string(),
  line: z.number().int().positive(),
  /** Name of the handler function, when it can be resolved. */
  handler: z.string().optional(),
});
export type Route = z.infer<typeof RouteSchema>;

export const MappedFlowSchema = z.object({
  id: z.string(),
  name: z.string(),
  entry: CodeLocationSchema,
  steps: z.array(z.object({ label: z.string(), file: z.string(), line: z.number().int().positive() })),
  tests: z.array(z.string()),
  inferred: z.literal(true),
});
export type MappedFlow = z.infer<typeof MappedFlowSchema>;

export const TestLinkSchema = z.object({ test: z.string(), covers: z.array(z.string()) });
export type TestLink = z.infer<typeof TestLinkSchema>;

export const RepoMapSchema = z.object({
  repoId: z.string(),
  sha: z.string(),
  /** sha plus a hash of uncommitted changes, so a folder repo's map goes stale when files change. */
  key: z.string(),
  builtAt: z.string(),
  files: z.number().int().nonnegative(),
  languages: z.record(z.string(), z.number().int().nonnegative()),
  routes: z.array(RouteSchema),
  flows: z.array(MappedFlowSchema),
  /**
   * Where flows start: HTTP routes (with the UI functions that call them, when the frontend is in the
   * same repository), UI functions calling endpoints served elsewhere, or for libraries with neither,
   * public functions nothing else calls.
   */
  flowSource: z.enum(['routes', 'ui', 'functions']).optional(),
  /** HTTP calls found in frontend code, and how many were linked to a route in this repository. */
  clientCalls: z.object({ found: z.number().int().nonnegative(), linked: z.number().int().nonnegative() }).optional(),
  tests: z.array(TestLinkSchema),
  staticRunId: z.string().nullable(),
  semgrep: z.enum(['used', 'not-installed', 'no-config', 'failed']),
  /** HTTP calls in frontend code (capped), for checking them against other repositories' routes. */
  calls: z.array(z.object({ method: z.string(), path: z.string(), file: z.string(), line: z.number().int().positive() })).max(1000).optional(),
  truncated: z.boolean(),
});
export type RepoMap = z.infer<typeof RepoMapSchema>;

export const ScanEstimateSchema = z.object({
  files: z.number().int().nonnegative(), lines: z.number().int().nonnegative(), paths: z.array(z.string()),
  /** Files in scope already reviewed by the requested model and unchanged since (see scan.estimate reviewedBy). */
  reviewed: z.number().int().nonnegative().optional(),
});
export type ScanEstimate = z.infer<typeof ScanEstimateSchema>;

/** The OS sandbox around a test process. network: whether the process can use it. */
export const SandboxSchema = z.object({ kind: z.enum(['sandbox-exec', 'bwrap', 'none']), network: z.boolean() });
export type Sandbox = z.infer<typeof SandboxSchema>;

export const TestPlanSchema = z.object({ command: z.array(z.string()), display: z.string(), cwd: z.string(), runner: z.string(), sandbox: SandboxSchema });
export type TestPlan = z.infer<typeof TestPlanSchema>;

export const TestResultSchema = z.object({
  status: z.enum(['passed', 'failed', 'error']),
  exitCode: z.number().int().nullable(),
  output: z.string(),
  durationMs: z.number().int().nonnegative(),
  command: z.string(),
  cwd: z.string(),
  sandbox: SandboxSchema,
});
export type TestResult = z.infer<typeof TestResultSchema>;

export const TestDraftSchema = z.object({ path: z.string(), code: z.string(), explanation: z.string() });
export type TestDraft = z.infer<typeof TestDraftSchema>;

/** Judged findings for one model (or the built-in rules), from the user's own verdicts. */
export const QualityRowSchema = z.object({
  provider: ProviderKindSchema.nullable(),
  /** "built-in rules" for static findings. */
  model: z.string(),
  /** Distinct findings this model showed, in the runs still kept. */
  shown: z.number().int().nonnegative(),
  useful: z.number().int().nonnegative(),
  incorrect: z.number().int().nonnegative(),
  dismissed: z.number().int().nonnegative(),
  reasons: z.object({ 'wrong-trace': z.number().int().nonnegative(), 'intended-behavior': z.number().int().nonnegative(), 'already-handled': z.number().int().nonnegative() }),
  /** incorrect / (useful + incorrect); null when nothing was judged. */
  incorrectRate: z.number().min(0).max(1).nullable(),
  /** The same rate over verdicts from the last 30 days, to show a trend. */
  recent: z.object({ useful: z.number().int().nonnegative(), incorrect: z.number().int().nonnegative() }),
  /** How the second review's calls held up against the user's verdicts. */
  doubleChecked: z.object({ useful: z.number().int().nonnegative(), incorrect: z.number().int().nonnegative() }),
  disputed: z.object({ useful: z.number().int().nonnegative(), incorrect: z.number().int().nonnegative() }),
  /** Input tokens of the kept runs, per useful finding among them; null when none was useful. */
  tokensPerUseful: z.number().nonnegative().nullable(),
});
export type QualityRow = z.infer<typeof QualityRowSchema>;
export const QualitySummarySchema = z.object({ rows: z.array(QualityRowSchema), judged: z.number().int().nonnegative() });
export type QualitySummary = z.infer<typeof QualitySummarySchema>;
