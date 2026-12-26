import { TracelyError, parseRemoteUrl } from '@tracely/shared';

/** The URL to give git, with its host normalised. https, ssh and user@host:path only. */
export function validateRemoteUrl(raw: string): string {
  const url = raw.trim();
  if (/^https:\/\/[^/?#]*:[^/?#]*@/i.test(url)) {
    throw new TracelyError('BAD_URL', 'Remove the password from the URL and add a token instead.');
  }
  const remote = parseRemoteUrl(url);
  if (!remote || (remote.protocol === 'file' && process.env.TRACELY_ALLOW_FILE_URLS !== '1')) throw new TracelyError('BAD_URL');
  return remote.url;
}

/** A token together with the one host it may be sent to. Tokens are for https only. */
export function auth(url: string, token: string | undefined): { token?: string; tokenHost?: string } {
  const remote = parseRemoteUrl(url);
  return token && remote?.protocol === 'https' ? { token, tokenHost: remote.host } : {};
}

export function repoNameFromUrl(url: string): string {
  const last = url.replace(/\/+$/, '').split(/[/:]/).pop() ?? '';
  return last.replace(/\.git$/, '') || 'repository';
}
