import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SCAN_CHECKS } from '@tracely/shared';
import { ScanChecksFields } from './ScanChecksFields';

describe('ScanChecksFields', () => {
  afterEach(cleanup);

  it('names the security and enum checks that always run, beside the optional ones', () => {
    render(<ScanChecksFields value={DEFAULT_SCAN_CHECKS} onChange={() => undefined} />);
    expect(screen.getByText(/Always on: security/)).toBeTruthy();
    expect(screen.getByText(/unhandled enum values/)).toBeTruthy();
    expect(screen.getAllByRole('checkbox')).toHaveLength(5);
  });
});
