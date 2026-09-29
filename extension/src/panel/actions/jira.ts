import { GitCheckOkSchema, JiraCreatedSchema, type Finding, type Run } from '@tracely/shared';
import { companion } from '../api';
import { remoteOf, sourceLinker } from '../markdown';
import { findingToJira, issueTitle } from '../share';
import { repos, settings } from '../state';
import { updateSettings } from './settings';
import { addToken, removeToken } from './vault';

const auth = (): { site: string; email?: string } => {
  const { site, email } = settings.value.jira;
  if (!site) throw new Error('Set up Jira in Settings → Git & Jira access first.');
  return { site, ...(email ? { email } : {}) };
};

/** Saves the Jira token only after Jira confirms it works; a rejected token is discarded. */
export async function saveJira(site: string, email: string, secret: string): Promise<void> {
  const id = await addToken({ credentialKind: 'tracker', label: email || 'Jira', host: site, secret });
  let account: string;
  try {
    ({ account } = await companion('jira.check', { site, ...(email ? { email } : {}) }, GitCheckOkSchema, { tokenId: id }));
  } catch (err) {
    await removeToken(id);
    throw err;
  }
  const previous = settings.value.jira.credentialId;
  updateSettings((s) => ({ ...s, jira: { ...s.jira, site, email: email || undefined, credentialId: id, account } }));
  if (previous && previous !== id) await removeToken(previous);
}

export async function removeJira(): Promise<void> {
  const id = settings.value.jira.credentialId;
  updateSettings((s) => ({ ...s, jira: { ...s.jira, credentialId: undefined, account: undefined } }));
  if (id) await removeToken(id);
}

/** Creates the issue in Jira. Only called from an explicit click; remembers the project and type for next time. */
export async function postToJira(run: Run, finding: Finding, projectKey: string, issueType: string): Promise<{ key: string; url: string }> {
  const tokenId = settings.value.jira.credentialId;
  if (!tokenId) throw new Error('Add a Jira token in Settings → Git & Jira access first.');
  const repo = (repos.value ?? []).find((r) => r.repoId === run.repoId);
  const link = sourceLinker(remoteOf(repo, settings.value.git.gitlab.host), run.provenance?.sha);
  const created = await companion('jira.create', {
    ...auth(), projectKey, issueType, summary: issueTitle(finding), description: findingToJira(finding, run, repo, link),
  }, JiraCreatedSchema, { tokenId });
  updateSettings((s) => ({ ...s, jira: { ...s.jira, projectKey, issueType } }));
  return created;
}
