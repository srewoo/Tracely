import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../platform/config';
import { startStubServer, type StubServer } from '../../test/helpers';
import { checkGitToken } from './token-check';

describe('checkGitToken', () => {
  let stub: StubServer | undefined;
  beforeEach(() => { config.allowBaseOverride = true; });
  afterEach(async () => {
    config.allowBaseOverride = false;
    await stub?.close();
    stub = undefined;
  });

  it('returns the GitHub login, sending the token as a bearer header', async () => {
    stub = await startStubServer(() => ({ body: { login: 'octocat' } }));
    expect(await checkGitToken({ kind: 'github', host: 'github.com', token: 'ghp_x', apiBase: stub.url })).toEqual({ account: 'octocat' });
    expect(stub.calls[0]?.path).toBe('/user');
    expect(stub.calls[0]?.headers.authorization).toBe('Bearer ghp_x');
  });

  it('returns the GitLab username, sending the token as PRIVATE-TOKEN', async () => {
    stub = await startStubServer(() => ({ body: { username: 'jdoe' } }));
    expect(await checkGitToken({ kind: 'gitlab', host: 'gitlab.example.com', token: 'glpat-x', apiBase: stub.url })).toEqual({ account: 'jdoe' });
    expect(stub.calls[0]?.headers['private-token']).toBe('glpat-x');
  });

  it('accepts a Bitbucket access token, including one scoped to a single repository', async () => {
    stub = await startStubServer(() => ({ body: { values: [{ workspace: { slug: 'acme' } }] } }));
    expect(await checkGitToken({ kind: 'bitbucket', host: 'bitbucket.org', token: 'ATCTT3x', apiBase: stub.url })).toEqual({ account: 'Bitbucket access token (acme)' });
    expect(stub.calls[0]?.path).toBe('/repositories?role=member&pagelen=1');
    expect(stub.calls[0]?.headers.authorization).toBe('Bearer ATCTT3x');
    await stub.close();
    stub = await startStubServer(() => ({ status: 403, body: {} }));
    expect((await checkGitToken({ kind: 'bitbucket', host: 'bitbucket.org', token: 'ATCTT3x', apiBase: stub.url })).account).toContain('one repository');
    await stub.close();
    stub = await startStubServer(() => ({ status: 401, body: {} }));
    await expect(checkGitToken({ kind: 'bitbucket', host: 'bitbucket.org', token: 'bad', apiBase: stub.url })).rejects.toMatchObject({ code: 'CLONE_AUTH' });
  });

  it('reports a rejected token as CLONE_AUTH', async () => {
    stub = await startStubServer(() => ({ status: 401, body: { message: 'Bad credentials' } }));
    await expect(checkGitToken({ kind: 'github', host: 'github.com', token: 'bad', apiBase: stub.url })).rejects.toMatchObject({ code: 'CLONE_AUTH' });
  });
});
