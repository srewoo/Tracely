import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectRepo } from '../actions/repos';
import { DEFAULT_SETTINGS } from '../settings-schema';
import { settings } from '../state';
import { RepoConnect } from './RepoConnect';

vi.mock('../actions/repos', () => ({ connectRepo: vi.fn(async () => undefined) }));
vi.mock('../actions/tabs', () => ({ enableDetection: vi.fn(async () => false) }));

beforeEach(() => { settings.value = DEFAULT_SETTINGS; });
afterEach(cleanup);

describe('RepoConnect', () => {
  it('connects a local folder by absolute path', async () => {
    const onDone = vi.fn();
    render(<RepoConnect onDone={onDone} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Local folder' }));
    fireEvent.input(screen.getByLabelText('Folder path'), { target: { value: '  /Users/me/shop ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(connectRepo).toHaveBeenCalledWith({ kind: 'folder', path: '/Users/me/shop' }));
    expect(onDone).toHaveBeenCalled();
  });

  it('picks the saved token by host instead of asking', () => {
    settings.value = { ...DEFAULT_SETTINGS, git: { ...DEFAULT_SETTINGS.git, github: { credentialId: 'g1', account: 'octocat' } } };
    render(<RepoConnect />);
    fireEvent.input(screen.getByLabelText('Git URL'), { target: { value: 'https://github.com/acme/shop.git' } });
    expect(screen.getByText('Uses your GitHub token (octocat).')).toBeTruthy();
    fireEvent.input(screen.getByLabelText('Git URL'), { target: { value: 'https://gitlab.com/acme/shop.git' } });
    expect(screen.getByText(/No token for this host/)).toBeTruthy();
    expect(screen.queryByLabelText('Access token')).toBeNull();
  });
});

describe('RepoConnect tab detection', () => {
  it('fills the URL and branch from the open tab and follows tab changes until the user edits', async () => {
    const { activePage } = await import('../state');
    activePage.value = { host: 'gitlab.com', provider: 'GitLab', slug: 'acme/api', cloneUrl: 'https://gitlab.com/acme/api.git', ref: 'main' };
    render(<RepoConnect />);
    expect(screen.getByLabelText('Git URL')).toHaveProperty('value', 'https://gitlab.com/acme/api.git');
    expect(screen.getByLabelText('Branch or tag (optional)')).toHaveProperty('value', 'main');
    expect(screen.getByText('Detected from the open tab · GitLab')).toBeTruthy();

    activePage.value = { host: 'github.com', provider: 'GitHub', slug: 'acme/web', cloneUrl: 'https://github.com/acme/web.git' };
    await waitFor(() => expect(screen.getByLabelText('Git URL')).toHaveProperty('value', 'https://github.com/acme/web.git'));
    expect(screen.getByLabelText('Branch or tag (optional)')).toHaveProperty('value', '');

    fireEvent.input(screen.getByLabelText('Git URL'), { target: { value: 'https://github.com/me/mine.git' } });
    activePage.value = { host: 'github.com', provider: 'GitHub', slug: 'acme/other', cloneUrl: 'https://github.com/acme/other.git' };
    await waitFor(() => expect(screen.getByRole('button', { name: 'Use acme/other from the open tab' })).toBeTruthy());
    expect(screen.getByLabelText('Git URL')).toHaveProperty('value', 'https://github.com/me/mine.git');
    activePage.value = null;
  });
});
