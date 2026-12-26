// @vitest-environment jsdom
import { render } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import { DiffView } from './DiffView';

describe('DiffView', () => {
  it('writes out characters that would otherwise change how a patch reads', () => {
    const { container } = render(<DiffView diff={'+if (role === "admin\u202E") {\u200B\n'} />);
    expect(container.textContent).toBe('+if (role === "admin\\u{202E}") {\\u{200B}');
  });
});
