import { describe, expect, it } from 'vitest';
import { connectFolder } from '../repo/connect';
import { getRun } from '../store/runs';
import { commitFiles, makeRepo, useTempHome } from '../../test/helpers';
import { buildMap, cachedMap } from './map';

const FILES = {
  'src/server.ts': [
    "import { applyCoupon } from './cart';",
    "app.post('/cart/coupon', async (req, res) => {",
    '  const total = applyCoupon(req.body.total, req.body.code);',
    '  res.json({ total });',
    '});',
    "app.get('/health', health);",
    'function health(req, res) { res.send("ok"); }',
  ].join('\n'),
  'src/cart.ts': [
    'export function applyCoupon(total, code) {',
    '  try {',
    '    return total - lookup(code);',
    '  } catch (e) {',
    '  }',
    '}',
    'function lookup(code) { return 10; }',
  ].join('\n'),
  'src/cart.test.ts': "import { applyCoupon } from './cart';\ntest('x', () => applyCoupon(1, 'a'));\n",
  'api/app.py': '@app.get("/orders")\ndef orders():\n    try:\n        load()\n    except Exception:\n        pass\n',
  'svc/main.go': 'package main\nfunc Handler() {\n  v, _ := load()\n  _ = v\n}\nfunc main() {\n  r.GET("/items", Handler)\n}\n',
  'src/main/java/C.java': '@RequestMapping("/api")\nclass C {\n  @GetMapping("/users")\n  public String users() {\n    try { x(); } catch (Exception e) { }\n    return "";\n  }\n}\n',
  'config/routes.rb': "get '/profile', to: 'users#show'\n",
  'app/users.rb': 'def show\n  load rescue nil\nend\n',
  'config.ts': 'export const apiKey = "sk_live_abcdefghijklmnopqrstuvwx";\n',
};

const MORE_LANGUAGES = {
  'Shop/Controllers/OrdersController.cs': [
    '[Route("api/[controller]")]',
    'public class OrdersController : ControllerBase {',
    '  [HttpPost("{id}")]',
    '  public IActionResult Create(int id) { Save(id); return Ok(); }',
    '  private void Save(int id) { try { _db.Write(id); } catch (Exception e) { } }',
    '}',
  ].join('\n'),
  'Shop/Program.cs': 'app.MapGet("/health", () => Results.Ok());\n',
  'Shop.Tests/OrdersControllerTests.cs': 'public class OrdersControllerTests { }\n',
  'routes/web.php': "<?php\nRoute::post('cart/coupon', [CartController::class, 'apply']);\nRoute::get('/legacy', 'CartController@show');\n",
  'app/CartController.php': '<?php\nclass CartController {\n  public function apply($r) { try { $this->total($r); } catch (Exception $e) {} }\n  public function show() { return @file_get_contents("x"); }\n}\n',
  'tests/CartControllerTest.php': '<?php\nclass CartControllerTest {}\n',
  'api/src/main.rs': [
    '#[post("/orders")]',
    'async fn create() { let _ = save(); }',
    'fn main() { let app = Router::new().route("/items", get(list)); if let Err(_e) = run() {} }',
    'fn list() {}',
    'fn save() -> Result<(), ()> { Ok(()) }',
  ].join('\n'),
};

