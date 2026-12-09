import { useState } from 'preact/hooks';
import type { PermissionGroup } from '../../../lib/page-context';
import { disableGroup, enableGroup } from '../../actions/tabs';
import { reportError } from '../../actions/errors';
import { Section } from '../../components/Section';
import { settings } from '../../state';
import { updateSettings } from '../../actions/settings';
import { customHosts } from '../../settings-schema';

interface Option {
  readonly group: PermissionGroup;
  readonly title: string;
  readonly hint: string;
  readonly label: string;
}

const OPTIONS: readonly Option[] = [
  {
    group: 'repos',
    title: 'Repository pages',
    hint: 'When the active tab is a GitHub, GitLab, or Bitbucket repository, Tracely fills in the connect form and offers to switch to it. Only the address is read. A self-managed GitLab set in Git access is included.',
    label: 'Detect repositories on github.com, gitlab.com, bitbucket.org, and your GitLab host',
  },
  {
    group: 'issues',
    title: 'Issue pages',
    hint: 'On a GitHub or GitLab issue, Jira ticket, or Sentry issue, “Investigate this issue” reads its title, description, and stack trace. The page is read only when you click. Your own GitLab host, Jira Data Center site, and Sentry host below are included.',
    label: 'Allow on github.com, gitlab.com, *.atlassian.net, sentry.io, and your own hosts',
  },
  {
    group: 'localhost',
    title: 'Local apps',
    hint: 'A small recorder keeps the last 50 console errors and failed requests of pages on localhost, in that page only. “Trace from this page” reads them when you click. Nothing is sent anywhere.',
    label: 'Record errors on localhost and 127.0.0.1',
  },
];

const KEYS = { repos: 'detectRepos', issues: 'detectIssues', localhost: 'captureLocalhost' } as const;

function Toggle({ option }: { readonly option: Option }) {
  const on = settings.value[KEYS[option.group]];
  const [denied, setDenied] = useState(false);
  const toggle = async (): Promise<void> => {
    if (on) return disableGroup(option.group);
    setDenied(!(await enableGroup(option.group)));
  };
  return (
    <Section title={option.title} hint={option.hint}>
      <label class="check">
        <input type="checkbox" checked={on} onChange={() => void toggle().catch(reportError)} />
        <span>{option.label}</span>
      </label>
      {denied && <p class="small muted">Chrome didn't grant access, so this stays off.</p>}
    </Section>
  );
}

const HOST = /^[a-z0-9.-]+(:\d+)?$/i;

function SelfHosted() {
  const [sentry, setSentry] = useState(settings.value.sentryHost ?? '');
  const value = sentry.trim().toLowerCase();
  const valid = value === '' || HOST.test(value);
  const save = (): void => {
    updateSettings((s) => {
      const { sentryHost: _old, ...rest } = s;
      return value ? { ...rest, sentryHost: value } : rest;
    });
  };
  const hosts = customHosts(settings.value);
  const known = [hosts.gitlab && `GitLab: ${hosts.gitlab}`, hosts.jira && `Jira: ${hosts.jira}`].filter(Boolean).join(' · ');
  return (
    <Section title="Self-managed hosts" hint="Your GitLab host comes from Git access and your Jira site from Jira settings. After changing a host, turn the options above off and on so Chrome can grant access to it.">
      {known && <p class="small muted">{known}</p>}
      <div class="row">
        <input class="input mono" aria-label="Self-hosted Sentry host" placeholder="sentry.example.com" spellcheck={false} aria-invalid={!valid}
          value={sentry} onInput={(e) => setSentry(e.currentTarget.value)} />
        <button class="btn btn-sm" disabled={!valid || value === (settings.value.sentryHost ?? '')} onClick={save}>Save</button>
      </div>
    </Section>
  );
}

export function BrowserContextPage() {
  return <>{OPTIONS.map((o) => <Toggle key={o.group} option={o} />)}<SelfHosted /></>;
}
