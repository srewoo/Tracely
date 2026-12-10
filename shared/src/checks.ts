import { z } from 'zod';

/**
 * What kind of problem a finding is. Absent means a code bug (the model review and the error rules);
 * the other kinds come from the checks a scan can run beside it.
 */
export const FindingCategorySchema = z.enum(['bug', 'security', 'dependency', 'infra', 'performance', 'contract']);
export type FindingCategory = z.infer<typeof FindingCategorySchema>;

export const ScanScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('changed'), base: z.string().min(1).max(255).optional() }),
  z.object({ kind: z.literal('directory'), path: z.string().min(1).max(1024) }),
  z.object({ kind: z.literal('full') }),
]);
export type ScanScope = z.infer<typeof ScanScopeSchema>;

/**
 * Checks a scan runs beside the bug review. Every one is local except `dependencies`, which sends package
 * names and versions (never code) to a vulnerability database, so it is off unless the user turns it on.
 */
export const ScanChecksSchema = z.object({
  dependencies: z.boolean().optional(),
  infra: z.boolean().optional(),
  performance: z.boolean().optional(),
  tests: z.boolean().optional(),
  contracts: z.boolean().optional(),
}).strict();
export type ScanChecks = z.infer<typeof ScanChecksSchema>;

export const DEFAULT_SCAN_CHECKS: Required<ScanChecks> = { dependencies: false, infra: true, performance: true, tests: true, contracts: true };
export const checksWithDefaults = (c: ScanChecks | undefined): Required<ScanChecks> => ({ ...DEFAULT_SCAN_CHECKS, ...(c ?? {}) });

export const DependencyReportSchema = z.object({
  /** checked: at least one source answered. none: no manifest or lockfile in scope. failed: nothing could be checked. */
  status: z.enum(['checked', 'none', 'failed']),
  /** What answered, e.g. "govulncheck", "osv-scanner", "OSV.dev". */
  sources: z.array(z.string().max(60)).max(10),
  /** Manifests and lockfiles read, repository-relative. */
  manifests: z.array(z.string().max(1024)).max(50),
  packages: z.number().int().nonnegative(),
  vulnerable: z.number().int().nonnegative(),
  error: z.string().max(500).optional(),
});
export type DependencyReport = z.infer<typeof DependencyReportSchema>;

export const InfraReportSchema = z.object({
  dockerfiles: z.number().int().nonnegative(),
  kubernetes: z.number().int().nonnegative(),
  migrations: z.number().int().nonnegative(),
  /** External linters that ran in addition to the built-in rules, e.g. "hadolint". */
  tools: z.array(z.string().max(60)).max(10),
});
export type InfraReport = z.infer<typeof InfraReportSchema>;

export const TestGapReportSchema = z.object({
  testFiles: z.number().int().nonnegative(),
  sourceFiles: z.number().int().nonnegative(),
  /** Source files in scope that at least one test imports or is named after. */
  covered: z.number().int().nonnegative(),
  /** The riskiest source files in scope no test points at, riskiest first. */
  riskiestUntested: z.array(z.string()).max(10),
});
export type TestGapReport = z.infer<typeof TestGapReportSchema>;

export const ContractReportSchema = z.object({
  /** HTTP calls in this repository's frontend code. */
  calls: z.number().int().nonnegative(),
  /** Calls that clearly target one of the other repositories compared, so they could be checked. */
  checked: z.number().int().nonnegative(),
  mismatched: z.number().int().nonnegative(),
  /** Other Tracely repositories whose routes were compared. */
  repos: z.array(z.string().max(200)).max(50),
  /** Repositories skipped because they have no code map yet (open them in Tracely once). */
  unmapped: z.array(z.string().max(200)).max(50),
});
export type ContractReport = z.infer<typeof ContractReportSchema>;

export const ChecksReportSchema = z.object({
  dependencies: DependencyReportSchema.optional(),
  infra: InfraReportSchema.optional(),
  tests: TestGapReportSchema.optional(),
  contracts: ContractReportSchema.optional(),
  /** Performance findings from the built-in rule (the model review reports its own). */
  performance: z.object({ ruleFindings: z.number().int().nonnegative() }).optional(),
});
export type ChecksReport = z.infer<typeof ChecksReportSchema>;
