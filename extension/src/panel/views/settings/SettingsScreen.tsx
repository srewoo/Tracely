import { PROVIDER_LABELS, VERSION } from '@tracely/shared';
import { Section } from '../../components/Section';
import { useEscape } from '../../hooks';
import { health, providerStatus, repos, settings, settingsPage, vault, type SettingsPage } from '../../state';
import { EditorSection } from './EditorSection';
import { AnalysisSection } from './AnalysisSection';
import { BrowserContextPage } from './BrowserContextPage';
import { GitAccessPage } from './GitAccessPage';
import { ProvidersPage } from './ProvidersPage';
import { RepositoriesSection } from './RepositoriesSection';
import { SecurityPage } from './SecurityPage';
import { formatTokens } from '../../components/Locality';
import { GIT_HOST_LABELS } from '../../actions/git';
import { EDITOR_LABELS } from '../../editor';

const TITLES: Readonly<Record<SettingsPage, string>> = {
  home: 'Settings',
  providers: 'Models & providers',
  git: 'Git & Jira access',
  security: 'Security',
  browser: 'Browser context',
  analysis: 'Analysis',
  repositories: 'Repositories',
  editor: 'Editor',
  about: 'About',
};

function summary(page: SettingsPage): string {
  const s = settings.value;
  switch (page) {
    case 'providers': {
      const ready = Object.values(providerStatus.value).filter((p) => p?.state === 'ready').length;
      const model = s.defaultModel ? `${s.defaultModel.model} · ${PROVIDER_LABELS[s.defaultModel.provider]}` : 'no default model';
      return `${ready} ready · ${model}`;
    }
    case 'git': {
      const hosts = (['github', 'gitlab', 'bitbucket'] as const).filter((k) => s.git[k].credentialId).map((k) => GIT_HOST_LABELS[k]);
      const all = s.jira.credentialId ? [...hosts, 'Jira'] : hosts;
      return all.length ? all.join(' + ') : 'No tokens';
    }
    case 'security': return vault.value?.protected ? (vault.value.locked ? 'Passphrase · locked' : 'Passphrase · unlocked') : 'No passphrase';
    case 'browser': {
      const on = [s.detectRepos && 'repos', s.detectIssues && 'issues', s.captureLocalhost && 'localhost'].filter(Boolean);
      return on.length ? `On for ${on.join(', ')}` : 'Off';
    }
    case 'analysis': return `${s.analysis.maxLines.toLocaleString()} lines · ${s.analysis.maxMinutes} min · ${formatTokens(s.analysis.maxScanTokens)} tokens`;
    case 'repositories': return `${repos.value?.length ?? 0} connected`;
    case 'editor': return EDITOR_LABELS[s.editor];
    default: return '';
  }
}

const PAGES: readonly SettingsPage[] = ['providers', 'git', 'security', 'browser', 'analysis', 'repositories', 'editor', 'about'];

function Home() {
  return (
    <nav class="card settings-nav" aria-label="Settings pages">
      {PAGES.map((page) => (
        <button key={page} class="nav-row" onClick={() => { settingsPage.value = page; }}>
          <span>{TITLES[page]}</span>
          <span class="small muted truncate">{summary(page)}</span>
          <span aria-hidden="true" class="chevron">›</span>
        </button>
      ))}
    </nav>
  );
}

function About() {
  const h = health.value;
  return (
    <Section title="Versions">
      <p class="small muted mono" style={{ margin: 0 }}>Extension {VERSION} · Tracely Service {h.state === 'ok' ? h.version : 'unavailable'}</p>
    </Section>
  );
}

function Page({ page }: { readonly page: SettingsPage }) {
  switch (page) {
    case 'providers': return <ProvidersPage />;
    case 'git': return <GitAccessPage />;
    case 'security': return <SecurityPage />;
    case 'browser': return <BrowserContextPage />;
    case 'analysis': return <AnalysisSection />;
    case 'repositories': return <RepositoriesSection />;
    case 'editor': return <EditorSection />;
    case 'about': return <About />;
    default: return <Home />;
  }
}

export function SettingsScreen({ page }: { readonly page: SettingsPage }) {
  const back = (): void => { settingsPage.value = page === 'home' ? null : 'home'; };
  useEscape(back);
  return (
    <div class="settings">
      <div class="settings-head">
        <button class="btn btn-ghost btn-sm back" onClick={back}>← {page === 'home' ? 'Back' : 'Settings'}</button>
        <h1 class="h2">{TITLES[page]}</h1>
      </div>
      <Page page={page} />
    </div>
  );
}
