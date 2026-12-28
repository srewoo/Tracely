import { excerptOf, type InfraIssue } from './types';
import { asMap, asSeq, entry, parseYaml, pathEntry, scalarOf, type YMap, type YNode } from './yaml-lite';

export const WORKLOAD_KINDS = ['Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob', 'Pod', 'ReplicaSet'] as const;
const LONG_RUNNING = new Set(['Deployment', 'StatefulSet', 'DaemonSet']);

// A Helm or Go template action. `{{PROJECT_ID}}` in a script or a ConfigMap is only a placeholder, not a templated manifest.
const TEMPLATE_ACTION = /\{\{-?\s*(?:[.$/]|(?:if|else|end|range|with|include|template|define|toYaml|printf|required|default|quote|tpl|lookup)\b)/;

/** True when text is a plain (non-templated) manifest of a workload kind. */
export function isWorkloadManifest(text: string): boolean {
  if (TEMPLATE_ACTION.test(text)) return false; // Helm/Go templates are not valid YAML until rendered
  return /^apiVersion:/m.test(text) && new RegExp(`^kind:\\s*["']?(?:${WORKLOAD_KINDS.join('|')})["']?\\s*(?:#.*)?$`, 'm').test(text);
}

function splitDocuments(lines: readonly string[]): { lines: string[]; first: number }[] {
  const docs: { lines: string[]; first: number }[] = [{ lines: [], first: 1 }];
  lines.forEach((l, i) => {
    if (/^---(\s|$)/.test(l)) docs.push({ lines: [], first: i + 2 });
    else docs[docs.length - 1]?.lines.push(l);
  });
  return docs;
}

function podSpec(kind: string, root: YNode): YMap | null {
  const path = kind === 'Pod' ? ['spec']
    : kind === 'CronJob' ? ['spec', 'jobTemplate', 'spec', 'template', 'spec']
      : ['spec', 'template', 'spec'];
  return asMap(pathEntry(root, ...path)?.value);
}

type Report = (rule: string, line: number, init: Omit<InfraIssue, 'rule' | 'line' | 'endLine' | 'excerpt'>) => void;

function securityIssues(c: YMap, name: string, report: Report): void {
  const sc = pathEntry(c, 'securityContext');
  const priv = entry(sc?.value, 'privileged');
  if (scalarOf(priv?.value)?.toLowerCase() === 'true') {
    report('k8s-privileged', priv?.line ?? c.line, {
      title: `Container ${name} runs privileged`,
      summary: 'A privileged container has nearly all of the host\'s capabilities and device access, so a compromise of this container is a compromise of the node and every pod on it.',
      trigger: 'securityContext.privileged is true.', severity: 'high', category: 'security',
      verify: 'Run `kubectl exec` into the pod and list /dev; a privileged container sees the host devices.',
      fix: 'Remove privileged; grant only the specific capability or device the container needs.',
    });
  }
  const esc = entry(sc?.value, 'allowPrivilegeEscalation');
  if (scalarOf(esc?.value)?.toLowerCase() === 'true') {
    report('k8s-priv-escalation', esc?.line ?? c.line, {
      title: `Container ${name} allows privilege escalation`,
      summary: 'A process in the container can gain more privileges than its parent (setuid binaries, sudo), which turns a small foothold into root in the container.',
      trigger: 'securityContext.allowPrivilegeEscalation is true.', severity: 'medium', category: 'security',
      verify: 'Check `grep NoNewPrivs /proc/1/status` inside the container; 0 means escalation is allowed.',
      fix: 'Set allowPrivilegeEscalation: false.',
    });
  }
}

/** Flow style (`limits: {memory: 1Gi}`) is kept as scalar text, so a mention of memory counts. */
function hasMemoryLimit(c: YMap): boolean {
  const res = entry(c, 'resources')?.value;
  if (res?.kind === 'scalar') return /memory/.test(res.value);
  const limits = entry(res, 'limits')?.value;
  if (limits?.kind === 'scalar') return /memory/.test(limits.value);
  return entry(limits, 'memory') !== null;
}

function hasPinnedImage(image: string): boolean {
  return image.includes('@') || image.includes('$') || image.includes('{{') || (/:([^/:]+)$/.test(image) && !/:latest$/i.test(image));
}

function runtimeIssues(c: YMap, kind: string, name: string, report: Report): void {
  if (!hasMemoryLimit(c)) {
    report('k8s-no-memory-limit', c.line, {
      title: `Container ${name} has no memory limit`,
      summary: 'One container can use all the node\'s memory and get other pods evicted; a leak in this service takes unrelated workloads down with it.',
      trigger: 'resources.limits.memory is not set (a namespace LimitRange default may apply).', severity: 'medium', category: 'infra',
      verify: 'Run `kubectl get pod -o jsonpath=\'{..resources}\'` and check whether the live pod has a memory limit.',
      fix: 'Set resources.limits.memory (and requests) based on observed usage.',
    });
  }
  if (LONG_RUNNING.has(kind) && !entry(c, 'readinessProbe')) {
    report('k8s-no-readiness', c.line, {
      title: `Container ${name} has no readiness probe`,
      summary: 'Traffic reaches pods before they are ready during rollouts, so users get connection errors or 5xx while new pods start.',
      trigger: `A ${kind} container without readinessProbe.`, severity: 'low', category: 'infra',
      verify: 'Roll out a new image while sending requests and count failures.',
      fix: 'Add a readinessProbe against a cheap endpoint that returns success only when the service can serve requests.',
    });
  }
  const image = entry(c, 'image');
  const ref = scalarOf(image?.value);
  if (image && ref && !hasPinnedImage(ref)) {
    report('k8s-latest-image', image.line, {
      title: `Image ${ref} is not pinned`,
      summary: 'The tag resolves to whatever is newest at pull time, so pods restarted on different nodes can run different code and a rollback cannot restore the old version.',
      trigger: 'The image is untagged or uses :latest.', severity: 'low', category: 'infra',
      verify: 'Compare the imageID of pods of this workload with `kubectl get pods -o jsonpath=\'{..imageID}\'`.',
      fix: 'Use an immutable version tag or digest.',
    });
  }
}

function checkContainer(c: YMap, kind: string, init: boolean, report: Report, name: string): void {
  securityIssues(c, name, report);
  if (!init) runtimeIssues(c, kind, name, report); // init containers run to completion: no probes, and short-lived
}

function checkDocument(docLines: string[], first: number, all: readonly string[]): InfraIssue[] {
  const root = parseYaml(docLines, first);
  const kind = scalarOf(entry(root ?? undefined, 'kind')?.value);
  if (!root || !kind || !(WORKLOAD_KINDS as readonly string[]).includes(kind)) return [];
  const issues: InfraIssue[] = [];
  const report: Report = (rule, line, init) => issues.push({ ...init, rule, line, endLine: line, excerpt: excerptOf(all, line, line) });
  const spec = podSpec(kind, root);
  for (const key of ['hostNetwork', 'hostPID'] as const) {
    const e = entry(spec ?? undefined, key);
    if (scalarOf(e?.value)?.toLowerCase() === 'true') {
      report(`k8s-${key}`, e?.line ?? first, {
        title: `Pod uses ${key}`,
        summary: key === 'hostNetwork'
          ? 'The pod shares the node\'s network namespace, so it can reach node-local services and sniff host traffic, and its ports collide with the node\'s.'
          : 'The pod sees every process on the node, so a compromised container can inspect or signal host and neighbour processes.',
        trigger: `spec.${key} is true.`, severity: 'high', category: 'security',
        verify: key === 'hostNetwork' ? 'Exec into the pod and run `ip addr`; the node\'s interfaces appear.' : 'Exec into the pod and run `ps aux`; host processes appear.',
        fix: `Remove ${key}; expose the service through a Service or the specific hostPort it needs.`,
      });
    }
  }
  for (const [list, init] of [['containers', false], ['initContainers', true]] as const) {
    for (const item of asSeq(entry(spec ?? undefined, list)?.value)?.items ?? []) {
      const c = asMap(item);
      if (c) checkContainer(c, kind, init, report, scalarOf(entry(c, 'name')?.value) ?? '(unnamed)');
    }
  }
  return issues;
}

export function checkKubernetes(text: string): InfraIssue[] {
  const lines = text.split(/\r?\n/);
  return splitDocuments(lines).flatMap((d) => checkDocument(d.lines, d.first, lines));
}
