import { describe, expect, it } from 'vitest';
import { COMPANION_REQUEST_TYPES, CompanionRequests, RepoConnectSchema } from './messages';

const base = { repoId: 'abcdef012345', model: 'm', provider: { kind: 'ollama', baseUrl: 'http://127.0.0.1:11434' } };

describe('message contracts', () => {
  it('accepts a valid run.start', () => {
    expect(CompanionRequests['run.start'].safeParse({ ...base, symptom: 'cart total wrong' }).success).toBe(true);
  });
  it('rejects symptoms over 16 KB and blank symptoms', () => {
    expect(CompanionRequests['run.start'].safeParse({ ...base, symptom: 'x'.repeat(16385) }).success).toBe(false);
    expect(CompanionRequests['run.start'].safeParse({ ...base, symptom: '   ' }).success).toBe(false);
  });
  it('rejects malformed repo ids', () => {
    expect(CompanionRequests['runs.list'].safeParse({ repoId: '../etc' }).success).toBe(false);
  });
  it('discriminates connect kinds', () => {
    expect(RepoConnectSchema.safeParse({ kind: 'folder', path: '/tmp/x' }).success).toBe(true);
    expect(RepoConnectSchema.safeParse({ kind: 'clone' }).success).toBe(false);
  });
  it('lists every request type', () => {
    expect([...COMPANION_REQUEST_TYPES].sort()).toEqual(Object.keys(CompanionRequests).sort());
  });
});
