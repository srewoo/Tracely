export interface GitPage {
  readonly host: string;
  readonly provider: 'GitHub' | 'GitLab' | 'Bitbucket';
  readonly slug: string;
  readonly cloneUrl: string;
  readonly ref?: string;
}

export const GIT_HOST_ORIGINS = ['https://github.com/*', 'https://gitlab.com/*', 'https://bitbucket.org/*'] as const;

const GITHUB_RESERVED = new Set([
  'settings', 'orgs', 'organizations', 'marketplace', 'explore', 'topics', 'notifications', 'login', 'logout', 'join',
  'pulls', 'issues', 'sponsors', 'features', 'search', 'new', 'apps', 'codespaces', 'about', 'pricing', 'enterprise',
  'collections', 'trending', 'users', 'site', 'security', 'customer-stories', 'readme', 'dashboard', 'copilot',
]);

function page(host: string, provider: GitPage['provider'], slug: string, ref?: string): GitPage {
  return { host, provider, slug, cloneUrl: `https://${host}/${slug}.git`, ...(ref ? { ref } : {}) };
}

function github(parts: readonly string[]): GitPage | null {
  const [owner, repo, section, ref] = parts;
  if (!owner || !repo || GITHUB_RESERVED.has(owner.toLowerCase())) return null;
  return page('github.com', 'GitHub', `${owner}/${repo.replace(/\.git$/, '')}`, section === 'tree' ? ref : undefined);
}

function gitlab(parts: readonly string[], host = 'gitlab.com'): GitPage | null {
  const dash = parts.indexOf('-');
  const project = dash === -1 ? parts : parts.slice(0, dash);
  if (project.length < 2) return null;
  const ref = dash !== -1 && parts[dash + 1] === 'tree' ? parts[dash + 2] : undefined;
  return page(host, 'GitLab', project.join('/').replace(/\.git$/, ''), ref);
}

function bitbucket(parts: readonly string[]): GitPage | null {
  const [workspace, repo, section, ref] = parts;
  if (!workspace || !repo) return null;
  return page('bitbucket.org', 'Bitbucket', `${workspace}/${repo}`, section === 'src' ? ref : undefined);
}

/** Recognizes repository pages from the URL alone; page content is never read. `gitlabHost` adds a self-managed GitLab. */
export function parseGitPage(url: string, gitlabHost?: string): GitPage | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const parts = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  switch (parsed.hostname.toLowerCase()) {
    case 'github.com': return github(parts);
    case 'gitlab.com': return gitlab(parts);
    case 'bitbucket.org': return bitbucket(parts);
    default:
      return gitlabHost && parsed.host.toLowerCase() === gitlabHost.toLowerCase() ? gitlab(parts, parsed.host.toLowerCase()) : null;
  }
}

/** host/path, lower-cased and without .git, so https and scp-style remotes compare equal. */
export function normalizeRemote(remote: string): string {
  const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(remote.trim());
  const hostPath = scp ? `${scp[1]}/${scp[2]}` : remote.trim().replace(/^[a-z+]+:\/\/(?:[^@/?#]+@)?/i, '');
  return hostPath.replace(/\/+$/, '').replace(/\.git$/i, '').toLowerCase();
}
