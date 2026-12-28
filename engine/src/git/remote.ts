import { TracelyError } from '@tracely/shared';
import { isCancelError } from '../cancel';
import { DELIMITER, FLUSH, lineOf, pkt, readPackets, type Packet } from './pkt';

/** Fetches from a Git server over https, the way `git clone` does ("smart HTTP", protocol 2 with 0 as fallback). */
export interface RemoteOptions {
  readonly token?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number;
}

export interface RemoteRef {
  readonly name: string;
  readonly id: string;
  /** The commit an annotated tag points at. */
  readonly peeled?: string;
  /** For HEAD: the default branch's full name. */
  readonly target?: string;
}

export interface Remote {
  /** Where requests go, after any redirect. */
  readonly base: string;
  readonly version: 0 | 2;
  readonly capabilities: ReadonlySet<string>;
  /** Protocol 0 lists every ref up front. */
  readonly refs: readonly RemoteRef[];
}

export interface FetchRequest {
  readonly want: string;
  readonly have?: string | undefined;
  readonly shallow: readonly string[];
  readonly depth: number;
  /** Count `depth` from where the local history ends instead of from the tip. */
  readonly deepen?: boolean;
}

export interface FetchReply {
  readonly pack: Uint8Array;
  readonly shallow: readonly string[];
  readonly unshallow: readonly string[];
}

const MAX_PACK = 1024 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function basicAuth(url: string, token: string): string {
  // Bitbucket access tokens need this user name; GitHub and GitLab accept any.
  const user = new URL(url).hostname === 'bitbucket.org' ? 'x-token-auth' : 'oauth2';
  return `Basic ${btoa(String.fromCharCode(...encoder.encode(`${user}:${token}`)))}`;
}

function statusError(status: number): TracelyError {
  if (status === 401 || status === 403) return new TracelyError('CLONE_AUTH');
  if (status === 404 || status === 410) return new TracelyError('CLONE_NOT_FOUND');
  return new TracelyError('CLONE_NETWORK', `The Git server returned HTTP ${status}.`);
}

async function send(url: string, opts: RemoteOptions, body?: string): Promise<Response> {
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 30_000);
  const service = 'application/x-git-upload-pack';
  let res: Response;
  try {
    res = await fetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'git-protocol': 'version=2',
        ...(body === undefined ? {} : { 'content-type': `${service}-request`, accept: `${service}-result` }),
        ...(opts.token ? { authorization: basicAuth(url, opts.token) } : {}),
      },
      ...(body === undefined ? {} : { body }),
      // The browser's own cookies and saved passwords for this host must play no part.
      credentials: 'omit',
      cache: 'no-store',
      // A renamed repository redirects its first request; nothing after that may move.
      redirect: body === undefined ? 'follow' : 'error',
      signal: opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout,
    });
  } catch {
    throw networkError(opts);
  }
  if (!res.ok) throw statusError(res.status);
  return res;
}

const networkError = (opts: RemoteOptions): TracelyError => (opts.signal?.aborted ? new TracelyError('CANCELLED') : new TracelyError('CLONE_NETWORK'));

async function* bodyOf(res: Response, opts: RemoteOptions): AsyncGenerator<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } catch {
    throw networkError(opts);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** Anything but our own error means the server spoke something else than Git. */
async function readable<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof TracelyError || isCancelError(err)) throw err;
    throw new TracelyError('CLONE_NETWORK', `Tracely could not read the Git server's answer: ${err instanceof Error ? err.message : 'unknown error'}.`);
  }
}

function parseV0Refs(lines: readonly string[]): { refs: RemoteRef[]; capabilities: Set<string> } {
  const capabilities = new Set((lines[0]?.split('\0')[1] ?? '').split(' ').filter(Boolean));
  const head = [...capabilities].find((c) => c.startsWith('symref=HEAD:'))?.slice('symref=HEAD:'.length);
  const refs = new Map<string, RemoteRef>();
  for (const line of lines) {
    const m = /^([0-9a-f]{40}) (\S+?)(\^\{\})?(?:\0.*)?$/s.exec(line);
    if (!m?.[1] || !m[2] || m[2] === 'capabilities') continue;
    const known = refs.get(m[2]);
    refs.set(m[2], m[3] && known ? { ...known, peeled: m[1] } : { name: m[2], id: m[1], ...(m[2] === 'HEAD' && head ? { target: head } : {}) });
  }
  return { refs: [...refs.values()], capabilities };
}

/** Says hello: finds out which protocol the server speaks and what it can do. */
export async function connectRemote(url: string, opts: RemoteOptions): Promise<Remote> {
  const res = await send(`${url}/info/refs?service=git-upload-pack`, opts);
  const landed = new URL(res.url);
  if (landed.host !== new URL(url).host && opts.token) throw new TracelyError('CLONE_NETWORK', `The server redirected to ${landed.host}. Connect that address instead, so your token only goes where you chose.`);
  if (landed.protocol !== new URL(url).protocol) throw new TracelyError('CLONE_NETWORK', 'The server redirected to an address that is not secure.');
  if (!(res.headers.get('content-type') ?? '').includes('git-upload-pack')) throw new TracelyError('CLONE_NOT_FOUND', 'There is no Git repository at that address.');
  return readable(async () => {
    const lines: string[] = [];
    for await (const p of readPackets(bodyOf(res, opts))) if (p.kind === 'data') lines.push(lineOf(p));
    const rest = lines.filter((l) => !l.startsWith('# service='));
    const base = `${landed.origin}${landed.pathname.replace(/\/info\/refs$/, '')}`;
    if (rest[0] === 'version 2') return { base, version: 2, capabilities: new Set(rest.slice(1)), refs: [] };
    return { base, version: 0, ...parseV0Refs(rest) };
  });
}

