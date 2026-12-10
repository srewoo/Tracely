import { excerptOf, type InfraIssue } from './types';

interface Instruction {
  readonly op: string;
  readonly args: string;
  readonly line: number;
  readonly endLine: number;
}

const SECRET_NAME = /PASSWORD|SECRET|TOKEN|API_KEY|PRIVATE_KEY/i;
// Names that point at a file or location rather than hold the secret.
const NOT_A_VALUE = /_(FILE|PATH|DIR|URL|NAME)$/i;
const PIPE_TO_SHELL = /\b(?:curl|wget)\b[^|;&]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/i;

/** Joins backslash continuations and drops comments, keeping each instruction's first and last line. */
export function parseInstructions(lines: readonly string[]): Instruction[] {
  const out: Instruction[] = [];
  for (let i = 0; i < lines.length; i++) {
    const first = (lines[i] ?? '').trim();
    if (first === '' || first.startsWith('#')) continue;
    let text = first;
    let end = i;
    while (text.endsWith('\\') && end + 1 < lines.length) {
      end++;
      const next = (lines[end] ?? '').trim();
      if (next.startsWith('#')) continue; // comment lines may sit inside a continuation
      text = `${text.slice(0, -1).trimEnd()} ${next}`;
    }
    const m = /^(\S+)\s*(.*)$/s.exec(text.replace(/\\$/, '').trim());
    if (m?.[1]) out.push({ op: m[1].toUpperCase(), args: m[2] ?? '', line: i + 1, endLine: end + 1 });
    i = end;
  }
  return out;
}

interface Stage {
  readonly from: Instruction;
  readonly name: string | null;
  readonly image: string;
  readonly body: Instruction[];
}

function splitStages(all: readonly Instruction[]): Stage[] {
  const stages: Stage[] = [];
  for (const ins of all) {
    if (ins.op === 'FROM') {
      const parts = ins.args.split(/\s+/).filter((p) => !p.startsWith('--'));
      const alias = parts[1]?.toUpperCase() === 'AS' ? (parts[2] ?? null) : null;
      stages.push({ from: ins, name: alias?.toLowerCase() ?? null, image: parts[0] ?? '', body: [] });
    } else stages.at(-1)?.body.push(ins);
  }
  return stages;
}

function userIssue(stage: Stage, lines: readonly string[]): InfraIssue | null {
  const user = [...stage.body].reverse().find((i) => i.op === 'USER');
  const who = user?.args.split(/\s+/)[0]?.split(':')[0]?.toLowerCase();
  if (user && who !== 'root' && who !== '0') return null;
  const at = user ?? stage.from;
  return {
    rule: 'docker-root-user',
    title: user ? 'Container runs as root (USER root)' : 'Container runs as root (no USER in final stage)',
    summary: 'The service runs as root inside the container, so a code-execution bug in it gives the attacker root there, and a container escape lands as root on the host.',
    trigger: user ? 'The last USER instruction in the final stage sets root.' : 'The final build stage never sets a non-root USER, so the image defaults to root.',
    severity: 'medium', category: 'security', line: at.line, endLine: at.endLine, excerpt: excerptOf(lines, at.line, at.endLine),
    verify: 'Run `docker run --rm <image> id` and check it prints uid=0.',
    fix: 'Create an unprivileged user in the final stage and add `USER <name>` before CMD/ENTRYPOINT; chown the files it must write.',
  };
}

function imageIssue(stage: Stage, earlier: ReadonlySet<string>, lines: readonly string[]): InfraIssue | null {
  const image = stage.image;
  if (image === '' || image.toLowerCase() === 'scratch' || image.includes('@') || image.includes('$') || earlier.has(image.toLowerCase())) return null;
  const tag = /:([^/:]+)$/.exec(image)?.[1];
  if (tag !== undefined && tag.toLowerCase() !== 'latest') return null;
  return {
    rule: 'docker-latest-tag',
    title: `Base image ${image} is not pinned`,
    summary: `${tag ? '`:latest`' : 'No tag'} resolves to whatever the registry serves at build time, so two builds of the same commit can differ and a new upstream release can break the build or the service.`,
    trigger: `FROM ${image} has ${tag ? 'the latest tag' : 'no tag'} and no digest.`,
    severity: 'low', category: 'infra', line: stage.from.line, endLine: stage.from.endLine, excerpt: excerptOf(lines, stage.from.line, stage.from.endLine),
    verify: 'Build the image twice on different days, or compare `docker inspect` digests of the base.',
    fix: 'Pin a specific version tag, ideally with its @sha256 digest.',
  };
}

