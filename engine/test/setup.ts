import { setUpNode } from '../src/platform/node';
import { tempDir } from './helpers';

/** Every test file gets the Node platform. Tests that need a fresh home per test also call useTempHome(). */
setUpNode(tempDir('tracely-home-'));

/** No test may reach the internet: a wrong stub address must fail here, not at a real provider. */
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') throw new TypeError(`Tests can't use the network (${url.host}).`);
  return realFetch(input, init);
};
