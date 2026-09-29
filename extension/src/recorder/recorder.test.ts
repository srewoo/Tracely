import { beforeAll, describe, expect, it } from 'vitest';
import { readRecorder } from '../lib/capture';

describe('localhost recorder', () => {
  beforeAll(async () => {
    Reflect.set(window, 'fetch', async (input: string) => new Response('{}', { status: input.includes('broken') ? 500 : 200 }));
    await import('./recorder');
  });

  it('buffers console errors and failed requests without query strings', async () => {
    const quiet = console.error;
    console.error(new Error('Cannot read amount'));
    await window.fetch('/api/cart/broken?token=secret');
    await window.fetch('/api/ok');
    const { installed, entries } = readRecorder();
    expect(installed).toBe(true);
    expect(entries.some((e) => e.includes('console.error: Error: Cannot read amount'))).toBe(true);
    expect(entries.some((e) => e.includes('fetch GET /api/cart/broken → 500'))).toBe(true);
    expect(entries.join('\n')).not.toContain('secret');
    expect(entries.some((e) => e.includes('/api/ok'))).toBe(false);
    console.error = quiet;
  });

  it('reports not installed on pages without the recorder', () => {
    Reflect.deleteProperty(window, '__tracelyRecorder');
    expect(readRecorder()).toEqual({ installed: false, entries: [] });
  });
});
