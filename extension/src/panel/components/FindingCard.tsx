import type { Finding } from '@tracely/shared';
import { capitalize } from '../format';
import { linkProps, type LinkFor } from '../links';
import { FindingChips } from './FindingChips';
import { FindingFeedback } from './FindingFeedback';
import { SeverityGlyph } from './SeverityGlyph';

export function FindingCard({ finding, runId, link, index, onOpen }: {
  readonly finding: Finding;
  readonly runId?: string;
  readonly link: LinkFor;
  readonly index: number;
  readonly onOpen: () => void;
}) {
  const primary = finding.evidence[0];
  const source = primary && link(primary.file, primary.startLine);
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
        {source && <a class="btn btn-sm" data-editor-link {...linkProps(source)}>{source.label}</a>}
        <span class="spacer" />
        {runId && <FindingFeedback runId={runId} finding={finding} />}
      </div>
    </article>
  );
}
