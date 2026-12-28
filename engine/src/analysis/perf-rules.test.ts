import { describe, expect, it } from 'vitest';
import { parse, type Lang } from './parser';
import { ioInLoopIssues } from './perf-rules';

async function scan(lang: Lang, text: string) {
  const tree = await parse(lang, text);
  if (!tree) throw new Error('parse failed');
  try { return ioInLoopIssues({ path: `x.${lang}`, lang, text }, tree.root); } finally { tree.delete(); }
}

describe('io-in-loop: flagged', () => {
  it('ts: db call in for-of, reporting the call line, category, severity', async () => {
    const [i, ...rest] = await scan('typescript', 'async function f(ids: string[]) {\n  for (const id of ids) {\n    await db.users.findOne({ id });\n  }\n}');
    expect(rest).toHaveLength(0);
    expect(i).toMatchObject({ rule: 'io-in-loop', category: 'performance', severity: 'medium', line: 3, title: 'Database or cache call inside a loop', trigger: 'A list with many items' });
    expect(i?.endLine).toBeLessThanOrEqual(13);
  });

  it('ts: fetch in a while-free forEach callback and in a repo.findById map', async () => {
    const a = await scan('typescript', 'items.forEach(async (x) => { await fetch(`/a/${x}`); });');
    expect(a[0]).toMatchObject({ severity: 'low', title: 'HTTP request inside a loop' });
    const b = await scan('typescript', 'const r = ids.map((id) => this.userRepository.findById(id));');
    expect(b[0]?.title).toBe('Database or cache call inside a loop');
  });

  it('ts: axios and prisma, one issue per loop', async () => {
    const src = 'for (const u of users) {\n  await axios.get(u.url);\n  await prisma.order.findMany({ where: { u } });\n}';
    const out = await scan('typescript', src);
    expect(out).toHaveLength(1);
    expect(out[0]?.line).toBe(2);
  });

  it('python: requests in for, db in list comprehension, django objects', async () => {
    expect((await scan('python', 'for u in urls:\n    requests.get(u)\n'))[0]?.severity).toBe('low');
    expect((await scan('python', 'rows = [db.find_one(i) for i in ids]\n'))).toHaveLength(0); // find_one is not an exact verb
    expect((await scan('python', 'rows = [db.query(i) for i in ids]\n'))[0]?.severity).toBe('medium');
    expect((await scan('python', 'for i in ids:\n    User.objects.get(id=i)\n'))[0]?.severity).toBe('medium');
  });

  it('go: gorm chain and http.Get in range loops', async () => {
    const a = await scan('go', 'package p\nfunc f() {\n\tfor _, id := range ids {\n\t\tdb.Where("id = ?", id).First(&u)\n\t}\n}');
    expect(a[0]).toMatchObject({ severity: 'medium', line: 4 });
    const b = await scan('go', 'package p\nfunc f() {\n\tfor _, u := range urls {\n\t\thttp.Get(u)\n\t}\n}');
    expect(b[0]?.severity).toBe('low');
    const c = await scan('go', 'package p\nfunc f() {\n\tfor _, id := range ids {\n\t\trows, _ := s.db.Query("select 1", id)\n\t}\n}');
    expect(c).toHaveLength(1);
  });

  it('java: enhanced for with repository, forEach lambda, restTemplate', async () => {
    expect((await scan('java', 'class A { void f() { for (Long id : ids) { userRepository.findById(id); } } }'))).toHaveLength(1);
    expect((await scan('java', 'class A { void f() { ids.forEach(id -> repo.save(id)); } }'))).toHaveLength(1);
    expect((await scan('java', 'class A { void f() { while (it.hasNext()) { restTemplate.getForObject(it.next(), String.class); } } }'))[0]?.severity).toBe('low');
  });

  it('ruby: each block, for loop, Net::HTTP', async () => {
    expect((await scan('ruby', 'ids.each do |id|\n  db.find(id)\nend\n'))).toHaveLength(1);
    expect((await scan('ruby', 'urls.map { |u| Net::HTTP.get(URI(u)) }\n'))[0]?.severity).toBe('low');
    expect((await scan('ruby', 'for id in ids do\n  conn.exec("select 1")\nend\n'))).toHaveLength(1);
  });

  it('c#, php, rust, cpp', async () => {
    expect((await scan('c-sharp', 'class A { async Task F() { foreach (var u in urls) { await _httpClient.GetAsync(u); } } }'))[0]?.severity).toBe('low');
    expect((await scan('php', '<?php foreach ($ids as $id) { $db->query($id); }'))[0]?.severity).toBe('medium');
    expect((await scan('rust', 'fn f() { for u in urls { reqwest::get(u); } }'))[0]?.severity).toBe('low');
    expect((await scan('cpp', 'void f() { for (auto id : ids) { db.query(id); } }'))[0]?.severity).toBe('medium');
  });
});