const PAIR = /([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|\S*)/g;

function secretPairs(ins: Instruction): { name: string; value: string }[] {
  if (ins.op !== 'ENV' && ins.op !== 'ARG') return [];
  const pairs = [...ins.args.matchAll(PAIR)].map((m) => ({ name: m[1] ?? '', value: (m[2] ?? '').replace(/^(["'])(.*)\1$/, '$2') }));
  if (pairs.length > 0 || ins.op === 'ARG') return pairs;
  const legacy = /^(\S+)\s+(.+)$/.exec(ins.args); // ENV NAME value
  return legacy ? [{ name: legacy[1] ?? '', value: (legacy[2] ?? '').trim().replace(/^(["'])(.*)\1$/, '$2') }] : [];
}

function secretIssues(ins: Instruction): InfraIssue[] {
  return secretPairs(ins)
    .filter((p) => SECRET_NAME.test(p.name) && !NOT_A_VALUE.test(p.name) && p.value !== '' && !p.value.includes('$'))
    .map((p) => ({
      rule: 'docker-secret-literal',
      title: `${p.name} is set to a literal value in the Dockerfile`,
      summary: `The value is stored in the image layers and build history, so anyone who can pull the image can read it, and rotating it means rebuilding every image.`,
      trigger: `${ins.op} ${p.name} has a hard-coded value.`,
      severity: 'high' as const, category: 'security' as const, line: ins.line, endLine: ins.endLine, excerpt: `${ins.op} ${p.name}=***`,
      verify: `Run \`docker history --no-trunc <image>\` or \`docker inspect <image>\` and look for ${p.name}.`,
      fix: 'Remove it from the image: inject it at runtime (environment, orchestrator secret) or use a BuildKit `--mount=type=secret` for build-time needs.',
    }));
}

function pipeIssue(ins: Instruction, lines: readonly string[]): InfraIssue | null {
  if (ins.op !== 'RUN' || !PIPE_TO_SHELL.test(ins.args)) return null;
  return {
    rule: 'docker-pipe-to-shell',
    title: 'Build runs a downloaded script without checking it',
    summary: 'The script is executed as it arrives, so a compromised or changed download runs inside the build with no checksum to stop it, and a dropped connection can run a truncated script.',
    trigger: 'A RUN instruction pipes curl/wget output straight into a shell.',
    severity: 'medium', category: 'security', line: ins.line, endLine: ins.endLine, excerpt: excerptOf(lines, ins.line, ins.endLine),
    verify: 'Check whether the URL serves a fixed, versioned file or a moving "latest" script.',
    fix: 'Download to a file, verify a pinned checksum or signature, then execute it (or use the distro package).',
  };
}

export function checkDockerfile(text: string): InfraIssue[] {
  const lines = text.split(/\r?\n/);
  const stages = splitStages(parseInstructions(lines));
  if (stages.length === 0) return [];
  const issues: InfraIssue[] = [];
  const names = new Set<string>();
  for (const stage of stages) {
    const img = imageIssue(stage, names, lines);
    if (img) issues.push(img);
    if (stage.name) names.add(stage.name);
    for (const ins of stage.body) {
      issues.push(...secretIssues(ins));
      const pipe = pipeIssue(ins, lines);
      if (pipe) issues.push(pipe);
    }
  }
  const last = stages[stages.length - 1];
  const user = last ? userIssue(last, lines) : null;
  if (user) issues.push(user);
  return issues;
}
