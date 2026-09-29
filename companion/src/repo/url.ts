import { TracelyError } from '@tracely/shared';

const SCP_STYLE = /^\w[\w.-]*@[\w.-]+:(?!\/\/)\S+$/;

export function validateRemoteUrl(raw: string): string {
  const url = raw.trim();
  if (/^https:\/\/\S+$/i.test(url)) {
    if (/^https:\/\/[^/@]*:[^/@]*@/i.test(url)) {
      throw new TracelyError('BAD_URL', 'Remove the password from the URL and add a token instead.');
    }
    return url;
  }
  if (/^ssh:\/\/\S+$/i.test(url) || SCP_STYLE.test(url)) return url;
  if (/^file:\/\/\S+$/i.test(url) && process.env.TRACELY_ALLOW_FILE_URLS === '1') return url;
  throw new TracelyError('BAD_URL');
}

export function repoNameFromUrl(url: string): string {
  const last = url.replace(/\/+$/, '').split(/[/:]/).pop() ?? '';
  return last.replace(/\.git$/, '') || 'repository';
}
