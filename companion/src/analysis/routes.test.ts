import { describe, expect, it } from 'vitest';
import { parse, type Lang } from './parser';
import { applyMounts } from './route-mounts';
import { mountsIn, routesIn, type ExtractedRoute, type Mount } from './routes';

/** Routes of several files, with prefixes mounted across them, as "METHOD /path". */
async function routesOf(lang: Lang, files: Record<string, string>): Promise<string[]> {
  const routes: ExtractedRoute[] = [];
  const mounts: Mount[] = [];
  for (const [path, text] of Object.entries(files)) {
    const tree = await parse(lang, text);
    if (!tree) throw new Error('parse failed');
    try {
      routes.push(...routesIn(tree.root, path, lang));
      mounts.push(...mountsIn(tree.root, path, lang));
    } finally {
      tree.delete();
    }
  }
  return applyMounts(routes, mounts).map((r) => `${r.method} ${r.path}`).sort();
}

describe('express routes', () => {
  it('reads router.route() chains, catch-alls, and prefixes mounted from another file', async () => {
    expect(await routesOf('javascript', {
      'server.js': "import users from './routes/userRoutes.js'\napp.use('/api/users', users)\napp.use('/api/up', require('./routes/up'))\napp.get('*', h)\n",
      'routes/userRoutes.js': "router.route('/').post(register).get(protect, list)\nrouter.route('/:id').delete(remove)\nrouter.post('/login', auth)\n",
      'routes/up.js': "router.post('/', upload)\n",
    })).toEqual(['DELETE /api/users/:id', 'GET *', 'GET /api/users', 'POST /api/up', 'POST /api/users', 'POST /api/users/login']);
  });
});

describe('Next.js routes', () => {
  it('lists the methods a route file exports', async () => {
    expect(await routesOf('javascript', {
      'app/api/prompt/[id]/route.js': 'export const GET = async () => 1;\nexport async function PATCH() {}\n',
      'app/api/auth/[...nextauth]/route.js': 'const handler = make();\nexport { handler as GET, handler as POST };\n',
      'app/(site)/api/x/route.js': 'export * from "./impl";\n',
    })).toEqual(['ANY /api/x', 'GET /api/auth/:nextauth', 'GET /api/prompt/:id', 'PATCH /api/prompt/:id', 'POST /api/auth/:nextauth']);
  });
});

describe('Python routes', () => {
  it('applies Blueprint and APIRouter prefixes and reads stacked decorators', async () => {
    expect(await routesOf('python', {
      'auth.py': 'bp = Blueprint("auth", __name__, url_prefix="/auth")\n@bp.route("/login", methods=("GET", "POST"))\ndef login():\n    pass\n',
      'items.py': 'router = APIRouter(prefix="/items")\n@router.get("")\ndef all():\n    pass\n',
      'views.py': '@app.route("/")\n@app.route("/<x>")\ndef index():\n    pass\n',
    })).toEqual(['ANY /', 'ANY /<x>', 'GET /items', 'GET|POST /auth/login']);
  });
});

describe('Go routes', () => {
  it('follows gin groups into the functions that register routes', async () => {
    expect(await routesOf('go', {
      'main.go': 'package main\nfunc main() {\n  v1 := r.Group("/api")\n  users.Register(v1.Group("/users"))\n  ping := r.Group("/ping")\n  ping.GET("/", pong)\n}\n',
      'users.go': 'package users\nfunc Register(router *gin.RouterGroup) {\n  router.GET("", list)\n  router.GET("/", list)\n  router.POST("/login", login)\n}\n',
    })).toEqual(['GET /api/users', 'GET /ping', 'POST /api/users/login']);
  });
});

describe('Rails routes', () => {
  it('expands resources, nesting, collection routes, namespaces, and only/except', async () => {
    const routes = [
      'Rails.application.routes.draw do',
      '  scope :api do',
      '    resource :user, only: [:show, :update]',
      '    resources :articles, param: :slug, except: %i[new edit destroy] do',
      '      resources :comments, only: [:index]',
      '      get :feed, on: :collection',
      '    end',
      '  end',
      '  namespace :admin do',
      "    get 'stats', to: 'stats#show'",
      '  end',
      'end',
    ].join('\n');
    expect(await routesOf('ruby', { 'config/routes.rb': routes })).toEqual([
      'GET /admin/stats', 'GET /api/articles', 'GET /api/articles/:article_slug/comments', 'GET /api/articles/:slug', 'GET /api/articles/feed',
      'GET /api/user', 'PATCH|PUT /api/articles/:slug', 'PATCH|PUT /api/user', 'POST /api/articles',
    ]);
  });
});

describe('Spring routes', () => {
  it('reads every path in an array', async () => {
    expect(await routesOf('java', { 'V.java': 'class V {\n  @GetMapping({ "/vets", "/all" })\n  public String v() { return ""; }\n}\n' })).toEqual(['GET /all', 'GET /vets']);
  });
});
