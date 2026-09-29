import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { TracelyError } from '@tracely/shared';
import { defineHandler, dispatch } from './dispatch';

const handlers = {
  echo: defineHandler(z.object({ text: z.string() }), async ({ text }) => ({ text })),
  fail: defineHandler(z.object({}), async () => {
    throw new TracelyError('CLONE_AUTH');
  }),
  crash: defineHandler(z.object({}), async () => {
    throw new Error('boom with secret ghp_abcdefghijklmnopqrstuvwxyz0123');
  }),
};
const noEmit = () => undefined;

describe('dispatch', () => {
  it('returns <type>.ok with the handler result', async () => {
    expect(await dispatch({ id: '1', type: 'echo', payload: { text: 'hi' } }, handlers, noEmit)).toEqual({
      id: '1', type: 'echo.ok', payload: { text: 'hi' },
    });
  });

  it('rejects unknown types and invalid payloads as BAD_REQUEST', async () => {
    const unknown = await dispatch({ id: '2', type: 'nope', payload: {} }, handlers, noEmit);
    expect(unknown).toMatchObject({ id: '2', type: 'error', payload: { code: 'BAD_REQUEST' } });
    const invalid = await dispatch({ id: '3', type: 'echo', payload: { text: 5 } }, handlers, noEmit);
    expect(invalid).toMatchObject({ type: 'error', payload: { code: 'BAD_REQUEST' } });
  });

  it('maps TracelyError codes and hides unexpected errors', async () => {
    const auth = await dispatch({ id: '4', type: 'fail', payload: {} }, handlers, noEmit);
    expect(auth).toMatchObject({ payload: { code: 'CLONE_AUTH' } });
    const crash = await dispatch({ id: '5', type: 'crash', payload: {} }, handlers, noEmit);
    expect(crash).toMatchObject({ payload: { code: 'INTERNAL' } });
    expect(JSON.stringify(crash)).not.toContain('ghp_');
  });

  it('rejects malformed envelopes', async () => {
    expect(await dispatch('garbage', handlers, noEmit)).toMatchObject({ payload: { code: 'BAD_REQUEST' } });
  });
});
