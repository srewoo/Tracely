import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { config } from '../platform/config';
import { checkGitToken } from '../repo/token-check';
import { anthropicAdapter } from './anthropic';
import { requestJson } from './http';
import { listModels } from './ollama';

describe('requests with credentials or code do not follow redirects', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    config.allowBaseOverride = false;
    await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
  });

  async function serve(status: number, location: string, hits: string[]): Promise<string> {
    const server = createServer((req, res) => { hits.push(req.url ?? ''); res.writeHead(status, location ? { location } : {}); res.end('{}'); });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it.each([
    ['provider and Jira calls', (url: string) => requestJson(`${url}/v1`, { headers: { authorization: 'Bearer k' }, body: {}, timeoutMs: 5000 })],
    ['Ollama', (url: string) => listModels(url)],
    ['Anthropic', (url: string) => anthropicAdapter.listModels({ kind: 'anthropic', baseUrl: url }, 'k')],
    ['the Bitbucket token check', (url: string) => checkGitToken({ kind: 'bitbucket', host: 'bitbucket.org', token: 't', apiBase: url })],
  ])('%s', async (_name, call) => {
    config.allowBaseOverride = true;
    const hits: string[] = [];
    const other = await serve(200, '', hits);
    const first: string[] = [];
    await expect(call(await serve(307, `${other}/stolen`, first))).rejects.toThrow();
    expect(first.length).toBeGreaterThan(0);
    expect(hits).toEqual([]);
  });
});
