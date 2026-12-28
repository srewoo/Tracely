import { useEffect, useState } from 'preact/hooks';
import { SCAN_BATCH_CODE_TOKENS, SCAN_REQUEST_OVERHEAD_TOKENS, TOKENS_PER_LINE, checksWithDefaults, codeBudget, type ErrorPayload, type RepoRecord, type ScanEstimate, type ScanScope } from '@tracely/shared';
import { estimateScan, startScan } from '../actions/verify';
import { toErrorPayload } from '../api';
import { defaultBase } from '../scan-wording';
import { choiceKey, type ModelChoice } from '../settings-schema';
import { activeRepo, scanPrefill, settings, settingsPage, sheetOpen } from '../state';
import { ScanChecksFields } from './ScanChecksFields';
import { ErrorPanel } from './ErrorPanel';
import { Locality, formatTokens, needsConsent, requestWindow } from './Locality';
import { ModelPicker } from './ModelPicker';

type ScopeKind = ScanScope['kind'];

function buildScope(kind: ScopeKind, base: string, dir: string, clone: boolean): ScanScope | null {
  if (kind === 'full') return { kind };
  if (kind === 'directory') return dir.trim() ? { kind, path: dir.trim() } : null;
  if (base.trim()) return { kind, base: base.trim() };
  return clone ? null : { kind }; // A clone has no uncommitted changes, so it needs a branch to compare with.
}

/** Debounced size estimate for the chosen scope, so limits are known before anything runs. */
function useEstimate(repo: RepoRecord, scope: ScanScope | null, choice: ModelChoice | null): { estimate: ScanEstimate | null; error: ErrorPayload | null } {
  const [estimate, setEstimate] = useState<ScanEstimate | null>(null);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const key = `${JSON.stringify(scope)}|${choice ? choiceKey(choice) : ''}`;
  useEffect(() => {
    setEstimate(null);
    setError(null);
    if (!scope) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      estimateScan(repo, scope, choice).then((e) => { if (live) setEstimate(e); }, (err: unknown) => { if (live) setError(toErrorPayload(err)); });
    }, 400);
    return () => { live = false; clearTimeout(timer); };
  }, [repo.repoId, key]);
  return { estimate, error };
}

function ScopeFields({ kind, setKind, base, setBase, dir, setDir, clone }: {
  readonly kind: ScopeKind; readonly setKind: (k: ScopeKind) => void;
  readonly base: string; readonly setBase: (v: string) => void;
  readonly dir: string; readonly setDir: (v: string) => void;
  readonly clone: boolean;
}) {
  return (
    <>
      <div class="segmented" role="radiogroup" aria-label="Scope">
        {(['changed', 'directory', 'full'] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}>
            {k === 'changed' ? 'Changed files' : k === 'directory' ? 'Directory' : 'Whole repo'}
          </button>
        ))}
      </div>
      {kind === 'changed' && (
        <label class="field"><span>{clone ? 'Compare against branch' : 'Compare against (optional)'}</span>
          <input class="input mono" placeholder={clone ? 'main' : 'uncommitted changes only'} value={base} onInput={(e) => setBase(e.currentTarget.value)} />
        </label>
      )}
      {kind === 'directory' && (
        <label class="field"><span>Directory</span>
          <input class="input mono" placeholder="src/checkout" value={dir} onInput={(e) => setDir(e.currentTarget.value)} />
        </label>
      )}
    </>
  );
}

function EstimateLine({ estimate, error, over, confirm, setConfirm }: {
  readonly estimate: ScanEstimate | null; readonly error: ErrorPayload | null;
  readonly over: boolean; readonly confirm: boolean; readonly setConfirm: (v: boolean) => void;
}) {
  if (error) return <ErrorPanel error={error} />;
  if (!estimate) return <p class="small muted" role="status" style={{ margin: 0 }}>Estimating scope…</p>;
  const limit = settings.value.analysis.maxLines;
  return (
    <div class="stack" style={{ gap: '6px' }}>
      <p class="small muted" style={{ margin: 0 }}>{estimate.files.toLocaleString()} files · {estimate.lines.toLocaleString()} lines · stops after {settings.value.analysis.maxMinutes} min</p>
      {over && (
        <label class="check notice">
          <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.currentTarget.checked)} />
          <span>This is over your {limit.toLocaleString()}-line limit. Scan anyway? <button type="button" class="btn-link" onClick={() => { settingsPage.value = 'analysis'; }}>Change limits</button></span>
        </label>
      )}
    </div>
  );
}

