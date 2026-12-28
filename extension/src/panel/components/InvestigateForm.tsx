import { useEffect, useState } from 'preact/hooks';
import type { ErrorPayload } from '@tracely/shared';
import { startInvestigation } from '../actions/runs';
import { toErrorPayload } from '../api';
import type { ModelChoice } from '../settings-schema';
import { activeRepo, analysisPrefill, settings, sheetOpen } from '../state';
import { ContextFieldsView, EMPTY_CONTEXT, compactContext, type ContextFields } from './AnalysisFields';
import { folderName } from '../links';
import { ErrorPanel } from './ErrorPanel';
import { Locality, needsConsent, sourceNote } from './Locality';
import { ModelPicker } from './ModelPicker';

const close = (): void => { sheetOpen.value = false; };

export function InvestigateForm() {
  const prefill = analysisPrefill.peek();
  const [symptom, setSymptom] = useState(prefill?.symptom ?? '');
  const [context, setContext] = useState<ContextFields>({ ...EMPTY_CONTEXT, ...prefill?.context });
  const [showContext, setShowContext] = useState(prefill !== null);
  useEffect(() => { analysisPrefill.value = null; }, []);
  const [choice, setChoice] = useState<ModelChoice | null>(settings.value.defaultModel);
  const [consent, setConsent] = useState(false);
  const [localChanges, setLocalChanges] = useState(false);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const repo = activeRepo.value;
  if (!repo) return null;
  const blocked = busy || !symptom.trim() || !choice || needsConsent(repo, choice, consent, true);

  const submit = async (e: Event): Promise<void> => {
    e.preventDefault();
    if (blocked || !choice) return;
    setBusy(true);
    setError(null);
    try {
      await startInvestigation({ repo, symptom: symptom.trim(), choice, ...compactContext(context), ...(localChanges ? { includeLocalChanges: true } : {}) });
      close();
    } catch (err) {
      setError(toErrorPayload(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {context.source && (
        <div class="row small muted source-chip">
          <span class="truncate">Captured from {context.source}</span>
          <span class="spacer" />
          <button type="button" class="btn btn-ghost btn-sm" onClick={() => setContext({ ...EMPTY_CONTEXT, route: context.route })}>Remove capture</button>
        </div>
      )}
      <form class="stack" onSubmit={(e) => void submit(e)}>
        <label class="field"><span>What's going wrong?</span>
          <textarea class="input" rows={4} maxLength={16384} autoFocus placeholder="Coupon SAVE10 still reduces the total after it expires…" value={symptom} onInput={(e) => setSymptom(e.currentTarget.value)} />
        </label>
        {showContext
          ? <ContextFieldsView value={context} onChange={setContext} />
          : <button type="button" class="btn-link" onClick={() => setShowContext(true)}>+ Add a route, error text, or steps</button>}
        <ModelPicker value={choice} onChange={(c) => { setChoice(c); setConsent(false); }} />
        <Locality repo={repo} choice={choice} consent={consent} onConsent={setConsent} withReview />
        <p class="small muted" style={{ margin: 0 }}>{sourceNote(repo)}</p>
        {repo.localPath && (
          <label class="check">
            <input type="checkbox" checked={localChanges} onChange={(e) => setLocalChanges(e.currentTarget.checked)} />
            <span>Include my uncommitted changes from <span class="mono">{folderName(repo.localPath)}</span></span>
          </label>
        )}
        {error && <ErrorPanel error={error} />}
        <button class="btn btn-primary btn-block" type="submit" disabled={blocked}>{busy ? 'Starting…' : 'Start investigation'}</button>
      </form>
    </>
  );
}
