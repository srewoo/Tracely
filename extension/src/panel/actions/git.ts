import { GitCheckOkSchema, type GitHostKind } from '@tracely/shared';
import { companion } from '../api';
import { settings } from '../state';
import { updateSettings } from './settings';
import { addToken, removeToken } from './vault';

export const GIT_HOST_LABELS: Readonly<Record<GitHostKind, string>> = { github: 'GitHub', gitlab: 'GitLab', bitbucket: 'Bitbucket' };

export function hostOf(kind: GitHostKind): string {
  if (kind === 'github') return 'github.com';
  return kind === 'bitbucket' ? 'bitbucket.org' : settings.value.git.gitlab.host;
}

/** Saves the token only after the host confirms it works; a rejected token is discarded. */
export async function saveGitToken(kind: GitHostKind, secret: string): Promise<string> {
  const host = hostOf(kind);
  const id = await addToken({ credentialKind: 'git', label: GIT_HOST_LABELS[kind], host, secret });
  let account: string;
  try {
    ({ account } = await companion('git.check', { kind, host }, GitCheckOkSchema, { tokenId: id }));
  } catch (err) {
    await removeToken(id);
    throw err;
  }
  const previous = settings.value.git[kind].credentialId;
  updateSettings((s) => ({ ...s, git: { ...s.git, [kind]: { ...s.git[kind], credentialId: id, account } } }));
  if (previous) await removeToken(previous);
  return account;
}

export async function removeGitToken(kind: GitHostKind): Promise<void> {
  const id = settings.value.git[kind].credentialId;
  updateSettings((s) => ({ ...s, git: { ...s.git, [kind]: { ...s.git[kind], credentialId: undefined, account: undefined } } }));
  if (id) await removeToken(id);
}

export function setGitLabHost(host: string): void {
  updateSettings((s) => ({ ...s, git: { ...s.git, gitlab: { ...s.git.gitlab, host } } }));
}