describe('io-in-loop: not flagged', () => {
  it('skips small literal iteration counts', async () => {
    expect(await scan('go', 'package p\nfunc f() {\n\tfor i := 0; i < 3; i++ {\n\t\tdb.Query("x")\n\t}\n}')).toHaveLength(0);
    expect(await scan('python', 'for i in range(3):\n    requests.get(u)\n')).toHaveLength(0);
    expect(await scan('typescript', "for (const h of ['a', 'b']) { await fetch(h); }")).toHaveLength(0);
    expect(await scan('ruby', '3.times { db.find(1) }\n')).toHaveLength(0);
    expect(await scan('rust', 'fn f() { for i in 0..3 { reqwest::get(u); } }')).toHaveLength(0);
  });

  it('still flags a large literal bound', async () => {
    expect(await scan('typescript', 'for (let i = 0; i < 500; i++) { await fetch(u); }')).toHaveLength(1);
  });

  it('skips retry and backoff loops', async () => {
    expect(await scan('typescript', 'for (let attempt = 0; attempt < n; attempt++) { await fetch(u); }')).toHaveLength(0);
    expect(await scan('python', 'for x in xs:\n    requests.get(u)\n    time.sleep(1)\n')).toHaveLength(0);
  });

  it('skips pagination and polling while-loops', async () => {
    expect(await scan('typescript', 'while (cursor) { const r = await client.find({ cursor }); cursor = r.next; }')).toHaveLength(0);
    expect(await scan('go', 'package p\nfunc f() {\n\tfor {\n\t\thttp.Get(u)\n\t}\n}')).toHaveLength(0);
    expect(await scan('python', 'while True:\n    requests.get(u)\n')).toHaveLength(0);
    expect(await scan('go', 'package p\nfunc f() {\n\tfor rows.Next() {\n\t\tdb.QueryRow("select 1")\n\t}\n}')).toHaveLength(1);
  });

  it('skips concurrent fan-out', async () => {
    expect(await scan('typescript', 'await Promise.all(ids.map((id) => fetch(id)));')).toHaveLength(0);
    expect(await scan('typescript', 'for (const b of batches) { await Promise.all(b.map((id) => db.find(id))); }')).toHaveLength(0);
    expect(await scan('python', 'rs = await asyncio.gather(*[client_fetch(u) for u in us])\nawait asyncio.gather(*[requests.get(u) for u in us])\n')).toHaveLength(0);
  });

  it('skips batch APIs and IN queries', async () => {
    expect(await scan('typescript', 'for (const c of chunks) { await db.users.findMany({ id: c }); }')).toHaveLength(0);
    expect(await scan('typescript', 'for (const c of chunks) { await db.insertMany(c); }')).toHaveLength(0);
    expect(await scan('go', 'package p\nfunc f() {\n\tfor _, c := range chunks {\n\t\tdb.Query("select * from t where id IN (?)", c)\n\t}\n}')).toHaveLength(0);
  });

  it('ignores lookalike receivers and calls outside loops', async () => {
    expect(await scan('typescript', 'for (const x of xs) { cache.get(x); map.get(x); list.find((y) => y); userService.update(x); }')).toHaveLength(0);
    expect(await scan('typescript', 'const r = await db.users.findOne({ id });\nfetch(u);')).toHaveLength(0);
    expect(await scan('typescript', 'for (const x of db.users.find()) { render(x); }')).toHaveLength(0);
  });

  it('does not attribute calls in nested function declarations to the loop', async () => {
    expect(await scan('typescript', 'for (const x of xs) { function later() { return fetch(x); } }')).toHaveLength(0);
  });

  it('allows service receivers only for read verbs', async () => {
    expect(await scan('typescript', 'for (const x of xs) { await userService.findById(x); }')).toHaveLength(1);
  });

  it('go: a Redis client Get is a cache call, not HTTP (seen on a real service)', async () => {
    const found = await scan('go', 'package p\nfunc f(keys []string) {\n\tfor _, key := range keys {\n\t\tr.RedisClient.Get(ctx, key, &v)\n\t}\n}\n');
    expect(found.map((i) => i.title)).toEqual(['Database or cache call inside a loop']);
  });

  it('python: redis get only on redis receivers', async () => {
    expect(await scan('python', 'for k in ks:\n    redis.get(k)\n')).toHaveLength(1);
    expect(await scan('python', 'for k in ks:\n    cache.get(k)\n')).toHaveLength(0);
  });
});

describe('io-in-loop: batches, retries, and data-owner methods', () => {
  it('skips one query per chunk and loops with no end of their own', async () => {
    expect(await scan('go', 'package m\nfunc f() {\n  for _, batch := range userBatches(ids, 500) {\n    tx.ExecContext(ctx, q, batch)\n  }\n}')).toHaveLength(0);
    expect(await scan('python', 'for i in range(0, len(ids), 500):\n    db.query(ids[i:i + 500])\n')).toHaveLength(0);
    expect(await scan('go', 'package m\nfunc f() {\n  for n := 2; ; n++ {\n    db.Where("slug = ?", s).Count(&c)\n  }\n}')).toHaveLength(0);
  });

  it('flags getters on a DAO or Go store, and gorm Create', async () => {
    expect(await scan('javascript', 'rows.forEach((a) => { userDAO.getUserById(a.id, cb); });')).toHaveLength(1);
    expect(await scan('go', 'package m\nfunc f() {\n  for _, n := range names {\n    s.Store.GetAttachment(ctx, n)\n  }\n}')).toHaveLength(1);
    expect(await scan('go', 'package m\nfunc f() {\n  for _, t := range tags {\n    db.Create(&t)\n  }\n}')).toHaveLength(1);
    expect(await scan('javascript', 'for (const k of keys) { store.getState(k); }')).toHaveLength(0);
  });
});