describe('buildMap', () => {
  useTempHome();

  it('maps C#, PHP, and Rust routes, flows, tests, and rule findings', async () => {
    const repo = await connectFolder(makeRepo(MORE_LANGUAGES));
    const map = await buildMap(repo);
    expect(map.routes.map((r) => `${r.method} ${r.path} ${r.handler ?? ''}`.trim()).sort()).toEqual([
      'GET /legacy show', 'GET /health', 'GET /items list', 'POST /api/orders/{id} Create', 'POST /cart/coupon apply', 'POST /orders create',
    ].sort());
    const create = map.flows.find((f) => f.name === 'POST /api/orders/{id}');
    expect(create?.steps.map((s) => s.label)).toEqual(['POST /api/orders/{id} → Create', 'Calls Save()']);
    expect(create?.tests).toEqual(['Shop.Tests/OrdersControllerTests.cs']);
    expect(map.languages).toMatchObject({ 'c-sharp': 3, php: 3, rust: 1 });
    const run = await getRun(map.staticRunId ?? '');
    expect(run.findings.map((f) => `${f.evidence[0]?.file}:${f.severityRationale}`)).toEqual(expect.arrayContaining([
      'Shop/Controllers/OrdersController.cs:Static rule swallowed-error.',
      'app/CartController.php:Static rule swallowed-error.',
      'app/CartController.php:Static rule error-suppression.',
      'api/src/main.rs:Static rule ignored-result.',
      'api/src/main.rs:Static rule empty-err-check.',
    ]));
  });

  it('maps routes, flows, and tests across languages, and saves static findings without any model', async () => {
    const repo = await connectFolder(makeRepo(FILES));
    const map = await buildMap(repo);
    const routes = map.routes.map((r) => `${r.method} ${r.path}`).sort();
    expect(routes).toEqual(['GET /api/users', 'GET /health', 'GET /items', 'GET /orders', 'GET /profile', 'POST /cart/coupon'].sort());
    const coupon = map.flows.find((f) => f.name === 'POST /cart/coupon');
    expect(coupon?.steps.map((s) => s.label)).toEqual(['POST /cart/coupon', 'Calls applyCoupon()', 'Calls lookup()']);
    expect(coupon?.tests).toEqual(['src/cart.test.ts']);
    expect(map.tests).toContainEqual({ test: 'src/cart.test.ts', covers: ['src/cart.ts'] });
    expect(map.languages).toMatchObject({ typescript: 4, python: 1, go: 1, java: 1, ruby: 2 });
    expect(map.semgrep).toBe('no-config');

    const run = await getRun(map.staticRunId ?? '');
    expect(run.kind).toBe('static');
    const rules = run.findings.map((f) => `${f.evidence[0]?.file}:${f.severityRationale}`);
    expect(rules).toEqual(expect.arrayContaining([
      'src/cart.ts:Static rule swallowed-error.',
      'api/app.py:Static rule swallowed-error.',
      'svc/main.go:Static rule ignored-error-return.',
      'src/main/java/C.java:Static rule swallowed-error.',
      'app/users.rb:Static rule rescue-nil.',
      'config.ts:Static rule hard-coded-secret.',
    ]));
    const cart = run.findings.find((f) => f.evidence[0]?.file === 'src/cart.ts');
    expect(cart).toMatchObject({ confidence: 'medium', flow: { name: 'POST /cart/coupon' }, evidence: [{ type: 'static', startLine: 4 }] });
  });

  it('reuses the cached map until the working tree changes', async () => {
    const dir = makeRepo(FILES);
    const repo = await connectFolder(dir);
    const first = await buildMap(repo);
    expect((await buildMap(repo)).builtAt).toBe(first.builtAt);
    commitFiles(dir, { 'src/extra.ts': "app.get('/new', () => 1);\n" });
    const second = await buildMap(repo);
    expect(second.sha).not.toBe(first.sha);
    expect(second.routes.some((r) => r.path === '/new')).toBe(true);
    expect((await cachedMap(repo.repoId))?.key).toBe(second.key);
  });

  it('reads Flask methods= and gorilla/mux .Methods(), and skips routes and rules in test files', async () => {
    const repo = await connectFolder(makeRepo({
      'app/routes.py': "@bp.route('/tokens', methods=['POST'])\ndef tokens():\n    pass\n@bp.route('/index')\ndef index():\n    pass\n",
      'main.go': 'package main\nfunc main() {\n  r.HandleFunc("/items", list).Methods("GET", "HEAD")\n  r.HandleFunc("/any", list)\n}\nfunc list() {}\n',
      'main_test.go': 'package main\nfunc TestX() {\n  v, _ := load()\n  r.HandleFunc("/from-test", list)\n  _ = v\n}\n',
      'examples/demo/app.js': "app.use(session({ secret: 'keyboard cat' }));\n",
    }));
    const map = await buildMap(repo);
    expect(map.routes.map((r) => `${r.method} ${r.path}`).sort()).toEqual(['ANY /any', 'ANY /index', 'GET|HEAD /items', 'POST /tokens']);
    expect((await getRun(map.staticRunId ?? '')).findings).toEqual([]);
  });

  it('starts flows at public entry functions when a library has no HTTP routes', async () => {
    const repo = await connectFolder(makeRepo({
      'lib.go': 'package lib\nfunc Parse(s string) { tokenize(s) }\nfunc tokenize(s string) { emit(s) }\nfunc emit(s string) {}\nfunc Version() {}\nfunc Helper() { emit("x") }\n',
      'lib_test.go': 'package lib\nfunc TestParse(t *testing.T) { Parse("a") }\n',
    }));
    const map = await buildMap(repo);
    expect(map.flowSource).toBe('functions');
    expect(map.flows.map((f) => f.name)).toEqual(['Parse()', 'Helper()']); // deepest first; Version() calls nothing
    expect(map.flows[0]?.steps.map((s) => s.label)).toEqual(['Parse()', 'Calls tokenize()', 'Calls emit()']);
    expect(map.flows[0]?.tests).toEqual(['lib_test.go']);
  });

  it('starts a route flow at the UI function that calls it, and builds UI flows for a frontend alone', async () => {
    const full = await connectFolder(makeRepo({
      'server/app.py': '@app.post("/orders/<order_id>/cancel")\ndef cancel(order_id):\n    refund(order_id)\n\ndef refund(order_id):\n    return 1\n',
      'web/src/orders.ts': "export async function cancelOrder(id: string) {\n  return fetch(`/api/orders/${id}/cancel`, { method: 'POST' });\n}\n",
    }));
    const map = await buildMap(full);
    expect(map.flowSource).toBe('routes');
    expect(map.clientCalls).toEqual({ found: 1, linked: 1 });
    expect(map.flows[0]?.steps.map((s) => s.label)).toEqual([
      'UI: cancelOrder() calls POST /api/orders/:param/cancel', 'POST /orders/<order_id>/cancel → cancel', 'Calls refund()',
    ]);

    const web = await connectFolder(makeRepo({
      'src/cart.ts': "import axios from 'axios';\nexport function addToCart(sku: string) {\n  return axios.post('/api/cart', { sku });\n}\n",
    }));
    const ui = await buildMap(web);
    expect(ui.flowSource).toBe('ui');
    expect(ui.routes).toEqual([]);
    expect(ui.flows.map((f) => f.name)).toEqual(['addToCart() → POST /api/cart']);
  });

  it('indexes old-style JavaScript methods assigned to properties', async () => {
    const repo = await connectFolder(makeRepo({
      'lib/parse.js': 'exports.parse = function parse(s) { return tokenize(s); };\nfunction tokenize(s) { return s; }\n',
    }));
    const map = await buildMap(repo);
    expect(map.flows.map((f) => f.steps.map((s) => s.label))).toEqual([['parse()', 'Calls tokenize()']]);
  });
});

