import { useState } from 'preact/hooks';
import type { Finding } from '@tracely/shared';
import { reportError } from '../actions/errors';
import { reviewFinding } from '../actions/runs';

const REASONS = [
  { id: 'wrong-trace', label: 'Wrong trace' },
  { id: 'intended-behavior', label: 'Intended behavior' },
  { id: 'already-handled', label: 'Already handled' },
] as const;

/** One tap to rate a finding; "incorrect" asks for an optional reason. */
export function FindingFeedback({ runId, finding }: { readonly runId: string; readonly finding: Finding }) {
  const [asking, setAsking] = useState(false);
  const verdict = finding.review?.verdict;
  const save = (patch: Parameters<typeof reviewFinding>[2]): void => { void reviewFinding(runId, finding.id, patch).catch(reportError); };
  const toggleUseful = (): void => save({ verdict: verdict === 'useful' ? null : 'useful' });
  const markIncorrect = (): void => {
    if (verdict === 'incorrect') return save({ verdict: null });
    save({ verdict: 'incorrect' });
    setAsking(true);
  };
  return (
    <>
      <div class="vote" role="group" aria-label="Rate this finding">
        <button class="vote-btn" aria-pressed={verdict === 'useful'} aria-label="Useful" title="Useful" onClick={toggleUseful}>✓</button>
        <button class="vote-btn" aria-pressed={verdict === 'incorrect'} aria-label="Incorrect" title="Incorrect" onClick={markIncorrect}>✕</button>
      </div>
      {asking && (
        <div class="reasons" role="group" aria-label="Why is it incorrect?">
          {REASONS.map((r) => (
            <button key={r.id} class="chip chip-btn" aria-pressed={finding.review?.reason === r.id}
              onClick={() => { save({ reason: r.id }); setAsking(false); }}>{r.label}</button>
          ))}
        </div>
      )}
    </>
  );
}
