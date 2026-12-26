/**
 * The one parser for Git remote URLs. The extension uses it to choose a token and the companion to
 * validate and bind that token, so both must agree on which host a URL names.
 */
export interface RemoteUrl {
  readonly protocol: 'https' | 'ssh' | 'scp' | 'file';
  /** Lower-case ASCII (punycode), with a non-default port. Empty for file URLs. */
  readonly host: string;
  /** The URL with its host normalised. */
  readonly url: string;
}

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\s\u0000-\u001f\u007f-\u009f\\]/;
const SCP = /^([A-Za-z0-9_][\w.-]*)@([A-Za-z0-9_][\w.-]*):(?!\/\/)([^?#]+)$/;
// The authority ends at the first / ? or #, and neither a query nor a fragment is allowed at all.
const WEB = /^(https|ssh):\/\/([^/?#]+)(\/[^?#]*)?$/i;
const HOST = /^(?:[a-z0-9_](?:[a-z0-9_.-]*)|\[[0-9a-f:.]+\])(?::\d{1,5})?$/;
const SSH_USER = /^[A-Za-z0-9_][\w.-]*$/;

function parsed(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function https(authority: string, path: string): RemoteUrl | null {
  // No credentials, and no percent-encoding, which Git would decode into a different host.
  if (/[@%]/.test(authority)) return null;
  const u = parsed(`https://${authority}/`);
  if (!u || u.username || u.password || !HOST.test(u.host)) return null;
  return { protocol: 'https', host: u.host, url: `https://${u.host}${path}` };
}

function ssh(authority: string, path: string): RemoteUrl | null {
  const at = authority.lastIndexOf('@');
  const user = at === -1 ? '' : authority.slice(0, at);
  const host = authority.slice(at + 1).toLowerCase();
  if ((at !== -1 && !SSH_USER.test(user)) || !HOST.test(host)) return null;
  return { protocol: 'ssh', host, url: `ssh://${user ? `${user}@` : ''}${host}${path}` };
}

/** Null when the text is not an unambiguous https, ssh, user@host:path, or file URL. */
export function parseRemoteUrl(raw: string): RemoteUrl | null {
  const url = raw.trim();
  if (FORBIDDEN.test(url) || url.startsWith('-')) return null;
  if (/^file:\/\/[^?#]+$/i.test(url)) return { protocol: 'file', host: '', url };
  const web = WEB.exec(url);
  if (web) {
    const [, scheme = '', authority = '', path = ''] = web;
    return scheme.toLowerCase() === 'https' ? https(authority, path) : ssh(authority, path);
  }
  const scp = SCP.exec(url);
  return scp ? { protocol: 'scp', host: (scp[2] ?? '').toLowerCase(), url } : null;
}