/** What the batched model review will cost, and how much of the scope the token limit lets it cover. */
function ModelEstimate({ estimate, choice }: { readonly estimate: ScanEstimate; readonly choice: ModelChoice }) {
  const code = estimate.lines * TOKENS_PER_LINE;
  const perRequest = Math.max(1000, Math.min(SCAN_BATCH_CODE_TOKENS, codeBudget(requestWindow(choice)) - 2000));
  // Every request also carries the instructions, so many small requests cost more than the code alone.
  const tokens = code + Math.ceil(code / perRequest) * SCAN_REQUEST_OVERHEAD_TOKENS;
  const cap = settings.value.analysis.maxScanTokens;
  // Whatever the first reading leaves of the limit goes to a second one.
  const sent = Math.min(tokens * 2, cap);
  const share = tokens > 0 ? Math.floor((cap / tokens) * 100) : 100;
  const requests = Math.max(1, Math.ceil(sent / (perRequest + SCAN_REQUEST_OVERHEAD_TOKENS)));
  return (
    <p class="small muted" style={{ margin: 0 }}>
      Model review: about {formatTokens(sent)} tokens in ~{requests} requests.
      {tokens > cap
        ? <> Your {formatTokens(cap)}-token limit covers about {share}% of the code, highest-risk files first. <button type="button" class="btn-link" onClick={() => { settingsPage.value = 'analysis'; }}>Change limits</button></>
        : tokens * 2 > cap ? ' Every file in scope is reviewed, and the riskiest are read a second time.' : ' Every file in scope is read twice.'}
    </p>
  );
}

/** Says why Start is disabled, so a greyed-out button never leaves someone guessing. Null when it can start. */
function whyBlocked(s: {
  readonly kind: ScopeKind; readonly scope: ScanScope | null; readonly estimate: ScanEstimate | null; readonly over: boolean;
  readonly confirmOver: boolean; readonly useModel: boolean; readonly choice: ModelChoice | null; readonly consent: boolean;
}): string | null {
  if (!s.scope) return s.kind === 'directory' ? 'Enter a directory to scan.' : 'Enter a branch to compare against.';
  if (!s.estimate) return null; // "Estimating scope…" is already on screen.
  if (s.estimate.files === 0) {
    if (s.kind !== 'changed') return 'Nothing to scan in this scope.';
    return s.scope.kind === 'changed' && s.scope.base ? `No source files differ from ${s.scope.base}. Try another branch.` : 'No uncommitted changes to source files. For committed work, enter the branch to compare against.';
  }
  if (s.over && !s.confirmOver) return 'Confirm scanning past your line limit above.';
  if (s.useModel && !s.choice) return 'Choose a model, or untick the model review.';
  if (s.consent) return 'Confirm sending code to this model above.';
  return null;
}

/** Sets expectations before a broad review runs, with the better choice one click away. */
function LeadsHint({ onChanged }: { readonly onChanged: () => void }) {
  return (
    <p class="small muted" style={{ margin: 0 }}>
      A broad review gives leads to check, not a full list of bugs. For code you’re working on, <button type="button" class="btn-link" onClick={onChanged}>scan changed files</button>.
    </p>
  );
}

export function ScanForm() {
  const repo = activeRepo.value;
  return repo ? <ScanFields repo={repo} /> : null;
}

