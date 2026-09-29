import { z } from 'zod';
import { TracelyError, type GitHostKind } from '@tracely/shared';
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

/** Confirms a token works by asking the host who it belongs to. The token is never logged or returned. */
export async function checkGitToken(check: GitTokenCheck): Promise<{ account: string }> {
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
