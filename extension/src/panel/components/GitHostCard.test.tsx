import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveGitToken, setGitLabHost } from '../actions/git';
import { DEFAULT_SETTINGS } from '../settings-schema';
import { settings, vault } from '../state';
import { GitHostCard } from './GitHostCard';

vi.mock('../actions/git', () => ({
  GIT_HOST_LABELS: { github: 'GitHub', gitlab: 'GitLab', bitbucket: 'Bitbucket' },
  hostOf: (kind: string) => (kind === 'github' ? 'github.com' : kind === 'bitbucket' ? 'bitbucket.org' : 'gitlab.com'),
  saveGitToken: vi.fn(async () => 'octocat'),
  removeGitToken: vi.fn(async () => undefined),
  setGitLabHost: vi.fn(),
}));

beforeEach(() => {
  settings.value = DEFAULT_SETTINGS;
  vault.value = { credentials: [], protected: false, locked: false };
});
afterEach(cleanup);

describe('GitHostCard', () => {
  it('adds a GitHub token and checks it', async () => {
    render(<GitHostCard kind="github" />);
    expect(screen.getByText('No token · public repositories only')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add token' }));
    fireEvent.input(screen.getByLabelText('GitHub token'), { target: { value: ' github_pat_abc ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and check' }));
    await waitFor(() => expect(saveGitToken).toHaveBeenCalledWith('github', 'github_pat_abc'));
  });

  it('shows the connected account and token suffix only', () => {
    settings.value = { ...DEFAULT_SETTINGS, git: { ...DEFAULT_SETTINGS.git, github: { credentialId: 'g1', account: 'octocat' } } };
    vault.value = { credentials: [{ id: 'g1', kind: 'git', label: 'GitHub', host: 'github.com', last4: 'Q7zk', createdAt: '2026-09-28T00:00:00Z' }], protected: false, locked: false };
    render(<GitHostCard kind="github" />);
    expect(screen.getByText('Connected as octocat')).toBeTruthy();
    expect(screen.getByText('Token ···Q7zk')).toBeTruthy();
  });

  it('lets GitLab point at a self-managed host', () => {
    render(<GitHostCard kind="gitlab" />);
    fireEvent.input(screen.getByLabelText('GitLab host'), { target: { value: 'gitlab.acme.io' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(setGitLabHost).toHaveBeenCalledWith('gitlab.acme.io');
  });

  it('offers a Bitbucket access token on bitbucket.org', async () => {
    render(<GitHostCard kind="bitbucket" />);
    expect(screen.getByText('bitbucket.org')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add token' }));
    expect(screen.getByPlaceholderText('ATCTT…')).toBeTruthy();
    fireEvent.input(screen.getByLabelText('Bitbucket token'), { target: { value: 'ATCTT3xyz' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and check' }));
    await waitFor(() => expect(saveGitToken).toHaveBeenCalledWith('bitbucket', 'ATCTT3xyz'));
  });
});
