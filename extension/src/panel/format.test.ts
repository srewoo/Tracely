import { describe, expect, it } from 'vitest';
import { editorLink } from './editor';
import { coverageText, evidenceLabel, formatBytes, sha7, timeAgo, verificationText } from './format';
import { DEFAULT_SETTINGS, gitHostFor } from './settings-schema';

describe('formatting helpers', () => {
  it('formats sizes, ages, and short SHAs', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(48 * 1024 * 1024)).toBe('48 MB');
    expect(formatBytes(1.5 * 1024)).toBe('1.5 KB');
    const now = Date.parse('2026-09-28T12:00:00Z');
    expect(timeAgo('2026-09-28T11:59:50Z', now)).toBe('just now');
    expect(timeAgo('2026-09-28T11:30:00Z', now)).toBe('30 min ago');
    expect(timeAgo('2026-09-26T12:00:00Z', now)).toBe('2 d ago');
    expect(sha7('a1b2c3d4e5f6')).toBe('a1b2c3d');
    expect(sha7(null)).toBe('—');
  });

  it('builds editor deep links with encoded absolute paths', () => {
    expect(editorLink('vscode', '/Users/me/My Shop/', 'src/a.ts', 12)).toBe('vscode://file/Users/me/My%20Shop/src/a.ts:12');
    expect(editorLink('cursor', '/r', 'b.ts', 1)).toBe('cursor://file/r/b.ts:1');
    expect(editorLink('antigravity', '/Users/me/My Shop', 'src/a.ts', 7)).toBe('antigravity-ide://file/Users/me/My%20Shop/src/a.ts:7');
    const claude = new URL(editorLink('claude-code', '/Users/me/My Shop/', 'src/a.ts', 12));
    expect(`${claude.protocol}//${claude.host}`).toBe('claude-cli://open');
    expect(claude.searchParams.get('cwd')).toBe('/Users/me/My Shop');
    expect(claude.searchParams.get('q')).toContain('src/a.ts around line 12');
  });
});

describe('gitHostFor', () => {
  it('maps github.com and the configured GitLab host, including scp-style URLs', () => {
    const s = { ...DEFAULT_SETTINGS, git: { ...DEFAULT_SETTINGS.git, gitlab: { host: 'gitlab.acme.io' } } };
    expect(gitHostFor('https://github.com/a/b.git', s)).toBe('github');
    expect(gitHostFor('git@gitlab.acme.io:team/api.git', s)).toBe('gitlab');
    expect(gitHostFor('https://gitlab.com/a/b.git', s)).toBeNull();
    expect(gitHostFor(undefined, s)).toBeNull();
  });

  it('describes model review coverage', () => {
    expect(coverageText({ files: 412, of: 412, batches: 6 })).toBe('412 of 412 files in 6 requests');
    expect(coverageText({ files: 412, of: 412, batches: 6, traced: 412 })).toBe('412 of 412 files in 6 requests · all read a second time');
    expect(coverageText({ files: 412, of: 412, batches: 6, traced: 30 })).toBe('412 of 412 files in 6 requests · 30 read a second time');
    expect(coverageText({ files: 3, of: 4, batches: 2, failedBatches: 1 })).toBe('3 of 4 files in 2 requests · 1 request failed and skipped');
    expect(coverageText({ files: 1, of: 2_000, batches: 1, stoppedBy: 'tokens' })).toBe('1 of 2,000 files in 1 request · stopped at the token limit');
  });

  it('labels double-checked findings and summarizes the second review', () => {
    const ev = [{ type: 'model-inferred' }];
    expect(evidenceLabel({ evidence: ev })).toBe('Model-inferred · Unverified');
    expect(evidenceLabel({ evidence: ev, doubleChecked: true })).toBe('Model-inferred · Checked twice');
    expect(evidenceLabel({ evidence: ev, disputed: 'correct API use' })).toBe('Model-inferred · Disputed by a second review');
    expect(verificationText({ checked: 5, confirmed: 2, rejected: 3 })).toBe('A second review confirmed 2 and dropped 3 as not supported by the code.');
  });
});

describe('token host', () => {
  it('never gives a GitHub token to a URL that only looks like GitHub', () => {
    for (const url of ['https://evil.example#@github.com/o/r', 'https://evil.example?@github.com/o/r', 'https://github.com@evil.example/o/r']) {
      expect(gitHostFor(url, DEFAULT_SETTINGS)).toBeNull();
    }
    expect(gitHostFor('https://GitHub.com/o/r', DEFAULT_SETTINGS)).toBe('github');
  });
});
