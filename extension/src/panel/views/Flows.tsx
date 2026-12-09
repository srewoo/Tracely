import type { Finding, MappedFlow } from '@tracely/shared';
import { useEscape } from '../hooks';
import { editorLink } from '../editor';
import { activeRepo, activeRunId, openFinding, openFlow, repoMap, runs, settings, tab } from '../state';
import { loadMap } from '../actions/map';
import { SeverityGlyph } from '../components/SeverityGlyph';

/** Findings (from any run on this repo) whose evidence lands on one of the flow's steps. */
function linkedFindings(flow: MappedFlow): Array<{ runId: string; finding: Finding }> {
  const files = new Set(flow.steps.map((s) => s.file));
  return runs.value.flatMap((run) => run.findings
    .filter((f) => !f.suppressed && f.evidence.some((e) => files.has(e.file)))
    .map((finding) => ({ runId: run.runId, finding })));
}

function FlowDetail({ flow }: { readonly flow: MappedFlow }) {
  const repo = activeRepo.value;
  const back = (): void => { openFlow.value = null; };
  useEscape(back);
  const linked = linkedFindings(flow);
  const link = (file: string, line: number): string | undefined => (repo ? editorLink(settings.value.editor, repo.path, file, line) : undefined);
  return (
    <article class="detail" aria-labelledby="flow-title">
      <button class="btn btn-ghost btn-sm back" onClick={back}>← Flows</button>
      <div class="meta"><span class="chip">Inferred from source</span></div>
      <h2 id="flow-title" class="h2 mono">{flow.name}</h2>
      <section class="block">
        <h3>Steps</h3>
        <ol class="steps">
          {flow.steps.map((s, i) => <li key={i}><span>{s.label}</span><a class="mono small" href={link(s.file, s.line)}>{s.file}:{s.line}</a></li>)}
        </ol>
      </section>
      <section class="block">
        <h3>Tests</h3>
        {flow.tests.length > 0 ? <ul class="plain-list mono small">{flow.tests.map((t) => <li key={t}>{t}</li>)}</ul> : <p class="muted">No test appears to cover these files. This may be a coverage gap.</p>}
      </section>
      <section class="block">
        <h3>Linked findings</h3>
        {linked.length === 0 ? <p class="muted">None yet.</p> : (
          <ul class="plain-list">
            {linked.map(({ runId, finding }) => (
              <li key={`${runId}:${finding.id}`} class="list-row">
                <SeverityGlyph severity={finding.severity} />
                <button class="btn-link truncate" style={{ flex: 1 }} onClick={() => { activeRunId.value = runId; openFinding.value = finding.id; tab.value = 'findings'; }}>{finding.title}</button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </article>
  );
}

export function Flows() {
  const state = repoMap.value;
  if (state.state === 'building' || state.state === 'idle') return <div class="empty"><p role="status">Mapping the repository…</p></div>;
  if (state.state === 'error') {
    return <div class="empty"><h2>Couldn't map this repository</h2><p>{state.error.message}</p><button class="btn" onClick={() => void loadMap(true)}>Try again</button></div>;
  }
  const flows = state.map.flows;
  const open = flows.find((f) => f.id === openFlow.value);
  if (open) return <FlowDetail flow={open} />;
  if (flows.length === 0) {
    return (
      <div class="empty">
        <h2>No entry points found</h2>
        <p>Tracely maps HTTP routes in Express, Next.js, FastAPI, Flask, Spring, Go, Rails, ASP.NET, Laravel, and Axum, Actix, or Rocket. It also links frontend API calls (fetch, axios, Angular HttpClient) to them. None were found in {state.map.files} files, and no public functions call into the rest of the code.</p>
      </div>
    );
  }
  return (
    <>
      <p class="small muted">{flows.length} flow{flows.length === 1 ? '' : 's'} inferred from source · commit {state.map.sha.slice(0, 7)}</p>
      {state.map.flowSource === 'ui' && (
        <p class="small muted">No HTTP routes here, so this looks like a frontend. Flows start at the UI functions that call an API, which is served outside this repository.</p>
      )}
      {state.map.flowSource === 'routes' && (state.map.clientCalls?.linked ?? 0) > 0 && (
        <p class="small muted">{state.map.clientCalls?.linked} of {state.map.clientCalls?.found} API calls in the frontend code were linked to these routes, so those flows start in the UI.</p>
      )}
      {state.map.flowSource === 'functions' && (
        <p class="small muted">No HTTP routes found, so this looks like a library. Flows start at public functions that nothing else in the repository calls.</p>
      )}
      <ul class="list">
        {flows.map((f) => {
          const linked = linkedFindings(f).length;
          return (
            <li key={f.id}>
              <button class="card flow-row" onClick={() => { openFlow.value = f.id; }}>
                <span class="mono">{f.name}</span>
                <span class="small muted">{f.entry.file}:{f.entry.line} · {f.steps.length} step{f.steps.length === 1 ? '' : 's'}{f.tests.length ? ` · ${f.tests.length} test${f.tests.length === 1 ? '' : 's'}` : ' · no tests'}</span>
                {linked > 0 && <span class="chip chip-warn">{linked} finding{linked === 1 ? '' : 's'}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
