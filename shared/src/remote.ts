/**
 * The one parser for Git remote URLs. The extension uses it to choose a token and the engine to
 * validate and contact that address, so both must agree on which host a URL names.
 */
export interface RemoteUrl {
  /** Lower-case ASCII (punycode), with a non-default port. */
  readonly host: string;
  /** The https address. A browser cannot speak SSH, so SSH forms name the same repository over https. */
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
  return { host: u.host, url: `https://${u.host}${path}` };
}

/** The SSH user and port mean nothing over https. */
function ssh(authority: string, path: string): RemoteUrl | null {
  const at = authority.lastIndexOf('@');
  const host = authority.slice(at + 1).toLowerCase();
  if ((at !== -1 && !SSH_USER.test(authority.slice(0, at))) || !HOST.test(host)) return null;
  return https(host.replace(/:\d+$/, ''), path);
}

/** Null when the text is not an unambiguous https, ssh, or user@host:path URL. */
export function parseRemoteUrl(raw: string): RemoteUrl | null {
  const url = raw.trim();
  if (FORBIDDEN.test(url)) return null;
  const web = WEB.exec(url);
  if (web) {
    const [, scheme = '', authority = '', path = ''] = web;
    return scheme.toLowerCase() === 'https' ? https(authority, path) : ssh(authority, path);
  }
  const scp = SCP.exec(url);
  return scp ? https((scp[2] ?? '').toLowerCase(), `/${(scp[3] ?? '').replace(/^\/+/, '')}`) : null;
}
