import { parseGitPage } from '../../lib/git-page';
import { PERMISSION_GROUPS, classifyPage, originsFor, type PermissionGroup } from '../../lib/page-context';
import { sitesInUse } from '../access';
import { customHosts, type Settings } from '../settings-schema';
import { activeContext, activePage, settings } from '../state';
import { reportError } from './errors';
import { updateSettings } from './settings';

const RECORDER_ID = 'tracely-recorder';

const SETTING: Readonly<Record<PermissionGroup, keyof Pick<Settings, 'detectRepos' | 'detectIssues' | 'captureLocalhost'>>> = {
  repos: 'detectRepos',
  issues: 'detectIssues',
  localhost: 'captureLocalhost',
};

const anyEnabled = (s: Settings): boolean => s.detectRepos || s.detectIssues || s.captureLocalhost;

export async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

async function readActiveTab(): Promise<void> {
  // Chrome only reveals a tab's URL for hosts the user granted, so nothing else is ever seen.
  const url = (await activeTab())?.url;
  const s = settings.value;
  const hosts = customHosts(s);
  activePage.value = url && s.detectRepos ? parseGitPage(url, hosts.gitlab) : null;
  const context = url ? classifyPage(url, hosts) : null;
  const allowed = context?.kind === 'issue' ? s.detectIssues : context?.kind === 'localhost' ? s.captureLocalhost : false;
  activeContext.value = allowed ? context : null;
}

const refresh = (): void => { void readActiveTab().catch(reportError); };

/** Watches the active tab's URL while any browser-context opt-in is on. Returns an unsubscribe function. */
export function watchActiveTab(): () => void {
  if (!anyEnabled(settings.value) || !chrome.tabs) return () => undefined;
  const onUpdated = (_id: number, info: chrome.tabs.OnUpdatedInfo): void => { if (info.url || info.status === 'complete') refresh(); };
  chrome.tabs.onActivated.addListener(refresh);
  chrome.tabs.onUpdated.addListener(onUpdated);
  chrome.windows?.onFocusChanged.addListener(refresh);
  refresh();
  return () => {
    chrome.tabs.onActivated.removeListener(refresh);
    chrome.tabs.onUpdated.removeListener(onUpdated);
    chrome.windows?.onFocusChanged.removeListener(refresh);
  };
}

async function registerRecorder(): Promise<void> {
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [RECORDER_ID] });
  if (existing.length > 0) return;
  await chrome.scripting.registerContentScripts([{
    id: RECORDER_ID,
    matches: [...PERMISSION_GROUPS.localhost],
    js: ['recorder.js'],
    runAt: 'document_start',
    world: 'MAIN',
    persistAcrossSessions: true,
  }]);
}

/**
 * Must run from a click: Chrome only shows the permission prompt for a user gesture. Asks for the public
 * hosts plus the user's own GitLab, Jira, or Sentry host, and nothing else.
 */
export async function enableGroup(group: PermissionGroup): Promise<boolean> {
  const granted = await chrome.permissions.request({ origins: originsFor(group, customHosts(settings.value)) });
  if (granted && group === 'localhost') await registerRecorder();
  updateSettings((s) => ({ ...s, [SETTING[group]]: granted }));
  if (granted) await readActiveTab();
  return granted;
}

export async function disableGroup(group: PermissionGroup): Promise<void> {
  updateSettings((s) => ({ ...s, [SETTING[group]]: false }));
  if (group === 'localhost') await chrome.scripting.unregisterContentScripts({ ids: [RECORDER_ID] }).catch(() => undefined);
  // github.com is shared by repo and issue detection; keep it while the other one still needs it.
  const s = settings.value;
  const hosts = customHosts(s);
  const stillNeeded = new Set<string>([
    ...(s.detectRepos ? originsFor('repos', hosts) : []),
    ...(s.detectIssues ? originsFor('issues', hosts) : []),
    // Cloning, Jira and a local model use the same sites.
    ...sitesInUse(s),
  ]);
  const origins = originsFor(group, hosts).filter((o) => !stillNeeded.has(o));
  if (origins.length > 0) await chrome.permissions.remove({ origins });
  await readActiveTab();
}

/** Kept for the connect form, which turns on repository detection in one click. */
export const enableDetection = (): Promise<boolean> => enableGroup('repos');
