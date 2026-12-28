import { useEffect } from 'preact/hooks';
import { bootstrap } from './actions/boot';
import { reportError } from './actions/errors';
import { subscribeEvents } from './actions/events';
import { watchEngine } from './actions/health';
import { watchActiveTab } from './actions/tabs';
import { AccessBar } from './components/AccessBar';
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
import { activeRun, connectOpen, health, homeOpen, openFinding, repos, settings, settingsPage, sheetOpen, tab } from './state';
import { Findings } from './views/Findings';
import { Flows } from './views/Flows';
import { Home } from './views/Home';
import { Overview } from './views/Overview';
import { SettingsScreen } from './views/settings/SettingsScreen';

const boot = (): void => { void bootstrap().catch(reportError); };

function Workspace() {
  if (repos.value?.length === 0) return <RepoConnect first />;
  if (homeOpen.value) return <Home />;
  if (tab.value === 'findings') return <Findings />;
  return tab.value === 'flows' ? <Flows /> : <Overview />;
}

export function App() {
  useEffect(() => {
    boot();
    const unsubscribe = subscribeEvents();
    const unwatch = watchEngine();
    // Coming back to the panel re-checks the repository, which catches branch switches and edits.
    const onFocus = (): void => { if (document.visibilityState === 'visible') void refreshStatus().catch(reportError); };
    document.addEventListener('visibilitychange', onFocus);
    return () => { unsubscribe(); unwatch(); document.removeEventListener('visibilitychange', onFocus); };
  }, []);
  const { detectRepos, detectIssues, captureLocalhost } = settings.value;
  useEffect(() => watchActiveTab(), [detectRepos, detectIssues, captureLocalhost]);

  if (health.value.state !== 'ok') return <HealthScreen onRetry={boot} />;
  // Placeholder blocks in the shape of the real screen, so nothing jumps when the repositories arrive.
  if (repos.value === null) {
    return (
      <div class="main" aria-busy="true">
        <p class="sr-only" role="status">Loading…</p>
        <div class="skeleton" style={{ height: '28px', width: '60%' }} />
        <div class="skeleton" style={{ height: '72px', marginTop: '16px' }} />
        <div class="skeleton" style={{ height: '72px', marginTop: '8px' }} />
        <div class="skeleton" style={{ height: '72px', marginTop: '8px' }} />
      </div>
    );
  }
  const page = settingsPage.value;
  if (page) {
    return <div class="app"><UnlockBar /><NoticeBar /><main class="main"><SettingsScreen page={page} /></main>{connectOpen.value && <ConnectSheet />}</div>;
  }
  // The start screen is about choosing a repository, so repository banners and the analysis button wait.
  const hasRepos = repos.value.length > 0 && !homeOpen.value;
  return (
    <div class="app">
      <Header />
      <UnlockBar />
      <AccessBar onGranted={boot} />
      <NoticeBar />
      {/* The connect form offers the open tab itself, so the banner only shows once a repo exists. */}
      {hasRepos && <DetectedRepoBanner />}
      {hasRepos && <StaleMapBanner />}
      <main class="main"><Workspace /></main>
      {/* While the run on screen is in progress, its Cancel is the action that matters; the FAB would compete with it. */}
      {hasRepos && !openFinding.value && !(tab.value === 'findings' && activeRun.value?.status === 'running') && <button class="fab" onClick={() => { sheetOpen.value = true; }}>New analysis</button>}
      {sheetOpen.value && <AnalysisSheet />}
      {connectOpen.value && <ConnectSheet />}
    </div>
  );
}
