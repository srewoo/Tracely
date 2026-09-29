// Tracely localhost recorder: a MAIN-world content script, registered only after the user opts in.
// It keeps the last 50 errors and failed requests in this page's memory. It never sends anything;
// the side panel reads the buffer when the user clicks "Trace from this page".
(() => {
  const KEY = '__tracelyRecorder';
  if (Reflect.get(window, KEY)) return;
  const MAX = 50;
  const entries: string[] = [];
  Reflect.set(window, KEY, { entries });

  const push = (line: string): void => {
    entries.push(`${new Date().toISOString().slice(11, 19)} ${line.slice(0, 500)}`);
    if (entries.length > MAX) entries.shift();
  };
  const describe = (value: unknown): string => {
    if (value instanceof Error) return `${value.name}: ${value.message}${value.stack ? `\n${value.stack.split('\n').slice(1, 4).join('\n')}` : ''}`;
    if (typeof value === 'string') return value;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  };
  // Query strings often carry tokens, so only the path is kept.
  const pathOf = (url: string): string => url.split(/[?#]/)[0] ?? url;

  const originalError = console.error.bind(console);
  console.error = (...args: unknown[]): void => {
    push(`console.error: ${args.map(describe).join(' ')}`);
    originalError(...args);
  };
  window.addEventListener('error', (e) => push(`uncaught ${e.message} at ${pathOf(e.filename)}:${e.lineno}:${e.colno}`));
  window.addEventListener('unhandledrejection', (e) => push(`unhandled rejection: ${describe(e.reason)}`));

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = pathOf(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    try {
      const res = await originalFetch(input, init);
      if (!res.ok) push(`fetch ${method} ${url} → ${res.status}`);
      return res;
    } catch (err) {
      push(`fetch ${method} ${url} → network error`);
      throw err;
    }
  };

  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    const target = pathOf(String(url));
    this.addEventListener('loadend', () => {
      if (this.status === 0 || this.status >= 400) push(`xhr ${method.toUpperCase()} ${target} → ${this.status || 'network error'}`);
    });
    return Reflect.apply(open, this, [method, url, ...rest]) as void;
  };
})();

export {};
