import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { config } from '../src/platform/config';
import { setUpNode } from '../src/platform/node';

export function tempDir(prefix = 'tracely-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function git(dir: string, ...args: string[]): void {
  execFileSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args],
    { cwd: dir, stdio: 'pipe' },
  );
}

function writeFiles(dir: string, files: Readonly<Record<string, string>>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
}

export function makeRepo(files: Readonly<Record<string, string>>): string {
  const dir = tempDir('tracely-repo-');
  writeFiles(dir, files);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

/** `env` can set GIT_AUTHOR_DATE / GIT_COMMITTER_DATE for a commit in the past. */
export function commitFiles(dir: string, files: Readonly<Record<string, string>>, message = 'change', env: Readonly<Record<string, string>> = {}): void {
  writeFiles(dir, files);
  git(dir, 'add', '.');
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', message],
    { cwd: dir, stdio: 'pipe', env: { ...process.env, ...env } });
}

export function useTempHome(): void {
  const saved = { ...config };
  beforeEach(() => {
    setUpNode(tempDir('tracely-home-'));
    config.allowLocalGit = true;
  });
  afterEach(() => { Object.assign(config, saved); });
}

export interface GitServer {
  readonly url: string;
  readonly requests: Array<{ readonly path: string; readonly authorization: string | undefined }>;
  close(): Promise<void>;
}

