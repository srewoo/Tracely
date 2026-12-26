import { z } from 'zod';
import { TracelyError, type GitHostKind } from '@tracely/shared';
import { requestSignal } from '../cancel';
import { requestJson } from '../providers/http';

const GitHubUser = z.object({ login: z.string() });
const GitLabUser = z.object({ username: z.string() });

export interface GitTokenCheck {
  readonly kind: GitHostKind;
  readonly host: string;
  readonly token: string;
  /** Test-only API override, honoured when TRACELY_ALLOW_BASE_OVERRIDE=1. */
  readonly apiBase?: string;
}

function apiBase(check: GitTokenCheck): string {
  if (process.env.TRACELY_ALLOW_BASE_OVERRIDE === '1' && check.apiBase) return check.apiBase;
  if (check.kind === 'github') return 'https://api.github.com';
  return `https://${check.host}/api/v4`;
}

const BitbucketRepos = z.object({ values: z.array(z.object({ workspace: z.object({ slug: z.string() }).optional() })).default([]) });

/**
 * Bitbucket access tokens (repository, project, or workspace) belong to no user, so /user can't name
 * them. Listing repositories proves the token is genuine: 401 means it isn't; 403 means it is, but its
 * scope is narrower than the listing (a single-repository token).
 */
async function checkBitbucket(check: GitTokenCheck): Promise<{ account: string }> {
  const base = process.env.TRACELY_ALLOW_BASE_OVERRIDE === '1' && check.apiBase ? check.apiBase : 'https://api.bitbucket.org/2.0';
  let res: Response;
  try {
    res = await fetch(`${base}/repositories?role=member&pagelen=1`, {
      headers: { authorization: `Bearer ${check.token}`, accept: 'application/json', 'user-agent': 'Tracely' },
      signal: requestSignal(15_000),
      redirect: 'error',
    });
  } catch {
    throw new TracelyError('CLONE_NETWORK');
  }
  if (res.status === 401) throw new TracelyError('CLONE_AUTH', 'Bitbucket rejected this token.');
  if (res.status === 403) return { account: 'Bitbucket access token (one repository or project)' };
  if (!res.ok) throw new TracelyError('CLONE_NETWORK', `Bitbucket returned HTTP ${res.status}.`);
  const body = BitbucketRepos.safeParse(await res.json().catch(() => null));
  const workspace = body.success ? body.data.values[0]?.workspace?.slug : undefined;
  return { account: workspace ? `Bitbucket access token (${workspace})` : 'Bitbucket access token' };
}

/** Confirms a token works by asking the host who it belongs to. The token is never logged or returned. */
export async function checkGitToken(check: GitTokenCheck): Promise<{ account: string }> {
  if (check.kind === 'bitbucket') return checkBitbucket(check);
  const headers: Record<string, string> = check.kind === 'github'
    ? { authorization: `Bearer ${check.token}`, accept: 'application/vnd.github+json', 'user-agent': 'Tracely' }
    : { 'private-token': check.token };
  let raw: unknown;
  try {
    raw = await requestJson(`${apiBase(check)}/user`, { headers, timeoutMs: 15_000 });
  } catch (err) {
    if (err instanceof TracelyError && err.code === 'PROVIDER_AUTH') throw new TracelyError('CLONE_AUTH', 'The host rejected this token.');
    if (err instanceof TracelyError && err.code === 'PROVIDER_UNREACHABLE') throw new TracelyError('CLONE_NETWORK');
    throw err;
  }
  const user = check.kind === 'github' ? GitHubUser.safeParse(raw) : GitLabUser.safeParse(raw);
  if (!user.success) throw new TracelyError('CLONE_NETWORK', 'The host returned an unexpected response.');
  return { account: 'login' in user.data ? user.data.login : user.data.username };
}
