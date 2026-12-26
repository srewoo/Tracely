import { PROVIDER_LABELS, codeBudget as codeShare, contextWindow, isLocalProvider, type ProviderKind, type RepoRecord } from '@tracely/shared';
import { hasConsent } from '../actions/settings';
import { sha7 } from '../format';
import { providerRef, reviewChoice, type ModelChoice } from '../settings-schema';
import { readyModels, repoStatus, settings } from '../state';
import { CloudGlyph, LockGlyph } from './icons';

export function sourceNote(repo: RepoRecord): string {
  if (repo.source === 'folder') return 'Analyzes your folder as it is, including uncommitted changes.';
  const sha = repoStatus.value?.sha;
  return sha ? `Analyzes Tracely's copy at ${sha7(sha)}.` : 'Tracely clones the repository when the analysis starts.';
}

/** The context window one request fills, computed exactly as the companion does. */
export function requestWindow(choice: ModelChoice): number {
  const reported = readyModels.value.find((r) => r.provider === choice.provider && r.model.name === choice.model)?.model.contextLength;
  const local = isLocalProvider(providerRef(choice.provider, settings.value), choice.model);
  return contextWindow({ kind: choice.provider, model: choice.model, local, reported, maxRequestTokens: settings.value.analysis.maxRequestTokens });
}

export const formatTokens = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M` : `${Math.round(n / 1000)}k`);

export const codeBudget = (choice: ModelChoice): string => formatTokens(codeShare(requestWindow(choice)));

const isRemote = (c: ModelChoice): boolean => !isLocalProvider(providerRef(c.provider, settings.value), c.model);

/** Remote providers among the analysis model (and, with `withReview`, the second-review model) still lacking consent. */
function unconsented(repo: RepoRecord, choice: ModelChoice, withReview: boolean): ProviderKind[] {
  const review = withReview ? reviewChoice(choice, settings.value) : null;
  const models = [choice, ...(review ? [review] : [])].filter(isRemote);
  return [...new Set(models.map((m) => m.provider))].filter((p) => !hasConsent(repo.repoId, p));
}

export function Locality({ repo, choice, consent, onConsent, withReview = false }: {
  readonly repo: RepoRecord;
  readonly choice: ModelChoice | null;
  readonly consent: boolean;
  readonly onConsent: (v: boolean) => void;
  /** Also covers the second-review model from Settings → Analysis (investigations and scans). */
  readonly withReview?: boolean;
}) {
  if (!choice) return null;
  const provider = PROVIDER_LABELS[choice.provider];
  const review = withReview ? reviewChoice(choice, settings.value) : null;
  const reviewNote = review ? (
    <p class="small muted" style={{ margin: 0 }}>
      Second review: {review.model} · {PROVIDER_LABELS[review.provider]}{isRemote(review) ? ' (code is sent there too)' : ' (on this machine)'}
    </p>
  ) : null;
  const missing = unconsented(repo, choice, withReview);
  if (!isRemote(choice) && missing.length === 0) {
    return <div><p class="locality"><LockGlyph /> Code stays on this machine · {provider}</p>{reviewNote}</div>;
  }
  return (
    <div class="remote-note">
      {isRemote(choice)
        ? <p class="locality"><CloudGlyph /> Selected code is sent to {provider} · up to ~{codeBudget(choice)} tokens per request</p>
        : <p class="locality"><LockGlyph /> Analysis stays on this machine · {provider}</p>}
      {reviewNote}
      {missing.length > 0 && (
        <label class="check">
          <input type="checkbox" checked={consent} onChange={(e) => onConsent(e.currentTarget.checked)} />
          <span>Send selected code from <strong>{repo.name}</strong> to {missing.map((p) => PROVIDER_LABELS[p]).join(' and ')}. Their data terms apply.</span>
        </label>
      )}
    </div>
  );
}

export function needsConsent(repo: RepoRecord, choice: ModelChoice | null, consent: boolean, withReview = false): boolean {
  if (!choice) return false;
  return !consent && unconsented(repo, choice, withReview).length > 0;
}
