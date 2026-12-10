import { reportError } from '../actions/errors';
import { selectRepo } from '../actions/repos';
import { RepoConnect } from '../components/RepoConnect';
import { Section } from '../components/Section';
import { timeAgo } from '../format';
import { activeRepoId, homeOpen, openFinding, repos } from '../state';

const open = async (repoId: string): Promise<void> => {
  openFinding.value = null;
  // Reopening the repository that was already active keeps its state; anything else loads fresh.
  if (repoId !== activeRepoId.value) await selectRepo(repoId);
  homeOpen.value = false;
};

/** The start screen with no repository open: pick a connected repository, or connect another. */
export function Home() {
  const used = (r: { readonly lastUsedAt?: string | undefined; readonly createdAt: string }): string => r.lastUsedAt ?? r.createdAt;
  const list = [...(repos.value ?? [])].sort((a, b) => used(b).localeCompare(used(a)));
  return (
    <div class="stack" style={{ gap: 'var(--space-6)' }}>
      <div class="stack" style={{ gap: '4px' }}>
        <h1 class="h1">Start</h1>
        <p class="muted" style={{ margin: 0 }}>Open a repository to investigate a bug or scan for risks, or connect another one.</p>
      </div>
      <Section title="Your repositories">
        <ul class="repo-pick-list">
          {list.map((r) => (
            <li key={r.repoId}>
              <button class="repo-pick" onClick={() => void open(r.repoId).catch(reportError)}>
                <span class="truncate" style={{ fontWeight: 500 }}>{r.name}</span>
                <span class="small muted truncate">
                  {r.source === 'clone' ? 'Managed clone' : 'Local folder'} · used {timeAgo(used(r))}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Connect a repository">
        <RepoConnect cancellable={false} onDone={() => { homeOpen.value = false; }} />
      </Section>
    </div>
  );
}
