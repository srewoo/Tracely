import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TestPlan } from '@tracely/shared';
import { ConfirmRun } from './ConfirmRun';

const plan = (kind: TestPlan['sandbox']['kind']): TestPlan =>
  ({ command: ['npx', 'jest', 'a.test.js'], display: 'npx jest a.test.js', cwd: '/r', runner: 'jest', sandbox: { kind, network: kind === 'none' } });

afterEach(cleanup);

describe('ConfirmRun', () => {
  it('says the run is sandboxed and allows the network only when ticked', () => {
    const onRun = vi.fn();
    render(<ConfirmRun plan={plan('sandbox-exec')} busy={false} onRun={onRun} onCancel={() => {}} />);
    expect(screen.getByText('Sandboxed: no network, writes limited to the repository.')).toBeTruthy();
    const box = screen.getByRole('checkbox', { name: 'Allow network access' }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect(screen.getByText('Sandboxed: network allowed, writes limited to the repository.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Run test' }));
    expect(onRun).toHaveBeenCalledWith(true);
  });

  it("says it runs with the user's permissions, with no network choice, when there is no sandbox", () => {
    render(<ConfirmRun plan={plan('none')} busy={false} onRun={() => {}} onCancel={() => {}} />);
    expect(screen.getByText("No sandbox available: runs with your user's permissions.")).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});
