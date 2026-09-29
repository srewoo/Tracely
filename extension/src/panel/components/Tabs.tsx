import { openFinding, tab, type Tab } from '../state';

const TABS: ReadonlyArray<{ readonly id: Tab; readonly label: string }> = [
  { id: 'findings', label: 'Findings' },
  { id: 'flows', label: 'Flows' },
  { id: 'overview', label: 'Overview' },
];

function select(id: Tab): void {
  tab.value = id;
  openFinding.value = null;
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const index = TABS.findIndex((t) => t.id === tab.value);
  const next = TABS[(index + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
  if (!next) return;
  select(next.id);
  document.getElementById(`tab-${next.id}`)?.focus();
}

export function Tabs() {
  return (
    <nav class="tabs" role="tablist" aria-label="Sections" onKeyDown={onKeyDown}>
      {TABS.map((t) => (
        <button key={t.id} id={`tab-${t.id}`} role="tab" class="tab" aria-selected={tab.value === t.id} tabIndex={tab.value === t.id ? 0 : -1} onClick={() => select(t.id)}>
          {t.label}
        </button>
      ))}
    </nav>
  );
}
