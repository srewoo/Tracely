import type { ComponentChildren } from 'preact';
import { PROVIDER_LABELS, type Finding, type Run } from '@tracely/shared';
import { EvidenceFigure } from '../components/Excerpt';
import { FixBlock } from '../components/FixBlock';
import { FindingChips } from '../components/FindingChips';
import { ReviewBlock } from '../components/ReviewBlock';
import { ShareBlock } from '../components/ShareBlock';
import { VerificationBlock } from '../components/VerificationBlock';
import { SeverityGlyph } from '../components/SeverityGlyph';
import { editorLink } from '../editor';
import { capitalize, coverageText, evidenceLabel, sha7, timeAgo, verificationText } from '../format';
import { useEscape } from '../hooks';
import { openFinding, repos, settings, sheetOpen } from '../state';

type LinkFor = (file: string, line: number) => string | undefined;

function Block({ title, children }: { readonly title: string; readonly children: ComponentChildren }) {
  return <section class="block"><h3>{title}</h3>{children}</section>;
}

function FlowBlock({ finding, link }: { readonly finding: Finding; readonly link: LinkFor }) {
  // The card no longer shows the flow, so the detail always names it, steps or not.
  if (finding.flow.steps.length === 0) return finding.flow.name ? <Block title="Flow"><p>{finding.flow.name}</p></Block> : null;
  return (
    <Block title={`Flow · ${finding.flow.name} (inferred)`}>
      <ol class="steps">
        {finding.flow.steps.map((s, i) => (
          <li key={i}><span>{s.label}</span><a class="mono small" href={link(s.file, s.line)}>{s.file}:{s.line}</a></li>
        ))}
      </ol>
    </Block>
  );
}

function EvidenceBlock({ finding, link }: { readonly finding: Finding; readonly link: LinkFor }) {
  return (
    <Block title="Evidence">
      {finding.evidence.map((e, i) => <EvidenceFigure key={i} evidence={e} href={link(e.file, e.startLine)} />)}
    </Block>
  );
}

function ProvenanceBlock({ run, clone }: { readonly run: Run; readonly clone: boolean }) {
  const p = run.provenance;
  if (!p) return null;
  return (
    <Block title="Provenance">
      <dl class="kv small">
        <dt>Commit</dt><dd class="mono">{sha7(p.sha)}</dd>
        <dt>Source</dt><dd>{p.source === 'clone' ? "Tracely's clone" : 'Your local folder'}</dd>
        <dt>Model</dt><dd class="mono">{p.model} ({PROVIDER_LABELS[p.provider]}, {p.local ? 'local' : 'remote'})</dd>
        {p.promptTokens !== undefined && <><dt>Sent</dt><dd>~{p.promptTokens.toLocaleString()} tokens</dd></>}
        {p.coverage && <><dt>Reviewed</dt><dd>{coverageText(p.coverage)}</dd></>}
        {p.verification && <><dt>Double-check</dt><dd>{verificationText(p.verification)}</dd></>}
        {p.redactions ? <><dt>Redacted</dt><dd>{p.redactions} likely secret{p.redactions === 1 ? '' : 's'} removed before sending</dd></> : null}
        <dt>Analyzed</dt><dd>{timeAgo(p.finishedAt)}</dd>
      </dl>
      {clone && <p class="small muted">Editor links open Tracely's copy of the repository.</p>}
    </Block>
  );
}

export function FindingDetail({ run, finding }: { readonly run: Run; readonly finding: Finding }) {
  const repo = (repos.value ?? []).find((r) => r.repoId === run.repoId);
  const back = (): void => { openFinding.value = null; };
  useEscape(() => { if (!sheetOpen.value) back(); });
  const link: LinkFor = (file, line) => (repo ? editorLink(settings.value.editor, repo.path, file, line) : undefined);
  return (
    <article class="detail" aria-labelledby="finding-title">
      <button class="btn btn-ghost btn-sm back" onClick={back}>← Findings</button>
      <div class="meta">
        <SeverityGlyph severity={finding.severity} />
        <span aria-hidden="true">·</span><span>{capitalize(finding.confidence)} confidence</span>
        <span aria-hidden="true">·</span><span>{evidenceLabel(finding)}</span>
        <FindingChips finding={finding} compact={false} />
      </div>
      <h2 id="finding-title" class="h2">{finding.title}</h2>
      <Block title="Impact"><p>{finding.summary}</p><p class="muted"><strong>When:</strong> {finding.trigger}</p></Block>
      {finding.runtimeEvidence && (
        <Block title="Runtime evidence"><pre class="code runtime"><code>{finding.runtimeEvidence}</code></pre><p class="small muted">Captured from the page before this analysis ran.</p></Block>
      )}
      <FlowBlock finding={finding} link={link} />
      <EvidenceBlock finding={finding} link={link} />
      <div id="verify-block"><VerificationBlock run={run} finding={finding} repo={repo} /></div>
      <Block title="Assessment">
        <dl class="kv small">
          <dt>Severity</dt><dd>{capitalize(finding.severity)}: {finding.severityRationale}</dd>
          <dt>Confidence</dt><dd>{capitalize(finding.confidence)}: {finding.confidenceRationale}</dd>
        </dl>
      </Block>
      {finding.fixDirection && (
        <Block title="Possible fix direction"><p>{finding.fixDirection}</p><p class="small muted">A direction to explore, not an applied change.</p></Block>
      )}
      {repo && <FixBlock key={`${run.runId}:${finding.id}`} run={run} finding={finding} repo={repo} />}
      <ReviewBlock run={run} finding={finding} />
      <ShareBlock run={run} finding={finding} repo={repo} />
      <ProvenanceBlock run={run} clone={repo?.source === 'clone'} />
    </article>
  );
}
