import { loadMap } from '../actions/map';
import { reportError } from '../actions/errors';
import { activeRunId, repoMap, tab } from '../state';

const SEMGREP: Readonly<Record<string, string>> = {
  used: 'Semgrep rules from this repo were run',
  'not-installed': 'Semgrep not installed',
  'no-config': 'No Semgrep rules in this repo',
  failed: 'Semgrep failed; see logs',
};

const LANG_LABELS: Readonly<Record<string, string>> = { typescript: 'TypeScript', tsx: 'TSX', javascript: 'JavaScript', python: 'Python', java: 'Java', go: 'Go', ruby: 'Ruby', 'c-sharp': 'C#', php: 'PHP', rust: 'Rust', cpp: 'C/C++' };

/** The static picture of the repository, available without any model. */
export function CodeMapCard() {
  const state = repoMap.value;
  if (state.state === 'idle') return null;
  return (
    <section class="card" aria-label="Code map">
      <div class="row">
        <strong>Code map</strong>
        <span class="spacer" />
        <button class="btn btn-ghost btn-sm" disabled={state.state === 'building'} onClick={() => void loadMap(true).catch(reportError)}>
          {state.state === 'building' ? 'Mapping…' : 'Re-map'}
        </button>
      </div>
      {state.state === 'error' && <p class="small field-error">{state.error.message}</p>}
      {state.state === 'ready' && (
        <>
          <p class="small muted" style={{ margin: '6px 0' }}>
            {state.map.files} files · {Object.entries(state.map.languages).map(([l, n]) => `${LANG_LABELS[l] ?? l} ${n}`).join(', ')}
            {state.map.truncated && ' · large repo, first 4,000 files only'}
          </p>
          <div class="row small" style={{ flexWrap: 'wrap', gap: '6px' }}>
            <button class="chip chip-btn" onClick={() => { tab.value = 'flows'; }}>{state.map.flows.length} flows</button>
            <span class="chip">{state.map.tests.length} test files</span>
            {state.map.staticRunId && <button class="chip chip-btn" onClick={() => { activeRunId.value = state.map.staticRunId; tab.value = 'findings'; }}>Static checks</button>}
            {/* Only worth a chip when Semgrep actually ran or broke; "not installed" is the normal case. */}
            {(state.map.semgrep === 'used' || state.map.semgrep === 'failed') && <span class={`chip${state.map.semgrep === 'failed' ? ' chip-warn' : ''}`}>{SEMGREP[state.map.semgrep]}</span>}
          </div>
        </>
      )}
    </section>
  );
}
