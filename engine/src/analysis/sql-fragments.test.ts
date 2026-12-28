import { describe, expect, it } from 'vitest';
import { parse, type Lang } from './parser';
import { securityIssues } from './security-rules';

async function severities(lang: Lang, text: string): Promise<string[]> {
  const tree = await parse(lang, text);
  if (!tree) throw new Error('parse failed');
  try { return securityIssues({ path: `src/x.${lang}`, lang, text }, tree.root).map((i) => i.severity); } finally { tree.delete(); }
}

async function count(lang: Lang, text: string): Promise<number> {
  const tree = await parse(lang, text);
  if (!tree) throw new Error('parse failed');
  try { return securityIssues({ path: `src/x.${lang}`, lang, text }, tree.root).length; } finally { tree.delete(); }
}

describe('sql-built-from-strings and query builders', () => {
  it('stays quiet when only named SQL pieces and constants are interpolated', async () => {
    expect(await count('typescript', 'rawQuery(`select * from e ${joinQuery} where t = ${EVENT_TYPE.view} ${filterQuery}`, params);')).toBe(0);
    expect(await count('go', 'package m\nfunc f() { db.Query("SELECT * FROM u WHERE id IN (" + placeholders(len(ids)) + ")", ids...) }')).toBe(0);
    expect(await count('go', 'package m\nfunc f() { db.Query("SELECT * FROM u WHERE " + strings.Join(where, " AND "), args...) }')).toBe(0);
  });

  it('still flags values, quoted pieces, and anything from the request', async () => {
    expect(await count('typescript', 'db.query(`select * from u where id = ${id} ${filterQuery}`);')).toBe(1);
    expect(await count('typescript', "db.query(`select * from u where name = '${searchQuery}'`);")).toBe(1);
    expect(await count('typescript', 'db.query("select * from u where name = \'" + searchQuery);')).toBe(1);
    expect(await count('typescript', 'db.query(`select * from u ${req.query.where}`);')).toBe(1);
  });
});

describe('sql-built-from-strings and Go raw strings', () => {
  it('treats a backtick query with nothing substituted as a literal', async () => {
    expect(await count('go', 'package m\nfunc f() { db.QueryRow(`SELECT name FROM u WHERE id = $1`, id) }')).toBe(0);
    expect(await count('go', 'package m\nfunc f() { db.Query(`SELECT * FROM u WHERE id = ` + id) }')).toBe(1);
  });
});

describe('sql-built-from-strings and where a value comes from', () => {
  const ts = (body: string): Promise<string[]> => severities('typescript', `const COLUMNS = { a: 'a' };\n${body}`);

  it('is quiet about names from a fixed table, numbers, and allowlisted values', async () => {
    expect(await ts("function f(type: string) { const column = COLUMNS[type] || 'id'; db.query(`select ${column} from t`); }")).toEqual([]);
    expect(await ts('function f(n: string) { const size = Number(n); db.query(`select * from t limit ${size} offset ${parseInt(n, 10)}`); }')).toEqual([]);
    expect(await ts('function f(col: string) { if (!ALLOWED.includes(col)) throw new Error("no"); db.query(`select ${col} from t`); }')).toEqual([]);
    expect(await ts('function f(col: string) { if (ALLOWED.has(col)) { db.query(`select ${col} from t`); } }')).toEqual([]);
    expect(await ts("function f(d: boolean) { db.query(`select a from t order by a ${d ? 'desc' : 'asc'}`); }")).toEqual([]);
    expect(await severities('python', 'def f(col):\n    if col not in ALLOWED:\n        raise ValueError(col)\n    db.execute(f"select {col} from t")\n')).toEqual([]);
    expect(await severities('go', 'package m\nfunc f(n int) { db.Query("SELECT * FROM t LIMIT " + n) }')).toEqual([]);
    expect(await ts('app.get("/", (req) => { const n = Number(req.query.n); db.query(`select * from t limit ${n}`); });')).toEqual([]);
  });

  it('knows arithmetic and unary plus give numbers, and constant-only helpers give constants', async () => {
    expect(await ts('function f(a: string, b: string) { const size = +a || PAGE_SIZE; const offset = +size * (+b - 1); db.query(`select * from t limit ${size} offset ${offset}`); }')).toEqual([]);
    expect(await ts('function f() { db.query(`select ${toList(DOMAINS)} from t`); }')).toEqual([]);
  });

  it('follows the caller\'s value through helpers, functions of a column, and comparisons', async () => {
    expect(await ts('function f(type: string) { const column = pick(type); db.query(`select count(${column}) from t where ${column} != 1 order by ${sortOf(type)}`); }')).toEqual(['low']);
    expect(await ts('function f(req: Request) { db.query(`select ${pick(req.query.c)} from t`); }')).toEqual(['high']);
    expect(await ts('function f(cond: string) { db.query(`select a from t where ${cond}`); }')).toEqual(['high']);
    expect(await ts('function f(v: string) { db.query(`select a from t where b in (${v})`); }')).toEqual(['high']);
    expect(await ts('function f(v: string) { db.query("select a from t where b = " + pick(v)); }')).toEqual(['high']);
    expect(await ts('function f(v: string) { db.query("select a from t where b = 1 limit " + (v + "")); }')).toEqual(['high']);
  });

  it('lowers the severity of a column or limit handed in by the caller, but still reports it', async () => {
    expect(await ts('function f(column: string) { db.query(`select ${column} from t`); }')).toEqual(['low']);
    expect(await ts('function f(type: string) { const column = COLUMNS[type] || type; db.query(`select ${column} from t`); }')).toEqual(['low']);
    expect(await ts('function f(limit: number) { db.query(`select * from t limit ${limit}`); }')).toEqual(['low']);
  });

  it('keeps high severity for values, quoted text, the request, and checks that do not hold', async () => {
    expect(await ts('function f(id: string) { db.query(`select * from t where id = ${id}`); }')).toEqual(['high']);
    expect(await ts("function f(id: string) { db.query(`select * from t where id = '${id}'`); }")).toEqual(['high']);
    expect(await ts('function f(ids: string) { db.query(`select * from t where id in (${ids})`); }')).toEqual(['high']);
    expect(await ts('function f(req: Request) { const column = req.query.c; db.query(`select ${column} from t`); }')).toEqual(['high']);
    expect(await ts('function f(req: Request) { const { column } = req.query; db.query(`select ${column} from t`); }')).toEqual(['high']);
    expect(await ts('function f(a: string, req: Request) { let col = COLUMNS[a]; col = req.query.c; db.query(`select ${col} from t`); }')).toEqual(['high']);
    expect(await ts('function f(col: string, id: string) { if (!ALLOWED.includes(col)) log(); db.query(`select ${col} from t where id = ${id}`); }')).toEqual(['high']);
    expect(await ts('function f(col: string) { if (!ALLOWED.includes(col)) log(); db.query(`select ${col} from t`); }')).toEqual(['low']);
    expect(await ts('function f(col: string, o: string) { if (!ALLOWED.includes(col)) return; col = o; db.query(`select ${col} from t`); }')).toEqual(['low']);
  });
});
