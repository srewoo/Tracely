import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../platform/config';
import { startStubServer, type StubServer } from '../../test/helpers';
import { checkJira, createJiraIssue } from './jira';

const ISSUE = { projectKey: 'SHOP', issueType: 'Bug', summary: 'Expired coupons\n still apply', description: 'h3. Impact' };

describe('Jira sharing', () => {
  let stub: StubServer | undefined;
  beforeEach(() => { config.allowBaseOverride = true; });
  afterEach(async () => {
    config.allowBaseOverride = false;
    await stub?.close();
    stub = undefined;
  });

  it('signs in with email and API token, and creates the issue with a one-line summary', async () => {
    stub = await startStubServer((c) => (c.path === '/rest/api/2/myself' ? { body: { displayName: 'Dana' } } : { status: 201, body: { key: 'SHOP-42' } }));
    const auth = { site: 'acme.atlassian.net', email: 'dana@example.com', token: 'jira-tok', apiBase: stub.url };
    expect(await checkJira(auth)).toEqual({ account: 'Dana' });
    expect(stub.calls[0]?.headers.authorization).toBe(`Basic ${Buffer.from('dana@example.com:jira-tok').toString('base64')}`);
    expect(await createJiraIssue(auth, ISSUE)).toEqual({ key: 'SHOP-42', url: 'https://acme.atlassian.net/browse/SHOP-42' });
    expect(stub.calls[1]?.body).toEqual({ fields: { project: { key: 'SHOP' }, issuetype: { name: 'Bug' }, summary: 'Expired coupons still apply', description: 'h3. Impact' } });
  });

  it('sends a Data Center token as a bearer token when there is no email', async () => {
    stub = await startStubServer(() => ({ body: { name: 'dana' } }));
    expect(await checkJira({ site: 'jira.acme.internal', token: 'pat', apiBase: stub.url })).toEqual({ account: 'dana' });
    expect(stub.calls[0]?.headers.authorization).toBe('Bearer pat');
  });

  it("shows Jira's own field errors and words auth failures for Jira", async () => {
    stub = await startStubServer((c) => (c.headers.authorization === 'Bearer bad'
      ? { status: 401, body: {} }
      : { status: 400, body: { errorMessages: [], errors: { issuetype: 'Specify a valid issue type' } } }));
    await expect(checkJira({ site: 'a.atlassian.net', token: 'bad', apiBase: stub.url })).rejects.toMatchObject({ code: 'BAD_REQUEST', message: expect.stringMatching(/rejected this token/) });
    await expect(createJiraIssue({ site: 'a.atlassian.net', token: 'ok', apiBase: stub.url }, ISSUE)).rejects.toMatchObject({ message: 'Jira refused the issue. issuetype: Specify a valid issue type' });
  });
});
