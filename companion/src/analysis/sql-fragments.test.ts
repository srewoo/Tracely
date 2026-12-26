import { describe, expect, it } from 'vitest';
import { parse, type Lang } from './parser';
import { securityIssues } from './security-rules';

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
