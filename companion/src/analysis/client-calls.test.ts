import { describe, expect, it } from 'vitest';
import { clientCallsIn, methodMatch, pathMatch, specificity } from './client-calls';
import { parse } from './parser';
import { routesIn } from './routes';

async function callsOf(source: string, file = 'web/src/api.ts') {
  const tree = await parse('typescript', source);
  if (!tree) throw new Error('parse failed');
  try {
    return { calls: clientCallsIn(tree.root, file), routes: routesIn(tree.root, file, 'typescript') };
  } finally {
    tree.delete();
  }
}

describe('frontend API calls', () => {
  it('finds fetch, axios, and HttpClient calls with their method and path', async () => {
    const { calls, routes } = await callsOf(`
      export async function loadOrder(id: string) { return fetch(\`\${API_URL}/api/orders/\${id}?full=1\`); }
      export function placeOrder(body: unknown) { return fetch('/api/orders', { method: 'POST', body: JSON.stringify(body) }); }
      export const remove = (id: string) => axios.delete(\`/api/orders/\${id}\`);
      class OrderService { list() { return this.http.get<Order[]>('https://shop.example.com/api/orders'); } }
      axios({ url: '/api/cart', method: 'put' });
      fetch(someVariable);
    `);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /api/orders/:param', 'POST /api/orders', 'DELETE /api/orders/:param', 'GET /api/orders', 'PUT /api/cart',
    ]);
    // Client requests are not mistaken for Express route declarations.
    expect(routes).toEqual([]);
  });

  it('matches client paths to routes, including routers mounted under a prefix', () => {
    expect(pathMatch('/api/orders/:param', '/api/orders/:id')).toBe(2);
    expect(pathMatch('/api/orders/:param', '/orders/{order_id}')).toBe(1);
    expect(pathMatch('/api/orders/42', '/api/orders/[id]')).toBe(2);
    expect(pathMatch('/api/orders', '/api/users')).toBe(0);
    expect(pathMatch('/api/orders/:param', '/:id')).toBe(0);
    expect(methodMatch('POST', 'GET|POST')).toBe(true);
    expect(methodMatch('POST', 'GET')).toBe(false);
  });

  it('reads concatenated URLs, and leaves out a suffix that could be anything', async () => {
    const { calls } = await callsOf(`
      export const follow = (name) => this.http.post('/profiles/' + name + '/follow', {});
      export const show = (id) => fetch(API + '/orders/' + id);
      export const list = (feed) => this.http.get('/articles' + (feed ? '/feed' : ''));
    `);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /profiles/:param/follow', 'GET /orders/:param']);
  });

  it('prefers the literal route for a literal path, and the parameter route for a value', () => {
    expect(specificity('/api/users/profile', '/api/users/profile')).toBeGreaterThan(specificity('/api/users/profile', '/api/users/:id'));
    expect(specificity('/api/users/:param', '/api/users/:id')).toBeGreaterThan(specificity('/api/users/:param', '/api/users/profile'));
  });
});
