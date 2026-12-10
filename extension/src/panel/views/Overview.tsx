import { CodeMapCard } from '../components/CodeMapCard';
import { RecentRuns } from '../components/RecentRuns';
import { RepoCard } from '../components/RepoCard';
import { activeRepo, repoStatus, settings, settingsPage } from '../state';

export function Overview() {
  const repo = activeRepo.value;
  return (
    <div class="stack" style={{ gap: 'var(--space-6)' }}>
      {!settings.value.defaultModel && (
        <p class="notice">
          Pick a model to start investigating.{' '}
          <button class="btn-link" onClick={() => { settingsPage.value = 'providers'; }}>Set up models</button>
        </p>
      )}
      {repo && <RepoCard repo={repo} status={repoStatus.value} />}
      <CodeMapCard />
      <RecentRuns />
    </div>
  );
}
