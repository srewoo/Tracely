import { QualitySummarySchema, type QualitySummary } from '@tracely/shared';
import { engine } from '../api';

/** Verdict-based quality per model, for one repository or (without repoId) all of them. */
export const loadQuality = (repoId?: string): Promise<QualitySummary> =>
  engine('quality.summary', repoId ? { repoId } : {}, QualitySummarySchema);
