import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import type { RepoRecord } from '@tracely/shared';
import { DEFAULT_SETTINGS } from '../settings-schema';
import { settings } from '../state';
import { Locality, needsConsent } from './Locality';

const REPO: RepoRecord = { repoId: 'abcdef012345', source: 'folder', name: 'shop', path: '/r', createdAt: '' };
const local = { provider: 'ollama' as const, model: 'qwen2.5-coder' };
afterEach(cleanup);

describe('Locality with a second-review model', () => {
  it('asks consent for a remote review model even when the analysis model is local', () => {
    settings.value = { ...DEFAULT_SETTINGS, analysis: { ...DEFAULT_SETTINGS.analysis, reviewModel: { provider: 'openai', model: 'gpt-5.5' } } };
    render(<Locality repo={REPO} choice={local} consent={false} onConsent={() => undefined} withReview />);
    expect(screen.getByText(/Second review: gpt-5.5 · OpenAI \(code is sent there too\)/)).toBeTruthy();
    expect(screen.getByText(/to OpenAI\. Their data terms apply/)).toBeTruthy();
    expect(needsConsent(REPO, local, false, true)).toBe(true);
    expect(needsConsent(REPO, local, true, true)).toBe(false);
    // Drafting a test never runs a second review, so it does not ask for the review model.
    expect(needsConsent(REPO, local, false)).toBe(false);
  });

  it('says nothing extra when the review model is the analysis model', () => {
    settings.value = { ...DEFAULT_SETTINGS, analysis: { ...DEFAULT_SETTINGS.analysis, reviewModel: local } };
    render(<Locality repo={REPO} choice={local} consent={false} onConsent={() => undefined} withReview />);
    expect(screen.queryByText(/Second review/)).toBeNull();
  });
});
