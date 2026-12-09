import type { Finding } from '@tracely/shared';
import { editorAction, editorLink, type Editor } from '../editor';
import { capitalize, evidenceLabel } from '../format';
import { FindingFeedback } from './FindingFeedback';
import { SeverityGlyph } from './SeverityGlyph';

export function FindingCard({ finding, runId, repoPath, editor, index, onOpen }: {
  readonly finding: Finding;
  readonly runId?: string;
  readonly repoPath: string;
  readonly editor: Editor;
  readonly index: number;
  readonly onOpen: () => void;
}) {
  const primary = finding.evidence[0];
  const extraFiles = new Set(finding.evidence.map((e) => e.file)).size - 1;
  const extra = extraFiles > 0 ? ` · +${extraFiles} file${extraFiles === 1 ? '' : 's'}` : '';
  return (
    <article class={`card finding sev-edge-${finding.severity}`} tabIndex={0} data-finding-index={index}
      aria-label={finding.title} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(); }}>
      <div class="meta">
        <SeverityGlyph severity={finding.severity} />
        <span aria-hidden="true">·</span>
        <span>{capitalize(finding.confidence)} confidence</span>
        {finding.lifecycle === 'new' && <span class="chip chip-new">New</span>}
        {finding.suppressed && <span class="chip">Previously dismissed</span>}
        {finding.outdated && <span class="chip chip-warn">Outdated · code changed</span>}
        {finding.disputed && <span class="chip" title={finding.disputed}>Disputed</span>}
        {finding.review?.status && finding.review.status !== 'open' && <span class="chip">{finding.review.status.replace('-', ' ')}</span>}
      </div>
      <button class="finding-title" onClick={onOpen}>{finding.title}</button>
      <div class="small muted">Flow: {finding.flow.name}</div>
      {primary && <div class="loc mono">{`${primary.file}:${primary.startLine}${extra}`}</div>}
      <div class="small muted">{evidenceLabel(finding)}</div>
      <div class="row card-actions">
        {primary && repoPath && (
          <a class="btn btn-sm" data-editor-link href={editorLink(editor, repoPath, primary.file, primary.startLine)}>{editorAction(editor)}</a>
        )}
        <button class="btn btn-sm" onClick={onOpen}>Details</button>
        <span class="spacer" />
        {runId && <FindingFeedback runId={runId} finding={finding} />}
      </div>
    </article>
  );
}
