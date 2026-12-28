import type { QualityRow, QualitySummary, Run } from '@tracely/shared';
import { fingerprintOf } from './lifecycle';
import { RULES_MODEL, sourceOf, type VerdictEntry } from './verdicts';

const RECENT_MS = 30 * 86_400_000;
type Key = string;
const keyOf = (provider: string | null, model: string): Key => `${provider ?? ''}\u0000${model}`;

interface Acc {
  provider: QualityRow['provider'];
  model: string;
  shown: Set<string>;
  tokens: number;
  usefulInRuns: Set<string>;
  row: Omit<QualityRow, 'provider' | 'model' | 'shown' | 'incorrectRate' | 'tokensPerUseful'>;
}

const emptyRow = (): Acc['row'] => ({
  useful: 0, incorrect: 0, dismissed: 0, reasons: { 'wrong-trace': 0, 'intended-behavior': 0, 'already-handled': 0 },
  recent: { useful: 0, incorrect: 0 }, doubleChecked: { useful: 0, incorrect: 0 }, disputed: { useful: 0, incorrect: 0 },
});

/**
 * Per model: how many distinct findings it showed (in the runs still kept) and how the user judged them
 * (from the verdict ledger, which outlives pruned runs). The incorrect rate counts only useful and
 * incorrect verdicts; a dismissal ("won't fix") is not a judgement of the model.
 */
export function qualityStats(runs: readonly Run[], verdicts: readonly VerdictEntry[], now = Date.now()): QualitySummary {
  const accs = new Map<Key, Acc>();
  const acc = (provider: QualityRow['provider'], model: string): Acc => {
    const k = keyOf(provider, model);
    let a = accs.get(k);
    if (!a) { a = { provider, model, shown: new Set(), tokens: 0, usefulInRuns: new Set(), row: emptyRow() }; accs.set(k, a); }
    return a;
  };
  for (const run of runs) {
    if (run.status !== 'done') continue;
    if (run.provenance && run.provenance.model !== RULES_MODEL) acc(run.provenance.provider, run.provenance.model).tokens += run.provenance.promptTokens ?? 0;
    for (const f of run.findings) {
      const { provider, model } = sourceOf(run, f);
      const a = acc(provider, model);
      const fp = f.fingerprint ?? fingerprintOf(f);
      a.shown.add(fp);
      if (f.review?.verdict === 'useful') a.usefulInRuns.add(fp);
    }
  }
  for (const v of verdicts) {
    const { row } = acc(v.provider, v.model);
    if (v.dismissed) row.dismissed += 1;
    if (!v.verdict) continue;
    row[v.verdict] += 1;
    if (v.verdict === 'incorrect' && v.reason) row.reasons[v.reason] += 1;
    if (now - Date.parse(v.at) <= RECENT_MS) row.recent[v.verdict] += 1;
    if (v.doubleChecked) row.doubleChecked[v.verdict] += 1;
    if (v.disputed) row.disputed[v.verdict] += 1;
  }
  const rows = [...accs.values()].map((a): QualityRow => {
    const judged = a.row.useful + a.row.incorrect;
    return {
      provider: a.provider, model: a.model, shown: a.shown.size, ...a.row,
      incorrectRate: judged > 0 ? a.row.incorrect / judged : null,
      tokensPerUseful: a.model !== RULES_MODEL && a.usefulInRuns.size > 0 ? Math.round(a.tokens / a.usefulInRuns.size) : null,
    };
  }).sort((x, y) => (y.useful + y.incorrect) - (x.useful + x.incorrect) || y.shown - x.shown || x.model.localeCompare(y.model));
  return { rows, judged: verdicts.filter((v) => v.verdict !== undefined).length };
}
