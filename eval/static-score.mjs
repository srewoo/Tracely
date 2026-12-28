// Scoring for eval/static.mjs: compares what the engine reported with the hand-checked labels in
// static-cases.json. Pure functions over a shared tally; no I/O.

export const CHECKS = ['Routes', 'UI call -> route links', 'Frontend calls read', 'Contract mismatches', 'Dockerfile', 'Kubernetes', 'SQL migrations', 'N+1', 'Security', 'Lockfile parsing'];
const SECURITY = new Set(['sql-built-from-strings', 'command-built-from-strings', 'eval-of-dynamic-code', 'html-from-variable', 'hard-coded-secret', 'tls-verification-off']);

export function newTally() {
  const counts = Object.fromEntries(CHECKS.map((c) => [c, { tp: 0, fp: 0, fn: 0 }]));
  return { counts, high: { tp: 0, fp: 0 }, missed: [], wrong: [], unlabelled: [], notScored: [], outOfScope: [], notes: [] };
}

const hit = (tally, check, kind, detail) => {
  tally.counts[check][kind]++;
  if (kind === 'fn') tally.missed.push(`[${check}] ${detail}`);
  if (kind === 'fp') tally.wrong.push(`[${check}] ${detail}`);
};

/** Parameter syntax differs by framework (:id, {id}, <int:id>, [...x]); compare them all as ":p". */
export function normPath(path) {
  const parts = path.split('/').map((s) => (/^(:|\{|<|\[)/.test(s) ? ':p' : s));
  return parts.join('/').replace(/(.)\/+$/, '$1');
}
const routeKey = (route) => {
  const space = route.indexOf(' ');
  return `${route.slice(0, space)} ${normPath(route.slice(space + 1))}`;
};

export function scoreRoutes(tally, c, map) {
  const expected = new Set((c.routes ?? []).flatMap((g) => g.routes.map(routeKey)));
  const optional = new Set((c.optionalRoutes?.routes ?? []).map(routeKey));
  const found = new Set();
  const invented = new Set();
  for (const route of map.routes) {
    const path = normPath(route.path);
    for (const method of route.method.split('|')) {
      // ANY answers for every method declared on that path, and is wrong when nothing is declared there.
      const matches = method === 'ANY' ? [...expected].filter((e) => e.slice(e.indexOf(' ') + 1) === path) : [`${method} ${path}`].filter((k) => expected.has(k));
      for (const k of matches) found.add(k);
      if (matches.length === 0 && !optional.has(`${method} ${path}`)) invented.add(`${method} ${path}  (${route.file}:${route.line})`);
    }
  }
  for (const k of expected) hit(tally, 'Routes', found.has(k) ? 'tp' : 'fn', `${c.name}: ${k}`);
  for (const k of invented) hit(tally, 'Routes', 'fp', `${c.name}: ${k}`);
}

const at = (label) => {
  const i = label.lastIndexOf(':');
  return { file: label.slice(0, i), line: Number(label.slice(i + 1)) };
};
const near = (a, b) => a.file === b.file && Math.abs(a.line - b.line) <= 3;

const producedLinks = (map) => map.flows.flatMap((f) => f.steps.filter((s) => s.label.startsWith('UI: ')).map((s) => ({ file: s.file, line: s.line, route: routeKey(f.name) })));
const sameRoute = (produced, label) => produced === label || (produced.startsWith('ANY ') && produced.slice(4) === label.slice(label.indexOf(' ') + 1));

export function scoreLinks(tally, c, map) {
  if (!c.links) return;
  const produced = producedLinks(map);
  const labels = c.links.map((l) => ({ ...at(l.at), route: routeKey(l.route) }));
  const used = new Set();
  for (const label of labels) {
    const i = produced.findIndex((p, n) => !used.has(n) && near(p, label) && sameRoute(p.route, label.route));
    if (i >= 0) { used.add(i); hit(tally, 'UI call -> route links', 'tp', ''); continue; }
    const shown = produced.filter((p) => sameRoute(p.route, label.route));
    const capped = shown.length >= 2 && shown.every((p) => labels.some((l) => near(p, l) && sameRoute(p.route, l.route)));
    if (capped) tally.notes.push(`${c.name}: ${label.file}:${label.line} -> ${label.route} not shown (flows list at most two UI callers)`);
    else hit(tally, 'UI call -> route links', 'fn', `${c.name}: ${label.file}:${label.line} -> ${label.route}`);
  }
  produced.forEach((p, n) => { if (!used.has(n)) hit(tally, 'UI call -> route links', 'fp', `${c.name}: ${p.file}:${p.line} -> ${p.route}`); });
}

export function ruleOf(f) {
  return /Matched by an exact pattern \(([\w-]+)\)/.exec(f.confidenceRationale)?.[1] ?? /Static rule ([\w.-]+?)\.$/.exec(f.severityRationale)?.[1] ?? f.category ?? 'unknown';
}

function checkOf(rule) {
  if (/^docker-/.test(rule)) return 'Dockerfile';
  if (/^k8s-/.test(rule)) return 'Kubernetes';
  if (/^sql-(add|drop|rename|alter|index)/.test(rule)) return 'SQL migrations';
  if (rule === 'io-in-loop') return 'N+1';
  return SECURITY.has(rule) ? 'Security' : null;
}

/** Every place a finding points at: its evidence, plus the lines merged duplicates list in the summary. */
function places(f) {
  const file = f.evidence[0].file;
  const all = f.evidence.map((e) => ({ file: e.file, line: e.startLine }));
  const merged = f.summary.split('The same problem was reported in')[1] ?? '';
  for (const m of merged.matchAll(/\(line (\d+)\)/g)) all.push({ file, line: Number(m[1]) });
  return [...new Map(all.map((p) => [`${p.file}:${p.line}`, p])).values()];
}

const distance = (label, line) => Math.max(label.line - line, line - (label.end ?? label.line), 0);
const labelFor = (labels, rule, p) => labels
  .filter((l) => l.rule === rule && l.file === p.file && distance(l, p.line) <= 1)
  .sort((a, b) => distance(a, p.line) - distance(b, p.line))[0];

function scorePlace(tally, c, rule, check, p, seen, title, severity) {
  const label = labelFor(c.labels ?? [], rule, p);
  const where = `${c.name}: ${rule} ${p.file}:${p.line}`;
  if (!label) { tally.unlabelled.push(`[${check}] ${where}  ${title}`); return; }
  if (seen.has(label)) return;
  seen.add(label);
  // Counted again on their own: a low-severity "check this" is not the same mistake as a high-severity false alarm.
  if (check === 'Security' && severity !== 'low' && ['real', 'wrong'].includes(label.verdict)) tally.high[label.verdict === 'real' ? 'tp' : 'fp']++;
  if (label.verdict === 'real') hit(tally, check, 'tp', '');
  else if (label.verdict === 'wrong') hit(tally, check, 'fp', `${where} [${severity}]  (${label.note})`);
  else if (label.verdict === 'outOfScope') tally.outOfScope.push(`found: ${where}`);
}

/** Rule findings (everything but contracts) against the case's labels. */
export function scoreFindings(tally, c, findings) {
  const seen = new Set();
  for (const f of findings.filter((x) => x.category !== 'contract')) {
    const rule = ruleOf(f);
    const check = checkOf(rule);
    if (!check) { for (const p of places(f)) tally.notScored.push(`${c.name}: ${rule} ${p.file}:${p.line}`); continue; }
    for (const p of places(f)) scorePlace(tally, c, rule, check, p, seen, f.title, f.severity);
  }
  for (const label of (c.labels ?? []).filter((l) => !seen.has(l))) {
    const where = `${c.name}: ${label.rule} ${label.file}:${label.line}  (${label.note})`;
    if (label.verdict === 'real') hit(tally, checkOf(label.rule), 'fn', where);
    if (label.verdict === 'outOfScope') tally.outOfScope.push(`not found: ${where}`);
  }
}

const sameCall = (label, call) => near(at(label.at), call) && label.call.split(' ')[0] === call.method && normPath(label.call.split(' ')[1]) === normPath(call.path);

/** The frontend calls the map extracted, then the contract findings made from them. */
export function scoreContracts(tally, pair, calls, findings, report) {
  const read = calls.filter((x) => !/\.spec\.|\.test\./.test(x.file));
  for (const label of pair.calls) hit(tally, 'Frontend calls read', read.some((x) => sameCall(label, x)) ? 'tp' : 'fn', `${pair.name}: ${label.at} ${label.call}`);
  for (const x of read.filter((r) => !pair.calls.some((l) => sameCall(l, r)))) hit(tally, 'Frontend calls read', 'fp', `${pair.name}: ${x.file}:${x.line} ${x.method} ${x.path}`);
  const reported = findings.filter((f) => f.category === 'contract').flatMap((f) => places(f).map((p) => ({ ...p, title: f.title })));
  const seen = new Set();
  for (const r of reported) {
    const label = pair.calls.find((l) => near(at(l.at), r));
    if (!label) { tally.unlabelled.push(`[Contract mismatches] ${pair.name}: ${r.file}:${r.line}  ${r.title}`); continue; }
    seen.add(label);
    hit(tally, 'Contract mismatches', label.verdict === 'mismatch' ? 'tp' : 'fp', `${pair.name}: ${r.file}:${r.line}  ${r.title}`);
  }
  for (const l of pair.calls.filter((x) => x.verdict === 'mismatch' && !seen.has(x))) hit(tally, 'Contract mismatches', 'fn', `${pair.name}: ${l.at} ${l.call}`);
  tally.notes.push(`${pair.name}: ${report?.calls ?? 0} calls seen, ${report?.checked ?? 0} compared with the backend, ${report?.mismatched ?? 0} reported`);
}

/** Counts packages: the set must equal the one an independent parser computed (by count and SHA-256). */
export function scoreLockfile(tally, c, label, got, sha256) {
  const names = new Set(got);
  const where = `${c.name}: ${label.file}`;
  if (names.size === label.count && sha256 === label.sha256) { tally.counts['Lockfile parsing'].tp += label.count; return; }
  const agreed = Math.min(names.size, label.count);
  tally.counts['Lockfile parsing'].tp += agreed;
  tally.counts['Lockfile parsing'].fn += label.count - agreed;
  tally.counts['Lockfile parsing'].fp += names.size - agreed;
  const absent = label.includes.filter((x) => !names.has(x));
  tally.missed.push(`[Lockfile parsing] ${where}: ${names.size} packages, expected ${label.count}; sets differ${absent.length ? `; absent: ${absent.join(', ')}` : ''}`);
}

const ratio = (a, b) => (a + b === 0 ? '-' : `${Math.round((a / (a + b)) * 100)}%`);

export function tableOf(tally) {
  const rows = CHECKS.map((name) => {
    const { tp, fp, fn } = tally.counts[name];
    return { check: name, tp, fp, missed: fn, precision: ratio(tp, fp), recall: ratio(tp, fn) };
  });
  const md = ['| Check | TP | FP | Missed | Precision | Recall |', '|---|---|---|---|---|---|', ...rows.map((r) => `| ${r.check} | ${r.tp} | ${r.fp} | ${r.missed} | ${r.precision} | ${r.recall} |`)];
  return { rows, text: md.join('\n') };
}
