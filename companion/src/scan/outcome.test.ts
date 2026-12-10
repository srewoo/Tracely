import { describe, expect, it } from 'vitest';
import type { Finding, Provenance } from '@tracely/shared';
import { scanOutcome } from './outcome';

const prov = (files: number, of: number, stoppedBy?: 'time'): Provenance => ({
  repoId: 'r', sha: 's', source: 'folder', provider: 'ollama', model: 'm', local: true, startedAt: '', finishedAt: '',
  coverage: { files, of, batches: 1, ...(stoppedBy ? { stoppedBy } : {}) },
});
const f = (suppressed = false): Finding => ({ suppressed } as unknown as Finding);

describe('scan outcome', () => {
  it('is clean only when the model reviewed the whole scope', () => {
    expect(scanOutcome({ outcome: 'clean' }, prov(10, 10), [])).toBe('clean');
    expect(scanOutcome({ outcome: 'clean' }, prov(4, 10), [])).toBe('partial');
    expect(scanOutcome({ outcome: 'clean' }, prov(10, 10, 'time'), [])).toBe('partial');
  });

  it('does not count findings the user or the team already dismissed', () => {
    expect(scanOutcome({ outcome: 'clean' }, prov(10, 10), [f(true)])).toBe('clean');
    expect(scanOutcome({ outcome: 'clean' }, prov(4, 10), [f(false)])).toBe('findings');
  });

  it('keeps rules-only scans as rules-only', () => {
    expect(scanOutcome({ outcome: 'rules-only' }, null, [f(false)])).toBe('rules-only');
  });
});
