export interface IssuePage {
  readonly kind: 'issue';
  readonly site: 'GitHub' | 'Jira' | 'Sentry';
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
  issues: ['https://github.com/*', 'https://sentry.io/*', 'https://*.sentry.io/*', 'https://*.atlassian.net/*'],
  localhost: ['http://localhost/*', 'http://127.0.0.1/*'],
} as const;
export type PermissionGroup = keyof typeof PERMISSION_GROUPS;

function issue(url: URL): IssuePage | null {
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean);
  if (host === 'github.com' && parts[2] === 'issues' && /^\d+$/.test(parts[3] ?? '')) {
    return { kind: 'issue', site: 'GitHub', url: url.href, label: `${parts[0]}/${parts[1]}#${parts[3]}` };
  }
  if (host.endsWith('.atlassian.net')) {
    const key = parts[0] === 'browse' ? parts[1] : url.searchParams.get('selectedIssue');
    if (key && /^[A-Z][A-Z0-9_]+-\d+$/.test(key)) return { kind: 'issue', site: 'Jira', url: url.href, label: key };
  }
  if (host === 'sentry.io' || host.endsWith('.sentry.io')) {
    const at = parts.indexOf('issues');
    const id = at >= 0 ? parts[at + 1] : undefined;
    if (id && /^\d+$/.test(id)) return { kind: 'issue', site: 'Sentry', url: url.href, label: `Sentry issue ${id}` };
  }
  return null;
}

/** Recognizes issue pages and local apps from the URL alone; nothing on the page is read here. */
export function classifyPage(raw: string): ContextPage | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) {
    return { kind: 'localhost', url: url.href, route: `${url.pathname}${url.search ? '?…' : ''}` };
  }
  return url.protocol === 'https:' ? issue(url) : null;
}
