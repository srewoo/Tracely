import { useEffect, useState } from 'preact/hooks';
import { SCAN_BATCH_CODE_TOKENS, TOKENS_PER_LINE, codeBudget, type ErrorPayload, type RepoRecord, type ScanEstimate, type ScanScope } from '@tracely/shared';
import { estimateScan, startScan } from '../actions/verify';
import { toErrorPayload } from '../api';
import type { ModelChoice } from '../settings-schema';
import { activeRepo, settings, settingsPage, sheetOpen } from '../state';
import { ErrorPanel } from './ErrorPanel';
import { Locality, formatTokens, needsConsent, requestWindow } from './Locality';
import { ModelPicker } from './ModelPicker';

type ScopeKind = ScanScope['kind'];

function buildScope(kind: ScopeKind, base: string, dir: string): ScanScope | null {
  if (kind === 'full') return { kind };
  if (kind === 'directory') return dir.trim() ? { kind, path: dir.trim() } : null;
  return base.trim() ? { kind, base: base.trim() } : { kind };
}

/** Debounced size estimate for the chosen scope, so limits are known before anything runs. */
function useEstimate(repo: RepoRecord, scope: ScanScope | null): { estimate: ScanEstimate | null; error: ErrorPayload | null } {
  const [estimate, setEstimate] = useState<ScanEstimate | null>(null);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const key = JSON.stringify(scope);
  useEffect(() => {
    setEstimate(null);
    setError(null);
    if (!scope) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      estimateScan(repo, scope).then((e) => { if (live) setEstimate(e); }, (err: unknown) => { if (live) setError(toErrorPayload(err)); });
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
          <input class="input mono" placeholder={clone ? 'main' : 'working-copy changes only'} value={base} onInput={(e) => setBase(e.currentTarget.value)} />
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
  const tokens = estimate.lines * TOKENS_PER_LINE;
  const perRequest = Math.max(1000, Math.min(SCAN_BATCH_CODE_TOKENS, codeBudget(requestWindow(choice)) - 2000));
  const cap = settings.value.analysis.maxScanTokens;
  const sent = Math.min(tokens, cap);
  const share = tokens > 0 ? Math.floor((sent / tokens) * 100) : 100;
  return (
    <p class="small muted" style={{ margin: 0 }}>
      Model review: about {formatTokens(sent)} tokens in ~{Math.max(1, Math.ceil(sent / perRequest))} requests.
      {tokens > cap
        ? <> Your {formatTokens(cap)}-token limit covers about {share}% of the code, highest-risk files first. <button type="button" class="btn-link" onClick={() => { settingsPage.value = 'analysis'; }}>Change limits</button></>
        : ' Every file in scope is reviewed.'}
    </p>
  );
}

export function ScanForm() {
  const repo = activeRepo.value;
  return repo ? <ScanFields repo={repo} /> : null;
}

function ScanFields({ repo }: { readonly repo: RepoRecord }) {
  const [kind, setKind] = useState<ScopeKind>('changed');
  const [base, setBase] = useState(repo.source === 'clone' ? repo.ref ?? 'main' : '');
  const [dir, setDir] = useState('');
  const [useModel, setUseModel] = useState(false);
  const [choice, setChoice] = useState<ModelChoice | null>(settings.value.defaultModel);
  const [consent, setConsent] = useState(false);
  const [confirmOver, setConfirmOver] = useState(false);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const scope = buildScope(kind, base, dir);
  const { estimate, error: estimateError } = useEstimate(repo, scope);
  const over = (estimate?.lines ?? 0) > settings.value.analysis.maxLines;
  const blocked = busy || !scope || !estimate || estimate.files === 0 || (over && !confirmOver) || (useModel && (!choice || needsConsent(repo, choice, consent)));
  const submit = async (e: Event): Promise<void> => {
    e.preventDefault();
    if (blocked || !scope) return;
    setBusy(true);
    setError(null);
    try {
      await startScan(repo, scope, useModel ? choice : null);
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
      <label class="check">
        <input type="checkbox" checked={useModel} onChange={(e) => setUseModel(e.currentTarget.checked)} />
        <span>Also ask a model to review the code, riskiest files first. Otherwise only built-in rules run, and no code leaves this machine.</span>
      </label>
      {useModel && <ModelPicker value={choice} onChange={(c) => { setChoice(c); setConsent(false); }} />}
      {useModel && choice && estimate && estimate.files > 0 && <ModelEstimate estimate={estimate} choice={choice} />}
      {useModel && <Locality repo={repo} choice={choice} consent={consent} onConsent={setConsent} />}
      {error && <ErrorPanel error={error} />}
      <button class="btn btn-primary btn-block" type="submit" disabled={blocked}>{busy ? 'Starting…' : 'Start scan'}</button>
    </form>
  );
}
