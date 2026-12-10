import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { health } from '../state';
import { HealthScreen } from './HealthScreen';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  health.value = { state: 'checking' };
});

describe('HealthScreen', () => {
  it('shows the install command when the host is missing', () => {
    health.value = { state: 'error', code: 'HOST_NOT_INSTALLED', message: 'missing' };
    render(<HealthScreen onRetry={() => undefined} />);
    expect(screen.getByText('Install Tracely Service')).toBeTruthy();
    expect(screen.getByText('npm run build && npm run install-host')).toBeTruthy();
  });

  it('offers a retry, with the reinstall command tucked away, when the service stopped', () => {
    const onRetry = vi.fn();
    health.value = { state: 'error', code: 'HOST_OFFLINE', message: 'Tracely Service stopped.' };
    render(<HealthScreen onRetry={onRetry} />);
    expect(screen.getByText('npm run build && npm run install-host').closest('details')?.open).toBe(false);
    fireEvent.click(screen.getByText('Retry now'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('polls for the service while it is missing', () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    health.value = { state: 'error', code: 'HOST_NOT_INSTALLED', message: 'missing' };
    render(<HealthScreen onRetry={onRetry} />);
    vi.advanceTimersByTime(6100);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });
});
