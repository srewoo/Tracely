export interface IssuePage {
  readonly kind: 'issue';
  readonly site: 'GitHub' | 'GitLab' | 'Jira' | 'Sentry';
  readonly url: string;
  readonly label: string;
}

export interface LocalhostPage {
  readonly kind: 'localhost';
  readonly url: string;
  readonly route: string;
}

export type ContextPage = IssuePage | LocalhostPage;

/** Optional host permissions per browser-context opt-in. Chrome match patterns without a port match every port. */
export const PERMISSION_GROUPS = {
  repos: ['https://github.com/*', 'https://gitlab.com/*', 'https://bitbucket.org/*'],
  issues: ['https://github.com/*', 'https://gitlab.com/*', 'https://sentry.io/*', 'https://*.sentry.io/*', 'https://*.atlassian.net/*'],
  localhost: ['http://localhost/*', 'http://127.0.0.1/*'],
} as const;
export type PermissionGroup = keyof typeof PERMISSION_GROUPS;

/** Self-managed GitLab, Jira Data Center, and self-hosted Sentry, from the user's settings. Hosts may carry a port. */
export interface CustomHosts {
  readonly gitlab?: string | undefined;
  readonly jira?: string | undefined;
  readonly sentry?: string | undefined;
}

const hostname = (host: string): string => host.toLowerCase().replace(/:\d+$/, '');
const pattern = (host: string): string => `https://${hostname(host)}/*`;

/** The origins one opt-in needs: the public hosts, plus the user's own instances. */
export function originsFor(group: PermissionGroup, hosts: CustomHosts = {}): string[] {
  const extra = group === 'repos' ? [hosts.gitlab]
    : group === 'issues' ? [hosts.gitlab, hosts.jira, hosts.sentry]
      : [];
  return [...new Set([...PERMISSION_GROUPS[group], ...extra.filter((h): h is string => Boolean(h)).map(pattern)])];
}

function issue(url: URL, hosts: CustomHosts): IssuePage | null {
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean);
  if (host === 'github.com' && parts[2] === 'issues' && /^\d+$/.test(parts[3] ?? '')) {
    return { kind: 'issue', site: 'GitHub', url: url.href, label: `${parts[0]}/${parts[1]}#${parts[3]}` };
  }
  if (host === 'gitlab.com' || (hosts.gitlab && host === hostname(hosts.gitlab))) {
    const dash = parts.indexOf('-');
    if (dash >= 2 && (parts[dash + 1] === 'issues' || parts[dash + 1] === 'work_items') && /^\d+$/.test(parts[dash + 2] ?? '')) {
      return { kind: 'issue', site: 'GitLab', url: url.href, label: `${parts.slice(0, dash).join('/')}#${parts[dash + 2]}` };
    }
  }
  if (host.endsWith('.atlassian.net') || (hosts.jira && host === hostname(hosts.jira))) {
    const key = parts[0] === 'browse' ? parts[1] : url.searchParams.get('selectedIssue');
    if (key && /^[A-Z][A-Z0-9_]+-\d+$/.test(key)) return { kind: 'issue', site: 'Jira', url: url.href, label: key };
  }
  if (host === 'sentry.io' || host.endsWith('.sentry.io') || (hosts.sentry && host === hostname(hosts.sentry))) {
    const at = parts.indexOf('issues');
    const id = at >= 0 ? parts[at + 1] : undefined;
    if (id && /^\d+$/.test(id)) return { kind: 'issue', site: 'Sentry', url: url.href, label: `Sentry issue ${id}` };
  }
  return null;
}

/** Recognizes issue pages and local apps from the URL alone; nothing on the page is read here. */
export function classifyPage(raw: string, hosts: CustomHosts = {}): ContextPage | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) {
    return { kind: 'localhost', url: url.href, route: `${url.pathname}${url.search ? '?…' : ''}` };
  }
  return url.protocol === 'https:' ? issue(url, hosts) : null;
}
