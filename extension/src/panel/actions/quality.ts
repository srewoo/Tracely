import { QualitySummarySchema, type QualitySummary } from '@tracely/shared';
import { companion } from '../api';

/** Verdict-based quality per model, for one repository or (without repoId) all of them. */
export const loadQuality = (repoId?: string): Promise<QualitySummary> =>
  companion('quality.summary', repoId ? { repoId } : {}, QualitySummarySchema);
