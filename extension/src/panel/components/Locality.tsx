import { PROVIDER_LABELS, codeBudget as codeShare, contextWindow, isLocalProvider, type RepoRecord } from '@tracely/shared';
import { hasConsent } from '../actions/settings';
import { sha7 } from '../format';
import { providerRef, type ModelChoice } from '../settings-schema';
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
  const local = isLocalProvider(providerRef(choice.provider, settings.value));
  return contextWindow({ kind: choice.provider, model: choice.model, local, reported, maxRequestTokens: settings.value.analysis.maxRequestTokens });
}

export const formatTokens = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M` : `${Math.round(n / 1000)}k`);

export const codeBudget = (choice: ModelChoice): string => formatTokens(codeShare(requestWindow(choice)));

export function Locality({ repo, choice, consent, onConsent }: {
  readonly repo: RepoRecord;
  readonly choice: ModelChoice | null;
  readonly consent: boolean;
  readonly onConsent: (v: boolean) => void;
}) {
  if (!choice) return null;
  const provider = PROVIDER_LABELS[choice.provider];
  if (isLocalProvider(providerRef(choice.provider, settings.value))) {
    return <p class="locality"><LockGlyph /> Code stays on this machine · {provider}</p>;
  }
  return (
    <div class="remote-note">
      <p class="locality"><CloudGlyph /> Selected code is sent to {provider} · up to ~{codeBudget(choice)} tokens per request</p>
      {!hasConsent(repo.repoId, choice.provider) && (
        <label class="check">
          <input type="checkbox" checked={consent} onChange={(e) => onConsent(e.currentTarget.checked)} />
          <span>Send selected code from <strong>{repo.name}</strong> to {provider}. Their data terms apply.</span>
        </label>
      )}
    </div>
  );
}

export function needsConsent(repo: RepoRecord, choice: ModelChoice | null, consent: boolean): boolean {
  if (!choice || isLocalProvider(providerRef(choice.provider, settings.value))) return false;
  return !consent && !hasConsent(repo.repoId, choice.provider);
}

