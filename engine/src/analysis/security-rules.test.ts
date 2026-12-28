import { describe, expect, it } from 'vitest';
import { parse, type Lang } from './parser';
import { securityIssues } from './security-rules';
import { tlsIssues } from './tls-rule';

async function scan(lang: Lang, text: string, path = `src/x.${lang}`) {
  const tree = await parse(lang, text);
  if (!tree) throw new Error('parse failed');
  try { return securityIssues({ path, lang, text }, tree.root); } finally { tree.delete(); }
}
const rules = async (lang: Lang, text: string): Promise<string[]> => (await scan(lang, text)).map((i) => i.rule);

describe('sql-built-from-strings', () => {
  it('flags interpolated and concatenated queries passed to a query call', async () => {
    expect(await rules('typescript', 'db.query(`SELECT * FROM users WHERE id = ${id}`);')).toEqual(['sql-built-from-strings']);
    expect(await rules('typescript', 'await pool.query("DELETE FROM t WHERE id=" + req.params.id);')).toEqual(['sql-built-from-strings']);
    expect(await rules('python', 'cur.execute(f"SELECT * FROM u WHERE name = \'{name}\'")')).toEqual(['sql-built-from-strings']);
    expect(await rules('python', 'cur.execute("SELECT * FROM u WHERE id = %s" % uid)')).toEqual(['sql-built-from-strings']);
    expect(await rules('python', 'cur.execute("UPDATE u SET a = {} WHERE id = 1".format(a))')).toEqual(['sql-built-from-strings']);
    expect(await rules('go', 'package m\nfunc f() { db.Query(fmt.Sprintf("SELECT * FROM u WHERE id = %s", id)) }')).toEqual(['sql-built-from-strings']);
    expect(await rules('java', 'class A { void f() { st.executeQuery("SELECT * FROM u WHERE id=" + id); } }')).toEqual(['sql-built-from-strings']);
    expect(await rules('ruby', 'User.find_by_sql("SELECT * FROM users WHERE id = #{params[:id]}")')).toEqual(['sql-built-from-strings']);
    expect(await rules('php', '<?php $db->query("SELECT * FROM u WHERE id=$id");')).toEqual(['sql-built-from-strings']);
    expect(await rules('c-sharp', 'class A { void F() { cmd.CommandText = $"SELECT * FROM u WHERE id={id}"; } }')).toEqual(['sql-built-from-strings']);
  });

  it('reports category, severity, and the call line', async () => {
    const [i] = await scan('typescript', 'function f() {\n  return db.query(`SELECT * FROM u WHERE id=${id}`);\n}');
    expect(i).toMatchObject({ category: 'security', severity: 'high', line: 2, title: 'SQL query is built from strings' });
  });

  it('leaves bound parameters, constant queries, tagged templates, and logging alone', async () => {
    expect(await rules('typescript', 'db.query("SELECT * FROM u WHERE id = $1", [id]);')).toEqual([]);
    expect(await rules('typescript', 'db.query("SELECT * FROM u WHERE a = " + "b");')).toEqual([]);
    expect(await rules('typescript', 'prisma.$queryRaw`SELECT * FROM u WHERE id = ${id}`;')).toEqual([]);
    expect(await rules('typescript', 'logger.info(`SELECT * FROM u took ${ms}ms`);')).toEqual([]);
    expect(await rules('python', 'cur.execute("SELECT * FROM u WHERE id = %s", (uid,))')).toEqual([]);
    expect(await rules('go', 'package m\nfunc f() { db.Query("SELECT * FROM u WHERE id = $1", id) }')).toEqual([]);
    expect(await rules('typescript', 'db.query(`SELECT ${cols}`);')).toEqual([]);
  });
});

describe('command-built-from-strings', () => {
  it('flags shell commands assembled from values', async () => {
    expect(await rules('typescript', 'exec(`git log ${branch}`);')).toEqual(['command-built-from-strings']);
    expect(await rules('typescript', 'child_process.execSync("rm -rf " + dir);')).toEqual(['command-built-from-strings']);
    expect(await rules('python', 'os.system("ls " + d)')).toEqual(['command-built-from-strings']);
    expect(await rules('python', 'subprocess.run(f"ls {d}", shell=True)')).toEqual(['command-built-from-strings']);
    expect(await rules('go', 'package m\nfunc f() { exec.Command("sh", "-c", "ls " + d) }')).toEqual(['command-built-from-strings']);
    expect(await rules('java', 'class A { void f() { Runtime.getRuntime().exec("ls " + d); } }')).toEqual(['command-built-from-strings']);
    expect(await rules('ruby', 'system("ls #{d}")')).toEqual(['command-built-from-strings']);
    expect(await rules('ruby', 'out = `ls #{d}`')).toEqual(['command-built-from-strings']);
    expect(await rules('php', '<?php shell_exec("ls " . $d);')).toEqual(['command-built-from-strings']);
  });

  it('leaves argument lists, fixed commands, and regex exec alone', async () => {
    expect(await rules('python', 'subprocess.run(["ls", d])')).toEqual([]);
    expect(await rules('python', 'subprocess.run(f"ls {d}")')).toEqual([]);
    expect(await rules('go', 'package m\nfunc f() { exec.Command("ls", d) }')).toEqual([]);
    expect(await rules('ruby', 'system("ls", d)')).toEqual([]);
    expect(await rules('typescript', 'exec("git status");')).toEqual([]);
    expect(await rules('typescript', 'const m = re.exec(`${a}b`);')).toEqual([]);
  });
});

