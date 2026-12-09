import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { paths } from '../paths';

// git calls this with a prompt such as "Username for 'https://host':".
// The token lives only in the child process environment, never on disk.
// Bitbucket access tokens need the literal username x-token-auth; GitHub and GitLab accept oauth2.
const SCRIPT = `#!/bin/sh
case "$1" in
  Username*bitbucket.org*) printf '%s\\n' "x-token-auth" ;;
  Username*) printf '%s\\n' "oauth2" ;;
  *) printf '%s\\n' "$TRACELY_GIT_TOKEN" ;;
esac
`;

export async function ensureAskpass(): Promise<string> {
  const path = paths.askpass();
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, SCRIPT, { mode: 0o700 });
  await chmod(path, 0o700);
  return path;
}