/** Refs whose names start with one of `prefixes`. */
export async function listRefs(remote: Remote, prefixes: readonly string[], opts: RemoteOptions): Promise<RemoteRef[]> {
  if (remote.version === 0) return remote.refs.filter((r) => prefixes.some((p) => r.name.startsWith(p)));
  const body = [pkt('command=ls-refs\n'), DELIMITER, pkt('peel\n'), pkt('symrefs\n'), ...prefixes.map((p) => pkt(`ref-prefix ${p}\n`)), FLUSH].join('');
  const res = await send(`${remote.base}/git-upload-pack`, opts, body);
  return readable(async () => {
    const refs: RemoteRef[] = [];
    for await (const p of readPackets(bodyOf(res, opts))) {
      if (p.kind !== 'data') continue;
      const [id = '', name = '', ...attributes] = lineOf(p).split(' ');
      const value = (key: string): string | undefined => attributes.find((a) => a.startsWith(`${key}:`))?.slice(key.length + 1);
      const [peeled, target] = [value('peeled'), value('symref-target')];
      if (/^[0-9a-f]{40}$/.test(id)) refs.push({ name, id, ...(peeled ? { peeled } : {}), ...(target ? { target } : {}) });
    }
    return refs;
  });
}

function fetchBody(remote: Remote, r: FetchRequest): string {
  const depth = `deepen ${r.depth}`;
  if (remote.version === 2) {
    const args = ['ofs-delta', `want ${r.want}`, ...r.shallow.map((s) => `shallow ${s}`), depth, ...(r.deepen ? ['deepen-relative'] : []), ...(r.have ? [`have ${r.have}`] : []), 'done'];
    return [pkt('command=fetch\n'), DELIMITER, ...args.map((a) => pkt(`${a}\n`)), FLUSH].join('');
  }
  const wanted = ['side-band-64k', 'ofs-delta', ...(r.deepen ? ['deepen-relative'] : [])].filter((c) => remote.capabilities.has(c));
  if (!wanted.includes('side-band-64k')) throw new TracelyError('CLONE_NETWORK', 'This Git server is too old for Tracely to read from.');
  const start = [pkt(`want ${r.want} ${wanted.join(' ')}\n`), ...r.shallow.map((s) => pkt(`shallow ${s}\n`)), pkt(`${depth}\n`), FLUSH];
  return [...start, ...(r.have ? [pkt(`have ${r.have}\n`)] : []), pkt('done\n')].join('');
}

class Collector {
  readonly shallow: string[] = [];
  readonly unshallow: string[] = [];
  private readonly chunks: Uint8Array[] = [];
  private size = 0;

  history(line: string): void {
    if (line.startsWith('shallow ')) this.shallow.push(line.slice(8));
    else if (line.startsWith('unshallow ')) this.unshallow.push(line.slice(10));
  }

  /** Pack data travels in numbered bands: 1 is data, 2 is progress text, 3 is an error. */
  band(p: Packet): void {
    if (p.kind !== 'data') return;
    if (p.data[0] === 3) throw new Error(decoder.decode(p.data.subarray(1)).trim().slice(0, 200));
    if (p.data[0] !== 1) return;
    this.size += p.data.length - 1;
    if (this.size > MAX_PACK) throw new TracelyError('DISK', 'This repository is over 1 GB, too large to download in the browser. Clone it yourself and connect the folder instead.');
    this.chunks.push(p.data.subarray(1));
  }

  reply(): FetchReply {
    const pack = new Uint8Array(this.size);
    let at = 0;
    for (const c of this.chunks) { pack.set(c, at); at += c.length; }
    return { pack, shallow: this.shallow, unshallow: this.unshallow };
  }
}

/** Downloads the objects for one commit. */
export async function fetchPack(remote: Remote, request: FetchRequest, opts: RemoteOptions): Promise<FetchReply> {
  const res = await send(`${remote.base}/git-upload-pack`, { ...opts, timeoutMs: opts.timeoutMs ?? 600_000 }, fetchBody(remote, request));
  return readable(async () => {
    const got = new Collector();
    let inPack = false;
    for await (const p of readPackets(bodyOf(res, opts))) {
      if (inPack) { got.band(p); continue; }
      const line = lineOf(p);
      if (line.startsWith('ERR ')) throw line.includes('not our ref') ? new TracelyError('CLONE_NOT_FOUND', 'The server does not have that commit.') : new Error(line.slice(4, 200));
      got.history(line);
      // Protocol 2 names the section; protocol 0 goes straight to the pack after NAK or ACK.
      if (line === 'packfile' || (remote.version === 0 && /^(NAK|ACK )/.test(line))) inPack = true;
    }
    return got.reply();
  });
}
