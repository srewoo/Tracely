import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PanelError } from '../api';
import { setPassphrase, unlockVault } from '../actions/vault';
import { vault } from '../state';
import { SecurityPage } from '../views/settings/SecurityPage';
import { UnlockBar } from './UnlockBar';

vi.mock('../actions/vault', () => ({
  unlockVault: vi.fn(async (passphrase: string) => {
    if (passphrase !== 'right passphrase') throw new PanelError('BAD_REQUEST', 'That passphrase is not correct.');
  }),
  lockVault: vi.fn(async () => undefined),
  setPassphrase: vi.fn(async () => undefined),
  removePassphrase: vi.fn(async () => undefined),
}));

beforeEach(() => { vault.value = { credentials: [], protected: true, locked: true }; });
afterEach(cleanup);

describe('UnlockBar', () => {
  it('shows only while the vault is locked', () => {
    vault.value = { credentials: [], protected: true, locked: false };
    render(<UnlockBar />);
    expect(screen.queryByText('Saved keys and tokens are locked')).toBeNull();
  });

  it('unlocks with the passphrase and shows a wrong one as an error', async () => {
    render(<UnlockBar />);
    fireEvent.input(screen.getByLabelText('Passphrase'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('not correct'));
    fireEvent.input(screen.getByLabelText('Passphrase'), { target: { value: 'right passphrase' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await waitFor(() => expect(unlockVault).toHaveBeenLastCalledWith('right passphrase'));
  });
});

describe('SecurityPage', () => {
  it('sets a passphrase only when it is long enough and repeated exactly', async () => {
    vault.value = { credentials: [], protected: false, locked: false };
    render(<SecurityPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Set a passphrase' }));
    fireEvent.input(screen.getByPlaceholderText('Passphrase'), { target: { value: 'short' } });
    expect(screen.getByRole('alert').textContent).toContain('at least 12');
    fireEvent.input(screen.getByPlaceholderText('Passphrase'), { target: { value: 'a long passphrase' } });
    fireEvent.input(screen.getByLabelText('Repeat passphrase'), { target: { value: 'a long passphrase' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set passphrase' }));
    await waitFor(() => expect(setPassphrase).toHaveBeenCalledWith('a long passphrase'));
  });
});