describe('eval-of-dynamic-code', () => {
  it('flags eval and Function of non-literal values', async () => {
    expect(await rules('typescript', 'eval(req.body.code);')).toEqual(['eval-of-dynamic-code']);
    expect(await rules('typescript', 'const f = new Function("a", body);')).toEqual(['eval-of-dynamic-code']);
    expect(await rules('python', 'eval(expr)')).toEqual(['eval-of-dynamic-code']);
    expect(await rules('ruby', 'obj.instance_eval(code)')).toEqual(['eval-of-dynamic-code']);
    expect(await rules('php', '<?php eval($x);')).toEqual(['eval-of-dynamic-code']);
  });

  it('leaves literals, model.eval(), and block forms alone', async () => {
    expect(await rules('typescript', 'eval("1 + 1");')).toEqual([]);
    expect(await rules('python', 'model.eval()')).toEqual([]);
    expect(await rules('python', 'ast.literal_eval(s)')).toEqual([]);
    expect(await rules('ruby', 'obj.instance_eval(&blk)')).toEqual([]);
  });
});

describe('html-from-variable', () => {
  it('flags innerHTML from outside input, document.write, and dangerouslySetInnerHTML from variables', async () => {
    expect(await rules('typescript', 'el.innerHTML = decodeURIComponent(location.hash.slice(1));')).toEqual(['html-from-variable']);
    expect(await rules('typescript', 'window.addEventListener("message", (e) => { box.innerHTML = e.data.html; });')).toEqual(['html-from-variable']);
    expect(await rules('typescript', 'el.insertAdjacentHTML("beforeend", `<li>${input.value}</li>`);')).toEqual(['html-from-variable']);
    expect(await rules('javascript', 'document.write(msg);')).toEqual(['html-from-variable']);
    expect(await rules('tsx', 'const a = <div dangerouslySetInnerHTML={{ __html: post.html }} />;')).toEqual(['html-from-variable']);
  });

  it('leaves literals, sanitized values, and the app rendering its own markup alone', async () => {
    expect(await rules('typescript', 'el.innerHTML = "";')).toEqual([]);
    expect(await rules('typescript', 'el.innerHTML = `<div class="name">${m.name}</div>`;')).toEqual([]);
    expect(await rules('typescript', 'el.innerHTML = DOMPurify.sanitize(location.hash);')).toEqual([]);
    expect(await rules('typescript', 'el.innerHTML = DOMPurify.sanitize(html);')).toEqual([]);
    expect(await rules('tsx', 'const a = <div dangerouslySetInnerHTML={{ __html: sanitize(post.html) }} />;')).toEqual([]);
    expect(await rules('tsx', 'const a = <div dangerouslySetInnerHTML={{ __html: "<b>hi</b>" }} />;')).toEqual([]);
  });
});

describe('security rules skip tests and fixtures', () => {
  it('reports nothing in test files, fixture folders, generated code, or minified lines', async () => {
    expect(await scan('typescript', 'eval(code);', 'src/x.test.ts')).toEqual([]);
    expect(await scan('javascript', 'eval(code);', 'dist-chrome/app.js')).toEqual([]);
    expect(await scan('javascript', 'eval(code);', 'public/app.min.js')).toEqual([]);
    expect(await scan('javascript', `eval(code);${' '.repeat(500)}`)).toEqual([]);
    expect(await scan('python', 'eval(expr)', 'fixtures/x.py')).toEqual([]);
  });
});

describe('tls-verification-off', () => {
  const tls = (text: string, path = 'src/client.ts') => tlsIssues({ path, lang: 'typescript', text }).map((i) => i.line);
  it('flags settings that disable certificate checks', () => {
    expect(tls('const a = new https.Agent({ rejectUnauthorized: false });')).toEqual([1]);
    expect(tls('x\nrequests.get(url, verify=False)')).toEqual([2]);
    expect(tls('cfg := &tls.Config{InsecureSkipVerify: true}')).toEqual([1]);
    expect(tls('process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";')).toEqual([1]);
  });
  it('ignores comments, enabled verification, and tests', () => {
    expect(tls('// rejectUnauthorized: false')).toEqual([]);
    expect(tls('requests.get(url, verify=True)')).toEqual([]);
    expect(tls('  /rejectUnauthorized\\s*:\\s*false\\b/,')).toEqual([]);
    expect(tls('const a = { rejectUnauthorized: false };', 'src/client.test.ts')).toEqual([]);
  });
});

describe('tls rule and token checks', () => {
  it('does not mistake a skipped JWT signature check for a certificate check', () => {
    const tls = (text: string): number => tlsIssues({ path: 'app/x.py', lang: 'python', text }).length;
    expect(tls('decoded = jwt.decode(token, verify=False)')).toBe(0);
    expect(tls('requests.get(url, verify=False)')).toBe(1);
  });
});
