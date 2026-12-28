// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { EngineBridge, type EngineApi } from './engine';

function setup(send: EngineApi['send']) {
  let page = false;
  const api = {
    hasPage: vi.fn(async () => page),
    createPage: vi.fn(async () => { page = true; }),
    installRules: vi.fn(async () => undefined),
    send: vi.fn(send),
  };
  return { api, bridge: new EngineBridge(api), closePage: () => { page = false; } };
}

const ENV = { id: 'a', type: 'repo.list', payload: {} };

describe('EngineBridge', () => {
  it('starts one page and sets the network rules once, even for requests at the same time', async () => {
    const { api, bridge } = setup(async () => ({ engineId: 'e1' }));
    expect(await Promise.all([bridge.send(ENV), bridge.send()])).toEqual([{ engineId: 'e1' }, { engineId: 'e1' }]);
    expect(api.createPage).toHaveBeenCalledTimes(1);
    expect(api.installRules).toHaveBeenCalledTimes(1);
    expect(api.send.mock.calls).toEqual([[{ target: 'engine', env: ENV }], [{ target: 'engine' }]]);
  });

  it('starts the page again when it closed just before the request arrived', async () => {
    let closed = true;
    const s = setup(async () => {
      if (!closed) return { engineId: 'e2' };
      closed = false;
      s.closePage();
      throw new Error('Could not establish connection. Receiving end does not exist.');
    });
    expect(await s.bridge.send(ENV)).toEqual({ engineId: 'e2' });
    expect(s.api.createPage).toHaveBeenCalledTimes(2);
  });

  it('gives up with a clear error when nothing answers', async () => {
    const { bridge } = setup(async () => undefined);
    await expect(bridge.send(ENV)).rejects.toMatchObject({ code: 'ENGINE_STOPPED' });
  });

  it('tries the rules again after a failure', async () => {
    const { api, bridge } = setup(async () => ({ engineId: 'e1' }));
    api.installRules.mockRejectedValueOnce(new Error('busy'));
    await expect(bridge.send()).rejects.toThrow('busy');
    expect(await bridge.send()).toEqual({ engineId: 'e1' });
  });
});
