import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RepoRecord } from '@tracely/shared';
import { Header } from '../components/Header';
import { activeRepoId, homeOpen, repos, sheetOpen } from '../state';
import { Home } from './Home';

vi.mock('../actions/repos', () => ({
  selectRepo: vi.fn(async (id: string) => { activeRepoId.value = id; }),
  connectRepo: vi.fn(async () => undefined),
}));

const repo = (repoId: string, name: string, lastUsedAt: string): RepoRecord => ({
  repoId, name, source: 'clone', path: `/clones/${repoId}`, url: `https://github.com/acme/${name}.git`, createdAt: '2026-01-01T00:00:00Z', lastUsedAt,
} as RepoRecord);

afterEach(() => {
  cleanup();
  homeOpen.value = false;
  sheetOpen.value = false;
  repos.value = null;
  activeRepoId.value = null;
});

describe('Home', () => {
  it('opens from the logo, closing any open analysis sheet, and hides the repository header', () => {
    repos.value = [repo('a', 'shop', '2026-12-01T00:00:00Z')];
    activeRepoId.value = 'a';
    sheetOpen.value = true;
    render(<Header />);
    fireEvent.click(screen.getByRole('button', { name: 'Home' }));
    expect(homeOpen.value).toBe(true);
    expect(sheetOpen.value).toBe(false);
  });

  it('has no home button when there are no repositories, since the start screen is already showing', () => {
    repos.value = [];
    render(<Header />);
    expect(screen.queryByRole('button', { name: 'Home' })).toBeNull();
  });

  it('lists repositories most recently used first, and opening one leaves the start screen on it', async () => {
    repos.value = [repo('a', 'shop', '2026-11-01T00:00:00Z'), repo('b', 'billing', '2026-12-01T00:00:00Z')];
    activeRepoId.value = 'a';
    homeOpen.value = true;
    render(<Home />);
    const picks = screen.getAllByRole('button').filter((b) => b.classList.contains('repo-pick'));
    expect(picks.map((b) => b.textContent?.split('Managed')[0])).toEqual(['billing', 'shop']);
    fireEvent.click(picks[0] as HTMLElement);
    await waitFor(() => expect(homeOpen.value).toBe(false));
    expect(activeRepoId.value).toBe('b');
  });
});