/** Offer to skip files this model already reviewed (a continued rescan); unchecked reviews them again. */
function ReuseLine({ estimate, reuse, setReuse }: { readonly estimate: ScanEstimate; readonly reuse: boolean; readonly setReuse: (v: boolean) => void }) {
  const n = estimate.reviewed ?? 0;
  if (n === 0) return null;
  return (
    <label class="check small">
      <input type="checkbox" checked={reuse} onChange={(e) => setReuse(e.currentTarget.checked)} />
      <span title="Their earlier findings are shown again. Untick to review everything from scratch.">Skip the {n.toLocaleString()} unchanged file{n === 1 ? '' : 's'} this model already reviewed</span>
    </label>
  );
}

function ScanFields({ repo }: { readonly repo: RepoRecord }) {
  // A rescan arrives with the earlier scan's scope and checks.
  const [prefill] = useState(() => scanPrefill.peek());
  useEffect(() => { scanPrefill.value = null; }, []);
  const [kind, setKind] = useState<ScopeKind>(prefill?.scope.kind ?? 'changed');
  const [base, setBase] = useState(prefill?.scope.kind === 'changed' ? prefill.scope.base ?? '' : defaultBase(repo));
  const [dir, setDir] = useState(prefill?.scope.kind === 'directory' ? prefill.scope.path : '');
  const [useModel, setUseModel] = useState(prefill?.useModel ?? false);
  const [checks, setChecks] = useState(() => checksWithDefaults(prefill?.checks));
  const [reuse, setReuse] = useState(prefill?.reuse ?? true);
  const [choice, setChoice] = useState<ModelChoice | null>(settings.value.defaultModel);
  const [consent, setConsent] = useState(false);
  const [confirmOver, setConfirmOver] = useState(false);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const scope = buildScope(kind, base, dir, repo.source === 'clone');
  const { estimate, error: estimateError } = useEstimate(repo, scope, useModel ? choice : null);
  const over = (estimate?.lines ?? 0) > settings.value.analysis.maxLines;
  const blockedReason = whyBlocked({ kind, scope, estimate, over, confirmOver, useModel, choice, consent: useModel && choice !== null && needsConsent(repo, choice, consent, true) });
  const blocked = busy || !estimate || blockedReason !== null;
  const submit = async (e: Event): Promise<void> => {
    e.preventDefault();
    if (blocked || !scope) return;
    setBusy(true);
    setError(null);
    try {
      await startScan(repo, scope, useModel ? choice : null, { checks, reuse: useModel && reuse && (estimate?.reviewed ?? 0) > 0 });
      sheetOpen.value = false;
    } catch (err) {
      setError(toErrorPayload(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form class="stack" onSubmit={(e) => void submit(e)}>
      <ScopeFields kind={kind} setKind={setKind} base={base} setBase={setBase} dir={dir} setDir={setDir} clone={repo.source === 'clone'} />
      {scope && <EstimateLine estimate={estimate} error={estimateError} over={over} confirm={confirmOver} setConfirm={setConfirmOver} />}
      <label class="check" title="Riskiest files first. Unticked, only built-in rules run and no code leaves this machine.">
        <input type="checkbox" checked={useModel} onChange={(e) => setUseModel(e.currentTarget.checked)} />
        <span>Also ask a model to review the code</span>
      </label>
      {useModel && kind !== 'changed' && <LeadsHint onChanged={() => setKind('changed')} />}
      {useModel && <ModelPicker value={choice} onChange={(c) => { setChoice(c); setConsent(false); }} />}
      {useModel && choice && estimate && estimate.files > 0 && <ModelEstimate estimate={estimate} choice={choice} />}
      {useModel && estimate && kind !== 'changed' && <ReuseLine estimate={estimate} reuse={reuse} setReuse={setReuse} />}
      {useModel && <Locality repo={repo} choice={choice} consent={consent} onConsent={setConsent} withReview />}
      <ScanChecksFields value={checks} onChange={setChecks} />
      {error && <ErrorPanel error={error} />}
      {!busy && blockedReason && <p class="small muted" style={{ margin: 0 }} role="status">{blockedReason}</p>}
      <button class="btn btn-primary btn-block" type="submit" disabled={blocked}>{busy ? 'Starting…' : prefill ? 'Start rescan' : 'Start scan'}</button>
    </form>
  );
}
