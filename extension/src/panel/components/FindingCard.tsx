import type { Finding } from '@tracely/shared';
import { editorAction, editorLink, type Editor } from '../editor';
import { capitalize } from '../format';
import { FindingChips } from './FindingChips';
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
  // Severity, kind, title, location: enough to triage. Flow, evidence kind and the other chips are in the detail view.
  // The title is the card's one focus stop for opening it; j/k move between titles.
  return (
    <article class="finding" data-finding-index={index} aria-label={finding.title}>
      <div class="meta">
        <SeverityGlyph severity={finding.severity} />
        <span aria-hidden="true">·</span>
        <span>{capitalize(finding.confidence)} confidence</span>
        <FindingChips finding={finding} compact />
      </div>
      <button class="finding-title" onClick={onOpen}>{finding.title}</button>
      {primary && <div class="loc mono">{`${primary.file}:${primary.startLine}${extra}`}</div>}
      <div class="row card-actions">
        {primary && repoPath && (
          <a class="btn btn-sm" data-editor-link href={editorLink(editor, repoPath, primary.file, primary.startLine)}>{editorAction(editor)}</a>
        )}
        <span class="spacer" />
        {runId && <FindingFeedback runId={runId} finding={finding} />}
      </div>
    </article>
  );
}
