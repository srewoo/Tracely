import { TracelyError, parseRemoteUrl } from '@tracely/shared';
import { config } from '../platform/config';

/** The https address to contact, with its host normalised. SSH forms are turned into it. */
export function validateRemoteUrl(raw: string): string {
  const url = raw.trim();
  if (config.allowLocalGit && /^http:\/\/127\.0\.0\.1:\d+\/[\w./-]+$/.test(url)) return url;
  if (/^https:\/\/[^/?#]*:[^/?#]*@/i.test(url)) {
    throw new TracelyError('BAD_URL', 'Remove the password from the URL and add a token instead.');
  }
  const remote = parseRemoteUrl(url);
  if (!remote) throw new TracelyError('BAD_URL');
  return remote.url.replace(/\/+$/, '');
}

export function repoNameFromUrl(url: string): string {
  const last = url.replace(/\/+$/, '').split(/[/:]/).pop() ?? '';
  return last.replace(/\.git$/, '') || 'repository';
}
