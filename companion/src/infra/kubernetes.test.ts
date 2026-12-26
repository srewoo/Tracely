import { describe, expect, it } from 'vitest';
import { checkKubernetes, isWorkloadManifest } from './kubernetes';

const deployment = (container: string, pod = ''): string => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
spec:
  template:
    spec:
${pod}      containers:
${container}`;

const GOOD = `        - name: api
          image: api:1.4.0
          readinessProbe:
            httpGet: { path: /ready, port: 8080 }
          resources:
            limits:
              memory: 256Mi
`;

const rules = (t: string): string[] => checkKubernetes(t).map((i) => i.rule);

describe('Kubernetes rules', () => {
  it('passes a well-configured deployment', () => {
    expect(rules(deployment(GOOD))).toEqual([]);
  });

  it('flags privileged and privilege escalation with the exact line', () => {
    const c = `        - name: api
          image: api:1.4.0
          securityContext:
            privileged: true
            allowPrivilegeEscalation: true
          readinessProbe: {}
          resources:
            limits: { memory: 1Gi }
`;
    const issues = checkKubernetes(deployment(c));
    expect(issues.map((i) => [i.rule, i.severity])).toEqual([['k8s-privileged', 'high'], ['k8s-priv-escalation', 'medium']]);
    expect(issues[0]?.excerpt).toBe('            privileged: true');
    expect(issues[0]?.line).toBe(12);
  });

  it('flags hostNetwork and hostPID at pod level', () => {
    expect(rules(deployment(GOOD, '      hostNetwork: true\n      hostPID: true\n'))).toEqual(['k8s-hostNetwork', 'k8s-hostPID']);
    expect(rules(deployment(GOOD, '      hostNetwork: false\n'))).toEqual([]);
  });

  it('flags a missing memory limit, including limits that only set cpu', () => {
    const noRes = '        - name: api\n          image: api:1\n          readinessProbe: {}\n';
    expect(rules(deployment(noRes))).toEqual(['k8s-no-memory-limit']);
    const cpuOnly = `${noRes}          resources:\n            limits:\n              cpu: 500m\n`;
    expect(rules(deployment(cpuOnly))).toEqual(['k8s-no-memory-limit']);
  });

  it('accepts flow-style resources', () => {
    const c = '        - name: api\n          image: api:1\n          readinessProbe: {}\n          resources: {limits: {memory: 1Gi}}\n';
    expect(rules(deployment(c))).toEqual([]);
  });

  it('flags a missing readiness probe on a Deployment but not on a Job', () => {
    const c = '        - name: api\n          image: api:1\n          resources:\n            limits:\n              memory: 1Gi\n';
    expect(rules(deployment(c))).toEqual(['k8s-no-readiness']);
    expect(rules(deployment(c).replace('Deployment', 'Job'))).toEqual([]);
  });

  it('does not flag an initContainer for missing probe or limits', () => {
    const text = deployment(GOOD, '      initContainers:\n        - name: migrate\n          image: api:1.4.0\n');
    expect(rules(text)).toEqual([]);
  });

  it('still flags privileged on an initContainer', () => {
    const text = deployment(GOOD, '      initContainers:\n        - name: sysctl\n          image: busybox:1.36\n          securityContext:\n            privileged: true\n');
    expect(rules(text)).toEqual(['k8s-privileged']);
  });

  it('flags :latest and untagged images, not registry ports or digests', () => {
    const img = (i: string): string => GOOD.replace('api:1.4.0', i);
    expect(rules(deployment(img('api:latest')))).toEqual(['k8s-latest-image']);
    expect(rules(deployment(img('api')))).toEqual(['k8s-latest-image']);
    expect(rules(deployment(img('reg:5000/api:2')))).toEqual([]);
    expect(rules(deployment(img('api@sha256:abcd')))).toEqual([]);
  });

  it('handles multi-document files and reports file line numbers', () => {
    const text = `apiVersion: v1\nkind: Service\nmetadata:\n  name: s\n---\n${deployment('        - name: a\n          image: a:1\n          readinessProbe: {}\n')}`;
    const issues = checkKubernetes(text);
    expect(issues.map((i) => i.rule)).toEqual(['k8s-no-memory-limit']);
    expect(issues[0]?.line).toBe(14);
    expect(issues[0]?.excerpt).toContain('- name: a');
  });

  it('reads CronJob pod specs and sequences at the key indent', () => {
    const text = `apiVersion: batch/v1
kind: CronJob
spec:
  jobTemplate:
    spec:
      template:
        spec:
          hostPID: true
          containers:
          - name: j
            image: j:1
            resources:
              limits:
                memory: 1Gi
`;
    expect(rules(text)).toEqual(['k8s-hostPID']);
  });

  it('skips Helm templates and non-workload kinds', () => {
    const helm = deployment(GOOD).replace('name: api', 'name: {{ .Release.Name }}');
    expect(isWorkloadManifest(helm)).toBe(false);
    expect(isWorkloadManifest('apiVersion: v1\nkind: ConfigMap\n')).toBe(false);
    expect(isWorkloadManifest(deployment(GOOD))).toBe(true);
  });
});

describe('Kubernetes rules: block scalars in lists', () => {
  it('reads the containers that follow a `- |` script', () => {
    const pod = `      initContainers:
        - name: wait
          image: busybox:1
          args:
            - |
              until wget frontend; do
                echo: waiting
              done
`;
    expect(rules(deployment('        - name: api\n          image: api\n', pod))).toEqual(['k8s-no-memory-limit', 'k8s-no-readiness', 'k8s-latest-image']);
  });
});

describe('Kubernetes rules: templates and placeholders', () => {
  it('reads a manifest whose script holds a placeholder, and still skips Helm templates', () => {
    expect(isWorkloadManifest('apiVersion: apps/v1\nkind: Deployment\n# sed "s/{{PROJECT_ID}}/x/"\n')).toBe(true);
    expect(isWorkloadManifest('apiVersion: apps/v1\nkind: Deployment\nimage: {{ .Values.image }}\n')).toBe(false);
  });
});