/** Serves a repository the way a Git host does, through Git's own `http-backend`. `protocol: 0` stands for an old server. */
export async function serveRepo(dir: string, opts: { protocol?: 0 | 2; token?: string } = {}): Promise<GitServer> {
  const backend = join(execFileSync('git', ['--exec-path']).toString().trim(), 'git-http-backend');
  for (const key of ['uploadpack.allowReachableSHA1InWant', 'uploadpack.allowFilter', 'http.uploadpack']) git(dir, 'config', key, 'true');
  const requests: GitServer['requests'] = [];
  const server = createServer((req, res) => {
    const [path = '', query = ''] = (req.url ?? '').split('?');
    requests.push({ path, authorization: req.headers.authorization });
    if (opts.token && !Buffer.from((req.headers.authorization ?? '').replace('Basic ', ''), 'base64').toString().endsWith(`:${opts.token}`)) {
      res.writeHead(401).end();
      return;
    }
    if (!path.startsWith('/repo.git/')) { res.writeHead(404).end(); return; }
    const child = spawn(backend, [], {
      env: {
        ...process.env, GIT_PROJECT_ROOT: join(dir, '.git'), GIT_HTTP_EXPORT_ALL: '1', PATH_INFO: path.slice('/repo.git'.length), QUERY_STRING: query,
        REQUEST_METHOD: req.method, CONTENT_TYPE: req.headers['content-type'] ?? '', REMOTE_ADDR: '127.0.0.1',
        ...(opts.protocol === 0 ? {} : { GIT_PROTOCOL: String(req.headers['git-protocol'] ?? '') }),
      },
    });
    req.pipe(child.stdin);
    child.stdin.on('error', () => undefined);
    const out: Buffer[] = [];
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.on('close', () => {
      const all = Buffer.concat(out);
      const split = all.indexOf('\r\n\r\n');
      const headers = Object.fromEntries(all.subarray(0, split).toString().split('\r\n').map((l) => l.split(/: (.*)/s).slice(0, 2)));
      res.writeHead(Number((headers.Status ?? '200').split(' ')[0]), headers).end(all.subarray(split + 4));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/repo.git`, requests, close: () => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }) };
}

export interface StubRequest {
  readonly path: string;
  readonly body: unknown;
}

export interface StubOllama {
  readonly url: string;
  readonly requests: StubRequest[];
  close(): Promise<void>;
}

interface StubModel {
  readonly name: string;
  readonly size: number;
}

function modelName(body: unknown): string | undefined {
  return typeof body === 'object' && body !== null && 'model' in body && typeof body.model === 'string'
    ? body.model
    : undefined;
}

export async function startStubOllama(
  chatReplies: readonly unknown[],
  models: readonly StubModel[] = [{ name: 'llama3.1:8b', size: 4_000_000_000 }],
): Promise<StubOllama> {
  const requests: StubRequest[] = [];
  let chatIndex = 0;
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => { raw += chunk.toString(); });
    req.on('end', () => {
      const body: unknown = raw ? JSON.parse(raw) : undefined;
      requests.push({ path: req.url ?? '', body });
      const send = (status: number, data: unknown): void => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(data));
      };
      if (req.url === '/api/tags') return send(200, { models });
      if (req.url === '/api/show') {
        const name = modelName(body);
        if (!models.some((m) => m.name === name)) return send(404, { error: `model '${name}' not found` });
        return send(200, { model_info: { 'llama.context_length': 8192 } });
      }
      if (req.url === '/api/chat') {
        const reply = chatReplies[Math.min(chatIndex++, chatReplies.length - 1)];
        // { stubStatus: 503 } stands for a failing request.
        if (reply && typeof reply === 'object' && 'stubStatus' in reply) return send(Number(reply.stubStatus), { error: 'stub failure' });
        const content = typeof reply === 'string' ? reply : JSON.stringify(reply);
        return send(200, { message: { role: 'assistant', content } });
      }
      return send(404, { error: 'not found' });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export const COUPON_FIXTURE = {
  files: {
    'src/cart/pricing.ts': [
      'export function applyCoupon(total: number, coupon: { amount: number; expiresAt: string }) {',
      '  // TODO: check coupon.expiresAt before applying',
      '  return total - coupon.amount;',
      '}',
      '',
    ].join('\n'),
    'README.md': '# Shop\n',
  },
  symptom: 'Expired coupon SAVE10 still reduces the cart total in applyCoupon',
  reply: {
    findings: [
      {
        title: 'Expired coupons still reduce the total',
        summary: 'applyCoupon subtracts the amount without checking expiresAt.',
        trigger: 'Applying a coupon whose expiry date has passed',
        severity: 'high',
        severityRationale: 'Checkout totals are wrong for a common action.',
        confidence: 'high',
        confidenceRationale: 'The missing check is visible in the excerpt.',
        flowName: 'Checkout › Apply coupon',
        steps: [{ label: 'applyCoupon subtracts the amount', file: 'src/cart/pricing.ts', line: 3 }],
        evidence: [{ file: './src/cart/pricing.ts', startLine: 1, endLine: 3 }],
        verify: 'Apply a coupon with a past expiresAt and check the total.',
      },
    ],
  },
} as const;

export interface RunEvent {
  readonly type: string;
  readonly payload: unknown;
}

export function collectRunEvents(): {
  events: RunEvent[];
  emit: (type: string, id: string, payload: unknown) => void;
  finished: Promise<RunEvent>;
} {
  const events: RunEvent[] = [];
  let resolveFinished: (e: RunEvent) => void = () => undefined;
  const finished = new Promise<RunEvent>((resolve) => { resolveFinished = resolve; });
  const emit = (type: string, _id: string, payload: unknown): void => {
    const event = { type, payload };
    events.push(event);
    if (type === 'run.done' || type === 'run.error') resolveFinished(event);
  };
  return { events, emit, finished };
}

export interface StubCall {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: unknown;
}

export interface StubReply {
  readonly status?: number;
  readonly body: unknown;
}

export interface StubServer {
  readonly url: string;
  readonly calls: StubCall[];
  close(): Promise<void>;
}

/** A tiny JSON HTTP server; `route` decides each reply from the request. */
export async function startStubServer(route: (call: StubCall, index: number) => StubReply): Promise<StubServer> {
  const calls: StubCall[] = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => { raw += chunk.toString(); });
    req.on('end', () => {
      const call: StubCall = { method: req.method ?? 'GET', path: req.url ?? '', headers: req.headers, body: raw ? JSON.parse(raw) : undefined };
      calls.push(call);
      const reply = route(call, calls.length - 1);
      res.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, calls, close: () => new Promise<void>((r) => server.close(() => r())) };
}
