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
  it('says why the engine did not start, and offers a retry', () => {
    const onRetry = vi.fn();
    health.value = { state: 'error', code: 'ENGINE_STOPPED', message: "Tracely's analysis engine didn't start." };
    render(<HealthScreen onRetry={onRetry} />);
    expect(screen.getByText("Tracely's analysis engine didn't start.")).toBeTruthy();
    fireEvent.click(screen.getByText('Retry now'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('keeps trying by itself', () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    health.value = { state: 'error', code: 'ENGINE_STOPPED', message: 'x' };
    render(<HealthScreen onRetry={onRetry} />);
    vi.advanceTimersByTime(6100);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });
});
