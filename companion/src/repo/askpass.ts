import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { paths } from '../paths';

// git calls this with a prompt such as "Username for 'https://host': ". It answers only for the host the
// token belongs to, so a URL, redirect, or changed remote that leads elsewhere gets nothing.
// The token lives only in the child process environment, never on disk.
// Bitbucket access tokens need the literal username x-token-auth; GitHub and GitLab accept oauth2.
const SCRIPT = `#!/bin/sh
url=\${1#*\\'}
url=\${url%\\'*}
host=\${url#*://}
host=\${host%%/*}
host=\${host##*@}
# Never over plain http, except to this machine (local test servers).
case "$url" in
  https://*) ;;
  http://*) case "$host" in 127.0.0.1:*|localhost:*) ;; *) exit 1 ;; esac ;;
  *) exit 1 ;;
esac
lower() { printf '%s' "$1" | tr 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' 'abcdefghijklmnopqrstuvwxyz'; }
[ -n "$TRACELY_GIT_HOST" ] && [ "$(lower "$host")" = "$(lower "$TRACELY_GIT_HOST")" ] || exit 1
case "$1" in
  Username*) if [ "$(lower "$host")" = bitbucket.org ]; then printf '%s\\n' "x-token-auth"; else printf '%s\\n' "oauth2"; fi ;;
  Password*) printf '%s\\n' "$TRACELY_GIT_TOKEN" ;;
  *) exit 1 ;;
esac
`;

export async function ensureAskpass(): Promise<string> {
  const path = paths.askpass();
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, SCRIPT, { mode: 0o700 });
  await chmod(path, 0o700);
  return path;
}
