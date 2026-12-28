import { EnvelopeSchema, type Envelope } from '@tracely/shared';
import { setGrammarSource } from '@tracely/engine/analysis/parser';
import { withCloneTrees } from '@tracely/engine/git/clone-tree';
import { handlers } from '@tracely/engine/handlers';
import { dispatch, type Emitter } from '@tracely/engine/host/dispatch';
import { log, setLogSink } from '@tracely/engine/log';
import { setFileSystem } from '@tracely/engine/platform/fs';
import { markInterruptedRuns, pruneAllRuns } from '@tracely/engine/store/runs';
import { handleFileSystem } from './handle-fs';

/** The analysis engine's own thread, so a long scan never blocks a page. */
const send = (env: Envelope): void => self.postMessage(env);
const emit: Emitter = (type, id, payload) => send({ id, type, payload });

setLogSink((line, level) => { if (level !== 'info') console[level](line); });
setFileSystem(withCloneTrees(handleFileSystem()));
setGrammarSource((file) => new URL(`/wasm/${file}`, self.location.href).href);

async function start(): Promise<void> {
  // Anything still marked as running belonged to an engine that is gone.
  await markInterruptedRuns().catch((err: unknown) => log('error', 'could not close interrupted runs', err));
  await pruneAllRuns().catch((err: unknown) => log('warn', 'could not prune old runs', err));
}

const ready = start();

self.addEventListener('message', (event: MessageEvent<unknown>) => {
  const env = EnvelopeSchema.safeParse(event.data);
  if (!env.success) return;
  const run = async (): Promise<void> => {
    await ready;
    send(await dispatch(env.data, handlers, emit));
  };
  void run();
});
