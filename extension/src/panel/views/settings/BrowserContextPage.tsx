import { useState } from 'preact/hooks';
import type { PermissionGroup } from '../../../lib/page-context';
import { disableGroup, enableGroup } from '../../actions/tabs';
import { reportError } from '../../actions/errors';
import { Section } from '../../components/Section';
import { settings } from '../../state';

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
    hint: 'When the active tab is a GitHub, GitLab, or Bitbucket repository, Tracely fills in the connect form and offers to switch to it. Only the address is read.',
    label: 'Detect repositories on github.com, gitlab.com, and bitbucket.org',
  },
  {
    group: 'issues',
    title: 'Issue pages',
    hint: 'On a GitHub issue, Jira ticket, or Sentry issue, “Investigate this issue” reads its title, description, and stack trace. The page is read only when you click.',
    label: 'Allow on github.com, *.atlassian.net, and sentry.io',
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

export function BrowserContextPage() {
  return <>{OPTIONS.map((o) => <Toggle key={o.group} option={o} />)}</>;
}
