import { useEffect } from 'preact/hooks';
import { bootstrap } from './actions/boot';
import { reportError } from './actions/errors';
import { subscribeEvents } from './actions/events';
import { watchActiveTab } from './actions/tabs';
import { AnalysisSheet } from './components/AnalysisSheet';
import { ConnectSheet } from './components/ConnectSheet';
import { DetectedRepoBanner } from './components/DetectedRepoBanner';
import { Header } from './components/Header';
import { HealthScreen } from './components/HealthScreen';
import { NoticeBar } from './components/NoticeBar';
import { UnlockBar } from './components/UnlockBar';
import { RepoConnect } from './components/RepoConnect';
import { StaleMapBanner } from './components/StaleMapBanner';
import { refreshStatus } from './actions/repos';
import { connectOpen, health, openFinding, repos, settings, settingsPage, sheetOpen, tab } from './state';
import { Findings } from './views/Findings';
import { Flows } from './views/Flows';
import { Overview } from './views/Overview';
import { SettingsScreen } from './views/settings/SettingsScreen';

const boot = (): void => { void bootstrap().catch(reportError); };

function Workspace() {
  if (repos.value?.length === 0) return <RepoConnect first />;
  if (tab.value === 'findings') return <Findings />;
  return tab.value === 'flows' ? <Flows /> : <Overview />;
}

export function App() {
  useEffect(() => {
    boot();
    const unsubscribe = subscribeEvents();
    // Coming back to the panel re-checks the repository, which catches branch switches and edits.
    const onFocus = (): void => { if (document.visibilityState === 'visible') void refreshStatus().catch(reportError); };
    document.addEventListener('visibilitychange', onFocus);
    return () => { unsubscribe(); document.removeEventListener('visibilitychange', onFocus); };
  }, []);
  const { detectRepos, detectIssues, captureLocalhost } = settings.value;
  useEffect(() => watchActiveTab(), [detectRepos, detectIssues, captureLocalhost]);

  if (health.value.state !== 'ok') return <HealthScreen onRetry={boot} />;
  if (repos.value === null) return <div class="centered"><p class="muted" role="status">Loading…</p></div>;
  const page = settingsPage.value;
  if (page) {
    return <div class="app"><UnlockBar /><NoticeBar /><main class="main"><SettingsScreen page={page} /></main>{connectOpen.value && <ConnectSheet />}</div>;
  }
  const hasRepos = repos.value.length > 0;
  return (
    <div class="app">
      <Header />
      <UnlockBar />
      <NoticeBar />
      {/* The connect form offers the open tab itself, so the banner only shows once a repo exists. */}
      {hasRepos && <DetectedRepoBanner />}
      {hasRepos && <StaleMapBanner />}
      <main class="main"><Workspace /></main>
      {hasRepos && !openFinding.value && <button class="fab" onClick={() => { sheetOpen.value = true; }}>New analysis</button>}
      {sheetOpen.value && <AnalysisSheet />}
      {connectOpen.value && <ConnectSheet />}
    </div>
  );
}
