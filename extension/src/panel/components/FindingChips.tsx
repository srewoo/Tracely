import type { Finding } from '@tracely/shared';
import { CATEGORY_LABEL } from '../format';

interface Chip {
  readonly key: string;
  readonly label: string;
  readonly tone?: 'warn' | 'new';
  readonly title?: string;
}

/** Every status a finding can carry, most important first: what needs action before what is just context. */
export function findingChips(f: Finding): Chip[] {
  const chips: Array<Chip | false | undefined> = [
    f.outdated && { key: 'outdated', label: 'Outdated · code changed', tone: 'warn' },
    f.disputed !== undefined && { key: 'disputed', label: 'Disputed', title: f.disputed },
    f.review?.status !== undefined && f.review.status !== 'open' && { key: 'review', label: f.review.status.replace('-', ' ') },
    f.suppressed && { key: 'suppressed', label: 'Previously dismissed' },
    f.lifecycle === 'new' && { key: 'new', label: 'New', tone: 'new' },
    f.untested && { key: 'untested', label: 'No test covers this file', title: 'No test in the repository imports or is named after this file.' },
    f.reused && { key: 'reused', label: 'From an earlier review', title: 'This file has not changed since an earlier scan reviewed it, so that review’s finding is shown again.' },
  ];
  return chips.filter((c): c is Chip => Boolean(c));
}

const kindChip = (f: Finding): Chip | null =>
  f.category && f.category !== 'bug' ? { key: 'kind', label: CATEGORY_LABEL[f.category] } : null;

function ChipView({ chip }: { readonly chip: Chip }) {
  const tone = chip.tone === 'warn' ? ' chip-warn' : chip.tone === 'new' ? ' chip-new' : '';
  return <span class={`chip${tone}`} title={chip.title}>{chip.label}</span>;
}

/**
 * Chips for a finding. On a card, only the kind and the single most important status, so the title stays the
 * first thing read; the detail view shows them all.
 */
export function FindingChips({ finding, compact }: { readonly finding: Finding; readonly compact: boolean }) {
  const kind = kindChip(finding);
  const status = findingChips(finding);
  const shown = compact ? status.slice(0, 1) : status;
  return (
    <>
      {kind && <ChipView chip={kind} />}
      {shown.map((c) => <ChipView key={c.key} chip={c} />)}
    </>
  );
}
