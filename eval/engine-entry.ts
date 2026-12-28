// What the evals load: the same engine the extension runs, on Node's file system. See eval/engine.mjs.
import type { Envelope } from '@tracely/shared';
import { handlers } from '../engine/src/handlers';
import { dispatch } from '../engine/src/host/dispatch';
import { nodeLogFile, setUpNode } from '../engine/src/platform/node';

export { parseManifest } from '../engine/src/deps/lockfiles';
export { readText } from '../engine/src/platform/fs';
export { nodeLogFile, setUpNode };

export const send = (message: Envelope, onEvent: (event: { type: string; id: string; payload: unknown }) => void): Promise<Envelope> =>
  dispatch(message, handlers, (type, id, payload) => onEvent({ type, id, payload }));
